import { expect, it } from "@effect/vitest";
import {
  type AuthMcpClientAccess,
  EnvironmentId,
  OrchestratorMcpEnvironmentTarget,
  ProjectId,
  ProviderInstanceId,
  type ProjectIntelligenceContextPackInput,
  type ProjectIntelligenceContextPackResult,
  type ProjectIntelligenceError,
  type ProjectIntelligenceInspectInput,
  ProjectIntelligenceProjectNotFoundError,
  ProjectIntelligenceReadError,
  type ProjectIntelligenceRefreshInput,
  type ProjectIntelligenceState,
  ProjectIntelligenceWriteError,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Tool } from "effect/ai";

import * as ProjectIntelligence from "../../../intelligence/ProjectIntelligence.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { liveThreadShell, threadsLayer } from "../../McpToolAccess.testkit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ProjectIntelligenceHandlers from "./handlers.ts";
import { ProjectIntelligenceToolkit, type ProjectIntelligenceSummary } from "./tools.ts";

const environmentId = EnvironmentId.make("environment-intelligence-test");
const threadId = ThreadId.make("thread-intelligence-test");
const projectId = ProjectId.make("project:intelligence-mcp");
const otherProjectId = ProjectId.make("project:other");
const now = "2026-12-21T12:00:00.000Z";

const intelligenceState: ProjectIntelligenceState = {
  projectId,
  workspaceRoot: "/workspaces/intelligence-demo",
  schemaVersion: 1,
  freshness: "stale",
  freshnessDetail: ["HEAD moved since the last refresh."],
  lastRefreshedAt: now,
  git: {
    available: true,
    branch: "main",
    headSha: "a".repeat(40),
    headSubject: "feat: demo",
    dirty: true,
    changedFileCount: 1,
    changedFiles: [{ path: "src/index.ts", insertions: 2, deletions: 1 }],
    insertions: 2,
    deletions: 1,
    fingerprint: "git-fingerprint",
    capturedAt: now,
  },
  files: [
    {
      id: "handoff",
      relativePath: ".ai/HANDOFF.md",
      exists: true,
      sizeBytes: 2048,
      sha256: "file-hash",
      updatedAt: now,
      content: "PRIVATE_FILE_CONTENT",
      truncated: false,
    },
  ],
  projectFacts: {
    name: "intelligence-demo",
    description: "Demo project",
    detectedStacks: ["TypeScript"],
    scripts: [{ name: "test", command: "vitest run" }],
    topLevelDirectories: ["src"],
    entryPoints: ["package.json"],
  },
  decisions: [{ id: "D-1", decision: "Use .ai memory." }],
  invalidDecisionLines: 2,
  tasks: [{ id: "T-1", title: "Do work", status: "open" }],
  blockers: [{ id: "B-1", title: "Waiting", status: "open" }],
  validation: [{ name: "test", status: "passed" }],
  liveSessions: [
    {
      threadId: "thread-1",
      title: "Session",
      status: "running",
      branch: "main",
      worktreePath: null,
      runningSubagents: 1,
      needsAttention: false,
      updatedAt: now,
    },
  ],
  activeWorkModifiedFiles: ["src/index.ts"],
};

const contextPackResult = (
  projectId: ProjectId,
  mode: ProjectIntelligenceContextPackResult["mode"],
): ProjectIntelligenceContextPackResult => ({
  projectId,
  mode,
  generatedAt: now,
  title: "Project Intelligence Context Pack: Demo",
  markdown: "# Project Intelligence Context",
  startPrompt: "Start here.",
  fileNames: [".ai/START_HERE.md"],
});

interface HarnessOptions {
  readonly thread?: boolean;
  readonly runtimeMode?: RuntimeMode;
  readonly clientAccess?: AuthMcpClientAccess;
  readonly linked?: boolean;
  readonly inspectError?: ProjectIntelligenceError;
  readonly contextPackError?: ProjectIntelligenceError;
  readonly refreshError?: ProjectIntelligenceError;
}

const makeHarness = (options: HarnessOptions = {}) => {
  const calls = {
    inspect: [] as Array<ProjectIntelligenceInspectInput>,
    contextPack: [] as Array<ProjectIntelligenceContextPackInput>,
    refresh: [] as Array<ProjectIntelligenceRefreshInput>,
  };
  const inThread = options.thread !== false;
  const shell = inThread
    ? {
        ...liveThreadShell(threadId, { runtimeMode: options.runtimeMode ?? "full-access" }),
        projectId,
      }
    : null;
  const scope: McpInvocationContext.McpInvocationScope = inThread
    ? {
        environmentId,
        requestNamespace: "provider-session-intelligence",
        thread: {
          threadId,
          providerSessionId: "provider-session-intelligence",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        issuedAt: 0,
        capabilities: new Set(["orchestration" as const]),
      }
    : {
        environmentId,
        requestNamespace: "client:session-intelligence",
        thread: undefined,
        client: {
          sessionId: "session-intelligence",
          label: "Claude Code",
          access: options.clientAccess ?? "full-access",
          ...(options.linked ? { linked: true } : {}),
        },
        issuedAt: 0,
        capabilities: new Set(["orchestration" as const]),
      };
  const layer = Layer.mergeAll(
    Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
    threadsLayer((id) => (shell !== null && id === shell.id ? shell : null)),
    Layer.succeed(
      ProjectIntelligence.ProjectIntelligence,
      ProjectIntelligence.ProjectIntelligence.of({
        inspect: (input) => {
          calls.inspect.push(input);
          return options.inspectError === undefined
            ? Effect.succeed({ ...intelligenceState, projectId: input.projectId })
            : Effect.fail(options.inspectError);
        },
        contextPack: (input) => {
          calls.contextPack.push(input);
          return options.contextPackError === undefined
            ? Effect.succeed(contextPackResult(input.projectId, input.mode))
            : Effect.fail(options.contextPackError);
        },
        refresh: (input) => {
          calls.refresh.push(input);
          return options.refreshError === undefined
            ? Effect.succeed({
                state: { ...intelligenceState, projectId: input.projectId },
                changedFiles: [".ai/HANDOFF.md"],
              })
            : Effect.fail(options.refreshError);
        },
      }),
    ),
  );
  return { calls, layer };
};

type HarnessLayer = Layer.Layer<
  | McpInvocationContext.McpInvocationContext
  | ThreadManagement.ThreadManagementService
  | ProjectIntelligence.ProjectIntelligence
>;

const toolkitFor = (layer: HarnessLayer) =>
  ProjectIntelligenceToolkit.pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(ProjectIntelligenceHandlers.layer).pipe(
        Layer.provide(layer),
      ),
    ),
  );

it("declares linked environment targets and read-only annotations", () => {
  for (const tool of Object.values(ProjectIntelligenceToolkit.tools)) {
    const fields = tool.parametersSchema.fields as Record<string, unknown>;
    expect(fields.environmentId, tool.name).toBe(OrchestratorMcpEnvironmentTarget);
  }
  expect(
    Context.get(
      ProjectIntelligenceToolkit.tools.t3_project_intelligence_inspect.annotations,
      Tool.Readonly,
    ),
  ).toBe(true);
  expect(
    Context.get(
      ProjectIntelligenceToolkit.tools.t3_project_intelligence_context_pack.annotations,
      Tool.Readonly,
    ),
  ).toBe(true);
  expect(
    Context.get(
      ProjectIntelligenceToolkit.tools.t3_project_intelligence_refresh.annotations,
      Tool.Destructive,
    ),
  ).toBe(true);
});

it.effect("inspect returns a compact summary for the calling thread's project", () =>
  Effect.gen(function* () {
    const harness = makeHarness({ thread: true, runtimeMode: "auto" });
    const toolkit = yield* toolkitFor(harness.layer);
    const events = yield* toolkit
      .handle("t3_project_intelligence_inspect", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(harness.layer));
    const result = events.at(-1)?.result as ProjectIntelligenceSummary;

    expect(harness.calls.inspect).toEqual([{ projectId }]);
    expect(result).toMatchObject({
      projectId,
      freshness: "stale",
      freshnessDetail: ["HEAD moved since the last refresh."],
      counts: {
        decisions: 1,
        invalidDecisionLines: 2,
        tasks: 1,
        blockers: 1,
        validation: 1,
        liveSessions: 1,
      },
      files: [
        {
          id: "handoff",
          relativePath: ".ai/HANDOFF.md",
          exists: true,
          sizeBytes: 2048,
          truncated: false,
        },
      ],
    });
    expect(result.files[0]).not.toHaveProperty("content");
    expect(JSON.stringify(result)).not.toContain("PRIVATE_FILE_CONTENT");
  }),
);

it.effect("inspect requires a project outside a thread and maps intelligence failures", () =>
  Effect.gen(function* () {
    const outside = makeHarness({ thread: false, clientAccess: "read-only" });
    const outsideToolkit = yield* toolkitFor(outside.layer);
    const missing = yield* outsideToolkit
      .handle("t3_project_intelligence_inspect", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(outside.layer));
    expect(missing.at(-1)?.result).toMatchObject({ code: "target_required" });
    expect(outside.calls.inspect).toHaveLength(0);

    const found = yield* outsideToolkit
      .handle("t3_project_intelligence_inspect", { projectId: otherProjectId })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(outside.layer));
    expect(found.at(-1)?.result).toMatchObject({ projectId: otherProjectId });
    expect(outside.calls.inspect).toEqual([{ projectId: otherProjectId }]);

    const notFound = makeHarness({
      thread: true,
      inspectError: new ProjectIntelligenceProjectNotFoundError({ projectId }),
    });
    const notFoundResult = yield* (yield* toolkitFor(notFound.layer))
      .handle("t3_project_intelligence_inspect", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(notFound.layer));
    expect(notFoundResult.at(-1)?.result).toMatchObject({
      code: "invalid_request",
      message: "The project was not found.",
    });

    const readError = new ProjectIntelligenceReadError({
      operation: "read memory file",
      projectId,
      path: ".ai/HANDOFF.md",
    });
    const failedRead = makeHarness({ thread: true, inspectError: readError });
    const failedReadResult = yield* (yield* toolkitFor(failedRead.layer))
      .handle("t3_project_intelligence_inspect", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(failedRead.layer));
    expect(failedReadResult.at(-1)?.result).toMatchObject({
      code: "orchestration_error",
      message: readError.message,
    });
  }),
);

it.effect("context pack defaults to quick mode and forwards task and mode", () =>
  Effect.gen(function* () {
    const harness = makeHarness({ thread: true });
    const toolkit = yield* toolkitFor(harness.layer);

    const quick = yield* toolkit
      .handle("t3_project_intelligence_context_pack", { task: "Fix parser" })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(harness.layer));
    expect(harness.calls.contextPack[0]).toEqual({
      projectId,
      mode: "quick",
      task: "Fix parser",
    });
    expect(quick.at(-1)?.result).toMatchObject({
      projectId,
      mode: "quick",
      markdown: "# Project Intelligence Context",
    });

    const architecture = yield* toolkit
      .handle("t3_project_intelligence_context_pack", {
        projectId: otherProjectId,
        mode: "architecture",
      })
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(harness.layer));
    expect(harness.calls.contextPack[1]).toEqual({
      projectId: otherProjectId,
      mode: "architecture",
    });
    expect(architecture.at(-1)?.result).toMatchObject({
      projectId: otherProjectId,
      mode: "architecture",
    });
  }),
);

it.effect("refresh requires full access and returns a compact refreshed summary", () =>
  Effect.gen(function* () {
    for (const options of [
      { thread: false, clientAccess: "read-only" as const },
      { thread: false, clientAccess: "auto" as const, linked: true },
      { thread: true, runtimeMode: "auto" as const },
    ]) {
      const refused = makeHarness(options);
      const result = yield* (yield* toolkitFor(refused.layer))
        .handle("t3_project_intelligence_refresh", {})
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(refused.layer));
      expect(result.at(-1)?.result).toMatchObject({ code: "capability_denied" });
      expect(refused.calls.refresh).toHaveLength(0);
    }

    const allowed = makeHarness({ thread: true, runtimeMode: "full-access" });
    const refreshed = yield* (yield* toolkitFor(allowed.layer))
      .handle("t3_project_intelligence_refresh", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(allowed.layer));
    const result = refreshed.at(-1)?.result as {
      readonly changedFiles: ReadonlyArray<string>;
      readonly state: ProjectIntelligenceSummary;
    };
    expect(allowed.calls.refresh).toEqual([{ projectId }]);
    expect(result.changedFiles).toEqual([".ai/HANDOFF.md"]);
    expect(result.state).toMatchObject({
      projectId,
      counts: { decisions: 1, blockers: 1, liveSessions: 1 },
    });
    expect(result.state.files[0]).not.toHaveProperty("content");
    expect(JSON.stringify(result)).not.toContain("PRIVATE_FILE_CONTENT");
  }),
);

it.effect("refresh maps write failures to orchestration errors", () =>
  Effect.gen(function* () {
    const writeError = new ProjectIntelligenceWriteError({
      operation: "write memory file",
      projectId,
      path: ".ai/HANDOFF.md",
    });
    const harness = makeHarness({ thread: true, refreshError: writeError });
    const result = yield* (yield* toolkitFor(harness.layer))
      .handle("t3_project_intelligence_refresh", {})
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(harness.layer));
    expect(result.at(-1)?.result).toMatchObject({
      code: "orchestration_error",
      message: writeError.message,
    });
  }),
);
