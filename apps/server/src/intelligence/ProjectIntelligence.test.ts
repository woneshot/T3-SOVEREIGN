import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  ProjectId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ProjectIntelligence from "./ProjectIntelligence.ts";

const projectId = ProjectId.make("project:project-intelligence-test");

const liveSessionShell = (overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
  ({
    id: ThreadId.make("thread-live-session"),
    title: "Fix search indexing",
    status: "running",
    branch: "main",
    worktreePath: null,
    runningSubagentCount: 2,
    pendingRuntimeRequest: null,
    updatedAt: DateTime.makeUnsafe("2026-12-16T10:00:00.000Z"),
    deletedAt: null,
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

const testLayer = (sessions: ReadonlyArray<OrchestrationV2ThreadShell> = []) => {
  const snapshot: OrchestrationV2ThreadShellSnapshot = {
    schemaVersion: ProjectionStore.ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
    snapshotSequence: 0,
    threads: [...sessions],
    archivedThreads: [],
  };
  const projectStoreLayer = ProjectStore.layer.pipe(
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
  const projectionStoreLayer = Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    getShellSnapshot: () => Effect.succeed(snapshot),
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);
  const gitLayer = GitVcsDriver.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-intelligence-" })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const intelligenceLayer = ProjectIntelligence.layer.pipe(
    Layer.provide(Layer.mergeAll(projectStoreLayer, projectionStoreLayer, gitLayer)),
  );
  return Layer.mergeAll(intelligenceLayer, gitLayer, projectStoreLayer);
};

const seedProject = Effect.fnUntraced(function* (workspaceRoot: string) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const at = "2026-01-01T00:00:00.000Z";
  yield* projects.apply({
    sequence: 1,
    eventId: EventId.make("event-intelligence-project-created"),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "Intelligence Demo",
      workspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
});

const gitRun = Effect.fnUntraced(function* (workspaceRoot: string, args: ReadonlyArray<string>) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  return yield* git.execute({
    operation: "project-intelligence-test",
    cwd: workspaceRoot,
    args,
  });
});

const initializeRepository = Effect.fnUntraced(function* (workspaceRoot: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "package.json"),
    `${JSON.stringify(
      {
        name: "intelligence-demo",
        scripts: { test: "vitest run", build: "vite build" },
        dependencies: { react: "^19.0.0" },
        devDependencies: { typescript: "^5.9.0", vite: "^7.0.0" },
      },
      null,
      2,
    )}\n`,
  );
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "AGENTS.md"),
    "# Project rules\n\nKeep this existing instruction.\n",
  );
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "README.md"),
    "# Atlas Demo\n\nA small project used to verify Project Intelligence without touching the T3 Code checkout.\n",
  );
  yield* fileSystem.makeDirectory(path.join(workspaceRoot, "src"), { recursive: true });
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "src", "index.ts"),
    "export const answer = 42;\n",
  );
  yield* gitRun(workspaceRoot, ["init", "-b", "main"]).pipe(Effect.orDie);
  yield* gitRun(workspaceRoot, ["add", "."]).pipe(Effect.orDie);
  yield* gitRun(workspaceRoot, [
    "-c",
    "user.name=Test User",
    "-c",
    "user.email=test@example.test",
    "commit",
    "-m",
    "Initial project",
  ]).pipe(Effect.orDie);
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "src", "index.ts"),
    "export const answer = 43;\n",
  );
});

it.layer(NodeServices.layer)("ProjectIntelligence", (it) => {
  it.effect("initializes memory, preserves AGENTS.md, and records live T3 sessions", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3code-intelligence-init-" }),
      );
      const session = liveSessionShell();

      const program = Effect.gen(function* () {
        yield* seedProject(workspaceRoot);
        yield* initializeRepository(workspaceRoot);
        const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
        const refreshed = yield* intelligence.refresh({ projectId });
        assert.equal(refreshed.state.freshness, "fresh");
        assert.isTrue(refreshed.state.git.available);
        assert.equal(refreshed.state.git.branch, "main");
        assert.isTrue(refreshed.state.git.dirty);
        const changedPaths = refreshed.state.git.changedFiles.map((file) => file.path);
        assert.include(changedPaths, "src/index.ts");
        assert.include(changedPaths, "AGENTS.md");
        assert.isFalse(changedPaths.some((changedPath) => changedPath.startsWith(".ai")));
        assert.include(refreshed.state.projectFacts.detectedStacks, "TypeScript");
        assert.include(refreshed.state.projectFacts.detectedStacks, "React");
        assert.deepEqual(refreshed.state.liveSessions, [
          {
            threadId: "thread-live-session",
            title: "Fix search indexing",
            status: "running",
            branch: "main",
            worktreePath: null,
            runningSubagents: 2,
            needsAttention: false,
            updatedAt: "2026-12-16T10:00:00.000Z",
          },
        ]);
        assert.include(refreshed.changedFiles, ".ai/START_HERE.md");
        assert.include(refreshed.changedFiles, ".ai/ACTIVE_WORK.json");
        assert.include(refreshed.changedFiles, ".ai/MANIFEST.json");
        assert.include(refreshed.changedFiles, "AGENTS.md");

        const startHere = yield* fileSystem.readFileString(
          path.join(workspaceRoot, ".ai", "START_HERE.md"),
        );
        assert.include(startHere, "Branch: `main`");
        assert.include(startHere, "intelligence-demo");
        assert.include(
          startHere,
          "A small project used to verify Project Intelligence without touching the T3 Code checkout.",
        );

        const activeWork = yield* fileSystem.readFileString(
          path.join(workspaceRoot, ".ai", "ACTIVE_WORK.json"),
        );
        assert.include(activeWork, "Fix search indexing");
        assert.include(activeWork, "src/index.ts");

        const agents = yield* fileSystem.readFileString(path.join(workspaceRoot, "AGENTS.md"));
        assert.include(agents, "# Project rules");
        assert.include(agents, "Keep this existing instruction.");
        assert.include(agents, "## Project Intelligence");

        const inspected = yield* intelligence.inspect({ projectId });
        assert.equal(inspected.freshness, "fresh");
        const manifestFile = inspected.files.find((file) => file.id === "manifest");
        assert.isTrue(manifestFile?.exists);
        const handoffFile = inspected.files.find((file) => file.id === "handoff");
        assert.include(handoffFile?.content ?? "", "Fix search indexing");
        const head = yield* gitRun(workspaceRoot, ["rev-parse", "HEAD"]).pipe(Effect.orDie);
        assert.isTrue(inspected.git.headSha === head.stdout.trim());
        assert.equal(session.id, "thread-live-session");
      });

      yield* program.pipe(Effect.provide(testLayer([session])));
    }),
  );

  it.effect("detects external changes, preserves manual notes, and records Git history", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3code-intelligence-external-" }),
      );
      const program = Effect.gen(function* () {
        yield* seedProject(workspaceRoot);
        yield* initializeRepository(workspaceRoot);
        const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
        yield* intelligence.refresh({ projectId });
        const firstManifest = JSON.parse(
          yield* fileSystem.readFileString(path.join(workspaceRoot, ".ai", "MANIFEST.json")),
        ) as { git: { headSha: string } };

        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "START_HERE.md"),
          `${yield* fileSystem.readFileString(path.join(workspaceRoot, ".ai", "START_HERE.md"))}\nManual note kept outside the generated block.\n`,
        );
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, "src", "external.ts"),
          "export const external = true;\n",
        );
        const changed = yield* intelligence.inspect({ projectId });
        assert.equal(changed.freshness, "external-changes");
        assert.isTrue(changed.freshnessDetail.some((detail) => detail.includes("START_HERE.md")));
        assert.isTrue(changed.freshnessDetail.some((detail) => detail.includes("working-tree")));

        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "DECISIONS.jsonl"),
          `${JSON.stringify({
            id: "D-001",
            timestamp: "2026-12-16T10:00:00.000Z",
            source: "test",
            context: "Search indexing",
            decision: "Keep index writes serialized per project.",
            reasons: ["Prevents duplicate work"],
            alternatives: ["Unbounded concurrency"],
            consequences: ["Higher write latency"],
            tasks: ["T-001"],
            files: ["src/search.ts"],
            commits: [],
            status: "accepted",
          })}\n`,
        );
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "TASKS.json"),
          `${JSON.stringify(
            {
              schemaVersion: 1,
              tasks: [
                {
                  id: "T-001",
                  title: "Fix search index writes",
                  status: "in_progress",
                  owner: "deepseek",
                },
              ],
            },
            null,
            2,
          )}\n`,
        );
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "BLOCKERS.json"),
          `${JSON.stringify(
            {
              schemaVersion: 1,
              blockers: [{ id: "B-001", title: "Index lock contention", status: "open" }],
            },
            null,
            2,
          )}\n`,
        );
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "VALIDATION.json"),
          `${JSON.stringify(
            {
              schemaVersion: 1,
              checks: [{ name: "unit", status: "failed", command: "vitest run" }],
            },
            null,
            2,
          )}\n`,
        );

        const refreshed = yield* intelligence.refresh({ projectId });
        assert.equal(refreshed.state.freshness, "fresh");
        assert.equal(refreshed.state.decisions.length, 1);
        assert.equal(refreshed.state.decisions[0]?.id, "D-001");
        assert.equal(refreshed.state.tasks[0]?.title, "Fix search index writes");
        assert.equal(refreshed.state.blockers[0]?.id, "B-001");
        assert.equal(refreshed.state.validation[0]?.status, "failed");
        const preserved = yield* fileSystem.readFileString(
          path.join(workspaceRoot, ".ai", "START_HERE.md"),
        );
        assert.include(preserved, "Manual note kept outside the generated block.");

        yield* gitRun(workspaceRoot, ["add", "src/index.ts", "src/external.ts"]).pipe(Effect.orDie);
        yield* gitRun(workspaceRoot, [
          "-c",
          "user.name=Test User",
          "-c",
          "user.email=test@example.test",
          "commit",
          "-m",
          "Update search index",
        ]).pipe(Effect.orDie);
        yield* intelligence.refresh({ projectId });
        const changelog = yield* fileSystem.readFileString(
          path.join(workspaceRoot, ".ai", "CHANGELOG.jsonl"),
        );
        const entries = changelog
          .trim()
          .split(/\r?\n/)
          .map(
            (line) => JSON.parse(line) as { baseCommit: string | null; headCommit: string | null },
          );
        assert.isTrue(entries.length >= 2);
        assert.equal(entries[0]?.baseCommit, null);
        assert.equal(entries[0]?.headCommit, firstManifest.git.headSha);
        assert.notEqual(entries[1]?.headCommit, firstManifest.git.headSha);
        assert.equal(entries[1]?.baseCommit, firstManifest.git.headSha);
      });

      yield* program.pipe(Effect.provide(testLayer()));
    }),
  );

  it.effect("builds task, emergency, and full context packs from file memory", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3code-intelligence-pack-" }),
      );
      const session = liveSessionShell({ pendingRuntimeRequest: {} as never });

      const program = Effect.gen(function* () {
        yield* seedProject(workspaceRoot);
        yield* initializeRepository(workspaceRoot);
        const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
        yield* intelligence.refresh({ projectId });
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "BLOCKERS.json"),
          `${JSON.stringify(
            {
              schemaVersion: 1,
              blockers: [{ id: "B-007", title: "Waiting on search index lock", status: "open" }],
            },
            null,
            2,
          )}\n`,
        );
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".ai", "VALIDATION.json"),
          `${JSON.stringify(
            {
              schemaVersion: 1,
              checks: [{ name: "integration", status: "failed", command: "vitest run" }],
            },
            null,
            2,
          )}\n`,
        );

        const taskPack = yield* intelligence.contextPack({
          projectId,
          mode: "task",
          task: "Fix the search index writer",
        });
        assert.include(taskPack.startPrompt, workspaceRoot);
        assert.include(taskPack.startPrompt, ".ai/TASKS.json");
        assert.include(taskPack.startPrompt, "Fix the search index writer");
        assert.include(taskPack.markdown, "## Task handoff");
        assert.include(taskPack.markdown, "Fix the search index writer");
        assert.deepEqual(taskPack.fileNames.slice(0, 3), [
          ".ai/START_HERE.md",
          ".ai/PROJECT_STATE.md",
          ".ai/HANDOFF.md",
        ]);

        const emergencyPack = yield* intelligence.contextPack({
          projectId,
          mode: "emergency",
        });
        assert.include(emergencyPack.markdown, "Waiting on search index lock");
        assert.include(emergencyPack.markdown, "Non-passing validation checks: 1");
        assert.include(emergencyPack.markdown, "Sessions needing attention");

        const fullPack = yield* intelligence.contextPack({ projectId, mode: "full" });
        assert.include(fullPack.markdown, "## .ai/ARCHITECTURE.md");
        assert.include(fullPack.markdown, "## .ai/HANDOFF.md");
        assert.isTrue(fullPack.fileNames.includes(".ai/MANIFEST.json") === false);
      });

      yield* program.pipe(Effect.provide(testLayer([session])));
    }),
  );

  it.effect("recovers from a corrupt manifest by archiving it before rebuilding", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceRoot = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3code-intelligence-corrupt-" }),
      );
      const program = Effect.gen(function* () {
        yield* seedProject(workspaceRoot);
        yield* initializeRepository(workspaceRoot);
        const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
        yield* intelligence.refresh({ projectId });
        const manifestPath = path.join(workspaceRoot, ".ai", "MANIFEST.json");
        yield* fileSystem.writeFileString(manifestPath, "{ invalid json");
        const corrupt = yield* intelligence.inspect({ projectId });
        assert.equal(corrupt.freshness, "corrupt");

        const recovered = yield* intelligence.refresh({ projectId });
        assert.equal(recovered.state.freshness, "fresh");
        assert.isTrue(
          recovered.changedFiles.some((file) => file.startsWith(".ai/archive/corrupt-manifest-")),
        );
        const archiveNames = yield* fileSystem.readDirectory(
          path.join(workspaceRoot, ".ai", "archive"),
        );
        assert.isTrue(archiveNames.length >= 1);
        const manifest = JSON.parse(yield* fileSystem.readFileString(manifestPath)) as {
          schemaVersion: number;
        };
        assert.equal(manifest.schemaVersion, 1);
      });

      yield* program.pipe(Effect.provide(testLayer()));
    }),
  );

  it.effect("returns a typed not-found error for an unknown project", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
        return yield* intelligence.inspect({ projectId });
      }).pipe(Effect.flip);
      const error = yield* program.pipe(Effect.provide(testLayer()));
      assert.equal(error._tag, "ProjectIntelligenceProjectNotFoundError");
    }),
  );
});
