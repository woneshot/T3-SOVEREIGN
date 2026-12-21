// oxlint-disable-next-line effecttsgo/node-builtin-import -- Temporary filenames for atomic local memory writes.
import * as NodeCrypto from "node:crypto";

import {
  ProjectIntelligenceProjectNotFoundError,
  ProjectIntelligenceReadError,
  ProjectIntelligenceWriteError,
  PROJECT_INTELLIGENCE_DIRECTORY,
  PROJECT_INTELLIGENCE_SCHEMA_VERSION,
  type ProjectIntelligenceActiveSession,
  type ProjectIntelligenceContextPackInput,
  type ProjectIntelligenceContextPackResult,
  type ProjectIntelligenceError,
  type ProjectIntelligenceFileId,
  type ProjectIntelligenceFileSummary,
  type ProjectIntelligenceGitSnapshot,
  type ProjectIntelligenceInspectInput,
  type ProjectIntelligenceManifest,
  type ProjectIntelligenceProjectFacts,
  type ProjectIntelligenceRefreshInput,
  type ProjectIntelligenceRefreshResult,
  type ProjectIntelligenceState,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  buildContextPack,
  buildProjectFacts,
  createActiveWorkContent,
  createChangelogEntry,
  EMPTY_BLOCKERS_JSON,
  EMPTY_TASKS_JSON,
  EMPTY_VALIDATION_JSON,
  evaluateFreshness,
  extractReadmeSummary,
  isProjectIntelligencePath,
  isTopLevelDirectoryCandidate,
  limitGitChangedFiles,
  mergeAgentsSection,
  mergeGeneratedBlock,
  parseBlockersJson,
  parseDecisionsJsonl,
  parseIntelligenceManifest,
  parseTasksJson,
  parseValidationJson,
  PROJECT_INTELLIGENCE_MEMORY_FILES,
  renderArchitecture,
  renderHandoff,
  renderProjectState,
  renderStartHere,
  serializeManifest,
  sha256Hex,
  type GeneratedNarrativeInput,
  type PackageManifestFacts,
  type ProjectIntelligenceMemoryFile,
} from "./ProjectIntelligence.logic.ts";

const WIRE_CONTENT_MAX_BYTES = 64 * 1024;
const MEMORY_READ_MAX_BYTES = 2 * 1024 * 1024;
const GENERATOR_ID = "t3-code/project-intelligence";
const AGENTS_SECTION_PATH = "AGENTS.md";
const AI_DIRECTORY = PROJECT_INTELLIGENCE_DIRECTORY;
const HANDOFFS_DIRECTORY = ".ai/handoffs";
const ARCHIVE_DIRECTORY = ".ai/archive";
const LIVE_SESSION_STATUSES = new Set(["queued", "preparing", "starting", "running", "waiting"]);
const MAGIC_HEAD_SIZE = 4096;
const MAGIC_SUBJECT_SIZE = 16 * 1024;
const MAGIC_DIFF_SIZE = 256 * 1024;

interface MemoryFileRead {
  readonly file: ProjectIntelligenceMemoryFile;
  readonly exists: boolean;
  readonly sizeBytes: number;
  readonly sha256: string | null;
  readonly updatedAt: string | null;
  readonly content: string | null;
  readonly truncated: boolean;
}

interface ProjectRowForIntelligence {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
}

interface IntelligenceSnapshot {
  readonly state: ProjectIntelligenceState;
  readonly memory: ReadonlyMap<ProjectIntelligenceFileId, MemoryFileRead>;
}

function previewContent(content: string): {
  readonly content: string;
  readonly truncated: boolean;
} {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.byteLength <= WIRE_CONTENT_MAX_BYTES) return { content, truncated: false };
  return {
    content: `${bytes.subarray(0, WIRE_CONTENT_MAX_BYTES).toString("utf8")}\n[truncated]`,
    truncated: true,
  };
}

function parsePackageManifest(content: string): PackageManifestFacts | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : null;
  const description = typeof record.description === "string" ? record.description : null;
  const packageManager = typeof record.packageManager === "string" ? record.packageManager : null;
  const scriptsRecord =
    typeof record.scripts === "object" && record.scripts !== null && !Array.isArray(record.scripts)
      ? (record.scripts as Record<string, unknown>)
      : {};
  const scripts = Object.entries(scriptsRecord)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([scriptName, command]) => ({ name: scriptName, command }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const dependencyNames = new Set<string>();
  for (const key of ["dependencies", "devDependencies", "peerDependencies"] as const) {
    const dependencies = record[key];
    if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) {
      continue;
    }
    for (const dependency of Object.keys(dependencies)) dependencyNames.add(dependency);
  }
  return {
    name,
    description,
    scripts,
    dependencies: [...dependencyNames].toSorted((left, right) => left.localeCompare(right)),
    packageManager,
  };
}

export class ProjectIntelligence extends Context.Service<
  ProjectIntelligence,
  {
    readonly inspect: (
      input: ProjectIntelligenceInspectInput,
    ) => Effect.Effect<ProjectIntelligenceState, ProjectIntelligenceError>;
    readonly refresh: (
      input: ProjectIntelligenceRefreshInput,
    ) => Effect.Effect<ProjectIntelligenceRefreshResult, ProjectIntelligenceError>;
    readonly contextPack: (
      input: ProjectIntelligenceContextPackInput,
    ) => Effect.Effect<ProjectIntelligenceContextPackResult, ProjectIntelligenceError>;
  }
>()("t3/intelligence/ProjectIntelligence") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const refreshSemaphore = yield* Semaphore.make(1);

  const resolveProject = Effect.fn("ProjectIntelligence.resolveProject")(function* (
    projectId: ProjectId,
  ) {
    const project = yield* projectStore.get(projectId).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation: "resolve project",
            projectId,
            path: ".ai",
            cause,
          }),
      ),
    );
    if (Option.isNone(project)) {
      return yield* new ProjectIntelligenceProjectNotFoundError({ projectId });
    }
    return {
      projectId: project.value.projectId,
      title: project.value.title,
      workspaceRoot: project.value.workspaceRoot,
    } satisfies ProjectRowForIntelligence;
  });

  const readOptionalText = Effect.fn("ProjectIntelligence.readOptionalText")(function* (
    projectId: ProjectId,
    absolutePath: string,
    relativePath: string,
    operation: string,
  ) {
    const exists = yield* fileSystem.exists(absolutePath).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation,
            projectId,
            path: relativePath,
            cause,
          }),
      ),
    );
    if (!exists) return null;
    const info = yield* fileSystem.stat(absolutePath).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation,
            projectId,
            path: relativePath,
            cause,
          }),
      ),
    );
    if (info.type !== "File") return null;
    if (Number(info.size) > MEMORY_READ_MAX_BYTES) return null;
    return yield* fileSystem.readFileString(absolutePath).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation,
            projectId,
            path: relativePath,
            cause,
          }),
      ),
    );
  });

  const writeAtomic = Effect.fn("ProjectIntelligence.writeAtomic")(function* (
    projectId: ProjectId,
    absolutePath: string,
    content: string,
    relativePath: string,
    operation: string,
  ) {
    const directory = path.dirname(absolutePath);
    const temporaryPath = `${absolutePath}.${NodeCrypto.randomUUID()}.tmp`;
    yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceWriteError({
            operation,
            projectId,
            path: relativePath,
            cause,
          }),
      ),
    );
    yield* fileSystem.writeFileString(temporaryPath, content).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceWriteError({
            operation,
            projectId,
            path: relativePath,
            cause,
          }),
      ),
    );
    yield* fileSystem.rename(temporaryPath, absolutePath).pipe(
      Effect.catch((cause) =>
        fileSystem.remove(temporaryPath).pipe(
          Effect.ignore,
          Effect.andThen(
            Effect.fail(
              new ProjectIntelligenceWriteError({
                operation,
                projectId,
                path: relativePath,
                cause,
              }),
            ),
          ),
        ),
      ),
    );
  });

  const readGitSnapshot = Effect.fn("ProjectIntelligence.readGitSnapshot")(function* (
    workspaceRoot: string,
  ): Effect.fn.Return<ProjectIntelligenceGitSnapshot> {
    const capturedAt = DateTime.formatIso(yield* DateTime.now);
    const unavailable = (): ProjectIntelligenceGitSnapshot => ({
      available: false,
      branch: null,
      headSha: null,
      headSubject: null,
      dirty: false,
      changedFileCount: 0,
      changedFiles: [],
      insertions: 0,
      deletions: 0,
      fingerprint: "unavailable",
      capturedAt,
    });
    const status = yield* git.statusDetailsLocal(workspaceRoot).pipe(Effect.option);
    if (Option.isNone(status) || !status.value.isRepo) return unavailable();
    const details = status.value;
    const headResult = yield* git
      .execute({
        operation: "project-intelligence-head",
        cwd: workspaceRoot,
        args: ["rev-parse", "--verify", "HEAD"],
        allowNonZeroExit: true,
        maxOutputBytes: MAGIC_HEAD_SIZE,
      })
      .pipe(Effect.option);
    const headSha =
      Option.isSome(headResult) && headResult.value.exitCode === 0
        ? headResult.value.stdout.trim() || null
        : null;
    const subjectResult =
      headSha === null
        ? Option.none()
        : yield* git
            .execute({
              operation: "project-intelligence-head-subject",
              cwd: workspaceRoot,
              args: ["log", "-1", "--pretty=%s"],
              allowNonZeroExit: true,
              maxOutputBytes: MAGIC_SUBJECT_SIZE,
            })
            .pipe(Effect.option);
    const headSubject =
      Option.isSome(subjectResult) && subjectResult.value.exitCode === 0
        ? subjectResult.value.stdout.trim() || null
        : null;
    const codeFiles = details.workingTree.files.filter(
      (file) => !isProjectIntelligencePath(file.path),
    );
    const changedFiles = limitGitChangedFiles(codeFiles);
    const fingerprint = sha256Hex(
      [
        details.branch ?? "",
        headSha ?? "",
        String(codeFiles.length),
        ...codeFiles.map((file) => `${file.path}\0${file.insertions}\0${file.deletions}`),
      ].join("\n"),
    );
    return {
      available: true,
      branch: details.branch,
      headSha,
      headSubject,
      dirty: codeFiles.length > 0,
      changedFileCount: codeFiles.length,
      changedFiles,
      insertions: codeFiles.reduce((total, file) => total + file.insertions, 0),
      deletions: codeFiles.reduce((total, file) => total + file.deletions, 0),
      fingerprint,
      capturedAt,
    } satisfies ProjectIntelligenceGitSnapshot;
  });

  const readLiveSessions = Effect.fn("ProjectIntelligence.readLiveSessions")(function* (
    projectId: ProjectId,
  ): Effect.fn.Return<ReadonlyArray<ProjectIntelligenceActiveSession>, ProjectIntelligenceError> {
    const snapshot = yield* projectionStore.getShellSnapshot({ projectId }).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation: "read active T3 sessions",
            projectId,
            path: ".ai/ACTIVE_WORK.json",
            cause,
          }),
      ),
    );
    return snapshot.threads
      .filter(
        (thread) =>
          thread.deletedAt === null &&
          (LIVE_SESSION_STATUSES.has(thread.status) ||
            (thread.runningSubagentCount ?? 0) > 0 ||
            thread.pendingRuntimeRequest !== null),
      )
      .map((thread): ProjectIntelligenceActiveSession => ({
        threadId: thread.id,
        title: thread.title.trim() || "Untitled session",
        status: thread.status,
        branch: thread.branch,
        worktreePath: thread.worktreePath,
        runningSubagents: thread.runningSubagentCount ?? 0,
        needsAttention: thread.pendingRuntimeRequest !== null || thread.status === "waiting",
        updatedAt: DateTime.formatIso(thread.updatedAt),
      }))
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, 50);
  });

  const readProjectFacts = Effect.fn("ProjectIntelligence.readProjectFacts")(function* (
    projectId: ProjectId,
    workspaceRoot: string,
  ): Effect.fn.Return<ProjectIntelligenceProjectFacts, ProjectIntelligenceError> {
    const names = yield* fileSystem.readDirectory(workspaceRoot).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation: "read project root",
            projectId,
            path: ".",
            cause,
          }),
      ),
    );
    const entryPointCandidates = [
      "package.json",
      "pnpm-workspace.yaml",
      "tsconfig.base.json",
      "tsconfig.json",
      "vite.config.ts",
      "README.md",
      "AGENTS.md",
      "t3.json",
      "project.godot",
      "Cargo.toml",
      "go.mod",
      "pyproject.toml",
      "requirements.txt",
      "Dockerfile",
      "docker-compose.yml",
      "compose.yaml",
      "tsconfig.json",
    ];
    const presentEntries = yield* Effect.forEach(
      entryPointCandidates,
      (entry) =>
        fileSystem.exists(path.join(workspaceRoot, entry)).pipe(
          Effect.orElseSucceed(() => false),
          Effect.map((present) => [entry, present] as const),
        ),
      { concurrency: "unbounded" },
    );
    const presentFiles = new Set(
      presentEntries.filter(([, present]) => present).map(([name]) => name),
    );
    const directoryNames: string[] = [];
    for (const name of names) {
      if (!isTopLevelDirectoryCandidate(name)) continue;
      const info = yield* fileSystem.stat(path.join(workspaceRoot, name)).pipe(Effect.option);
      if (Option.isSome(info) && info.value.type === "Directory") directoryNames.push(name);
    }
    let packageJson: PackageManifestFacts | null = null;
    if (presentFiles.has("package.json")) {
      const packageContent = yield* readOptionalText(
        projectId,
        path.join(workspaceRoot, "package.json"),
        "package.json",
        "read package manifest",
      );
      if (packageContent !== null) packageJson = parsePackageManifest(packageContent);
    }
    const readmeContent = presentFiles.has("README.md")
      ? yield* readOptionalText(
          projectId,
          path.join(workspaceRoot, "README.md"),
          "README.md",
          "read project README",
        )
      : null;
    return buildProjectFacts({
      rootName: path.basename(workspaceRoot),
      rootDirectoryNames: directoryNames,
      packageJson,
      readme: extractReadmeSummary(readmeContent),
      presentFiles,
    });
  });

  const readMemoryFiles = Effect.fn("ProjectIntelligence.readMemoryFiles")(function* (
    projectId: ProjectId,
    workspaceRoot: string,
  ): Effect.fn.Return<
    ReadonlyMap<ProjectIntelligenceFileId, MemoryFileRead>,
    ProjectIntelligenceError
  > {
    const entries = yield* Effect.forEach(
      PROJECT_INTELLIGENCE_MEMORY_FILES,
      (
        file,
      ): Effect.Effect<
        readonly [ProjectIntelligenceFileId, MemoryFileRead],
        ProjectIntelligenceError
      > =>
        Effect.gen(function* () {
          const absolutePath = path.join(workspaceRoot, AI_DIRECTORY, file.fileName);
          const exists = yield* fileSystem.exists(absolutePath).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectIntelligenceReadError({
                  operation: "inspect memory directory",
                  projectId,
                  path: file.relativePath,
                  cause,
                }),
            ),
          );
          if (!exists) {
            return [
              file.id,
              {
                file,
                exists: false,
                sizeBytes: 0,
                sha256: null,
                updatedAt: null,
                content: null,
                truncated: false,
              },
            ] as const;
          }
          const info = yield* fileSystem.stat(absolutePath).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectIntelligenceReadError({
                  operation: "inspect memory file",
                  projectId,
                  path: file.relativePath,
                  cause,
                }),
            ),
          );
          if (info.type !== "File") {
            return [
              file.id,
              {
                file,
                exists: false,
                sizeBytes: 0,
                sha256: null,
                updatedAt: null,
                content: null,
                truncated: false,
              },
            ] as const;
          }
          const sizeBytes = Number(info.size);
          const updatedAt = Option.match(info.mtime, {
            onNone: () => null,
            onSome: (mtime) => mtime.toISOString(),
          });
          if (sizeBytes > MEMORY_READ_MAX_BYTES) {
            return [
              file.id,
              {
                file,
                exists: true,
                sizeBytes,
                sha256: null,
                updatedAt,
                content: null,
                truncated: true,
              },
            ] as const;
          }
          const content = yield* fileSystem.readFileString(absolutePath).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectIntelligenceReadError({
                  operation: "read memory file",
                  projectId,
                  path: file.relativePath,
                  cause,
                }),
            ),
          );
          return [
            file.id,
            {
              file,
              exists: true,
              sizeBytes,
              sha256: sha256Hex(content),
              updatedAt,
              content,
              truncated: false,
            },
          ] as const;
        }),
      { concurrency: "unbounded" },
    );
    return new Map(entries);
  });

  const inspectInternal = Effect.fn("ProjectIntelligence.inspectInternal")(function* (
    project: ProjectRowForIntelligence,
  ): Effect.fn.Return<IntelligenceSnapshot, ProjectIntelligenceError> {
    const memory = yield* readMemoryFiles(project.projectId, project.workspaceRoot);
    const [gitSnapshot, liveSessions, projectFacts] = yield* Effect.all(
      [
        readGitSnapshot(project.workspaceRoot),
        readLiveSessions(project.projectId),
        readProjectFacts(project.projectId, project.workspaceRoot),
      ],
      { concurrency: "unbounded" },
    );
    const manifestRead = memory.get("manifest");
    const manifestParsed = parseIntelligenceManifest(manifestRead?.content ?? null);
    const currentFileHashes = new Map<string, string | null>();
    for (const entry of memory.values()) {
      if (entry.file.id === "manifest") continue;
      currentFileHashes.set(entry.file.relativePath, entry.sha256);
    }
    const freshness = evaluateFreshness({
      manifestExists: manifestRead?.exists ?? false,
      manifest: manifestParsed.manifest,
      manifestCorrupt: manifestParsed.corrupt,
      schemaVersion: PROJECT_INTELLIGENCE_SCHEMA_VERSION,
      currentFileHashes,
      currentGitFingerprint: gitSnapshot.fingerprint,
    });
    const decisionsResult = parseDecisionsJsonl(memory.get("decisions")?.content ?? null);
    const tasks = parseTasksJson(memory.get("tasks")?.content ?? null);
    const blockers = parseBlockersJson(memory.get("blockers")?.content ?? null);
    const validation = parseValidationJson(memory.get("validation")?.content ?? null);
    const files: ProjectIntelligenceFileSummary[] = [];
    for (const entry of memory.values()) {
      const preview =
        entry.content === null
          ? { content: null, truncated: entry.truncated }
          : previewContent(entry.content);
      files.push({
        id: entry.file.id,
        relativePath: entry.file.relativePath,
        exists: entry.exists,
        sizeBytes: entry.sizeBytes,
        sha256: entry.sha256,
        updatedAt: entry.updatedAt,
        content: preview.content,
        truncated: preview.truncated || entry.truncated,
      });
    }
    const state: ProjectIntelligenceState = {
      projectId: project.projectId,
      workspaceRoot: project.workspaceRoot,
      schemaVersion: PROJECT_INTELLIGENCE_SCHEMA_VERSION,
      freshness: freshness.freshness,
      freshnessDetail: [...freshness.detail],
      lastRefreshedAt: manifestParsed.manifest?.updatedAt ?? null,
      git: gitSnapshot,
      files,
      projectFacts,
      decisions: decisionsResult.decisions,
      invalidDecisionLines: decisionsResult.invalidLines,
      tasks,
      blockers,
      validation,
      liveSessions,
      activeWorkModifiedFiles: gitSnapshot.changedFiles.map((file) => file.path),
    };
    return { state, memory };
  });

  const readChangedFilesSince = Effect.fn("ProjectIntelligence.readChangedFilesSince")(function* (
    workspaceRoot: string,
    previousHeadSha: string | null,
    gitSnapshot: ProjectIntelligenceGitSnapshot,
  ) {
    if (
      previousHeadSha === null ||
      gitSnapshot.headSha === null ||
      previousHeadSha === gitSnapshot.headSha
    ) {
      return gitSnapshot.changedFiles.map((file) => file.path);
    }
    const result = yield* git
      .execute({
        operation: "project-intelligence-changed-files",
        cwd: workspaceRoot,
        args: ["diff", "--name-only", `${previousHeadSha}..${gitSnapshot.headSha}`],
        allowNonZeroExit: true,
        maxOutputBytes: MAGIC_DIFF_SIZE,
      })
      .pipe(Effect.option);
    if (Option.isNone(result) || result.value.exitCode !== 0) {
      return gitSnapshot.changedFiles.map((file) => file.path);
    }
    const files = result.value.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !isProjectIntelligencePath(line));
    return files.length > 0
      ? files.slice(0, 200)
      : gitSnapshot.changedFiles.map((file) => file.path);
  });

  const inspect = Effect.fn("ProjectIntelligence.inspect")(function* (
    input: ProjectIntelligenceInspectInput,
  ) {
    const project = yield* resolveProject(input.projectId);
    const snapshot = yield* inspectInternal(project);
    return snapshot.state;
  });

  const contextPack = Effect.fn("ProjectIntelligence.contextPack")(function* (
    input: ProjectIntelligenceContextPackInput,
  ) {
    const project = yield* resolveProject(input.projectId);
    const snapshot = yield* inspectInternal(project);
    const memoryContents = new Map<ProjectIntelligenceFileId, string | null>();
    for (const [id, entry] of snapshot.memory) memoryContents.set(id, entry.content);
    const generatedAt = DateTime.formatIso(yield* DateTime.now);
    return buildContextPack({
      projectId: project.projectId,
      projectTitle: project.title,
      state: snapshot.state,
      memoryContents,
      mode: input.mode,
      ...(input.task === undefined ? {} : { task: input.task }),
      generatedAt,
    });
  });

  const refreshInternal = Effect.fn("ProjectIntelligence.refreshInternal")(function* (
    input: ProjectIntelligenceRefreshInput,
  ) {
    const project = yield* resolveProject(input.projectId);
    const workspaceRoot = project.workspaceRoot;
    const now = DateTime.formatIso(yield* DateTime.now);
    const memory = yield* readMemoryFiles(project.projectId, workspaceRoot);
    for (const entry of memory.values()) {
      if (entry.exists && entry.content === null) {
        return yield* new ProjectIntelligenceReadError({
          operation: "read existing memory file before refresh",
          projectId: project.projectId,
          path: entry.file.relativePath,
        });
      }
    }
    const previousManifestRead = memory.get("manifest");
    const previousManifestParsed = parseIntelligenceManifest(previousManifestRead?.content ?? null);
    const changedFiles: string[] = [];
    const agentsPath = path.join(workspaceRoot, AGENTS_SECTION_PATH);
    const agentsExists = yield* fileSystem.exists(agentsPath).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectIntelligenceReadError({
            operation: "check AGENTS.md",
            projectId: project.projectId,
            path: AGENTS_SECTION_PATH,
            cause,
          }),
      ),
    );
    const existingAgents = yield* readOptionalText(
      project.projectId,
      agentsPath,
      AGENTS_SECTION_PATH,
      "read AGENTS.md",
    );
    if (agentsExists && existingAgents === null) {
      return yield* new ProjectIntelligenceReadError({
        operation: "read AGENTS.md before refresh",
        projectId: project.projectId,
        path: AGENTS_SECTION_PATH,
      });
    }
    const mergedAgents = mergeAgentsSection(existingAgents);
    if (mergedAgents !== existingAgents) {
      yield* writeAtomic(
        project.projectId,
        path.join(workspaceRoot, AGENTS_SECTION_PATH),
        mergedAgents,
        AGENTS_SECTION_PATH,
        "update AGENTS.md",
      );
      changedFiles.push(AGENTS_SECTION_PATH);
    }
    const [gitSnapshot, liveSessions, projectFacts] = yield* Effect.all(
      [
        readGitSnapshot(workspaceRoot),
        readLiveSessions(project.projectId),
        readProjectFacts(project.projectId, workspaceRoot),
      ],
      { concurrency: "unbounded" },
    );
    const raw = new Map<ProjectIntelligenceFileId, string | null>();
    for (const [id, entry] of memory) raw.set(id, entry.content);
    const decisions = parseDecisionsJsonl(raw.get("decisions") ?? null).decisions;
    const tasks = parseTasksJson(raw.get("tasks") ?? null);
    const blockers = parseBlockersJson(raw.get("blockers") ?? null);
    const validation = parseValidationJson(raw.get("validation") ?? null);
    const narrativeInput: GeneratedNarrativeInput = {
      projectTitle: project.title,
      updatedAt: now,
      git: gitSnapshot,
      facts: projectFacts,
      sessions: liveSessions,
      tasks,
      blockers,
      validation,
      decisions,
    };
    const next = new Map<ProjectIntelligenceFileId, string>();
    next.set(
      "startHere",
      mergeGeneratedBlock(raw.get("startHere") ?? null, renderStartHere(narrativeInput)),
    );
    next.set(
      "projectState",
      mergeGeneratedBlock(raw.get("projectState") ?? null, renderProjectState(narrativeInput)),
    );
    next.set(
      "architecture",
      mergeGeneratedBlock(raw.get("architecture") ?? null, renderArchitecture(narrativeInput)),
    );
    next.set(
      "handoff",
      mergeGeneratedBlock(raw.get("handoff") ?? null, renderHandoff(narrativeInput)),
    );
    next.set(
      "activeWork",
      createActiveWorkContent({
        updatedAt: now,
        workspaceRoot,
        git: gitSnapshot,
        sessions: liveSessions,
      }),
    );
    next.set("tasks", raw.get("tasks") ?? EMPTY_TASKS_JSON);
    next.set("blockers", raw.get("blockers") ?? EMPTY_BLOCKERS_JSON);
    next.set("validation", raw.get("validation") ?? EMPTY_VALIDATION_JSON);
    next.set("decisions", raw.get("decisions") ?? "");
    const previousManifest = previousManifestParsed.manifest;
    const shouldAppendChangelog =
      previousManifest === null ||
      previousManifest.git.branch !== gitSnapshot.branch ||
      previousManifest.git.headSha !== gitSnapshot.headSha;
    let changelog = raw.get("changelog") ?? "";
    if (shouldAppendChangelog) {
      const changedSince = yield* readChangedFilesSince(
        workspaceRoot,
        previousManifest?.git.headSha ?? null,
        gitSnapshot,
      );
      const entry = createChangelogEntry({
        observedAt: now,
        previousHeadSha: previousManifest?.git.headSha ?? null,
        git: gitSnapshot,
        changedFiles: changedSince,
      });
      const existing = changelog.trimEnd();
      changelog = `${existing}${existing.length > 0 ? "\n" : ""}${entry}\n`;
    }
    next.set("changelog", changelog);

    const oldContent = (file: ProjectIntelligenceMemoryFile): string | null => {
      if (file.id === "manifest") return previousManifestRead?.content ?? null;
      return raw.get(file.id) ?? null;
    };

    if (previousManifestParsed.corrupt && previousManifestRead?.content !== null) {
      const archiveRelative = `${ARCHIVE_DIRECTORY}/corrupt-manifest-${now.replaceAll(":", "-")}.json`;
      yield* writeAtomic(
        project.projectId,
        path.join(workspaceRoot, archiveRelative),
        previousManifestRead!.content ?? "",
        archiveRelative,
        "archive corrupt manifest",
      );
      changedFiles.push(archiveRelative);
    }

    yield* fileSystem
      .makeDirectory(path.join(workspaceRoot, HANDOFFS_DIRECTORY), { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ProjectIntelligenceWriteError({
              operation: "create handoffs directory",
              projectId: project.projectId,
              path: HANDOFFS_DIRECTORY,
              cause,
            }),
        ),
      );
    yield* fileSystem
      .makeDirectory(path.join(workspaceRoot, ARCHIVE_DIRECTORY), { recursive: true })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ProjectIntelligenceWriteError({
              operation: "create archive directory",
              projectId: project.projectId,
              path: ARCHIVE_DIRECTORY,
              cause,
            }),
        ),
      );

    for (const file of PROJECT_INTELLIGENCE_MEMORY_FILES) {
      if (file.id === "manifest") continue;
      const content = next.get(file.id);
      if (content === undefined) continue;
      const relativePath = file.relativePath;
      if (oldContent(file) !== content) {
        yield* writeAtomic(
          project.projectId,
          path.join(workspaceRoot, AI_DIRECTORY, file.fileName),
          content,
          relativePath,
          "write memory file",
        );
        changedFiles.push(relativePath);
      }
    }

    const manifestFiles: Record<string, ProjectIntelligenceManifest["files"][string]> = {};
    for (const file of PROJECT_INTELLIGENCE_MEMORY_FILES) {
      if (file.id === "manifest") continue;
      const content = next.get(file.id);
      if (content === undefined) continue;
      manifestFiles[file.relativePath] = {
        sha256: sha256Hex(content),
        updatedAt: now,
        generated: file.generated,
      };
    }
    const manifest: ProjectIntelligenceManifest = {
      schemaVersion: PROJECT_INTELLIGENCE_SCHEMA_VERSION,
      generator: GENERATOR_ID,
      updatedAt: now,
      source: "t3-code",
      git: gitSnapshot,
      files: manifestFiles,
    };
    const manifestContent = serializeManifest(manifest);
    if (previousManifestRead?.content !== manifestContent) {
      yield* writeAtomic(
        project.projectId,
        path.join(workspaceRoot, AI_DIRECTORY, "MANIFEST.json"),
        manifestContent,
        ".ai/MANIFEST.json",
        "write manifest",
      );
      changedFiles.push(".ai/MANIFEST.json");
    }

    const snapshot = yield* inspectInternal(project);
    return {
      state: snapshot.state,
      changedFiles: [...new Set(changedFiles)].toSorted((left, right) => left.localeCompare(right)),
    } satisfies ProjectIntelligenceRefreshResult;
  });

  const refresh = Effect.fn("ProjectIntelligence.refresh")(function* (
    input: ProjectIntelligenceRefreshInput,
  ) {
    // Serialize refreshes so concurrent atomic file writes cannot leave mixed generations.
    return yield* refreshSemaphore.withPermits(1)(refreshInternal(input));
  });

  return ProjectIntelligence.of({
    inspect,
    refresh,
    contextPack,
  });
});

export const layer = Layer.effect(ProjectIntelligence, make);
