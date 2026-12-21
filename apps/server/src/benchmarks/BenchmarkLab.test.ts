import { describe, expect, it } from "@effect/vitest";
import {
  BenchmarkSuiteId,
  ExecutionProfileId,
  BenchmarkTaskId,
  BenchmarkVariantId,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type BenchmarkTask,
  type ServerProvider,
  type TeamPreset,
  TeamPresetId,
  TeamPresetMemberId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as UsageService from "../usage/UsageService.ts";
import * as BenchmarkLab from "./BenchmarkLab.ts";

const projectId = ProjectId.make("project-benchmark-test");
const workspaceRoot = "C:\\work\\benchmark-project";
const deepseekId = ProviderInstanceId.make("deepseek");
const deepseekDriver = ProviderDriverKind.make("acpRegistry");
const at = (value: string) => DateTime.makeUnsafe(value);

const task: BenchmarkTask = {
  id: BenchmarkTaskId.make("fix-defect"),
  title: "Fix the defect",
  prompt: "Fix the failing test.",
  verification: { type: "manual", instructions: "Inspect the committed result." },
};

const deepseekProvider: ServerProvider = {
  instanceId: deepseekId,
  driver: deepseekDriver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-21T10:00:00.000Z",
  models: [
    {
      slug: "deepseek-v4.1",
      name: "DeepSeek V4.1",
      isCustom: false,
      capabilities: null,
    },
  ],
  slashCommands: [],
  skills: [],
};

const testLayer = (
  options: {
    readonly teamPresets?: ReadonlyArray<TeamPreset>;
    readonly beforeThreadCompletes?: (
      input: ThreadManagementService.ThreadManagementWaitInput,
    ) => Effect.Effect<void>;
  } = {},
) => {
  const project = {
    id: projectId,
    title: "Benchmark Project",
    workspaceRoot,
  };
  const persistence = Layer.fresh(SqlitePersistence.layerMemory);
  const settings = ServerSettings.layerTest({
    providerInstances: {
      [deepseekId]: {
        driver: deepseekDriver,
        enabled: true,
      },
    },
    ...(options.teamPresets === undefined ? {} : { teamPresets: options.teamPresets }),
  });
  const projects = Layer.succeed(ProjectService.ProjectService, {
    getById: () => Effect.succeedSome(project),
    workspaceScanDirectory: () => Effect.succeed(workspaceRoot),
  } as unknown as ProjectService.ProjectService["Service"]);
  const providers = Layer.succeed(ProviderRegistry.ProviderRegistry, {
    getProviders: Effect.succeed([deepseekProvider]),
    refreshWorkspaceSnapshot: () => Effect.succeed([deepseekProvider]),
  } as unknown as ProviderRegistry.ProviderRegistry["Service"]);
  const adapters = Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
    list: () => Effect.succeed([deepseekId]),
    get: () => Effect.die("unused"),
  } as unknown as ProviderAdapterRegistry.ProviderAdapterRegistryV2["Service"]);
  const git = Layer.succeed(GitVcsDriver.GitVcsDriver, {
    resolveCommit: () => Effect.succeed({ commitSha: "base-commit-sha" }),
  } as unknown as GitVcsDriver.GitVcsDriver["Service"]);
  let waitedForThread = false;
  const preparedShell = {
    id: ThreadId.make("thread-prepared"),
    projectId,
    title: "Prepared benchmark",
    worktreePath: "/worktrees/benchmark",
  } as unknown as OrchestrationV2ThreadShell;
  const threadLaunch = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: (input: ThreadLaunchService.ThreadLaunchInput) =>
      Effect.sync(() => {
        const threadId = input.threadId ?? ThreadId.make("thread-fallback");
        const runId = RunId.make(`run:${threadId}`);
        return {
          threadId,
          resumed: false,
          projection: {
            thread: {
              id: threadId,
              worktreePath: null,
            },
            runs: [
              {
                id: runId,
                ordinal: 1,
                status: "queued",
                userMessageId: input.initialMessage?.messageId,
              },
            ],
          },
        } as unknown as ThreadLaunchService.ThreadLaunchResult;
      }),
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);
  const threadManagement = Layer.succeed(ThreadManagementService.ThreadManagementService, {
    waitForThread: (input: ThreadManagementService.ThreadManagementWaitInput) =>
      Effect.gen(function* () {
        if (options.beforeThreadCompletes !== undefined) {
          yield* options.beforeThreadCompletes(input);
        }
        waitedForThread = true;
        return {
          threadId: input.threadId,
          timedOut: false,
          run: {
            id: input.runId ?? RunId.make(`run:${input.threadId}`),
            status: "completed",
          },
        } as unknown as ThreadManagementService.ThreadManagementWaitResult;
      }),
    getThreadShell: () => Effect.succeed(waitedForThread ? preparedShell : null),
    getThreadRecords: (threadId: ThreadId) =>
      Effect.succeed({
        thread: { id: threadId },
        runs: [
          {
            ordinal: 1,
            requestedAt: at("2026-12-21T10:00:00.000Z"),
            startedAt: at("2026-12-21T10:00:01.000Z"),
          },
        ],
        providerTurns: [
          {
            model: "deepseek-v4.1",
            turnTokenUsage: {
              usageScope: "main_agent",
              hasSubagents: false,
              usageStatus: "complete",
              inputTokens: 100,
              cachedInputTokens: 20,
              outputTokens: 50,
              models: ["deepseek-v4.1"],
            },
          },
        ],
        turnItems: [],
      } as never),
    interruptThread: () =>
      Effect.succeed({
        type: "no_active_run",
      } as unknown as ThreadManagementService.ThreadManagementInterruptResult),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"]);
  const processRunner = Layer.succeed(ProcessRunner.ProcessRunner, {
    run: (input: ProcessRunner.ProcessRunInput) =>
      Effect.succeed({
        stdout: input.cwd ?? "",
        stderr: "",
        code: 0,
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      }),
  } as unknown as ProcessRunner.ProcessRunner["Service"]);
  const usage = Layer.succeed(UsageService.UsageService, {
    refreshRates: Effect.succeed({
      status: "cached",
      source: "test",
      fetchedAt: null,
      knownModels: 1,
    }),
    priceModelUsage: () => Effect.succeed({ costUsd: 0.5, costSource: "modelPriced" }),
  } as unknown as UsageService.UsageService["Service"]);

  return BenchmarkLab.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        persistence,
        settings,
        projects,
        providers,
        adapters,
        git,
        threadLaunch,
        threadManagement,
        processRunner,
        usage,
      ),
    ),
  );
};

const waitForTerminalRun = (lab: BenchmarkLab.BenchmarkLab["Service"], suiteId: BenchmarkSuiteId) =>
  lab.subscribe({ projectId, suiteId }).pipe(
    Stream.filter((snapshot) => {
      const status = snapshot.selectedRun?.run.status;
      return (
        status === "completed" ||
        status === "failed" ||
        status === "cancelled" ||
        status === "interrupted"
      );
    }),
    Stream.take(1),
    Stream.runCollect,
    Effect.timeoutOption(Duration.seconds(5)),
  );

describe("BenchmarkLab", () => {
  it.live("stores suites and completes a benchmark run with usage and cost", () =>
    Effect.gen(function* () {
      const lab = yield* BenchmarkLab.BenchmarkLab;
      const suiteId = BenchmarkSuiteId.make("core-benchmark");
      const variant = {
        id: BenchmarkVariantId.make("standard"),
        label: "Standard",
        target: {
          kind: "executionProfile" as const,
          executionProfileId: ExecutionProfileId.make("standard"),
        },
      };
      const saved = yield* lab.upsertSuite({
        suiteId,
        projectId,
        title: "Core benchmark",
        description: "A reproducible local benchmark",
        baseRef: "main",
        tasks: [task],
        variants: [variant],
      });
      expect(saved.createdAt).toBeTruthy();
      const updated = yield* lab.upsertSuite({
        suiteId,
        projectId,
        title: "Core benchmark v2",
        description: "Updated",
        baseRef: "main",
        tasks: [task],
        variants: [
          {
            id: BenchmarkVariantId.make("standard"),
            label: "Standard",
            target: {
              kind: "executionProfile",
              executionProfileId: ExecutionProfileId.make("standard"),
            },
          },
        ],
      });
      expect(updated.createdAt).toBe(saved.createdAt);

      const started = yield* lab.startRun({ suiteId, repeats: 1 });
      const terminal = yield* waitForTerminalRun(lab, suiteId);
      expect(Option.isSome(terminal)).toBe(true);
      if (Option.isNone(terminal)) return;
      const snapshots = Array.from(terminal.value);
      expect(snapshots).toHaveLength(1);
      const detail = snapshots[0]!.selectedRun;
      expect(detail).not.toBeNull();
      if (detail === null) return;
      expect(detail.run.id).toBe(started.run.id);
      expect(detail.run.status).toBe("completed");
      expect(detail.run.baseCommit).toBe("base-commit-sha");
      expect(detail.attempts).toHaveLength(1);
      const attempt = detail.attempts[0]!;
      expect(attempt.status).toBe("completed");
      expect(attempt.threads).toHaveLength(1);
      expect(attempt.threads[0]).toMatchObject({
        status: "completed",
        usageStatus: "complete",
        inputTokens: 100,
        cachedInputTokens: 20,
        outputTokens: 50,
        costUsd: 0.5,
        costSource: "modelPriced",
        worktreePath: "/worktrees/benchmark",
        verificationStatus: "pending",
      });
      expect(attempt.costUsd).toBe(0.5);

      const verdict = yield* lab.updateAttempt({
        runId: detail.run.id,
        attemptId: attempt.id,
        verdict: "passed",
        note: "Verified by reviewer",
      });
      expect(verdict.attempts[0]).toMatchObject({
        verdict: "passed",
        verificationStatus: "passed",
        note: "Verified by reviewer",
      });

      yield* lab.deleteRun({ runId: detail.run.id });
      yield* lab.deleteSuite({ suiteId });
      const afterDelete = yield* lab.subscribe({ projectId, suiteId }).pipe(Stream.runHead);
      expect(Option.isSome(afterDelete)).toBe(true);
      if (Option.isSome(afterDelete)) {
        expect(afterDelete.value.suites).toEqual([]);
        expect(afterDelete.value.selectedSuite).toBeNull();
      }
    }).pipe(Effect.scoped, Effect.provide(testLayer())),
  );

  it.live("runs command verification in the worktree prepared after launch", () =>
    Effect.gen(function* () {
      const lab = yield* BenchmarkLab.BenchmarkLab;
      const suiteId = BenchmarkSuiteId.make("command-benchmark");
      const commandTask: BenchmarkTask = {
        ...task,
        id: BenchmarkTaskId.make("command-task"),
        verification: { type: "command", command: "verify" },
      };
      yield* lab.upsertSuite({
        suiteId,
        projectId,
        title: "Command verification",
        description: "Verification needs the async worktree path",
        baseRef: "main",
        tasks: [commandTask],
        variants: [
          {
            id: BenchmarkVariantId.make("standard"),
            label: "Standard",
            target: {
              kind: "executionProfile",
              executionProfileId: ExecutionProfileId.make("standard"),
            },
          },
        ],
      });

      yield* lab.startRun({ suiteId, repeats: 1 });
      const terminal = yield* waitForTerminalRun(lab, suiteId);
      expect(Option.isSome(terminal)).toBe(true);
      if (Option.isNone(terminal)) return;
      const detail = Array.from(terminal.value)[0]!.selectedRun;
      expect(detail).not.toBeNull();
      if (detail === null) return;
      const attempt = detail.attempts[0]!;
      expect(attempt.status).toBe("completed");
      expect(attempt.threads[0]).toMatchObject({
        worktreePath: "/worktrees/benchmark",
        verificationStatus: "passed",
        verificationExitCode: 0,
        verificationOutput: "/worktrees/benchmark",
      });
    }).pipe(Effect.scoped, Effect.provide(testLayer())),
  );

  it.live("publishes completed team members before the attempt finishes", () =>
    Effect.gen(function* () {
      const secondStarted = yield* Deferred.make<void>();
      const releaseSecond = yield* Deferred.make<void>();
      const teamPreset: TeamPreset = {
        id: TeamPresetId.make("progress-pair"),
        name: "Progress Pair",
        description: "",
        members: [
          {
            id: TeamPresetMemberId.make("first"),
            name: "First",
            profileId: ExecutionProfileId.make("standard"),
            instructions: "",
          },
          {
            id: TeamPresetMemberId.make("second"),
            name: "Second",
            profileId: ExecutionProfileId.make("standard"),
            instructions: "",
          },
        ],
      };
      const layer = testLayer({
        teamPresets: [teamPreset],
        beforeThreadCompletes: (input) =>
          String(input.threadId).endsWith(":1")
            ? Deferred.succeed(secondStarted, undefined).pipe(
                Effect.andThen(Deferred.await(releaseSecond)),
              )
            : Effect.void,
      });

      return yield* Effect.gen(function* () {
        const lab = yield* BenchmarkLab.BenchmarkLab;
        const suiteId = BenchmarkSuiteId.make("team-progress");
        yield* lab.upsertSuite({
          suiteId,
          projectId,
          title: "Team progress",
          description: "Publishes each teammate as it finishes",
          baseRef: "main",
          tasks: [task],
          variants: [
            {
              id: BenchmarkVariantId.make("pair"),
              label: "Pair",
              target: { kind: "teamPreset", teamPresetId: teamPreset.id },
            },
          ],
        });

        const started = yield* lab.startRun({ suiteId, repeats: 1 });
        yield* Deferred.await(secondStarted);
        const progress = yield* lab.subscribe({ projectId, suiteId, runId: started.run.id }).pipe(
          Stream.filter((snapshot) => {
            const attempt = snapshot.selectedRun?.attempts[0];
            return attempt?.status === "running" && attempt.threads[0]?.status === "completed";
          }),
          Stream.take(1),
          Stream.runCollect,
          Effect.timeoutOption(Duration.seconds(5)),
        );

        expect(Option.isSome(progress)).toBe(true);
        if (Option.isSome(progress)) {
          const attempt = Array.from(progress.value)[0]!.selectedRun!.attempts[0]!;
          expect(attempt.status).toBe("running");
          expect(attempt.threads[0]).toMatchObject({
            status: "completed",
            verificationStatus: "pending",
          });
          expect(attempt.threads[1]).toMatchObject({ status: "queued" });
        }

        yield* Deferred.succeed(releaseSecond, undefined);
        const terminal = yield* waitForTerminalRun(lab, suiteId);
        expect(Option.isSome(terminal)).toBe(true);
        if (Option.isSome(terminal)) {
          const detail = Array.from(terminal.value)[0]!.selectedRun!;
          expect(detail.attempts[0]?.status).toBe("completed");
          expect(detail.attempts[0]?.threads.every((thread) => thread.status === "completed")).toBe(
            true,
          );
        }
      }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  );
});
