// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous SHA-256 digest of bounded in-memory memory files.
import * as NodeCrypto from "node:crypto";

import type {
  ProjectIntelligenceActiveSession,
  ProjectIntelligenceBlocker,
  ProjectIntelligenceContextPackMode,
  ProjectIntelligenceContextPackResult,
  ProjectIntelligenceDecision,
  ProjectIntelligenceFileId,
  ProjectIntelligenceFreshness,
  ProjectIntelligenceGitSnapshot,
  ProjectIntelligenceManifest,
  ProjectIntelligenceProjectFacts,
  ProjectIntelligenceState,
  ProjectIntelligenceTask,
  ProjectIntelligenceValidationCheck,
  ProjectId,
} from "@t3tools/contracts";

const PROJECT_INTELLIGENCE_GENERATED_BEGIN = "<!-- t3:project-intelligence:begin -->";
const PROJECT_INTELLIGENCE_GENERATED_END = "<!-- t3:project-intelligence:end -->";
const PROJECT_INTELLIGENCE_AGENTS_BEGIN = "<!-- t3:project-intelligence:agents:begin -->";
const PROJECT_INTELLIGENCE_AGENTS_END = "<!-- t3:project-intelligence:agents:end -->";

export interface ProjectIntelligenceMemoryFile {
  readonly id: ProjectIntelligenceFileId;
  readonly fileName: string;
  readonly relativePath: string;
  readonly generated: boolean;
}

export const PROJECT_INTELLIGENCE_MEMORY_FILES: ReadonlyArray<ProjectIntelligenceMemoryFile> = [
  {
    id: "manifest",
    fileName: "MANIFEST.json",
    relativePath: ".ai/MANIFEST.json",
    generated: true,
  },
  {
    id: "startHere",
    fileName: "START_HERE.md",
    relativePath: ".ai/START_HERE.md",
    generated: true,
  },
  {
    id: "projectState",
    fileName: "PROJECT_STATE.md",
    relativePath: ".ai/PROJECT_STATE.md",
    generated: true,
  },
  {
    id: "architecture",
    fileName: "ARCHITECTURE.md",
    relativePath: ".ai/ARCHITECTURE.md",
    generated: true,
  },
  {
    id: "decisions",
    fileName: "DECISIONS.jsonl",
    relativePath: ".ai/DECISIONS.jsonl",
    generated: false,
  },
  {
    id: "tasks",
    fileName: "TASKS.json",
    relativePath: ".ai/TASKS.json",
    generated: false,
  },
  {
    id: "activeWork",
    fileName: "ACTIVE_WORK.json",
    relativePath: ".ai/ACTIVE_WORK.json",
    generated: true,
  },
  {
    id: "changelog",
    fileName: "CHANGELOG.jsonl",
    relativePath: ".ai/CHANGELOG.jsonl",
    generated: true,
  },
  {
    id: "blockers",
    fileName: "BLOCKERS.json",
    relativePath: ".ai/BLOCKERS.json",
    generated: false,
  },
  {
    id: "validation",
    fileName: "VALIDATION.json",
    relativePath: ".ai/VALIDATION.json",
    generated: false,
  },
  {
    id: "handoff",
    fileName: "HANDOFF.md",
    relativePath: ".ai/HANDOFF.md",
    generated: true,
  },
];

const CHANGED_FILES_IN_SNAPSHOT_LIMIT = 100;
const PACK_FILE_CONTENT_LIMIT = 16_000;
const MAX_ORDERED_TOKENS = 200;

export function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value).digest("hex");
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

export function mergeGeneratedBlock(existing: string | null, generatedBody: string): string {
  const block = [
    PROJECT_INTELLIGENCE_GENERATED_BEGIN,
    generatedBody.trim(),
    PROJECT_INTELLIGENCE_GENERATED_END,
  ].join("\n");
  if (existing === null || existing.trim() === "") return `${block}\n`;
  const normalized = normalizeLineEndings(existing);
  const begin = normalized.indexOf(PROJECT_INTELLIGENCE_GENERATED_BEGIN);
  const end =
    begin === -1
      ? -1
      : normalized.indexOf(
          PROJECT_INTELLIGENCE_GENERATED_END,
          begin + PROJECT_INTELLIGENCE_GENERATED_BEGIN.length,
        );
  if (begin !== -1 && end !== -1) {
    const endWithMarker = end + PROJECT_INTELLIGENCE_GENERATED_END.length;
    return (
      `${normalized.slice(0, begin)}${block}${normalized.slice(endWithMarker)}`.trimEnd() + "\n"
    );
  }
  return `${normalized.trimEnd()}\n\n${block}\n`;
}

export function mergeAgentsSection(existing: string | null): string {
  const section = [
    PROJECT_INTELLIGENCE_AGENTS_BEGIN,
    "## Project Intelligence",
    "",
    "Before making changes, read `.ai/START_HERE.md`, `.ai/PROJECT_STATE.md`, `.ai/ARCHITECTURE.md`, and `.ai/HANDOFF.md`.",
    "Check `.ai/ACTIVE_WORK.json` for in-flight work and `.ai/BLOCKERS.json` for active blockers. Record durable architectural decisions in `.ai/DECISIONS.jsonl` instead of keeping them only in chat.",
    PROJECT_INTELLIGENCE_AGENTS_END,
  ].join("\n");
  if (existing === null || existing.trim() === "") return `${section}\n`;
  const normalized = normalizeLineEndings(existing);
  const begin = normalized.indexOf(PROJECT_INTELLIGENCE_AGENTS_BEGIN);
  const end =
    begin === -1
      ? -1
      : normalized.indexOf(
          PROJECT_INTELLIGENCE_AGENTS_END,
          begin + PROJECT_INTELLIGENCE_AGENTS_BEGIN.length,
        );
  if (begin !== -1 && end !== -1) {
    const endWithMarker = end + PROJECT_INTELLIGENCE_AGENTS_END.length;
    return (
      `${normalized.slice(0, begin)}${section}${normalized.slice(endWithMarker)}`.trimEnd() + "\n"
    );
  }
  return `${normalized.trimEnd()}\n\n${section}\n`;
}

export interface PackageManifestFacts {
  readonly name: string | null;
  readonly description: string | null;
  readonly scripts: ReadonlyArray<{ readonly name: string; readonly command: string }>;
  readonly dependencies: ReadonlyArray<string>;
  readonly packageManager: string | null;
}

export interface ProjectFactInputs {
  readonly rootName: string;
  readonly rootDirectoryNames: ReadonlyArray<string>;
  readonly packageJson: PackageManifestFacts | null;
  readonly readme: ReadmeSummary | null;
  readonly presentFiles: ReadonlySet<string>;
}

export interface ReadmeSummary {
  readonly title: string | null;
  readonly description: string | null;
}

function cleanReadmeText(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#]/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractReadmeSummary(content: string | null): ReadmeSummary {
  if (content === null || content.trim() === "") return { title: null, description: null };
  const normalized = normalizeLineEndings(content).replace(/<!--[\s\S]*?-->/g, "");
  const headingMatch =
    /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(normalized) ?? /^#\s+(.+)$/m.exec(normalized);
  const title = headingMatch === null ? null : cleanReadmeText(headingMatch[1] ?? "") || null;
  if (headingMatch === null || title === null) return { title, description: null };
  const afterHeading = normalized.slice((headingMatch.index ?? 0) + headingMatch[0].length);
  const paragraphMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(afterHeading);
  let description: string | null = null;
  if (paragraphMatch !== null) {
    const rawParagraph = paragraphMatch[1] ?? "";
    const cleaned = cleanReadmeText(rawParagraph);
    if (cleaned.length > 0 && !/^\[!\[|^!\[/.test(rawParagraph.trim())) {
      description = cleaned.slice(0, 280);
    }
  }
  if (description === null) {
    const lines = afterHeading.split("\n").map((line) => line.trim());
    for (const line of lines) {
      if (
        line.length === 0 ||
        line.startsWith("<") ||
        line.startsWith("#") ||
        line.startsWith("```") ||
        line.startsWith("[![") ||
        line.startsWith("![")
      ) {
        continue;
      }
      const cleaned = cleanReadmeText(line);
      if (cleaned.length > 0) {
        description = cleaned.slice(0, 280);
        break;
      }
    }
  }
  return { title, description };
}

const STACK_MARKERS: ReadonlyArray<readonly [string, string]> = [
  ["typescript", "TypeScript"],
  ["react", "React"],
  ["next", "Next.js"],
  ["vite", "Vite"],
  ["electron", "Electron"],
  ["react-native", "React Native"],
  ["expo", "React Native"],
  ["@playwright/test", "Playwright"],
  ["vitest", "Vitest"],
];

const ENTRY_POINT_FILES: ReadonlyArray<string> = [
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
];

const TOP_LEVEL_DIRECTORY_EXCLUSIONS = new Set([
  ".ai",
  ".git",
  ".repos",
  ".t3",
  ".vite-plus",
  "node_modules",
  "dist",
  "build",
  "target",
]);

export function isTopLevelDirectoryCandidate(name: string): boolean {
  return !TOP_LEVEL_DIRECTORY_EXCLUSIONS.has(name) && !name.startsWith(".");
}

export function isProjectIntelligencePath(path: string): boolean {
  return path === ".ai" || path === ".ai/" || path.startsWith(".ai/");
}

export function buildProjectFacts(input: ProjectFactInputs): ProjectIntelligenceProjectFacts {
  const dependencyNames = new Set(
    (input.packageJson?.dependencies ?? []).map((dependency) => dependency.toLowerCase()),
  );
  const stacks: string[] = [];
  const addStack = (stack: string) => {
    if (!stacks.includes(stack)) stacks.push(stack);
  };
  for (const [marker, label] of STACK_MARKERS) {
    if (dependencyNames.has(marker)) addStack(label);
  }
  if (
    input.presentFiles.has("tsconfig.json") ||
    input.presentFiles.has("tsconfig.base.json") ||
    dependencyNames.has("typescript")
  ) {
    addStack("TypeScript");
  }
  if (
    input.presentFiles.has("pnpm-workspace.yaml") ||
    input.packageJson?.packageManager?.startsWith("pnpm") === true
  ) {
    addStack("pnpm");
  }
  if (input.presentFiles.has("project.godot")) addStack("Godot");
  if (input.presentFiles.has("Cargo.toml")) addStack("Rust");
  if (input.presentFiles.has("go.mod")) addStack("Go");
  if (input.presentFiles.has("pyproject.toml") || input.presentFiles.has("requirements.txt")) {
    addStack("Python");
  }
  if (
    input.presentFiles.has("Dockerfile") ||
    input.presentFiles.has("docker-compose.yml") ||
    input.presentFiles.has("compose.yaml")
  ) {
    addStack("Docker");
  }
  if (input.packageJson !== null && stacks.length === 0) addStack("Node.js");

  const topLevelDirectories = input.rootDirectoryNames
    .filter(isTopLevelDirectoryCandidate)
    .toSorted((left, right) => left.localeCompare(right))
    .slice(0, 24);
  const entryPoints = ENTRY_POINT_FILES.filter((file) => input.presentFiles.has(file));

  return {
    name: input.packageJson?.name ?? input.readme?.title ?? input.rootName,
    description: input.packageJson?.description ?? input.readme?.description ?? null,
    detectedStacks: stacks,
    scripts: input.packageJson?.scripts ?? [],
    topLevelDirectories,
    entryPoints,
  };
}

export interface FreshnessEvaluation {
  readonly freshness: ProjectIntelligenceFreshness;
  readonly detail: ReadonlyArray<string>;
}

export function evaluateFreshness(input: {
  readonly manifestExists: boolean;
  readonly manifest: ProjectIntelligenceManifest | null;
  readonly manifestCorrupt: boolean;
  readonly schemaVersion: number;
  readonly currentFileHashes: ReadonlyMap<string, string | null>;
  readonly currentGitFingerprint: string;
}): FreshnessEvaluation {
  if (!input.manifestExists) {
    return {
      freshness: "uninitialized",
      detail: ["Project Intelligence has not been initialized for this project."],
    };
  }
  if (input.manifestCorrupt || input.manifest === null) {
    return {
      freshness: "corrupt",
      detail: ["MANIFEST.json could not be parsed. Refresh to archive it and rebuild the index."],
    };
  }
  const stale: string[] = [];
  const external: string[] = [];
  if (input.manifest.schemaVersion !== input.schemaVersion) {
    stale.push(
      `MANIFEST.json uses schema ${input.manifest.schemaVersion}; expected ${input.schemaVersion}.`,
    );
  }
  for (const [relativePath, entry] of Object.entries(input.manifest.files)) {
    const current = input.currentFileHashes.get(relativePath);
    if (current === undefined || current === null) {
      stale.push(`${relativePath} is missing or unreadable.`);
    } else if (current !== entry.sha256) {
      external.push(`${relativePath} changed outside the last refresh.`);
    }
  }
  if (input.manifest.git.fingerprint !== input.currentGitFingerprint) {
    external.push("Git branch, HEAD, or working-tree state changed since the last refresh.");
  }
  if (stale.length > 0) return { freshness: "stale", detail: stale };
  if (external.length > 0) return { freshness: "external-changes", detail: external };
  return { freshness: "fresh", detail: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function readStringArray(record: Record<string, unknown>, key: string): string[] | undefined {
  const value = record[key];
  if (!Array.isArray(value)) return undefined;
  const strings = value.filter((entry): entry is string => typeof entry === "string");
  return strings.length > 0 ? strings : undefined;
}

export function parseDecisionsJsonl(content: string | null): {
  readonly decisions: ProjectIntelligenceDecision[];
  readonly invalidLines: number;
} {
  if (content === null || content.trim() === "") return { decisions: [], invalidLines: 0 };
  const decisions: ProjectIntelligenceDecision[] = [];
  let invalidLines = 0;
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(-MAX_ORDERED_TOKENS);
  for (const [index, line] of lines.entries()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      invalidLines += 1;
      continue;
    }
    if (!isRecord(parsed)) {
      invalidLines += 1;
      continue;
    }
    const decision = readString(parsed, "decision") ?? readString(parsed, "title");
    if (decision === undefined) {
      invalidLines += 1;
      continue;
    }
    const id = readString(parsed, "id") ?? `decision-${index + 1}`;
    const reasons = readStringArray(parsed, "reasons");
    const alternatives = readStringArray(parsed, "alternatives");
    const consequences = readStringArray(parsed, "consequences");
    const tasks = readStringArray(parsed, "tasks");
    const singleFile = readString(parsed, "file");
    const files = readStringArray(parsed, "files") ?? (singleFile ? [singleFile] : undefined);
    const commits = readStringArray(parsed, "commits");
    const timestamp = readString(parsed, "timestamp") ?? readString(parsed, "date");
    const source = readString(parsed, "source");
    const context = readString(parsed, "context");
    const status = readString(parsed, "status");
    decisions.push({
      id,
      ...(timestamp ? { timestamp } : {}),
      ...(source ? { source } : {}),
      ...(context ? { context } : {}),
      decision,
      ...(reasons ? { reasons } : {}),
      ...(alternatives ? { alternatives } : {}),
      ...(consequences ? { consequences } : {}),
      ...(tasks ? { tasks } : {}),
      ...(files ? { files } : {}),
      ...(commits ? { commits } : {}),
      ...(status ? { status } : {}),
    });
  }
  return { decisions, invalidLines };
}

export function parseTasksJson(content: string | null): ProjectIntelligenceTask[] {
  if (content === null || content.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const entries = isRecord(parsed) && Array.isArray(parsed.tasks) ? parsed.tasks : [];
  const tasks: ProjectIntelligenceTask[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const id = readString(entry, "id");
    const title = readString(entry, "title");
    if (id === undefined || title === undefined) continue;
    const dependsOn = readStringArray(entry, "dependsOn");
    tasks.push({
      id,
      title,
      status: readString(entry, "status") ?? "unknown",
      ...(readString(entry, "priority") ? { priority: readString(entry, "priority") } : {}),
      ...(readString(entry, "owner") ? { owner: readString(entry, "owner") } : {}),
      ...(dependsOn ? { dependsOn } : {}),
      ...(readString(entry, "updatedAt") ? { updatedAt: readString(entry, "updatedAt") } : {}),
    });
  }
  return tasks;
}

export function parseBlockersJson(content: string | null): ProjectIntelligenceBlocker[] {
  if (content === null || content.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const entries = isRecord(parsed) && Array.isArray(parsed.blockers) ? parsed.blockers : [];
  const blockers: ProjectIntelligenceBlocker[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const id = readString(entry, "id");
    const title = readString(entry, "title") ?? readString(entry, "summary");
    if (id === undefined || title === undefined) continue;
    blockers.push({
      id,
      title,
      ...(readString(entry, "status") ? { status: readString(entry, "status") } : {}),
      ...(readString(entry, "owner") ? { owner: readString(entry, "owner") } : {}),
      ...(readString(entry, "detail") ? { detail: readString(entry, "detail") } : {}),
    });
  }
  return blockers;
}

export function parseValidationJson(content: string | null): ProjectIntelligenceValidationCheck[] {
  if (content === null || content.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const entries = isRecord(parsed) && Array.isArray(parsed.checks) ? parsed.checks : [];
  const checks: ProjectIntelligenceValidationCheck[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const name = readString(entry, "name");
    if (name === undefined) continue;
    checks.push({
      name,
      status: readString(entry, "status") ?? "unknown",
      ...(readString(entry, "command") ? { command: readString(entry, "command") } : {}),
      ...(readString(entry, "summary") ? { summary: readString(entry, "summary") } : {}),
      ...(readString(entry, "checkedAt") ? { checkedAt: readString(entry, "checkedAt") } : {}),
    });
  }
  return checks;
}

export function parseIntelligenceManifest(content: string | null): {
  readonly manifest: ProjectIntelligenceManifest | null;
  readonly corrupt: boolean;
} {
  if (content === null) return { manifest: null, corrupt: false };
  try {
    const parsed = JSON.parse(content) as Partial<ProjectIntelligenceManifest>;
    if (
      !isRecord(parsed) ||
      typeof parsed.schemaVersion !== "number" ||
      typeof parsed.updatedAt !== "string" ||
      !isRecord(parsed.git) ||
      typeof parsed.git.fingerprint !== "string" ||
      !isRecord(parsed.files)
    ) {
      return { manifest: null, corrupt: true };
    }
    return { manifest: parsed as ProjectIntelligenceManifest, corrupt: false };
  } catch {
    return { manifest: null, corrupt: true };
  }
}

export function createActiveWorkContent(input: {
  readonly updatedAt: string;
  readonly workspaceRoot: string;
  readonly git: ProjectIntelligenceGitSnapshot;
  readonly sessions: ReadonlyArray<ProjectIntelligenceActiveSession>;
}): string {
  return `${JSON.stringify(
    {
      schemaVersion: 1,
      updatedAt: input.updatedAt,
      source: "t3-code",
      workspace: {
        root: input.workspaceRoot,
        branch: input.git.branch,
        headSha: input.git.headSha,
        dirty: input.git.dirty,
      },
      modifiedFiles: input.git.changedFiles.map((file) => file.path),
      t3Sessions: input.sessions,
    },
    null,
    2,
  )}\n`;
}

export function serializeManifest(manifest: ProjectIntelligenceManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function createChangelogEntry(input: {
  readonly observedAt: string;
  readonly previousHeadSha: string | null;
  readonly git: ProjectIntelligenceGitSnapshot;
  readonly changedFiles: ReadonlyArray<string>;
}): string {
  const entry = {
    id: `git-${input.git.headSha?.slice(0, 12) ?? "no-head"}-${input.observedAt}`,
    observedAt: input.observedAt,
    source: "git-observation",
    taskId: null,
    agentId: null,
    executionProfile: null,
    branch: input.git.branch,
    baseCommit: input.previousHeadSha,
    headCommit: input.git.headSha,
    headSubject: input.git.headSubject,
    changedFiles: input.changedFiles,
    summary:
      input.git.headSha === null
        ? "Project Intelligence initialized without a Git HEAD."
        : `Observed Git HEAD ${input.git.headSha.slice(0, 12)}: ${input.git.headSubject ?? "(no subject)"}`,
    reason: "Deterministic Project Intelligence refresh.",
    checks: [],
    remainingIssues: [],
    decisions: [],
  };
  return JSON.stringify(entry);
}

function renderStackList(stacks: ReadonlyArray<string>): string {
  return stacks.length === 0
    ? "- Not detected from top-level manifests."
    : stacks.map((stack) => `- ${stack}`).join("\n");
}

function renderScriptList(
  scripts: ReadonlyArray<{ readonly name: string; readonly command: string }>,
): string {
  if (scripts.length === 0) return "- No package scripts detected.";
  return scripts
    .slice(0, 20)
    .map((script) => `- \`${script.name}\`: \`${script.command.replaceAll("`", "\\`")}\``)
    .join("\n");
}

function renderDirectoryList(directories: ReadonlyArray<string>): string {
  return directories.length === 0
    ? "- No non-hidden top-level directories detected."
    : directories.map((directory) => `- \`${directory}/\``).join("\n");
}

function renderGitSummary(git: ProjectIntelligenceGitSnapshot): string {
  if (!git.available) {
    return "- Git repository: not available from this workspace root.\n- Repository state could not be verified.";
  }
  const head =
    git.headSha === null
      ? "- HEAD: no commit yet"
      : `- HEAD: \`${git.headSha.slice(0, 12)}\`${git.headSubject ? ` (${git.headSubject})` : ""}`;
  const workingTree =
    git.changedFileCount === 0
      ? "- Working tree: clean"
      : `- Working tree: ${git.changedFileCount} changed file(s), +${git.insertions}/-${git.deletions}`;
  return [
    `- Branch: ${git.branch ? `\`${git.branch}\`` : "(detached or unavailable)"}`,
    head,
    workingTree,
  ].join("\n");
}

function renderSessions(sessions: ReadonlyArray<ProjectIntelligenceActiveSession>): string {
  if (sessions.length === 0) return "- No active T3 Code sessions were reported at refresh time.";
  return sessions
    .slice(0, 12)
    .map(
      (session) =>
        `- [${session.status}${session.needsAttention ? ", needs attention" : ""}] ${session.title}: ${session.runningSubagents} subagent(s)${session.branch ? `, branch \`${session.branch}\`` : ""}`,
    )
    .join("\n");
}

function renderTasks(tasks: ReadonlyArray<ProjectIntelligenceTask>): string {
  if (tasks.length === 0) return "- No tasks recorded in TASKS.json.";
  return tasks
    .slice(0, 20)
    .map(
      (task) =>
        `- [${task.status}] ${task.id}: ${task.title}${task.owner ? ` (owner: ${task.owner})` : ""}`,
    )
    .join("\n");
}

function renderBlockers(blockers: ReadonlyArray<ProjectIntelligenceBlocker>): string {
  if (blockers.length === 0) return "- No blockers recorded in BLOCKERS.json.";
  return blockers
    .slice(0, 20)
    .map(
      (blocker) =>
        `- [${blocker.status ?? "open"}] ${blocker.id}: ${blocker.title}${blocker.detail ? `: ${blocker.detail}` : ""}`,
    )
    .join("\n");
}

function renderValidation(checks: ReadonlyArray<ProjectIntelligenceValidationCheck>): string {
  if (checks.length === 0) return "- No validation results recorded in VALIDATION.json.";
  return checks
    .slice(0, 20)
    .map(
      (check) =>
        `- [${check.status}] ${check.name}${check.command ? `, \`${check.command}\`` : ""}${check.summary ? `: ${check.summary}` : ""}`,
    )
    .join("\n");
}

function renderDecisions(decisions: ReadonlyArray<ProjectIntelligenceDecision>): string {
  if (decisions.length === 0) return "- No decisions recorded in DECISIONS.jsonl.";
  return decisions
    .slice(-8)
    .reverse()
    .map(
      (decision) =>
        `- ${decision.id}${decision.status ? ` [${decision.status}]` : ""}: ${decision.decision}${decision.reasons?.[0] ? ` (${decision.reasons[0]})` : ""}`,
    )
    .join("\n");
}

function renderChangedFiles(git: ProjectIntelligenceGitSnapshot): string {
  if (git.changedFiles.length === 0) return "- No uncommitted file changes.";
  const hiddenCount = Math.max(0, git.changedFileCount - git.changedFiles.length);
  return [
    ...git.changedFiles.map(
      (file) => `- \`${file.path}\` (+${file.insertions}/-${file.deletions})`,
    ),
    ...(hiddenCount > 0 ? [`- … ${hiddenCount} more changed file(s)`] : []),
  ].join("\n");
}

export interface GeneratedNarrativeInput {
  readonly projectTitle: string;
  readonly updatedAt: string;
  readonly git: ProjectIntelligenceGitSnapshot;
  readonly facts: ProjectIntelligenceProjectFacts;
  readonly sessions: ReadonlyArray<ProjectIntelligenceActiveSession>;
  readonly tasks: ReadonlyArray<ProjectIntelligenceTask>;
  readonly blockers: ReadonlyArray<ProjectIntelligenceBlocker>;
  readonly validation: ReadonlyArray<ProjectIntelligenceValidationCheck>;
  readonly decisions: ReadonlyArray<ProjectIntelligenceDecision>;
}

export function renderStartHere(input: GeneratedNarrativeInput): string {
  return [
    "# Project Intelligence: Start Here",
    "",
    `> Generated by T3 Code Project Intelligence at ${input.updatedAt}.`,
    "> Facts in this block come from project manifests, Git, and T3 Code session state at refresh time.",
    "",
    "## What to read first",
    "",
    "1. `.ai/PROJECT_STATE.md`: current confirmed state and constraints.",
    "2. `.ai/ARCHITECTURE.md`: module structure, boundaries, and invariants.",
    "3. `.ai/HANDOFF.md`: latest handoff snapshot and suggested next inspection.",
    "4. `.ai/ACTIVE_WORK.json`: in-flight T3 sessions and modified files.",
    "5. `.ai/TASKS.json`, `.ai/BLOCKERS.json`, and `.ai/VALIDATION.json`: structured work state.",
    "6. `.ai/DECISIONS.jsonl` and `.ai/CHANGELOG.jsonl`: reasons and observed history.",
    "",
    "## Project",
    "",
    `- Title: ${input.projectTitle}`,
    `- Package: ${input.facts.name ?? "not detected"}`,
    `- Goal: ${input.facts.description ?? "No project description was found in package.json."}`,
    `- Last refreshed: ${input.updatedAt}`,
    "",
    "## Detected stacks",
    "",
    renderStackList(input.facts.detectedStacks),
    "",
    "## Repository snapshot",
    "",
    renderGitSummary(input.git),
    "",
    "## Freshness rule",
    "",
    "Memory is advisory. Before editing, run `git status`, confirm the current branch and HEAD, and compare them with `.ai/MANIFEST.json` and `.ai/ACTIVE_WORK.json`. Refresh Project Intelligence when those facts differ.",
  ].join("\n");
}

export function renderProjectState(input: GeneratedNarrativeInput): string {
  return [
    "# Project State",
    "",
    `> Generated by T3 Code Project Intelligence at ${input.updatedAt}.`,
    "",
    "## Identity",
    "",
    `- Project: ${input.projectTitle}`,
    `- Package: ${input.facts.name ?? "not detected"}`,
    `- Description: ${input.facts.description ?? "Not found in package.json."}`,
    "",
    "## Confirmed repository facts",
    "",
    renderGitSummary(input.git),
    "",
    "### Detected stacks",
    "",
    renderStackList(input.facts.detectedStacks),
    "",
    "### Top-level directories",
    "",
    renderDirectoryList(input.facts.topLevelDirectories),
    "",
    "### Entry points and manifests",
    "",
    input.facts.entryPoints.length === 0
      ? "- No standard entry-point files detected at the workspace root."
      : input.facts.entryPoints.map((entry) => `- \`${entry}\``).join("\n"),
    "",
    "### Available scripts",
    "",
    renderScriptList(input.facts.scripts),
    "",
    "## In progress in T3 Code",
    "",
    renderSessions(input.sessions),
    "",
    "## Tasks",
    "",
    renderTasks(input.tasks),
    "",
    "## Blockers",
    "",
    renderBlockers(input.blockers),
    "",
    "## Validation",
    "",
    renderValidation(input.validation),
    "",
    "## Decisions to preserve unless reviewed",
    "",
    renderDecisions(input.decisions),
    "",
    "## Run and test",
    "",
    input.facts.scripts.length === 0
      ? "- No package scripts detected. Inspect the repository manifests before running commands."
      : "- Use the package scripts above; confirm them with the repository's existing tooling before running.",
    "",
    "## Repository state policy",
    "",
    "- Do not claim unverified checks passed.",
    "- Treat ACTIVE_WORK.json as advisory and detect external file changes before editing.",
    "- Update DECISIONS.jsonl for durable architectural choices and HANDOFF.md before stopping.",
  ].join("\n");
}

export function renderArchitecture(input: GeneratedNarrativeInput): string {
  return [
    "# Architecture Baseline",
    "",
    `> Generated by T3 Code Project Intelligence at ${input.updatedAt}.`,
    "> This baseline only states observable repository structure. Confirm module ownership in code before relying on it.",
    "",
    "## Observable structure",
    "",
    renderDirectoryList(input.facts.topLevelDirectories),
    "",
    "## Detected stacks",
    "",
    renderStackList(input.facts.detectedStacks),
    "",
    "## Entry points and manifests",
    "",
    input.facts.entryPoints.length === 0
      ? "- No standard entry-point files detected at the workspace root."
      : input.facts.entryPoints.map((entry) => `- \`${entry}\``).join("\n"),
    "",
    "## Key interfaces and constraints",
    "",
    "- Read the repository's existing architecture documentation and `AGENTS.md` for human-authored constraints.",
    "- Record durable interface boundaries and invariants in `.ai/DECISIONS.jsonl` with file references.",
    "",
    "## Recorded decisions",
    "",
    renderDecisions(input.decisions),
    "",
    "## Known validation state",
    "",
    renderValidation(input.validation),
  ].join("\n");
}

export function renderHandoff(input: GeneratedNarrativeInput): string {
  return [
    "# Handoff",
    "",
    `> Generated by T3 Code Project Intelligence at ${input.updatedAt}.`,
    "> This file contains deterministic repository and session facts. Add model-authored analysis outside the generated markers.",
    "",
    "## Confirmed snapshot",
    "",
    renderGitSummary(input.git),
    "",
    "## Changed files",
    "",
    renderChangedFiles(input.git),
    "",
    "## Active T3 sessions",
    "",
    renderSessions(input.sessions),
    "",
    "## Open work",
    "",
    renderTasks(input.tasks),
    "",
    "## Blockers",
    "",
    renderBlockers(input.blockers),
    "",
    "## Checks",
    "",
    renderValidation(input.validation),
    "",
    "## Recent decisions",
    "",
    renderDecisions(input.decisions),
    "",
    "## Suggested next inspection",
    "",
    input.blockers.length > 0
      ? "- Review `.ai/BLOCKERS.json` first; unresolved blockers may prevent safe work."
      : input.git.changedFileCount > 0
        ? "- Inspect the uncommitted files listed above and verify them against `git diff` before editing."
        : "- Confirm the current goal in `.ai/TASKS.json`; no blockers or uncommitted files are recorded.",
  ].join("\n");
}

export const EMPTY_TASKS_JSON = `${JSON.stringify({ schemaVersion: 1, tasks: [] }, null, 2)}\n`;
export const EMPTY_BLOCKERS_JSON = `${JSON.stringify({ schemaVersion: 1, blockers: [] }, null, 2)}\n`;
export const EMPTY_VALIDATION_JSON = `${JSON.stringify({ schemaVersion: 1, checks: [] }, null, 2)}\n`;

function escapeMarkdownSection(text: string): string {
  const fence = text.includes("```") ? "````" : "```";
  return `${fence}text\n${text.trimEnd()}\n${fence}`;
}

function truncatePackText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n… [truncated]`;
}

function tokenizeTaskText(task: string | undefined): string[] {
  if (task === undefined) return [];
  return [
    ...new Set(
      task
        .toLowerCase()
        .split(/[^\p{L}\p{N}_-]+/u)
        .filter((token) => token.length >= 3),
    ),
  ];
}

function matchesTask(tokens: ReadonlyArray<string>, text: string): boolean {
  if (tokens.length === 0) return false;
  const lower = text.toLowerCase();
  return tokens.some((token) => lower.includes(token));
}

function selectTaskRelevantDecisions(
  decisions: ReadonlyArray<ProjectIntelligenceDecision>,
  tokens: ReadonlyArray<string>,
): ReadonlyArray<ProjectIntelligenceDecision> {
  if (tokens.length === 0) return decisions.slice(-8);
  const matched = decisions.filter((decision) =>
    matchesTask(
      tokens,
      [
        decision.id,
        decision.decision,
        decision.context ?? "",
        decision.status ?? "",
        ...(decision.reasons ?? []),
        ...(decision.files ?? []),
        ...(decision.tasks ?? []),
      ].join(" "),
    ),
  );
  return (matched.length > 0 ? matched : decisions.slice(-8)).slice(-8);
}

const FILE_LIST_BY_MODE: Record<
  ProjectIntelligenceContextPackMode,
  ReadonlyArray<ProjectIntelligenceFileId>
> = {
  quick: ["startHere", "projectState", "handoff", "activeWork", "blockers"],
  task: [
    "startHere",
    "projectState",
    "handoff",
    "activeWork",
    "tasks",
    "decisions",
    "blockers",
    "validation",
    "changelog",
  ],
  architecture: ["startHere", "projectState", "architecture", "decisions", "validation", "handoff"],
  full: [
    "startHere",
    "projectState",
    "architecture",
    "decisions",
    "tasks",
    "activeWork",
    "changelog",
    "blockers",
    "validation",
    "handoff",
  ],
  emergency: [
    "projectState",
    "handoff",
    "activeWork",
    "blockers",
    "validation",
    "decisions",
    "changelog",
  ],
};

const MODE_INSTRUCTION: Record<ProjectIntelligenceContextPackMode, string> = {
  quick: "Orient quickly, then inspect the code before making any change.",
  task: "Use the supplied task and the relevant tasks and decisions to continue the work.",
  architecture: "Review architecture, module boundaries, and recorded decisions before editing.",
  full: "Treat this as a full context transfer. Verify any stale or conflicting facts against the workspace.",
  emergency:
    "Prioritize active blockers, failing validation, external changes, and safe recovery. Do not overwrite unexplained changes.",
};

function buildStartPrompt(input: {
  readonly workspaceRoot: string;
  readonly projectTitle: string;
  readonly mode: ProjectIntelligenceContextPackMode;
  readonly task?: string;
  readonly files: ReadonlyArray<string>;
}): string {
  const fileList = input.files.map((file) => `\`${file}\``).join(", ");
  const lines = [
    `Work in \`${input.workspaceRoot}\` on ${input.projectTitle}.`,
    `Read the Project Intelligence memory before editing: ${fileList}.`,
    `Starting point: \`.ai/START_HERE.md\`, then \`.ai/HANDOFF.md\` and \`.ai/ACTIVE_WORK.json\`.`,
    MODE_INSTRUCTION[input.mode],
    "Before modifying files, run `git status` and confirm the branch, HEAD, and uncommitted changes. Treat the memory as advisory if it differs from the workspace.",
    "Do not rely on hidden chat history from another agent. Record durable decisions in `.ai/DECISIONS.jsonl` and update `.ai/HANDOFF.md` when you stop.",
  ];
  if (input.task !== undefined && input.task.trim().length > 0) {
    lines.push(`Task: ${input.task.trim()}`);
  }
  return lines.join("\n");
}

export function buildContextPack(input: {
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly state: ProjectIntelligenceState;
  readonly memoryContents: ReadonlyMap<ProjectIntelligenceFileId, string | null>;
  readonly mode: ProjectIntelligenceContextPackMode;
  readonly task?: string;
  readonly generatedAt: string;
}): ProjectIntelligenceContextPackResult {
  const fileIds = FILE_LIST_BY_MODE[input.mode];
  const fileNames = fileIds.map((id) => {
    const file = PROJECT_INTELLIGENCE_MEMORY_FILES.find((entry) => entry.id === id);
    return file?.relativePath ?? `.ai/${id}`;
  });
  const task = input.task?.trim();
  const tokens = tokenizeTaskText(task);
  const startPrompt = buildStartPrompt({
    workspaceRoot: input.state.workspaceRoot,
    projectTitle: input.projectTitle,
    mode: input.mode,
    ...(task ? { task } : {}),
    files: fileNames,
  });
  const modeTitle: Record<ProjectIntelligenceContextPackMode, string> = {
    quick: "Quick",
    task: "Task-specific",
    architecture: "Architecture",
    full: "Full",
    emergency: "Emergency",
  };
  const sections: string[] = [
    `# Project Intelligence Context Pack: ${input.projectTitle}`,
    "",
    `- Mode: ${modeTitle[input.mode]}`,
    `- Generated: ${input.generatedAt}`,
    `- Workspace: \`${input.state.workspaceRoot}\``,
    `- Memory freshness: ${input.state.freshness}`,
  ];
  if (input.state.freshnessDetail.length > 0) {
    sections.push(
      "",
      "> Memory warning:",
      ...input.state.freshnessDetail.map((detail) => `> - ${detail}`),
    );
  }
  sections.push("", "## Start prompt", "", escapeMarkdownSection(startPrompt));

  const pushSummary = () => {
    sections.push(
      "",
      "## Repository snapshot",
      "",
      renderGitSummary(input.state.git),
      "",
      "## Project facts",
      "",
      renderStackList(input.state.projectFacts.detectedStacks),
      "",
      "## Active T3 sessions",
      "",
      renderSessions(input.state.liveSessions),
      "",
      "## Blockers",
      "",
      renderBlockers(input.state.blockers),
      "",
      "## Validation",
      "",
      renderValidation(input.state.validation),
    );
  };

  if (input.mode === "quick") {
    pushSummary();
    sections.push(
      "",
      "## Handoff",
      "",
      truncatePackText(
        input.memoryContents.get("handoff") ?? "HANDOFF.md has not been generated yet.",
        PACK_FILE_CONTENT_LIMIT,
      ),
      "",
      "## Recent decisions",
      "",
      renderDecisions(input.state.decisions),
    );
  } else if (input.mode === "task") {
    pushSummary();
    const relevantTasks =
      tokens.length === 0
        ? input.state.tasks.slice(0, 12)
        : input.state.tasks
            .filter((item) =>
              matchesTask(tokens, [item.id, item.title, item.owner ?? "", item.status].join(" ")),
            )
            .slice(0, 12);
    const relevantDecisions = selectTaskRelevantDecisions(input.state.decisions, tokens);
    sections.push(
      "",
      "## Task handoff",
      "",
      task !== undefined && task.length > 0
        ? task
        : "No task description was supplied. Use the active tasks and handoff below.",
      "",
      "## Matching tasks",
      "",
      relevantTasks.length === 0
        ? tokens.length === 0
          ? renderTasks(input.state.tasks)
          : "- No recorded task matched the supplied task text. Inspect TASKS.json for the full queue."
        : renderTasks(relevantTasks),
      "",
      "## Relevant decisions",
      "",
      renderDecisions(relevantDecisions),
      "",
      "## Changed files",
      "",
      renderChangedFiles(input.state.git),
    );
  } else if (input.mode === "architecture") {
    pushSummary();
    sections.push(
      "",
      "## Architecture memory",
      "",
      truncatePackText(
        input.memoryContents.get("architecture") ?? "ARCHITECTURE.md has not been generated yet.",
        PACK_FILE_CONTENT_LIMIT,
      ),
      "",
      "## Recorded decisions",
      "",
      renderDecisions(input.state.decisions),
    );
  } else if (input.mode === "full") {
    pushSummary();
    for (const id of fileIds) {
      const file = PROJECT_INTELLIGENCE_MEMORY_FILES.find((entry) => entry.id === id);
      if (file === undefined) continue;
      const content = input.memoryContents.get(id);
      sections.push(
        "",
        `## ${file.relativePath}`,
        "",
        content === null || content === undefined || content.trim() === ""
          ? "_File is missing or empty._"
          : escapeMarkdownSection(truncatePackText(content, PACK_FILE_CONTENT_LIMIT)),
      );
    }
  } else {
    const attentionSessions = input.state.liveSessions.filter((session) => session.needsAttention);
    const failingChecks = input.state.validation.filter(
      (check) => !["pass", "passed", "ok", "success", "green"].includes(check.status.toLowerCase()),
    );
    const openDecisions = input.state.decisions.filter((decision) =>
      ["proposed", "open", "blocked"].includes((decision.status ?? "open").toLowerCase()),
    );
    sections.push(
      "",
      "## Emergency signals",
      "",
      `- Memory freshness: ${input.state.freshness}`,
      ...input.state.freshnessDetail.map((detail) => `- ${detail}`),
      `- Sessions needing attention: ${attentionSessions.length}`,
      `- Blockers: ${input.state.blockers.length}`,
      `- Non-passing validation checks: ${failingChecks.length}`,
      "",
      "## Repository snapshot",
      "",
      renderGitSummary(input.state.git),
      "",
      "## Changed files",
      "",
      renderChangedFiles(input.state.git),
      "",
      "## Sessions needing attention",
      "",
      renderSessions(attentionSessions),
      "",
      "## Blockers",
      "",
      renderBlockers(input.state.blockers),
      "",
      "## Validation checks requiring review",
      "",
      renderValidation(failingChecks),
      "",
      "## Open decisions",
      "",
      renderDecisions(openDecisions.length > 0 ? openDecisions : input.state.decisions),
      "",
      "## Handoff memory",
      "",
      truncatePackText(
        input.memoryContents.get("handoff") ?? "HANDOFF.md has not been generated yet.",
        PACK_FILE_CONTENT_LIMIT,
      ),
    );
  }

  return {
    projectId: input.projectId,
    mode: input.mode,
    generatedAt: input.generatedAt,
    title: `Project Intelligence Context Pack: ${input.projectTitle} (${modeTitle[input.mode]})`,
    markdown: `${sections.join("\n").trimEnd()}\n`,
    startPrompt,
    fileNames,
  };
}

export function limitGitChangedFiles(
  files: ReadonlyArray<{
    readonly path: string;
    readonly insertions: number;
    readonly deletions: number;
  }>,
): ProjectIntelligenceGitSnapshot["changedFiles"] {
  return [...files]
    .sort((left, right) => {
      const churn = right.insertions + right.deletions - (left.insertions + left.deletions);
      return churn !== 0 ? churn : left.path.localeCompare(right.path);
    })
    .slice(0, CHANGED_FILES_IN_SNAPSHOT_LIMIT);
}
