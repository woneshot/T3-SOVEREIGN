import { describe, expect, it } from "@effect/vitest";
import {
  BenchmarkAttemptId,
  BenchmarkRunId,
  BenchmarkTaskId,
  BenchmarkVariantId,
  ExecutionProfileId,
  ProviderInstanceId,
  ThreadId,
  type BenchmarkAttempt,
  type BenchmarkResolvedMember,
  type BenchmarkResolvedVariant,
  type BenchmarkTask,
  type BenchmarkThreadResult,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  aggregateBenchmarkAttempt,
  benchmarkPricingTotals,
  benchmarkRunPlanProblem,
  benchmarkThreadId,
  benchmarkThreadTiming,
  planBenchmarkRun,
  settleBenchmarkAttempt,
  statusFromRun,
  summarizeBenchmarkThreadUsage,
  updateBenchmarkAttempt,
} from "./BenchmarkLab.logic.ts";

const task = (id: string, type: "manual" | "command" = "manual"): BenchmarkTask => ({
  id: BenchmarkTaskId.make(id),
  title: `Task ${id}`,
  prompt: `Do ${id}`,
  verification:
    type === "manual"
      ? { type: "manual", instructions: "Review output" }
      : { type: "command", command: "npm test" },
});

const member = (index: number, profileName = `Profile ${index}`): BenchmarkResolvedMember => ({
  memberId: null,
  memberName: null,
  executionProfileId: ExecutionProfileId.make(`profile-${index}`),
  profileName,
  profileRole: "general",
  profileInstructions: "",
  memberInstructions: "",
  modelSelection: {
    instanceId: ProviderInstanceId.make("deepseek"),
    model: "deepseek-v4.1",
  },
  reasoningPreference: "balanced",
  reasoningLabel: "Medium",
  runtimeMode: "auto",
  interactionMode: "default",
});

const variant = (id: string, members: ReadonlyArray<BenchmarkResolvedMember> = [member(1)]) =>
  ({
    id: BenchmarkVariantId.make(id),
    label: `Variant ${id}`,
    kind: "executionProfile",
    targetId: "standard",
    targetName: "Standard",
    members,
    warnings: [],
  }) satisfies BenchmarkResolvedVariant;

const successfulThread = (
  threadId: ThreadId,
  overrides: Partial<BenchmarkThreadResult> = {},
): BenchmarkThreadResult => ({
  threadId,
  memberId: null,
  memberName: null,
  executionProfileId: member(1).executionProfileId,
  modelSelection: member(1).modelSelection,
  reasoningLabel: "Medium",
  runtimeMode: "auto",
  interactionMode: "default",
  status: "completed",
  runCount: 1,
  retries: 0,
  startedAt: "2026-12-21T10:00:00.000Z",
  completedAt: "2026-12-21T10:01:00.000Z",
  durationMs: 60_000,
  queueWaitMs: 500,
  usageStatus: "complete",
  inputTokens: 100,
  cachedInputTokens: 20,
  cacheCreationTokens: 10,
  outputTokens: 50,
  reasoningTokens: 5,
  otherInputTokens: 7,
  otherOutputTokens: 3,
  observedModels: ["deepseek-v4.1"],
  costUsd: 0.25,
  costSource: "modelPriced",
  worktreePath: "/tmp/worktree",
  verificationStatus: "passed",
  verificationExitCode: 0,
  verificationOutput: "ok",
  verificationDurationMs: 100,
  error: null,
  ...overrides,
});

const attempt = (
  threads: ReadonlyArray<BenchmarkThreadResult>,
  overrides: Partial<BenchmarkAttempt> = {},
): BenchmarkAttempt => ({
  id: BenchmarkAttemptId.make("attempt-1"),
  runId: BenchmarkRunId.make("run-1"),
  taskId: BenchmarkTaskId.make("task-1"),
  taskTitle: "Task 1",
  variantId: BenchmarkVariantId.make("variant-1"),
  variantLabel: "Variant 1",
  repeatIndex: 0,
  ordinal: 0,
  status: "completed",
  verificationStatus: "passed",
  verdict: null,
  manualInterventions: 0,
  note: "",
  startedAt: "2026-12-21T10:00:00.000Z",
  completedAt: "2026-12-21T10:01:00.000Z",
  durationMs: 60_000,
  usageStatus: "complete",
  inputTokens: 100,
  cachedInputTokens: 20,
  cacheCreationTokens: 10,
  outputTokens: 50,
  reasoningTokens: 5,
  otherInputTokens: 7,
  otherOutputTokens: 3,
  costUsd: 0.25,
  costSource: "modelPriced",
  acceptedThreadId: threads[0]?.threadId ?? null,
  threads,
  error: null,
  createdAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-21T10:01:00.000Z",
  ...overrides,
});

describe("Benchmark Lab logic", () => {
  it("plans attempts across tasks, variants, repeats, and caps them", () => {
    const plan = planBenchmarkRun(
      [task("task-1"), task("task-2")],
      [variant("variant-1", [member(1), member(2)]), variant("variant-2")],
      3,
    );
    expect(plan.attemptCount).toBe(12);
    expect(plan.threadCount).toBe(18);
    expect(plan.items.map((item) => item.ordinal)).toEqual(
      Array.from({ length: 12 }, (_, index) => index),
    );
    expect(benchmarkRunPlanProblem(plan)).toBeNull();

    const tooMany = planBenchmarkRun(
      Array.from({ length: 6 }, (_, index) => task(`task-${index}`)),
      Array.from({ length: 4 }, (_, index) => variant(`variant-${index}`)),
      5,
    );
    expect(benchmarkRunPlanProblem(tooMany)).toContain("limit is 24");
    expect(
      benchmarkRunPlanProblem({
        items: [],
        attemptCount: 1,
        threadCount: 41,
      }),
    ).toContain("within 40");
  });

  it("builds deterministic benchmark thread ids", () => {
    const runId = BenchmarkRunId.make("run-1");
    expect(benchmarkThreadId(runId, 2, 3)).toBe("benchmark:run-1:2:3");
  });

  it("sums only real model usage and keeps unknowns unknown", () => {
    const completeTurn = (
      overrides: Partial<
        Pick<OrchestrationV2ProviderTurn, "model" | "promptDropped" | "turnTokenUsage">
      > = {},
    ): Pick<OrchestrationV2ProviderTurn, "model" | "promptDropped" | "turnTokenUsage"> => ({
      model: "deepseek-v4.1",
      turnTokenUsage: {
        usageScope: "main_agent",
        hasSubagents: false,
        usageStatus: "complete",
        inputTokens: 100,
        cachedInputTokens: 20,
        cacheCreationTokens: 10,
        outputTokens: 50,
        reasoningTokens: 5,
        models: ["deepseek-v4.1"],
      },
      ...overrides,
    });

    const summary = summarizeBenchmarkThreadUsage([
      completeTurn(),
      completeTurn({
        promptDropped: true,
        turnTokenUsage: {
          usageScope: "main_agent",
          hasSubagents: false,
          usageStatus: "complete",
          inputTokens: 9_999,
          outputTokens: 9_999,
        },
      }),
      completeTurn({
        turnTokenUsage: {
          usageScope: "main_agent",
          hasSubagents: false,
          localCommand: true,
          usageStatus: "complete",
          inputTokens: 5_000,
          outputTokens: 5_000,
        },
      }),
      completeTurn({
        turnTokenUsage: {
          usageScope: "main_agent",
          hasSubagents: false,
          usageStatus: "partial",
          inputTokens: 50,
          outputTokens: 10,
          otherUsage: { inputTokens: 7, outputTokens: 3 },
        },
      }),
      completeTurn({ model: "unreported-model", turnTokenUsage: undefined }),
    ]);

    expect(summary).toMatchObject({
      usageStatus: "partial",
      inputTokens: 150,
      cachedInputTokens: 20,
      cacheCreationTokens: 10,
      outputTokens: 60,
      reasoningTokens: 5,
      otherInputTokens: 7,
      otherOutputTokens: 3,
      observedModels: ["deepseek-v4.1", "unreported-model"],
    });

    expect(summarizeBenchmarkThreadUsage([])).toMatchObject({
      usageStatus: "unavailable",
      inputTokens: null,
      outputTokens: null,
    });
  });

  it("converts known counters to pricing totals without double counting cache tokens", () => {
    const pricing = benchmarkPricingTotals({
      inputTokens: 1_000,
      cachedInputTokens: 300,
      cacheCreationTokens: 200,
      outputTokens: 400,
      reasoningTokens: 100,
      otherInputTokens: 12,
      otherOutputTokens: 8,
    });
    expect(pricing).toEqual({
      totals: {
        uncachedInputTokens: 500,
        cachedInputTokens: 300,
        cacheCreationTokens: 200,
        outputTokens: 400,
        reasoningTokens: 100,
      },
      otherUsage: { inputTokens: 12, outputTokens: 8 },
    });
    expect(
      benchmarkPricingTotals({
        inputTokens: null,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        otherInputTokens: null,
        otherOutputTokens: null,
      }),
    ).toBeNull();
  });

  it("measures queue wait from the first run that has both endpoints", () => {
    const runs = [
      {
        ordinal: 2,
        requestedAt: DateTime.makeUnsafe("2026-12-21T10:02:00.000Z"),
        startedAt: DateTime.makeUnsafe("2026-12-21T10:02:03.000Z"),
      },
      {
        ordinal: 1,
        requestedAt: DateTime.makeUnsafe("2026-12-21T10:00:00.000Z"),
        startedAt: DateTime.makeUnsafe("2026-12-21T10:00:05.000Z"),
      },
    ] as unknown as ReadonlyArray<OrchestrationV2Run>;
    expect(
      benchmarkThreadTiming({
        runs,
        startedAt: "2026-12-21T10:00:00.000Z",
        completedAt: "2026-12-21T10:01:00.000Z",
      }),
    ).toEqual({
      runCount: 2,
      retries: 1,
      durationMs: 60_000,
      queueWaitMs: 5_000,
    });
  });

  it("aggregates accepted threads while keeping partial cost and usage honest", () => {
    const passed = successfulThread(ThreadId.make("thread-passed"));
    const failed = successfulThread(ThreadId.make("thread-failed"), {
      verificationStatus: "failed",
      verificationExitCode: 1,
      costUsd: null,
      costSource: null,
      usageStatus: "unavailable",
      inputTokens: null,
      outputTokens: null,
    });
    const aggregate = aggregateBenchmarkAttempt({
      threads: [failed, passed],
      durationMs: 61_000,
    });
    expect(aggregate).toMatchObject({
      status: "completed",
      verificationStatus: "passed",
      usageStatus: "partial",
      acceptedThreadId: passed.threadId,
      costUsd: null,
      costSource: null,
      inputTokens: 100,
      outputTokens: 50,
    });

    expect(
      aggregateBenchmarkAttempt({
        threads: [failed],
        durationMs: 61_000,
      }),
    ).toMatchObject({
      status: "completed",
      verificationStatus: "failed",
      acceptedThreadId: null,
    });

    expect(
      aggregateBenchmarkAttempt({
        threads: [failed, passed],
        durationMs: 61_000,
        cancelled: true,
      }),
    ).toMatchObject({
      status: "cancelled",
      verificationStatus: "skipped",
      acceptedThreadId: null,
      error: "The benchmark attempt was cancelled.",
    });
  });

  it("settles only active attempts during cancellation or recovery", () => {
    const completed = attempt([successfulThread(ThreadId.make("thread-completed"))]);
    expect(
      settleBenchmarkAttempt({
        attempt: completed,
        status: "interrupted",
        settledAt: "2026-12-21T10:05:00.000Z",
        error: "The server restarted.",
      }),
    ).toBeNull();

    const running = attempt(
      [
        successfulThread(ThreadId.make("thread-running"), {
          status: "running",
          completedAt: null,
          verificationStatus: "not_run",
          error: null,
        }),
      ],
      {
        status: "running",
        completedAt: null,
        verificationStatus: "not_run",
        error: null,
      },
    );
    expect(
      settleBenchmarkAttempt({
        attempt: running,
        status: "interrupted",
        settledAt: "2026-12-21T10:05:00.000Z",
        error: "The server restarted.",
      }),
    ).toMatchObject({
      status: "interrupted",
      verificationStatus: "skipped",
      completedAt: "2026-12-21T10:05:00.000Z",
      error: "The server restarted.",
      threads: [
        {
          status: "interrupted",
          completedAt: "2026-12-21T10:05:00.000Z",
          error: "The server restarted.",
        },
      ],
    });
  });

  it("maps orchestration run statuses without treating rollback as success", () => {
    expect(statusFromRun("completed")).toBe("completed");
    expect(statusFromRun("cancelled")).toBe("cancelled");
    expect(statusFromRun("rolled_back")).toBe("interrupted");
    expect(statusFromRun("failed")).toBe("failed");
  });

  it("allows manual verdicts only on completed manual attempts", () => {
    const manualTask = task("task-1", "manual");
    const manual = attempt(
      [
        successfulThread(ThreadId.make("thread-1"), {
          verificationStatus: "pending",
          verificationExitCode: null,
        }),
      ],
      {
        verificationStatus: "pending",
        acceptedThreadId: null,
        costUsd: 0.25,
      },
    );
    const updated = updateBenchmarkAttempt({
      attempt: manual,
      task: manualTask,
      update: { verdict: "passed", manualInterventions: 1, note: "Looks correct" },
      updatedAt: "2026-12-21T10:05:00.000Z",
    });
    expect(updated.invalidReason).toBeNull();
    expect(updated.attempt).toMatchObject({
      verdict: "passed",
      verificationStatus: "passed",
      acceptedThreadId: manual.threads[0]!.threadId,
      manualInterventions: 1,
      note: "Looks correct",
    });

    expect(
      updateBenchmarkAttempt({
        attempt: manual,
        task: task("task-2", "command"),
        update: { verdict: "failed" },
        updatedAt: "2026-12-21T10:05:00.000Z",
      }).invalidReason,
    ).toBe("Command-verified attempts keep their verification result.");
    expect(
      updateBenchmarkAttempt({
        attempt: { ...manual, status: "running" },
        task: manualTask,
        update: { verdict: "passed" },
        updatedAt: "2026-12-21T10:05:00.000Z",
      }).invalidReason,
    ).toBe("Only completed attempts can be reviewed.");
  });
});
