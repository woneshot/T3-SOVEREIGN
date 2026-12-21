import * as Schema from "effect/Schema";

import {
  GitRefName,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  ExecutionProfileId,
  ExecutionProfileRole,
  ExecutionReasoningPreference,
} from "./executionProfiles.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";
import { TeamPresetId, TeamPresetMemberId } from "./teamPresets.ts";

export const BENCHMARK_TASKS_MAX = 6;
export const BENCHMARK_VARIANTS_MAX = 4;
export const BENCHMARK_REPEATS_MAX = 5;
export const BENCHMARK_MAX_ATTEMPTS_PER_RUN = 24;
export const BENCHMARK_MAX_THREADS_PER_RUN = 40;
export const BENCHMARK_SUITES_MAX = 24;
export const BENCHMARK_SNAPSHOT_RUNS_MAX = 12;
export const BENCHMARK_TASK_TITLE_MAX_LENGTH = 120;
export const BENCHMARK_TASK_PROMPT_MAX_LENGTH = 8_000;
export const BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH = 2_000;
export const BENCHMARK_VARIANT_LABEL_MAX_LENGTH = 80;
export const BENCHMARK_SUITE_TITLE_MAX_LENGTH = 120;
export const BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH = 400;
const BENCHMARK_RUN_LABEL_MAX_LENGTH = 120;
export const BENCHMARK_VERIFICATION_OUTPUT_MAX_LENGTH = 800;
export const BENCHMARK_ERROR_MAX_LENGTH = 1_000;

const BenchmarkIdPattern = /^[a-z0-9][a-z0-9._-]*$/;

const benchmarkId = () =>
  TrimmedNonEmptyString.check(Schema.isMaxLength(80), Schema.isPattern(BenchmarkIdPattern));

export const BenchmarkSuiteId = benchmarkId().pipe(Schema.brand("BenchmarkSuiteId"));
export type BenchmarkSuiteId = typeof BenchmarkSuiteId.Type;
export const BenchmarkRunId = benchmarkId().pipe(Schema.brand("BenchmarkRunId"));
export type BenchmarkRunId = typeof BenchmarkRunId.Type;
export const BenchmarkTaskId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(BenchmarkIdPattern),
).pipe(Schema.brand("BenchmarkTaskId"));
export type BenchmarkTaskId = typeof BenchmarkTaskId.Type;
export const BenchmarkVariantId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(BenchmarkIdPattern),
).pipe(Schema.brand("BenchmarkVariantId"));
export type BenchmarkVariantId = typeof BenchmarkVariantId.Type;
export const BenchmarkAttemptId = benchmarkId().pipe(Schema.brand("BenchmarkAttemptId"));
export type BenchmarkAttemptId = typeof BenchmarkAttemptId.Type;

export const BenchmarkRepeats = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: BENCHMARK_REPEATS_MAX }),
);
export type BenchmarkRepeats = typeof BenchmarkRepeats.Type;

const BenchmarkCommandVerification = Schema.Struct({
  type: Schema.Literal("command"),
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH)),
});

const BenchmarkManualVerification = Schema.Struct({
  type: Schema.Literal("manual"),
  instructions: Schema.String.check(Schema.isMaxLength(BENCHMARK_VERIFICATION_TEXT_MAX_LENGTH)),
});

export const BenchmarkTaskVerification = Schema.Union([
  BenchmarkCommandVerification,
  BenchmarkManualVerification,
]);
export type BenchmarkTaskVerification = typeof BenchmarkTaskVerification.Type;

export const BenchmarkTask = Schema.Struct({
  id: BenchmarkTaskId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_TASK_TITLE_MAX_LENGTH)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_TASK_PROMPT_MAX_LENGTH)),
  verification: BenchmarkTaskVerification,
});
export type BenchmarkTask = typeof BenchmarkTask.Type;

const BenchmarkProfileTarget = Schema.Struct({
  kind: Schema.Literal("executionProfile"),
  executionProfileId: ExecutionProfileId,
});

const BenchmarkTeamTarget = Schema.Struct({
  kind: Schema.Literal("teamPreset"),
  teamPresetId: TeamPresetId,
});

export const BenchmarkVariantTarget = Schema.Union([BenchmarkProfileTarget, BenchmarkTeamTarget]);
export type BenchmarkVariantTarget = typeof BenchmarkVariantTarget.Type;

export const BenchmarkVariant = Schema.Struct({
  id: BenchmarkVariantId,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_VARIANT_LABEL_MAX_LENGTH)),
  target: BenchmarkVariantTarget,
});
export type BenchmarkVariant = typeof BenchmarkVariant.Type;

export const BenchmarkSuiteDefinition = Schema.Struct({
  tasks: Schema.Array(BenchmarkTask).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BENCHMARK_TASKS_MAX),
    Schema.makeFilter((tasks) =>
      new Set(tasks.map((task) => task.id)).size === tasks.length
        ? true
        : "Benchmark task ids must be unique.",
    ),
  ),
  variants: Schema.Array(BenchmarkVariant).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BENCHMARK_VARIANTS_MAX),
    Schema.makeFilter((variants) =>
      new Set(variants.map((variant) => variant.id)).size === variants.length
        ? true
        : "Benchmark variant ids must be unique.",
    ),
  ),
});
export type BenchmarkSuiteDefinition = typeof BenchmarkSuiteDefinition.Type;

export const BenchmarkSuite = Schema.Struct({
  id: BenchmarkSuiteId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_SUITE_TITLE_MAX_LENGTH)),
  description: Schema.String.check(Schema.isMaxLength(BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH)),
  baseRef: GitRefName,
  ...BenchmarkSuiteDefinition.fields,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BenchmarkSuite = typeof BenchmarkSuite.Type;

export const BenchmarkSuiteSummary = Schema.Struct({
  id: BenchmarkSuiteId,
  projectId: ProjectId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_SUITE_TITLE_MAX_LENGTH)),
  description: Schema.String.check(Schema.isMaxLength(BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH)),
  baseRef: GitRefName,
  taskCount: PositiveInt,
  variantCount: PositiveInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BenchmarkSuiteSummary = typeof BenchmarkSuiteSummary.Type;

export const BenchmarkSuiteUpsertInput = Schema.Struct({
  suiteId: Schema.optionalKey(BenchmarkSuiteId),
  projectId: ProjectId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_SUITE_TITLE_MAX_LENGTH)),
  description: Schema.String.check(Schema.isMaxLength(BENCHMARK_SUITE_DESCRIPTION_MAX_LENGTH)),
  baseRef: GitRefName,
  ...BenchmarkSuiteDefinition.fields,
});
export type BenchmarkSuiteUpsertInput = typeof BenchmarkSuiteUpsertInput.Type;

export const BenchmarkSuiteDeleteInput = Schema.Struct({
  suiteId: BenchmarkSuiteId,
});
export type BenchmarkSuiteDeleteInput = typeof BenchmarkSuiteDeleteInput.Type;

export const BenchmarkSuiteDeleteResult = Schema.Struct({
  suiteId: BenchmarkSuiteId,
});
export type BenchmarkSuiteDeleteResult = typeof BenchmarkSuiteDeleteResult.Type;

export const BenchmarkResolvedMember = Schema.Struct({
  memberId: Schema.NullOr(TeamPresetMemberId),
  memberName: Schema.NullOr(
    TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_VARIANT_LABEL_MAX_LENGTH)),
  ),
  executionProfileId: ExecutionProfileId,
  profileName: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  profileRole: ExecutionProfileRole,
  profileInstructions: Schema.String.check(Schema.isMaxLength(6_000)),
  memberInstructions: Schema.String.check(Schema.isMaxLength(2_000)),
  modelSelection: ModelSelection,
  reasoningPreference: ExecutionReasoningPreference,
  reasoningLabel: Schema.NullOr(Schema.String.check(Schema.isMaxLength(80))),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
});
export type BenchmarkResolvedMember = typeof BenchmarkResolvedMember.Type;

export const BenchmarkResolvedVariant = Schema.Struct({
  id: BenchmarkVariantId,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_VARIANT_LABEL_MAX_LENGTH)),
  kind: Schema.Literals(["executionProfile", "teamPreset"]),
  targetId: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  targetName: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  members: Schema.Array(BenchmarkResolvedMember).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(6),
  ),
  warnings: Schema.Array(Schema.String),
});
export type BenchmarkResolvedVariant = typeof BenchmarkResolvedVariant.Type;

export const BenchmarkStartRunInput = Schema.Struct({
  suiteId: BenchmarkSuiteId,
  label: Schema.optionalKey(
    TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_RUN_LABEL_MAX_LENGTH)),
  ),
  repeats: Schema.optionalKey(BenchmarkRepeats),
});
export type BenchmarkStartRunInput = typeof BenchmarkStartRunInput.Type;

export const BenchmarkCancelRunInput = Schema.Struct({
  runId: BenchmarkRunId,
});
export type BenchmarkCancelRunInput = typeof BenchmarkCancelRunInput.Type;

export const BenchmarkDeleteRunInput = Schema.Struct({
  runId: BenchmarkRunId,
});
export type BenchmarkDeleteRunInput = typeof BenchmarkDeleteRunInput.Type;

export const BenchmarkDeleteRunResult = Schema.Struct({
  runId: BenchmarkRunId,
});
export type BenchmarkDeleteRunResult = typeof BenchmarkDeleteRunResult.Type;

export const BenchmarkManualVerdict = Schema.Literals(["passed", "failed"]);
export type BenchmarkManualVerdict = typeof BenchmarkManualVerdict.Type;

export const BenchmarkAttemptUpdateInput = Schema.Struct({
  runId: BenchmarkRunId,
  attemptId: BenchmarkAttemptId,
  verdict: Schema.optionalKey(Schema.NullOr(BenchmarkManualVerdict)),
  manualInterventions: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
  ),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_000))),
});
export type BenchmarkAttemptUpdateInput = typeof BenchmarkAttemptUpdateInput.Type;

export const BenchmarkRunStatus = Schema.Literals([
  "queued",
  "running",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export type BenchmarkRunStatus = typeof BenchmarkRunStatus.Type;

export const BenchmarkExecutionStatus = Schema.Literals([
  "queued",
  "running",
  "completed",
  "failed",
  "timed_out",
  "cancelled",
  "interrupted",
]);
export type BenchmarkExecutionStatus = typeof BenchmarkExecutionStatus.Type;

export const BenchmarkAttemptStatus = Schema.Literals([
  "queued",
  "running",
  "verifying",
  "completed",
  "failed",
  "timed_out",
  "cancelled",
  "interrupted",
]);
export type BenchmarkAttemptStatus = typeof BenchmarkAttemptStatus.Type;

export const BenchmarkVerificationStatus = Schema.Literals([
  "not_run",
  "pending",
  "passed",
  "failed",
  "timed_out",
  "error",
  "skipped",
]);
export type BenchmarkVerificationStatus = typeof BenchmarkVerificationStatus.Type;

export const BenchmarkUsageStatus = Schema.Literals(["complete", "partial", "unavailable"]);
export type BenchmarkUsageStatus = typeof BenchmarkUsageStatus.Type;

export const BenchmarkCostSource = Schema.Literals(["providerReported", "modelPriced"]);
export type BenchmarkCostSource = typeof BenchmarkCostSource.Type;

export const BenchmarkThreadResult = Schema.Struct({
  threadId: ThreadId,
  memberId: Schema.NullOr(TeamPresetMemberId),
  memberName: Schema.NullOr(TrimmedNonEmptyString),
  executionProfileId: ExecutionProfileId,
  modelSelection: ModelSelection,
  reasoningLabel: Schema.NullOr(Schema.String),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  status: BenchmarkExecutionStatus,
  runCount: NonNegativeInt,
  retries: NonNegativeInt,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  durationMs: Schema.NullOr(NonNegativeInt),
  queueWaitMs: Schema.NullOr(NonNegativeInt),
  usageStatus: BenchmarkUsageStatus,
  inputTokens: Schema.NullOr(NonNegativeInt),
  cachedInputTokens: Schema.NullOr(NonNegativeInt),
  cacheCreationTokens: Schema.NullOr(NonNegativeInt),
  outputTokens: Schema.NullOr(NonNegativeInt),
  reasoningTokens: Schema.NullOr(NonNegativeInt),
  otherInputTokens: Schema.NullOr(NonNegativeInt),
  otherOutputTokens: Schema.NullOr(NonNegativeInt),
  observedModels: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(160))).check(
    Schema.isMaxLength(8),
  ),
  costUsd: Schema.NullOr(Schema.Number),
  costSource: Schema.NullOr(BenchmarkCostSource),
  worktreePath: Schema.NullOr(Schema.String),
  verificationStatus: BenchmarkVerificationStatus,
  verificationExitCode: Schema.NullOr(Schema.Int),
  verificationOutput: Schema.NullOr(
    Schema.String.check(Schema.isMaxLength(BENCHMARK_VERIFICATION_OUTPUT_MAX_LENGTH)),
  ),
  verificationDurationMs: Schema.NullOr(NonNegativeInt),
  error: Schema.NullOr(Schema.String.check(Schema.isMaxLength(BENCHMARK_ERROR_MAX_LENGTH))),
});
export type BenchmarkThreadResult = typeof BenchmarkThreadResult.Type;

export const BenchmarkAttempt = Schema.Struct({
  id: BenchmarkAttemptId,
  runId: BenchmarkRunId,
  taskId: BenchmarkTaskId,
  taskTitle: TrimmedNonEmptyString,
  variantId: BenchmarkVariantId,
  variantLabel: TrimmedNonEmptyString,
  repeatIndex: NonNegativeInt,
  ordinal: NonNegativeInt,
  status: BenchmarkAttemptStatus,
  verificationStatus: BenchmarkVerificationStatus,
  verdict: Schema.NullOr(BenchmarkManualVerdict),
  manualInterventions: NonNegativeInt,
  note: Schema.String.check(Schema.isMaxLength(1_000)),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  durationMs: Schema.NullOr(NonNegativeInt),
  usageStatus: BenchmarkUsageStatus,
  inputTokens: Schema.NullOr(NonNegativeInt),
  cachedInputTokens: Schema.NullOr(NonNegativeInt),
  cacheCreationTokens: Schema.NullOr(NonNegativeInt),
  outputTokens: Schema.NullOr(NonNegativeInt),
  reasoningTokens: Schema.NullOr(NonNegativeInt),
  otherInputTokens: Schema.NullOr(NonNegativeInt),
  otherOutputTokens: Schema.NullOr(NonNegativeInt),
  costUsd: Schema.NullOr(Schema.Number),
  costSource: Schema.NullOr(BenchmarkCostSource),
  acceptedThreadId: Schema.NullOr(ThreadId),
  threads: Schema.Array(BenchmarkThreadResult).check(Schema.isMaxLength(6)),
  error: Schema.NullOr(Schema.String.check(Schema.isMaxLength(BENCHMARK_ERROR_MAX_LENGTH))),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BenchmarkAttempt = typeof BenchmarkAttempt.Type;

export const BenchmarkRunSummary = Schema.Struct({
  id: BenchmarkRunId,
  suiteId: BenchmarkSuiteId,
  projectId: ProjectId,
  suiteTitle: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(BENCHMARK_RUN_LABEL_MAX_LENGTH)),
  status: BenchmarkRunStatus,
  baseRef: GitRefName,
  baseCommit: Schema.NullOr(Schema.String),
  repeats: BenchmarkRepeats,
  attemptCount: PositiveInt,
  threadCount: PositiveInt,
  createdAt: IsoDateTime,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  error: Schema.NullOr(Schema.String.check(Schema.isMaxLength(BENCHMARK_ERROR_MAX_LENGTH))),
});
export type BenchmarkRunSummary = typeof BenchmarkRunSummary.Type;

export const BenchmarkRunDetail = Schema.Struct({
  run: BenchmarkRunSummary,
  tasks: Schema.Array(BenchmarkTask),
  variants: Schema.Array(BenchmarkResolvedVariant),
  attempts: Schema.Array(BenchmarkAttempt),
});
export type BenchmarkRunDetail = typeof BenchmarkRunDetail.Type;

export const BenchmarkSubscribeInput = Schema.Struct({
  projectId: ProjectId,
  suiteId: Schema.optionalKey(BenchmarkSuiteId),
  runId: Schema.optionalKey(BenchmarkRunId),
});
export type BenchmarkSubscribeInput = typeof BenchmarkSubscribeInput.Type;

export const BenchmarkSnapshot = Schema.Struct({
  revision: NonNegativeInt,
  generatedAt: IsoDateTime,
  suites: Schema.Array(BenchmarkSuiteSummary),
  selectedSuite: Schema.NullOr(BenchmarkSuite),
  runs: Schema.Array(BenchmarkRunSummary),
  selectedRun: Schema.NullOr(BenchmarkRunDetail),
});
export type BenchmarkSnapshot = typeof BenchmarkSnapshot.Type;

export class BenchmarkInvalidRequestError extends Schema.TaggedError<BenchmarkInvalidRequestError>()(
  "BenchmarkInvalidRequestError",
  {
    message: Schema.String.check(Schema.isMaxLength(BENCHMARK_ERROR_MAX_LENGTH)),
  },
) {}

export class BenchmarkNotFoundError extends Schema.TaggedError<BenchmarkNotFoundError>()(
  "BenchmarkNotFoundError",
  {
    entity: Schema.Literals(["suite", "run", "attempt"]),
    id: Schema.String.check(Schema.isMaxLength(160)),
  },
) {
  override get message(): string {
    return `The benchmark ${this.entity} was not found.`;
  }
}

export class BenchmarkConflictError extends Schema.TaggedError<BenchmarkConflictError>()(
  "BenchmarkConflictError",
  {
    reason: Schema.Literals(["active_run", "run_active", "suite_in_use", "attempt_not_editable"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "active_run":
        return "A benchmark run is already active in this environment. Wait for it to finish or cancel it first.";
      case "run_active":
        return "This benchmark run is still active. Cancel it before deleting it.";
      case "suite_in_use":
        return "This suite has an active benchmark run. Cancel or finish that run before deleting the suite.";
      case "attempt_not_editable":
        return "This benchmark attempt cannot be edited until its run completes.";
    }
  }
}

export class BenchmarkStorageError extends Schema.TaggedError<BenchmarkStorageError>()(
  "BenchmarkStorageError",
  {
    operation: Schema.Literals([
      "list suites",
      "read suite",
      "save suite",
      "delete suite",
      "list runs",
      "read run",
      "save run",
      "delete run",
      "save attempt",
      "recover runs",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Benchmark Lab could not ${this.operation}.`;
  }
}

export const BenchmarkError = Schema.Union([
  BenchmarkInvalidRequestError,
  BenchmarkNotFoundError,
  BenchmarkConflictError,
  BenchmarkStorageError,
]);
export type BenchmarkError = typeof BenchmarkError.Type;
