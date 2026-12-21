import {
  BENCHMARK_ERROR_MAX_LENGTH,
  BENCHMARK_MAX_ATTEMPTS_PER_RUN,
  BENCHMARK_MAX_THREADS_PER_RUN,
  BENCHMARK_VERIFICATION_OUTPUT_MAX_LENGTH,
  type BenchmarkAttempt,
  type BenchmarkAttemptStatus,
  type BenchmarkAttemptUpdateInput,
  type BenchmarkCostSource,
  type BenchmarkExecutionStatus,
  type BenchmarkManualVerdict,
  type BenchmarkResolvedMember,
  type BenchmarkResolvedVariant,
  type BenchmarkRunId,
  type BenchmarkTask,
  type BenchmarkThreadResult,
  type BenchmarkUsageStatus,
  type BenchmarkVerificationStatus,
  CommandId,
  MessageId,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  ThreadId,
  type UsageTokenTotals,
} from "@t3tools/contracts";
import { truncate } from "@t3tools/shared/String";
import * as DateTime from "effect/DateTime";

export const BENCHMARK_ATTEMPT_TIMEOUT_MS = 30 * 60_000;
export const BENCHMARK_VERIFICATION_TIMEOUT_MS = 120_000;
export const BENCHMARK_VERIFICATION_OUTPUT_BYTES = 32_768;

const MAX_OBSERVED_MODELS = 8;
const ACTIVE_ATTEMPT_STATUSES = [
  "queued",
  "running",
  "verifying",
] as const satisfies ReadonlyArray<BenchmarkAttemptStatus>;

export interface BenchmarkRunPlanItem {
  readonly task: BenchmarkTask;
  readonly variant: BenchmarkResolvedVariant;
  readonly repeatIndex: number;
  readonly ordinal: number;
}

export interface BenchmarkRunPlan {
  readonly items: ReadonlyArray<BenchmarkRunPlanItem>;
  readonly attemptCount: number;
  readonly threadCount: number;
}

export function planBenchmarkRun(
  tasks: ReadonlyArray<BenchmarkTask>,
  variants: ReadonlyArray<BenchmarkResolvedVariant>,
  repeats: number,
): BenchmarkRunPlan {
  const items: Array<BenchmarkRunPlanItem> = [];
  for (const task of tasks) {
    for (const variant of variants) {
      for (let repeatIndex = 0; repeatIndex < repeats; repeatIndex += 1) {
        items.push({ task, variant, repeatIndex, ordinal: items.length });
      }
    }
  }
  return {
    items,
    attemptCount: items.length,
    threadCount: items.reduce((total, item) => total + item.variant.members.length, 0),
  };
}

export function benchmarkRunPlanProblem(plan: BenchmarkRunPlan): string | null {
  if (plan.attemptCount === 0 || plan.threadCount === 0) {
    return "A benchmark run needs at least one task and one variant.";
  }
  if (plan.attemptCount > BENCHMARK_MAX_ATTEMPTS_PER_RUN) {
    return `This run would create ${plan.attemptCount} attempts; the limit is ${BENCHMARK_MAX_ATTEMPTS_PER_RUN}.`;
  }
  if (plan.threadCount > BENCHMARK_MAX_THREADS_PER_RUN) {
    return `This run would launch ${plan.threadCount} threads; reduce tasks, variants, repeats, or team size to stay within ${BENCHMARK_MAX_THREADS_PER_RUN}.`;
  }
  return null;
}

export const benchmarkThreadId = (runId: BenchmarkRunId, ordinal: number, memberIndex: number) =>
  ThreadId.make(`benchmark:${runId}:${ordinal}:${memberIndex}`);

export const benchmarkThreadCommandId = (
  runId: BenchmarkRunId,
  ordinal: number,
  memberIndex: number,
) => CommandId.make(`benchmark:${runId}:${ordinal}:${memberIndex}:launch`);

export const benchmarkThreadMessageId = (
  runId: BenchmarkRunId,
  ordinal: number,
  memberIndex: number,
): MessageId => MessageId.make(`benchmark:${runId}:${ordinal}:${memberIndex}:message`);

export function benchmarkThreadTitle(input: {
  readonly variant: Pick<BenchmarkResolvedVariant, "label" | "kind">;
  readonly member: Pick<BenchmarkResolvedMember, "memberName">;
  readonly taskTitle: string;
}): string {
  const owner =
    input.variant.kind === "teamPreset" && input.member.memberName !== null
      ? `${input.variant.label} / ${input.member.memberName}`
      : input.variant.label;
  return truncate(`${owner}: ${input.taskTitle}`, 80);
}

export function truncateBenchmarkError(value: string): string {
  return truncate(value, BENCHMARK_ERROR_MAX_LENGTH);
}

export function truncateBenchmarkOutput(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= BENCHMARK_VERIFICATION_OUTPUT_MAX_LENGTH) return trimmed;
  return trimmed.slice(-BENCHMARK_VERIFICATION_OUTPUT_MAX_LENGTH);
}

export interface BenchmarkUsageSummary {
  readonly usageStatus: BenchmarkUsageStatus;
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly cacheCreationTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly otherInputTokens: number | null;
  readonly otherOutputTokens: number | null;
  readonly observedModels: ReadonlyArray<string>;
}

/**
 * Sums only provider turns that actually ran model work. Context-window gauges are ignored;
 * missing counters stay null instead of becoming zero.
 */
export function summarizeBenchmarkThreadUsage(
  turns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "model" | "promptDropped" | "turnTokenUsage">
  >,
): BenchmarkUsageSummary {
  let modelTurns = 0;
  let completeTurns = 0;
  let partialTurns = 0;
  let unavailableTurns = 0;
  let inputTokens = 0;
  let inputKnown = false;
  let cachedInputTokens = 0;
  let cachedKnown = false;
  let cacheCreationTokens = 0;
  let cacheCreationKnown = false;
  let outputTokens = 0;
  let outputKnown = false;
  let reasoningTokens = 0;
  let reasoningKnown = false;
  let otherInputTokens = 0;
  let otherInputKnown = false;
  let otherOutputTokens = 0;
  let otherOutputKnown = false;
  const modelNames = new Set<string>();
  const observeModel = (value: string | undefined) => {
    const model = value?.trim();
    if (model !== undefined && model.length > 0 && modelNames.size < MAX_OBSERVED_MODELS) {
      modelNames.add(model);
    }
  };

  for (const turn of turns) {
    if (turn.promptDropped === true) continue;
    const usage = turn.turnTokenUsage;
    if (usage?.localCommand === true) continue;
    modelTurns += 1;
    observeModel(turn.model);
    for (const model of usage?.models ?? []) observeModel(model);
    if (usage === undefined || usage.usageStatus === "unavailable") {
      unavailableTurns += 1;
      continue;
    }
    if (usage.usageStatus === "partial") partialTurns += 1;
    else completeTurns += 1;
    if (usage.inputTokens !== undefined) {
      inputTokens += usage.inputTokens;
      inputKnown = true;
    }
    if (usage.cachedInputTokens !== undefined) {
      cachedInputTokens += usage.cachedInputTokens;
      cachedKnown = true;
    }
    if (usage.cacheCreationTokens !== undefined) {
      cacheCreationTokens += usage.cacheCreationTokens;
      cacheCreationKnown = true;
    }
    if (usage.outputTokens !== undefined) {
      outputTokens += usage.outputTokens;
      outputKnown = true;
    }
    if (usage.reasoningTokens !== undefined) {
      reasoningTokens += usage.reasoningTokens;
      reasoningKnown = true;
    }
    if (usage.otherUsage !== undefined) {
      otherInputTokens += usage.otherUsage.inputTokens;
      otherOutputTokens += usage.otherUsage.outputTokens;
      otherInputKnown = true;
      otherOutputKnown = true;
    }
  }

  const hasAnyCounter =
    inputKnown ||
    cachedKnown ||
    cacheCreationKnown ||
    outputKnown ||
    reasoningKnown ||
    otherInputKnown ||
    otherOutputKnown;
  const usageStatus: BenchmarkUsageStatus =
    modelTurns === 0 || completeTurns + partialTurns === 0 || !hasAnyCounter
      ? "unavailable"
      : completeTurns === modelTurns && partialTurns === 0 && unavailableTurns === 0
        ? "complete"
        : "partial";

  return {
    usageStatus,
    inputTokens: usageStatus === "unavailable" || !inputKnown ? null : inputTokens,
    cachedInputTokens: usageStatus === "unavailable" || !cachedKnown ? null : cachedInputTokens,
    cacheCreationTokens:
      usageStatus === "unavailable" || !cacheCreationKnown ? null : cacheCreationTokens,
    outputTokens: usageStatus === "unavailable" || !outputKnown ? null : outputTokens,
    reasoningTokens: usageStatus === "unavailable" || !reasoningKnown ? null : reasoningTokens,
    otherInputTokens: usageStatus === "unavailable" || !otherInputKnown ? null : otherInputTokens,
    otherOutputTokens:
      usageStatus === "unavailable" || !otherOutputKnown ? null : otherOutputTokens,
    observedModels: [...modelNames],
  };
}

function isActiveBenchmarkAttemptStatus(status: BenchmarkAttemptStatus): boolean {
  return (ACTIVE_ATTEMPT_STATUSES as ReadonlyArray<BenchmarkAttemptStatus>).includes(status);
}

export function settleBenchmarkAttempt(input: {
  readonly attempt: BenchmarkAttempt;
  readonly status: "failed" | "cancelled" | "interrupted";
  readonly settledAt: string;
  readonly error: string | null;
}): BenchmarkAttempt | null {
  if (!isActiveBenchmarkAttemptStatus(input.attempt.status)) return null;
  const threadStatus =
    input.status === "cancelled"
      ? "cancelled"
      : input.status === "interrupted"
        ? "interrupted"
        : "failed";
  return {
    ...input.attempt,
    status: input.status,
    verificationStatus:
      input.attempt.verificationStatus === "pending" ||
      input.attempt.verificationStatus === "not_run"
        ? "skipped"
        : input.attempt.verificationStatus,
    completedAt: input.attempt.completedAt ?? input.settledAt,
    updatedAt: input.settledAt,
    error: input.attempt.error ?? input.error,
    threads: input.attempt.threads.map((thread) =>
      thread.status === "queued" || thread.status === "running"
        ? {
            ...thread,
            status: threadStatus,
            completedAt: thread.completedAt ?? input.settledAt,
            error: thread.error ?? input.error,
          }
        : thread,
    ),
  };
}

export function benchmarkPricingTotals(
  summary: Pick<
    BenchmarkUsageSummary,
    | "inputTokens"
    | "cachedInputTokens"
    | "cacheCreationTokens"
    | "outputTokens"
    | "reasoningTokens"
    | "otherInputTokens"
    | "otherOutputTokens"
  >,
): {
  readonly totals: UsageTokenTotals;
  readonly otherUsage: { readonly inputTokens: number; readonly outputTokens: number } | null;
} | null {
  if (summary.inputTokens === null || summary.outputTokens === null) return null;
  const input = Math.max(0, summary.inputTokens);
  const cached = Math.min(input, Math.max(0, summary.cachedInputTokens ?? 0));
  const cacheCreation = Math.min(input - cached, Math.max(0, summary.cacheCreationTokens ?? 0));
  return {
    totals: {
      uncachedInputTokens: input - cached - cacheCreation,
      cachedInputTokens: cached,
      cacheCreationTokens: cacheCreation,
      outputTokens: Math.max(0, summary.outputTokens),
      reasoningTokens: Math.max(0, summary.reasoningTokens ?? 0),
    },
    otherUsage:
      summary.otherInputTokens === null && summary.otherOutputTokens === null
        ? null
        : {
            inputTokens: Math.max(0, summary.otherInputTokens ?? 0),
            outputTokens: Math.max(0, summary.otherOutputTokens ?? 0),
          },
  };
}

function dateMillis(value: unknown): number | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  return null;
}

export function benchmarkThreadTiming(input: {
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly startedAt: string;
  readonly completedAt: string;
}): {
  readonly runCount: number;
  readonly retries: number;
  readonly durationMs: number | null;
  readonly queueWaitMs: number | null;
} {
  const started = Date.parse(input.startedAt);
  const completed = Date.parse(input.completedAt);
  const durationMs =
    Number.isFinite(started) && Number.isFinite(completed)
      ? Math.max(0, Math.round(completed - started))
      : null;
  const orderedRuns = [...input.runs].sort((left, right) => left.ordinal - right.ordinal);
  let queueWaitMs: number | null = null;
  for (const run of orderedRuns) {
    const requested = dateMillis(run.requestedAt);
    const runStarted = dateMillis(run.startedAt);
    if (requested !== null && runStarted !== null) {
      queueWaitMs = Math.max(0, Math.round(runStarted - requested));
      break;
    }
  }
  return {
    runCount: orderedRuns.length,
    retries: Math.max(0, orderedRuns.length - 1),
    durationMs,
    queueWaitMs,
  };
}

function worstVerificationStatus(
  statuses: ReadonlyArray<BenchmarkVerificationStatus>,
): BenchmarkVerificationStatus {
  if (statuses.includes("passed")) return "passed";
  if (statuses.includes("pending")) return "pending";
  if (statuses.includes("failed")) return "failed";
  if (statuses.includes("timed_out")) return "timed_out";
  if (statuses.includes("error")) return "error";
  return "skipped";
}

function aggregateNullable(
  values: ReadonlyArray<number | null>,
  usageStatus: BenchmarkUsageStatus,
): number | null {
  if (usageStatus === "unavailable") return null;
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

export function aggregateBenchmarkAttempt(input: {
  readonly threads: ReadonlyArray<BenchmarkThreadResult>;
  readonly durationMs: number | null;
  readonly cancelled?: boolean;
}): {
  readonly status: BenchmarkAttemptStatus;
  readonly verificationStatus: BenchmarkVerificationStatus;
  readonly usageStatus: BenchmarkUsageStatus;
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly cacheCreationTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly otherInputTokens: number | null;
  readonly otherOutputTokens: number | null;
  readonly costUsd: number | null;
  readonly costSource: BenchmarkCostSource | null;
  readonly acceptedThreadId: ThreadId | null;
  readonly error: string | null;
  readonly durationMs: number | null;
} {
  const { threads } = input;
  const completed = threads.filter((thread) => thread.status === "completed");
  const status: BenchmarkAttemptStatus = input.cancelled
    ? "cancelled"
    : completed.length > 0
      ? "completed"
      : threads.some((thread) => thread.status === "timed_out")
        ? "timed_out"
        : threads.some((thread) => thread.status === "cancelled")
          ? "cancelled"
          : threads.some((thread) => thread.status === "interrupted")
            ? "interrupted"
            : "failed";
  const verificationStatus =
    input.cancelled || completed.length === 0
      ? "skipped"
      : worstVerificationStatus(completed.map((thread) => thread.verificationStatus));
  const acceptedThreadId = input.cancelled
    ? null
    : (completed.find((thread) => thread.verificationStatus === "passed")?.threadId ?? null);
  const usageStatus: BenchmarkUsageStatus = threads.every(
    (thread) => thread.usageStatus === "unavailable",
  )
    ? "unavailable"
    : threads.every((thread) => thread.usageStatus === "complete")
      ? "complete"
      : "partial";
  const costUsd =
    threads.length > 0 && threads.every((thread) => thread.costUsd !== null)
      ? threads.reduce((total, thread) => total + (thread.costUsd ?? 0), 0)
      : null;
  const costSources = new Set(
    threads.flatMap((thread) => (thread.costSource === null ? [] : [thread.costSource])),
  );
  const costSource =
    costUsd === null
      ? null
      : threads.every((thread) => thread.costSource === "modelPriced") && costSources.size === 1
        ? "modelPriced"
        : threads.every((thread) => thread.costSource === "providerReported") &&
            costSources.size === 1
          ? "providerReported"
          : null;
  const failedThreadError = input.cancelled
    ? "The benchmark attempt was cancelled."
    : completed.length === 0
      ? (threads.find((thread) => thread.error !== null)?.error ??
        (status === "timed_out"
          ? "The benchmark attempt timed out."
          : status === "cancelled"
            ? "The benchmark attempt was cancelled."
            : status === "interrupted"
              ? "The benchmark attempt was interrupted."
              : "No benchmark thread completed."))
      : null;
  return {
    status,
    verificationStatus,
    usageStatus,
    inputTokens: aggregateNullable(
      threads.map((thread) => thread.inputTokens),
      usageStatus,
    ),
    cachedInputTokens: aggregateNullable(
      threads.map((thread) => thread.cachedInputTokens),
      usageStatus,
    ),
    cacheCreationTokens: aggregateNullable(
      threads.map((thread) => thread.cacheCreationTokens),
      usageStatus,
    ),
    outputTokens: aggregateNullable(
      threads.map((thread) => thread.outputTokens),
      usageStatus,
    ),
    reasoningTokens: aggregateNullable(
      threads.map((thread) => thread.reasoningTokens),
      usageStatus,
    ),
    otherInputTokens: aggregateNullable(
      threads.map((thread) => thread.otherInputTokens),
      usageStatus,
    ),
    otherOutputTokens: aggregateNullable(
      threads.map((thread) => thread.otherOutputTokens),
      usageStatus,
    ),
    costUsd,
    costSource,
    acceptedThreadId,
    error: failedThreadError === null ? null : truncateBenchmarkError(failedThreadError),
    durationMs: input.durationMs,
  };
}

export function updateBenchmarkAttempt(input: {
  readonly attempt: BenchmarkAttempt;
  readonly task: BenchmarkTask;
  readonly update: Omit<BenchmarkAttemptUpdateInput, "runId" | "attemptId">;
  readonly updatedAt: string;
}): {
  readonly attempt: BenchmarkAttempt;
  readonly invalidReason: string | null;
} {
  const { attempt, task, update } = input;
  if (attempt.status !== "completed") {
    return { attempt, invalidReason: "Only completed attempts can be reviewed." };
  }
  if (update.verdict !== undefined && task.verification.type !== "manual") {
    return {
      attempt,
      invalidReason: "Command-verified attempts keep their verification result.",
    };
  }
  let verdict: BenchmarkManualVerdict | null = attempt.verdict;
  let verificationStatus = attempt.verificationStatus;
  let acceptedThreadId = attempt.acceptedThreadId;
  if (update.verdict !== undefined) {
    verdict = update.verdict;
    verificationStatus = update.verdict ?? "pending";
    acceptedThreadId =
      update.verdict === "passed"
        ? (attempt.threads.find((thread) => thread.status === "completed")?.threadId ?? null)
        : null;
  }
  return {
    attempt: {
      ...attempt,
      verdict,
      verificationStatus,
      acceptedThreadId,
      manualInterventions: update.manualInterventions ?? attempt.manualInterventions,
      note: update.note ?? attempt.note,
      updatedAt: input.updatedAt,
    },
    invalidReason: null,
  };
}

export function statusFromRun(status: OrchestrationV2Run["status"]): BenchmarkExecutionStatus {
  switch (status) {
    case "queued":
    case "preparing":
    case "starting":
      return "queued";
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
    case "rolled_back":
      return "interrupted";
    default:
      return "failed";
  }
}
