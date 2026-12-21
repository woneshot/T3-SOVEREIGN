// oxlint-disable-next-line effecttsgo/node-builtin-import -- Stable opaque ids for stored benchmark records.
import * as NodeCrypto from "node:crypto";
import {
  BENCHMARK_SNAPSHOT_RUNS_MAX,
  BENCHMARK_SUITES_MAX,
  BenchmarkAttempt,
  BenchmarkAttemptId,
  type BenchmarkAttemptUpdateInput,
  type BenchmarkCancelRunInput,
  type BenchmarkCostSource,
  BenchmarkConflictError,
  type BenchmarkDeleteRunInput,
  type BenchmarkDeleteRunResult,
  type BenchmarkError,
  type BenchmarkExecutionStatus,
  BenchmarkInvalidRequestError,
  BenchmarkNotFoundError,
  BenchmarkResolvedVariant,
  BenchmarkRunId,
  type BenchmarkRunDetail,
  BenchmarkRunStatus,
  type BenchmarkRunSummary,
  type BenchmarkSnapshot,
  type BenchmarkStartRunInput,
  BenchmarkStorageError,
  type BenchmarkSubscribeInput,
  type BenchmarkSuite,
  type BenchmarkSuiteDeleteInput,
  type BenchmarkSuiteDeleteResult,
  BenchmarkSuiteDefinition,
  BenchmarkSuiteId,
  type BenchmarkSuiteSummary,
  type BenchmarkSuiteUpsertInput,
  BenchmarkTask,
  type BenchmarkThreadResult,
  BenchmarkVariant,
  type BenchmarkVerificationStatus,
  type BenchmarkResolvedMember,
  CommandId,
  type ExecutionProfileId,
  type OrchestrationMessageContext,
  type OrchestrationV2Run,
  ProjectId,
  type RunId,
  type RuntimeMode,
  type ServerSettings as ServerSettingsValue,
  TeamPresetId,
  ThreadId,
  isRuntimeModeAbove,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import { truncate } from "@t3tools/shared/String";
import {
  applyExecutionProfileToPrompt,
  mergeExecutionProfileContext,
  resolveExecutionProfile,
  type ExecutionProfileResolution,
} from "@t3tools/shared/executionProfiles";
import { applyTeamMemberToPrompt, mergeTeamMemberContext } from "@t3tools/shared/teamPresets";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageService from "../usage/UsageService.ts";
import { unsetInheritedRepositoryEnv } from "../vcs/VcsProcess.ts";
import {
  aggregateBenchmarkAttempt,
  benchmarkPricingTotals,
  benchmarkRunPlanProblem,
  benchmarkThreadCommandId,
  benchmarkThreadId,
  benchmarkThreadMessageId,
  benchmarkThreadTiming,
  benchmarkThreadTitle,
  BENCHMARK_ATTEMPT_TIMEOUT_MS,
  BENCHMARK_VERIFICATION_OUTPUT_BYTES,
  BENCHMARK_VERIFICATION_TIMEOUT_MS,
  planBenchmarkRun,
  settleBenchmarkAttempt,
  statusFromRun,
  summarizeBenchmarkThreadUsage,
  truncateBenchmarkError,
  truncateBenchmarkOutput,
  updateBenchmarkAttempt,
  type BenchmarkRunPlanItem,
} from "./BenchmarkLab.logic.ts";

const ACTIVE_RUN_STATUSES = [
  "queued",
  "running",
  "cancelling",
] as const satisfies ReadonlyArray<BenchmarkRunStatus>;
type StorageOperation = BenchmarkStorageError["operation"];

interface SuiteRow {
  readonly suite_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly description: string;
  readonly base_ref: string;
  readonly task_count: number;
  readonly variant_count: number;
  readonly config_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface SuiteSummaryRow {
  readonly suite_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly description: string;
  readonly base_ref: string;
  readonly task_count: number;
  readonly variant_count: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RunRow {
  readonly run_id: string;
  readonly suite_id: string;
  readonly project_id: string;
  readonly suite_title: string;
  readonly label: string;
  readonly status: string;
  readonly base_ref: string;
  readonly base_commit: string | null;
  readonly repeats: number;
  readonly attempt_count: number;
  readonly thread_count: number;
  readonly config_json: string;
  readonly created_at: string;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly error: string | null;
}

interface AttemptRow {
  readonly attempt_id: string;
  readonly payload_json: string;
}

const BenchmarkRunConfig = Schema.Struct({
  tasks: Schema.Array(BenchmarkTask),
  variants: Schema.Array(BenchmarkResolvedVariant),
});
const BenchmarkSuiteConfig = Schema.Struct({
  tasks: Schema.Array(BenchmarkTask),
  variants: Schema.Array(BenchmarkVariant),
});
const decodeRunConfig = Schema.decodeUnknownOption(Schema.fromJsonString(BenchmarkRunConfig));
const decodeSuiteDefinition = Schema.decodeUnknownOption(
  Schema.fromJsonString(BenchmarkSuiteDefinition),
);
const decodeAttemptPayload = Schema.decodeUnknownOption(Schema.fromJsonString(BenchmarkAttempt));
const decodeRunStatus = Schema.decodeUnknownOption(BenchmarkRunStatus);
const encodeSuiteConfig = Schema.encodeSync(Schema.fromJsonString(BenchmarkSuiteConfig));
const encodeRunConfig = Schema.encodeSync(Schema.fromJsonString(BenchmarkRunConfig));
const encodeAttemptPayload = Schema.encodeSync(Schema.fromJsonString(BenchmarkAttempt));

const isBenchmarkStorageError = Schema.is(BenchmarkStorageError);

interface ActiveThreadRegistration {
  readonly projectId: ProjectId;
  readonly runId?: RunId | undefined;
}

interface ActiveRunController {
  readonly cancelSignal: Deferred.Deferred<void>;
  readonly activeThreads: Ref.Ref<ReadonlyMap<ThreadId, ActiveThreadRegistration>>;
}

function storageEffect<A, E, R>(
  operation: StorageOperation,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, BenchmarkStorageError, R> {
  return effect.pipe(
    Effect.mapError((cause) =>
      isBenchmarkStorageError(cause) ? cause : new BenchmarkStorageError({ operation, cause }),
    ),
  );
}

function runStatusFromRow(value: string): BenchmarkRunStatus {
  const decoded = decodeRunStatus(value);
  return Option.isSome(decoded) ? decoded.value : "failed";
}

function suiteSummaryFromRow(row: SuiteSummaryRow): BenchmarkSuiteSummary {
  return {
    id: BenchmarkSuiteId.make(row.suite_id),
    projectId: ProjectId.make(row.project_id),
    title: row.title,
    description: row.description,
    baseRef: row.base_ref,
    taskCount: row.task_count,
    variantCount: row.variant_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function suiteFromRow(row: SuiteRow): Effect.Effect<BenchmarkSuite, BenchmarkStorageError> {
  const definition = decodeSuiteDefinition(row.config_json);
  if (Option.isNone(definition)) {
    return Effect.fail(
      new BenchmarkStorageError({
        operation: "read suite",
        cause: new Error("Stored benchmark suite configuration is invalid."),
      }),
    );
  }
  return Effect.succeed({
    id: BenchmarkSuiteId.make(row.suite_id),
    projectId: ProjectId.make(row.project_id),
    title: row.title,
    description: row.description,
    baseRef: row.base_ref,
    ...definition.value,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function runSummaryFromRow(row: RunRow): BenchmarkRunSummary {
  return {
    id: BenchmarkRunId.make(row.run_id),
    suiteId: BenchmarkSuiteId.make(row.suite_id),
    projectId: ProjectId.make(row.project_id),
    suiteTitle: row.suite_title,
    label: row.label,
    status: runStatusFromRow(row.status),
    baseRef: row.base_ref,
    baseCommit: row.base_commit,
    repeats: row.repeats,
    attemptCount: row.attempt_count,
    threadCount: row.thread_count,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    error: row.error,
  };
}

function isActiveRunStatus(status: BenchmarkRunStatus): boolean {
  return (ACTIVE_RUN_STATUSES as ReadonlyArray<BenchmarkRunStatus>).includes(status);
}

function activeRunError(status: BenchmarkRunStatus): string | null {
  switch (status) {
    case "cancelled":
      return "The benchmark run was cancelled.";
    case "interrupted":
      return "The benchmark run was interrupted.";
    case "failed":
      return "The benchmark run failed before it could finish.";
    default:
      return null;
  }
}

function pendingAttemptStatus(status: BenchmarkRunStatus): "failed" | "cancelled" | "interrupted" {
  switch (status) {
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    default:
      return "failed";
  }
}

function attemptFromPayload(row: AttemptRow): Option.Option<BenchmarkAttempt> {
  return decodeAttemptPayload(row.payload_json);
}

function errorText(cause: unknown): string {
  const squashed = cause instanceof Error ? cause : Cause.squash(cause as Cause.Cause<unknown>);
  const message = squashed instanceof Error ? squashed.message : String(squashed);
  return truncateBenchmarkError(message.length > 0 ? message : "The benchmark operation failed.");
}

function uniqueWarnings(warnings: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const warning of warnings) {
    const text = truncate(warning, 240);
    if (text.length === 0 || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= 12) break;
  }
  return result;
}

function elapsedMs(startedAt: string, completedAt: string): number | null {
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  return Number.isFinite(start) && Number.isFinite(end)
    ? Math.max(0, Math.round(end - start))
    : null;
}

function initialAttempt(
  runId: BenchmarkRunId,
  item: BenchmarkRunPlanItem,
  now: string,
): BenchmarkAttempt {
  return {
    id: BenchmarkAttemptId.make(`benchmark-attempt-${NodeCrypto.randomUUID()}`),
    runId,
    taskId: item.task.id,
    taskTitle: item.task.title,
    variantId: item.variant.id,
    variantLabel: item.variant.label,
    repeatIndex: item.repeatIndex,
    ordinal: item.ordinal,
    status: "queued",
    verificationStatus: item.task.verification.type === "manual" ? "pending" : "not_run",
    verdict: null,
    manualInterventions: 0,
    note: "",
    startedAt: null,
    completedAt: null,
    durationMs: null,
    usageStatus: "unavailable",
    inputTokens: null,
    cachedInputTokens: null,
    cacheCreationTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    otherInputTokens: null,
    otherOutputTokens: null,
    costUsd: null,
    costSource: null,
    acceptedThreadId: null,
    threads: item.variant.members.map((member, memberIndex) =>
      initialThreadResult({
        threadId: benchmarkThreadId(runId, item.ordinal, memberIndex),
        member,
        task: item.task,
      }),
    ),
    error: null,
    createdAt: now,
    updatedAt: now,
  };
}

function initialThreadResult(input: {
  readonly threadId: ThreadId;
  readonly member: BenchmarkResolvedMember;
  readonly task: BenchmarkTask;
}): BenchmarkThreadResult {
  return {
    threadId: input.threadId,
    memberId: input.member.memberId,
    memberName: input.member.memberName,
    executionProfileId: input.member.executionProfileId,
    modelSelection: input.member.modelSelection,
    reasoningLabel: input.member.reasoningLabel,
    runtimeMode: input.member.runtimeMode,
    interactionMode: input.member.interactionMode,
    status: "queued",
    runCount: 0,
    retries: 0,
    startedAt: null,
    completedAt: null,
    durationMs: null,
    queueWaitMs: null,
    usageStatus: "unavailable",
    inputTokens: null,
    cachedInputTokens: null,
    cacheCreationTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    otherInputTokens: null,
    otherOutputTokens: null,
    observedModels: [],
    costUsd: null,
    costSource: null,
    worktreePath: null,
    verificationStatus: input.task.verification.type === "manual" ? "pending" : "not_run",
    verificationExitCode: null,
    verificationOutput: null,
    verificationDurationMs: null,
    error: null,
  };
}

function memberPromptAndContext(input: {
  readonly taskPrompt: string;
  readonly variant: BenchmarkResolvedVariant;
  readonly member: BenchmarkResolvedMember;
}): { readonly prompt: string; readonly context: OrchestrationMessageContext } {
  const profile = {
    id: input.member.executionProfileId,
    name: input.member.profileName,
    role: input.member.profileRole,
    instructions: input.member.profileInstructions,
  };
  let prompt = applyExecutionProfileToPrompt(input.taskPrompt, profile);
  let context = mergeExecutionProfileContext(undefined, profile);
  if (
    input.variant.kind === "teamPreset" &&
    input.member.memberId !== null &&
    input.member.memberName !== null
  ) {
    const preset = {
      id: TeamPresetId.make(input.variant.targetId),
      name: input.variant.targetName,
    };
    const member = {
      id: input.member.memberId,
      name: input.member.memberName,
      instructions: input.member.memberInstructions,
    };
    prompt = applyTeamMemberToPrompt(prompt, { preset, member });
    context = mergeTeamMemberContext(context, { preset, member });
  }
  return { prompt, context };
}

function adjustedRuntimeMode(
  mode: RuntimeMode,
  ceiling: RuntimeMode | undefined,
  warnings: Array<string>,
): RuntimeMode {
  if (ceiling === undefined || !isRuntimeModeAbove(mode, ceiling)) return mode;
  warnings.push(`Runtime mode was limited to ${ceiling} by the environment policy.`);
  return ceiling;
}

function resolvedMember(input: {
  readonly resolution: ExecutionProfileResolution;
  readonly memberId: BenchmarkResolvedMember["memberId"];
  readonly memberName: string | null;
  readonly memberInstructions: string;
  readonly ceiling: RuntimeMode | undefined;
  readonly warnings: Array<string>;
}): BenchmarkResolvedMember | null {
  const { resolution } = input;
  if (
    resolution.status !== "ready" ||
    resolution.modelSelection === null ||
    resolution.provider === null
  ) {
    return null;
  }
  return {
    memberId: input.memberId,
    memberName: input.memberName,
    executionProfileId: resolution.profile.id,
    profileName: resolution.profile.name,
    profileRole: resolution.profile.role,
    profileInstructions: resolution.profile.instructions,
    memberInstructions: input.memberInstructions,
    modelSelection: resolution.modelSelection,
    reasoningPreference: resolution.profile.reasoningPreference,
    reasoningLabel: resolution.reasoning.label,
    runtimeMode: adjustedRuntimeMode(resolution.runtimeMode, input.ceiling, input.warnings),
    interactionMode: resolution.interactionMode,
  };
}

function snapshotFingerprint(snapshot: BenchmarkSnapshot): string {
  return JSON.stringify({
    suites: snapshot.suites,
    selectedSuite: snapshot.selectedSuite,
    runs: snapshot.runs,
    selectedRun: snapshot.selectedRun,
  });
}

export class BenchmarkLab extends Context.Service<
  BenchmarkLab,
  {
    readonly subscribe: (
      input: BenchmarkSubscribeInput,
    ) => Stream.Stream<BenchmarkSnapshot, BenchmarkError>;
    readonly upsertSuite: (
      input: BenchmarkSuiteUpsertInput,
    ) => Effect.Effect<BenchmarkSuite, BenchmarkError>;
    readonly deleteSuite: (
      input: BenchmarkSuiteDeleteInput,
    ) => Effect.Effect<BenchmarkSuiteDeleteResult, BenchmarkError>;
    readonly startRun: (
      input: BenchmarkStartRunInput,
    ) => Effect.Effect<BenchmarkRunDetail, BenchmarkError>;
    readonly cancelRun: (
      input: BenchmarkCancelRunInput,
    ) => Effect.Effect<BenchmarkRunDetail, BenchmarkError>;
    readonly updateAttempt: (
      input: BenchmarkAttemptUpdateInput,
    ) => Effect.Effect<BenchmarkRunDetail, BenchmarkError>;
    readonly deleteRun: (
      input: BenchmarkDeleteRunInput,
    ) => Effect.Effect<BenchmarkDeleteRunResult, BenchmarkError>;
  }
>()("t3/benchmarks/BenchmarkLab") {}

const make = Effect.gen(function* () {
  const serviceScope = yield* Effect.scope;
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectService.ProjectService;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const adapterRegistry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const processes = yield* ProcessRunner.ProcessRunner;
  const usage = yield* UsageService.UsageService;
  const hostEnvironment = yield* HostProcess.Environment;
  const hostPlatform = yield* HostProcess.Platform;

  const revisionRef = yield* Ref.make(0);
  const changes = yield* PubSub.sliding<void>(1);
  const controllers = yield* Ref.make<ReadonlyMap<BenchmarkRunId, ActiveRunController>>(new Map());
  const mutationLock = yield* Semaphore.make(1);

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const notifyChanged = Effect.gen(function* () {
    yield* Ref.update(revisionRef, (revision) => revision + 1);
    yield* PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  });

  const readSuiteRows = (suiteId: BenchmarkSuiteId) =>
    storageEffect(
      "read suite",
      sql<SuiteRow>`
        SELECT suite_id, project_id, title, description, base_ref, task_count, variant_count,
               config_json, created_at, updated_at
        FROM benchmark_suites
        WHERE suite_id = ${suiteId}
      `,
    );

  const readSuite = Effect.fn("BenchmarkLab.readSuite")(function* (
    suiteId: BenchmarkSuiteId,
    projectId: ProjectId,
  ) {
    const row = (yield* readSuiteRows(suiteId))[0];
    if (row === undefined || row.project_id !== projectId) return null;
    return yield* suiteFromRow(row);
  });

  const listSuiteSummaries = (projectId: ProjectId) =>
    storageEffect(
      "list suites",
      sql<SuiteSummaryRow>`
        SELECT suite_id, project_id, title, description, base_ref, task_count, variant_count,
               created_at, updated_at
        FROM benchmark_suites
        WHERE project_id = ${projectId}
        ORDER BY updated_at DESC, suite_id ASC
        LIMIT ${BENCHMARK_SUITES_MAX}
      `,
    ).pipe(Effect.map((rows) => rows.map(suiteSummaryFromRow)));

  const listRunRows = (projectId: ProjectId, suiteId?: BenchmarkSuiteId) =>
    storageEffect(
      "list runs",
      suiteId === undefined
        ? sql<RunRow>`
            SELECT run_id, suite_id, project_id, suite_title, label, status, base_ref,
                   base_commit, repeats, attempt_count, thread_count, config_json, created_at,
                   started_at, completed_at, error
            FROM benchmark_runs
            WHERE project_id = ${projectId}
            ORDER BY created_at DESC, rowid DESC
            LIMIT ${BENCHMARK_SNAPSHOT_RUNS_MAX}
          `
        : sql<RunRow>`
            SELECT run_id, suite_id, project_id, suite_title, label, status, base_ref,
                   base_commit, repeats, attempt_count, thread_count, config_json, created_at,
                   started_at, completed_at, error
            FROM benchmark_runs
            WHERE project_id = ${projectId} AND suite_id = ${suiteId}
            ORDER BY created_at DESC, rowid DESC
            LIMIT ${BENCHMARK_SNAPSHOT_RUNS_MAX}
          `,
    );

  const readRunRow = (runId: BenchmarkRunId) =>
    storageEffect(
      "read run",
      sql<RunRow>`
        SELECT run_id, suite_id, project_id, suite_title, label, status, base_ref,
               base_commit, repeats, attempt_count, thread_count, config_json, created_at,
               started_at, completed_at, error
        FROM benchmark_runs
        WHERE run_id = ${runId}
      `,
    ).pipe(Effect.map((rows) => rows[0] ?? null));

  const latestRunRowForSuite = (suiteId: BenchmarkSuiteId, projectId: ProjectId) =>
    storageEffect(
      "read run",
      sql<RunRow>`
        SELECT run_id, suite_id, project_id, suite_title, label, status, base_ref,
               base_commit, repeats, attempt_count, thread_count, config_json, created_at,
               started_at, completed_at, error
        FROM benchmark_runs
        WHERE project_id = ${projectId} AND suite_id = ${suiteId}
        ORDER BY created_at DESC, rowid DESC
        LIMIT 1
      `,
    ).pipe(Effect.map((rows) => rows[0] ?? null));

  const readAttemptRows = (runId: BenchmarkRunId) =>
    storageEffect(
      "read run",
      sql<AttemptRow>`
        SELECT attempt_id, payload_json
        FROM benchmark_attempts
        WHERE run_id = ${runId}
        ORDER BY ordinal ASC
      `,
    );

  const buildRunDetail: (row: RunRow) => Effect.Effect<BenchmarkRunDetail, BenchmarkStorageError> =
    Effect.fn("BenchmarkLab.buildRunDetail")(function* (row: RunRow) {
      const config = decodeRunConfig(row.config_json);
      if (Option.isNone(config)) {
        return yield* new BenchmarkStorageError({
          operation: "read run",
          cause: new Error("Stored benchmark run configuration is invalid."),
        });
      }
      const attemptRows = yield* readAttemptRows(BenchmarkRunId.make(row.run_id));
      const attempts: Array<BenchmarkAttempt> = [];
      for (const attemptRow of attemptRows) {
        const attempt = attemptFromPayload(attemptRow);
        if (Option.isNone(attempt)) {
          return yield* new BenchmarkStorageError({
            operation: "read run",
            cause: new Error("Stored benchmark attempt is invalid."),
          });
        }
        attempts.push(attempt.value);
      }
      return {
        run: runSummaryFromRow(row),
        tasks: config.value.tasks,
        variants: config.value.variants,
        attempts,
      } satisfies BenchmarkRunDetail;
    });

  const readRunDetail: (
    runId: BenchmarkRunId,
  ) => Effect.Effect<BenchmarkRunDetail | null, BenchmarkStorageError> = Effect.fn(
    "BenchmarkLab.readRunDetail",
  )(function* (runId: BenchmarkRunId) {
    const row = yield* readRunRow(runId);
    if (row === null) return null;
    return yield* buildRunDetail(row);
  });

  const readRunDetailOrFail = (
    runId: BenchmarkRunId,
  ): Effect.Effect<BenchmarkRunDetail, BenchmarkStorageError | BenchmarkNotFoundError> =>
    readRunDetail(runId).pipe(
      Effect.filterOrFail(
        (detail): detail is BenchmarkRunDetail => detail !== null,
        () => new BenchmarkNotFoundError({ entity: "run", id: runId }),
      ),
    );

  const saveAttemptRow = (attempt: BenchmarkAttempt) =>
    storageEffect(
      "save attempt",
      sql`
        UPDATE benchmark_attempts
        SET status = ${attempt.status},
            verification_status = ${attempt.verificationStatus},
            started_at = ${attempt.startedAt},
            completed_at = ${attempt.completedAt},
            payload_json = ${encodeAttemptPayload(attempt)}
        WHERE attempt_id = ${attempt.id} AND run_id = ${attempt.runId}
      `,
    );

  const insertAttemptRow = (attempt: BenchmarkAttempt) =>
    storageEffect(
      "save attempt",
      sql`
        INSERT INTO benchmark_attempts (
          attempt_id, run_id, task_id, variant_id, repeat_index, ordinal, status,
          verification_status, created_at, started_at, completed_at, payload_json
        ) VALUES (
          ${attempt.id}, ${attempt.runId}, ${attempt.taskId}, ${attempt.variantId},
          ${attempt.repeatIndex}, ${attempt.ordinal}, ${attempt.status},
          ${attempt.verificationStatus}, ${attempt.createdAt}, ${attempt.startedAt},
          ${attempt.completedAt}, ${encodeAttemptPayload(attempt)}
        )
      `,
    );

  const readSnapshot = Effect.fn("BenchmarkLab.readSnapshot")(function* (
    input: BenchmarkSubscribeInput,
  ) {
    const generatedAt = yield* nowIso;
    const suites = yield* listSuiteSummaries(input.projectId);
    const suiteId = input.suiteId ?? suites[0]?.id;
    const runRows = yield* listRunRows(input.projectId, suiteId);
    const selectedSuite = suiteId === undefined ? null : yield* readSuite(suiteId, input.projectId);
    let selectedRun: BenchmarkRunDetail | null = null;
    if (input.runId !== undefined) {
      const row = yield* readRunRow(input.runId);
      if (row !== null && row.project_id === input.projectId) {
        selectedRun = yield* buildRunDetail(row);
      }
    } else if (suiteId !== undefined) {
      const row = yield* latestRunRowForSuite(suiteId, input.projectId);
      if (row !== null) selectedRun = yield* buildRunDetail(row);
    }
    const fallbackSuite =
      selectedSuite === null && selectedRun !== null
        ? yield* readSuite(selectedRun.run.suiteId, input.projectId)
        : null;
    const revision = yield* Ref.get(revisionRef);
    return {
      revision,
      generatedAt,
      suites,
      selectedSuite: selectedSuite ?? fallbackSuite,
      runs: runRows.map(runSummaryFromRow),
      selectedRun,
    } satisfies BenchmarkSnapshot;
  });

  const settlePendingAttempts = Effect.fn("BenchmarkLab.settlePendingAttempts")(function* (
    runId: BenchmarkRunId,
    status: "failed" | "cancelled" | "interrupted",
    error: string | null,
  ) {
    const terminalStatus = pendingAttemptStatus(status);
    const terminalError = error ?? activeRunError(status);
    const rows = yield* readAttemptRows(runId);
    const settledAt = yield* nowIso;
    for (const row of rows) {
      const decoded = attemptFromPayload(row);
      if (Option.isNone(decoded)) continue;
      const next = settleBenchmarkAttempt({
        attempt: decoded.value,
        status: terminalStatus,
        settledAt,
        error: terminalError,
      });
      if (next === null) continue;
      yield* saveAttemptRow(next);
    }
  });

  const finalizeRun = Effect.fn("BenchmarkLab.finalizeRun")(function* (
    runId: BenchmarkRunId,
    status: "completed" | "failed" | "cancelled" | "interrupted",
    error: string | null,
  ) {
    const completedAt = yield* nowIso;
    const updated = yield* storageEffect(
      "save run",
      sql<{ readonly run_id: string }>`
        UPDATE benchmark_runs
        SET status = ${status}, completed_at = COALESCE(completed_at, ${completedAt}),
            error = ${error}
        WHERE run_id = ${runId} AND status IN ('queued', 'running', 'cancelling')
        RETURNING run_id
      `,
    );
    if (updated.length === 0) return;
    if (status !== "completed") {
      yield* settlePendingAttempts(runId, status, error);
    }
    yield* notifyChanged;
  });

  const recoverInterruptedRuns = Effect.gen(function* () {
    const rows = yield* storageEffect(
      "recover runs",
      sql<{ readonly run_id: string; readonly status: string }>`
        SELECT run_id, status
        FROM benchmark_runs
        WHERE status IN ('queued', 'running', 'cancelling')
      `,
    );
    if (rows.length === 0) return;
    const recoveredAt = yield* nowIso;
    for (const row of rows) {
      const runId = BenchmarkRunId.make(row.run_id);
      const wasCancelling = row.status === "cancelling";
      const status = wasCancelling ? "cancelled" : "interrupted";
      const error = wasCancelling
        ? "The benchmark run was cancelled before the server restarted."
        : "The server restarted before the benchmark run finished.";
      const attempts = yield* readAttemptRows(runId);
      yield* storageEffect(
        "recover runs",
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              UPDATE benchmark_runs
              SET status = ${status}, completed_at = COALESCE(completed_at, ${recoveredAt}),
                  error = COALESCE(error, ${error})
              WHERE run_id = ${runId}
            `;
            for (const attemptRow of attempts) {
              const decoded = attemptFromPayload(attemptRow);
              if (Option.isNone(decoded)) {
                yield* sql`
                  UPDATE benchmark_attempts
                  SET status = ${status}, completed_at = COALESCE(completed_at, ${recoveredAt})
                  WHERE attempt_id = ${attemptRow.attempt_id}
                `;
                continue;
              }
              const next = settleBenchmarkAttempt({
                attempt: decoded.value,
                status: wasCancelling ? "cancelled" : "interrupted",
                settledAt: recoveredAt,
                error,
              });
              if (next === null) continue;
              yield* sql`
                UPDATE benchmark_attempts
                SET status = ${next.status}, verification_status = ${next.verificationStatus},
                    completed_at = ${next.completedAt}, payload_json = ${encodeAttemptPayload(next)}
                WHERE attempt_id = ${next.id} AND run_id = ${next.runId}
              `;
            }
          }),
        ),
      );
    }
  });

  yield* recoverInterruptedRuns.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Benchmark Lab could not recover interrupted runs", { cause }),
    ),
  );

  const resolveVariants = Effect.fn("BenchmarkLab.resolveVariants")(function* (input: {
    readonly suite: BenchmarkSuite;
    readonly settings: ServerSettingsValue;
    readonly ceiling: RuntimeMode | undefined;
    readonly workspaceRoot: string;
  }) {
    const { suite, settings, workspaceRoot } = input;
    const profilesById = new Map(
      settings.executionProfiles.map((profile) => [profile.id, profile]),
    );
    const variantDefinitions: Array<
      | {
          readonly variant: BenchmarkSuite["variants"][number];
          readonly kind: "executionProfile";
          readonly targetId: string;
          readonly targetName: string;
          readonly profileIds: ReadonlyArray<ExecutionProfileId>;
        }
      | {
          readonly variant: BenchmarkSuite["variants"][number];
          readonly kind: "teamPreset";
          readonly targetId: string;
          readonly targetName: string;
          readonly profileIds: ReadonlyArray<ExecutionProfileId>;
          readonly preset: (typeof settings.teamPresets)[number];
        }
    > = [];
    for (const variant of suite.variants) {
      const target = variant.target;
      if (target.kind === "executionProfile") {
        const profile = profilesById.get(target.executionProfileId);
        if (profile === undefined) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(
              `Variant "${variant.label}": execution profile ${target.executionProfileId} was not found.`,
            ),
          });
        }
        variantDefinitions.push({
          variant,
          kind: "executionProfile",
          targetId: profile.id,
          targetName: profile.name,
          profileIds: [profile.id],
        });
      } else {
        const teamPresetId = target.teamPresetId;
        const preset = settings.teamPresets.find((candidate) => candidate.id === teamPresetId);
        if (preset === undefined) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(
              `Variant "${variant.label}": team preset ${teamPresetId} was not found.`,
            ),
          });
        }
        variantDefinitions.push({
          variant,
          kind: "teamPreset",
          targetId: preset.id,
          targetName: preset.name,
          preset,
          profileIds: preset.members.map((member) => member.profileId),
        });
      }
    }

    const uniqueProfileIds = [...new Set(variantDefinitions.flatMap((item) => item.profileIds))];
    let providers = yield* providerRegistry.getProviders.pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Benchmark Lab could not read provider availability", { cause }),
      ),
      Effect.mapError(
        () =>
          new BenchmarkInvalidRequestError({
            message: "Provider availability could not be read.",
          }),
      ),
    );
    const resolveProfiles = (currentProviders: typeof providers) => {
      const resolutions = new Map<ExecutionProfileId, ExecutionProfileResolution>();
      for (const profileId of uniqueProfileIds) {
        const profile = profilesById.get(profileId);
        if (profile === undefined) continue;
        resolutions.set(
          profileId,
          resolveExecutionProfile({
            profile,
            providers: currentProviders,
            settings,
            projectId: suite.projectId,
            cwd: workspaceRoot,
          }),
        );
      }
      return resolutions;
    };
    let resolutions = resolveProfiles(providers);
    const unresolved = [...resolutions.values()].filter(
      (resolution) => resolution.status !== "ready",
    );
    if (unresolved.length > 0) {
      const scanCwd = yield* projects
        .workspaceScanDirectory(workspaceRoot)
        .pipe(Effect.orElseSucceed(() => workspaceRoot));
      const candidates = providers.filter((provider) => {
        if (!provider.enabled) return false;
        return unresolved.some((resolution) => {
          if (
            resolution.profile.modelSelection !== null &&
            provider.instanceId !== resolution.profile.modelSelection.instanceId
          ) {
            return false;
          }
          const snapshot = provider.workspaceSnapshots?.find(
            (entry) => entry.cwd === workspaceRoot,
          );
          return snapshot === undefined || snapshot.modelsPending === true;
        });
      });
      if (candidates.length > 0) {
        yield* Effect.forEach(
          candidates,
          (provider) =>
            providerRegistry.refreshWorkspaceSnapshot({
              instanceId: provider.instanceId,
              cwd: workspaceRoot,
              scanCwd,
            }),
          { concurrency: "unbounded", discard: true },
        ).pipe(Effect.ignore);
        providers = yield* providerRegistry.getProviders.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Benchmark Lab could not read provider availability", { cause }),
          ),
          Effect.mapError(
            () =>
              new BenchmarkInvalidRequestError({
                message: "Provider availability could not be read.",
              }),
          ),
        );
        resolutions = resolveProfiles(providers);
      }
    }

    const adapterIds = yield* adapterRegistry.list().pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Benchmark Lab could not read provider adapters", { cause }),
      ),
      Effect.mapError(
        () =>
          new BenchmarkInvalidRequestError({
            message: "Provider adapters could not be read.",
          }),
      ),
    );
    const ceiling = input.ceiling;
    const resolvedVariants: Array<BenchmarkResolvedVariant> = [];
    for (const definition of variantDefinitions) {
      const warnings: Array<string> = [];
      const members: Array<BenchmarkResolvedMember> = [];
      if (definition.kind === "executionProfile") {
        const resolution = resolutions.get(definition.profileIds[0]!);
        const profile = profilesById.get(definition.profileIds[0]!);
        if (resolution === undefined || resolution.status !== "ready" || profile === undefined) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(
              `Variant "${definition.variant.label}": ${resolution?.reasons[0] ?? "the execution profile is unavailable"}.`,
            ),
          });
        }
        if (
          resolution.modelSelection === null ||
          !adapterIds.includes(resolution.provider!.instanceId)
        ) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(
              `Variant "${definition.variant.label}": the selected provider has no orchestration adapter.`,
            ),
          });
        }
        for (const warning of resolution.warnings) warnings.push(`${profile.name}: ${warning}`);
        const member = resolvedMember({
          resolution,
          memberId: null,
          memberName: null,
          memberInstructions: "",
          ceiling,
          warnings,
        });
        if (member === null) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(
              `Variant "${definition.variant.label}": the execution profile could not be resolved.`,
            ),
          });
        }
        members.push(member);
      } else {
        for (const presetMember of definition.preset.members) {
          const resolution = resolutions.get(presetMember.profileId);
          if (resolution === undefined || resolution.status !== "ready") {
            return yield* new BenchmarkInvalidRequestError({
              message: truncateBenchmarkError(
                `Variant "${definition.variant.label}", member "${presetMember.name}": ${resolution?.reasons[0] ?? "the execution profile is unavailable"}.`,
              ),
            });
          }
          if (
            resolution.modelSelection === null ||
            !adapterIds.includes(resolution.provider!.instanceId)
          ) {
            return yield* new BenchmarkInvalidRequestError({
              message: truncateBenchmarkError(
                `Variant "${definition.variant.label}", member "${presetMember.name}": the selected provider has no orchestration adapter.`,
              ),
            });
          }
          for (const warning of resolution.warnings) {
            warnings.push(`${presetMember.name}: ${warning}`);
          }
          const member = resolvedMember({
            resolution,
            memberId: presetMember.id,
            memberName: presetMember.name,
            memberInstructions: presetMember.instructions,
            ceiling,
            warnings,
          });
          if (member === null) {
            return yield* new BenchmarkInvalidRequestError({
              message: truncateBenchmarkError(
                `Variant "${definition.variant.label}", member "${presetMember.name}": the profile could not be resolved.`,
              ),
            });
          }
          members.push(member);
        }
      }
      if (members.length === 0) {
        return yield* new BenchmarkInvalidRequestError({
          message: truncateBenchmarkError(
            `Variant "${definition.variant.label}" has no runnable members.`,
          ),
        });
      }
      resolvedVariants.push({
        id: definition.variant.id,
        label: definition.variant.label,
        kind: definition.kind,
        targetId: definition.targetId,
        targetName: definition.targetName,
        members,
        warnings: uniqueWarnings(warnings),
      });
    }
    return resolvedVariants;
  });

  const upsertSuite = Effect.fn("BenchmarkLab.upsertSuite")(function* (
    input: BenchmarkSuiteUpsertInput,
  ) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const project = yield* projects.getById(input.projectId).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Benchmark Lab could not read a project", { cause }),
          ),
          Effect.mapError(
            () =>
              new BenchmarkInvalidRequestError({
                message: "The project could not be read.",
              }),
          ),
        );
        if (Option.isNone(project)) {
          return yield* new BenchmarkInvalidRequestError({
            message: "The project was not found.",
          });
        }
        const existingRows = input.suiteId === undefined ? [] : yield* readSuiteRows(input.suiteId);
        const existing = existingRows[0];
        if (existing !== undefined && existing.project_id !== input.projectId) {
          return yield* new BenchmarkInvalidRequestError({
            message: "That benchmark suite belongs to another project.",
          });
        }
        if (existing === undefined) {
          const counts = yield* storageEffect(
            "list suites",
            sql<{ readonly count: number }>`
              SELECT COUNT(*) AS count FROM benchmark_suites WHERE project_id = ${input.projectId}
            `,
          );
          if ((counts[0]?.count ?? 0) >= BENCHMARK_SUITES_MAX) {
            return yield* new BenchmarkInvalidRequestError({
              message: `A project can keep at most ${BENCHMARK_SUITES_MAX} benchmark suites.`,
            });
          }
        }
        const suiteId =
          input.suiteId ?? BenchmarkSuiteId.make(`benchmark-suite-${NodeCrypto.randomUUID()}`);
        const updatedAt = yield* nowIso;
        const createdAt = existing?.created_at ?? updatedAt;
        const description = input.description.trim();
        const configJson = encodeSuiteConfig({ tasks: input.tasks, variants: input.variants });
        yield* storageEffect(
          "save suite",
          sql`
            INSERT INTO benchmark_suites (
              suite_id, project_id, title, description, base_ref, task_count, variant_count,
              config_json, created_at, updated_at
            ) VALUES (
              ${suiteId}, ${input.projectId}, ${input.title}, ${description}, ${input.baseRef},
              ${input.tasks.length}, ${input.variants.length}, ${configJson}, ${createdAt},
              ${updatedAt}
            )
            ON CONFLICT(suite_id) DO UPDATE SET
              title = excluded.title,
              description = excluded.description,
              base_ref = excluded.base_ref,
              task_count = excluded.task_count,
              variant_count = excluded.variant_count,
              config_json = excluded.config_json,
              updated_at = excluded.updated_at
          `,
        );
        yield* notifyChanged;
        return {
          id: suiteId,
          projectId: input.projectId,
          title: input.title,
          description,
          baseRef: input.baseRef,
          tasks: input.tasks,
          variants: input.variants,
          createdAt,
          updatedAt,
        } satisfies BenchmarkSuite;
      }),
    );
  });

  const deleteSuite = Effect.fn("BenchmarkLab.deleteSuite")(function* (
    input: BenchmarkSuiteDeleteInput,
  ) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const suiteRows = yield* storageEffect(
          "read suite",
          sql<{ readonly suite_id: string }>`
            SELECT suite_id FROM benchmark_suites WHERE suite_id = ${input.suiteId}
          `,
        );
        if (suiteRows.length === 0) {
          return yield* new BenchmarkNotFoundError({
            entity: "suite",
            id: input.suiteId,
          });
        }
        const active = yield* storageEffect(
          "list runs",
          sql<{ readonly run_id: string }>`
            SELECT run_id
            FROM benchmark_runs
            WHERE suite_id = ${input.suiteId} AND status IN ('queued', 'running', 'cancelling')
            LIMIT 1
          `,
        );
        if (active.length > 0) {
          return yield* new BenchmarkConflictError({ reason: "suite_in_use" });
        }
        yield* storageEffect(
          "delete suite",
          sql`DELETE FROM benchmark_suites WHERE suite_id = ${input.suiteId}`,
        );
        yield* notifyChanged;
        return { suiteId: input.suiteId } satisfies BenchmarkSuiteDeleteResult;
      }),
    );
  });

  const interruptActiveThread = Effect.fn("BenchmarkLab.interruptThread")(function* (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly reason: string;
  }) {
    yield* threads
      .interruptThread({
        projectId: input.projectId,
        threadId: input.threadId,
        runId: input.runId,
        commandId: CommandId.make(`benchmark-cancel-${NodeCrypto.randomUUID()}`),
        followRestart: true,
        reason: input.reason,
      })
      .pipe(Effect.ignore);
  });

  const executeMember = Effect.fn("BenchmarkLab.executeMember")(function* (input: {
    readonly runId: BenchmarkRunId;
    readonly projectId: ProjectId;
    readonly item: BenchmarkRunPlanItem;
    readonly memberIndex: number;
    readonly member: BenchmarkResolvedMember;
    readonly baseCommit: string;
    readonly controller: ActiveRunController;
  }) {
    const { runId, projectId, item, member, controller } = input;
    const threadId = benchmarkThreadId(runId, item.ordinal, input.memberIndex);
    const commandId = benchmarkThreadCommandId(runId, item.ordinal, input.memberIndex);
    const messageId = benchmarkThreadMessageId(runId, item.ordinal, input.memberIndex);
    const startedAt = yield* nowIso;
    let threadResult = initialThreadResult({
      threadId,
      member,
      task: item.task,
    });

    const registerActive = (activeRunId?: RunId) =>
      Ref.update(controller.activeThreads, (current) => {
        const next = new Map(current);
        next.set(threadId, { projectId, runId: activeRunId });
        return next;
      });
    const unregisterActive = () =>
      Ref.update(controller.activeThreads, (current) => {
        if (!current.has(threadId)) return current;
        const next = new Map(current);
        next.delete(threadId);
        return next;
      });

    return yield* Effect.gen(function* () {
      if (yield* Deferred.isDone(controller.cancelSignal)) {
        const completedAt = yield* nowIso;
        return {
          ...threadResult,
          status: "cancelled",
          completedAt,
          error: "The benchmark run was cancelled.",
          verificationStatus: "skipped",
        } satisfies BenchmarkThreadResult;
      }

      yield* registerActive();
      const { prompt, context } = memberPromptAndContext({
        taskPrompt: item.task.prompt,
        variant: item.variant,
        member,
      });
      const title = benchmarkThreadTitle({
        variant: item.variant,
        member: { memberName: member.memberName },
        taskTitle: item.task.title,
      });

      const launched = yield* launches.launch({
        commandId,
        threadId,
        projectId,
        title,
        titleRenamed: true,
        modelSelection: member.modelSelection,
        runtimeMode: member.runtimeMode,
        interactionMode: member.interactionMode,
        workspaceStrategy: {
          type: "worktree",
          baseRef: input.baseCommit,
          startFromOrigin: false,
        },
        initialMessage: {
          messageId,
          text: prompt,
          attachments: [],
          context,
        },
        createdBy: "system",
        creationSource: "server",
      });
      const run =
        launched.projection.runs.find((candidate) => candidate.userMessageId === messageId) ??
        launched.projection.runs.at(-1);
      if (run === undefined) {
        throw new Error("The benchmark thread started without a run.");
      }
      yield* registerActive(run.id);

      const waitOutcome = yield* Effect.race(
        threads
          .waitForThread({
            projectId,
            threadId,
            runId: run.id,
            untilDelegatedWorkSettled: true,
            timeoutMs: BENCHMARK_ATTEMPT_TIMEOUT_MS,
          })
          .pipe(Effect.map((waited) => ({ tag: "waited" as const, waited }))),
        Deferred.await(controller.cancelSignal).pipe(Effect.as({ tag: "cancelled" as const })),
      );

      let completionStatus: BenchmarkExecutionStatus;
      let completionError: string | null = null;
      let finalRun: OrchestrationV2Run | null = run;
      if (waitOutcome.tag === "cancelled") {
        completionStatus = "cancelled";
        completionError = "The benchmark run was cancelled.";
        yield* interruptActiveThread({
          projectId,
          threadId,
          runId: run.id,
          reason: "Benchmark run cancelled.",
        });
        yield* threads
          .waitForThread({
            projectId,
            threadId,
            runId: run.id,
            timeoutMs: 5_000,
          })
          .pipe(Effect.ignore);
      } else if (waitOutcome.waited.timedOut) {
        completionStatus = "timed_out";
        completionError = "The benchmark thread timed out.";
        yield* interruptActiveThread({
          projectId,
          threadId,
          runId: run.id,
          reason: "Benchmark thread timed out.",
        });
        yield* threads
          .waitForThread({
            projectId,
            threadId,
            runId: run.id,
            timeoutMs: 5_000,
          })
          .pipe(Effect.ignore);
      } else {
        finalRun = waitOutcome.waited.resultRun ?? waitOutcome.waited.run ?? run;
        completionStatus = statusFromRun(finalRun.status);
        if (completionStatus !== "completed") {
          completionError =
            completionStatus === "cancelled"
              ? "The benchmark thread was cancelled."
              : completionStatus === "interrupted"
                ? "The benchmark thread was interrupted."
                : "The benchmark thread failed.";
        }
      }

      if (completionStatus === "failed" && finalRun !== null) {
        const failedItems = yield* threads
          .getThreadRecords(threadId, ["turnItems"], {
            turnItemRunId: finalRun.id,
            turnItemTypes: ["error"],
            turnItemStatuses: ["failed"],
          })
          .pipe(
            Effect.map(({ turnItems }) => {
              const failure = latestRootProviderFailure(finalRun, turnItems);
              return failure?.message ?? null;
            }),
            Effect.orElseSucceed(() => null),
          );
        if (failedItems !== null) completionError = truncateBenchmarkError(failedItems);
      }

      const records = yield* threads
        .getThreadRecords(threadId, ["runs", "providerTurns"])
        .pipe(Effect.orElseSucceed(() => null));
      const runs = records?.runs ?? [];
      const providerTurns = records?.providerTurns ?? [];
      const completedAt = yield* nowIso;
      const timing = benchmarkThreadTiming({ runs, startedAt, completedAt });
      const usageSummary = summarizeBenchmarkThreadUsage(providerTurns);
      let costUsd: number | null = null;
      let costSource: BenchmarkCostSource | null = null;
      if (usageSummary.usageStatus !== "unavailable" && usageSummary.observedModels.length === 1) {
        const pricingTotals = benchmarkPricingTotals(usageSummary);
        if (pricingTotals !== null) {
          const priced = yield* usage
            .priceModelUsage({
              model: usageSummary.observedModels[0]!,
              totals: pricingTotals.totals,
            })
            .pipe(Effect.orElseSucceed(() => null));
          if (priced !== null && priced.costUsd !== null && priced.costSource !== null) {
            costUsd = priced.costUsd;
            costSource = priced.costSource;
          }
        }
      }

      let verificationStatus: BenchmarkVerificationStatus =
        item.task.verification.type === "manual" ? "pending" : "not_run";
      let verificationExitCode: number | null = null;
      let verificationOutput: string | null = null;
      let verificationDurationMs: number | null = null;
      let verificationError: string | null = null;
      const latestShell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      const worktreePath = latestShell?.worktreePath ?? launched.projection.thread.worktreePath;

      if (completionStatus === "completed" && item.task.verification.type === "command") {
        if (worktreePath === null) {
          verificationStatus = "error";
          verificationError = "The benchmark thread has no worktree to verify.";
        } else if (yield* Deferred.isDone(controller.cancelSignal)) {
          verificationStatus = "skipped";
          completionStatus = "cancelled";
          completionError = "The benchmark run was cancelled.";
        } else {
          const verificationStarted = yield* Clock.currentTimeMillis;
          const verificationOutcome = yield* Effect.race(
            processes
              .run({
                command: item.task.verification.command,
                args: [],
                runInShell: true,
                cwd: worktreePath,
                env: {
                  ...hostEnvironment,
                  ...unsetInheritedRepositoryEnv(hostEnvironment, hostPlatform),
                },
                timeout: Duration.millis(BENCHMARK_VERIFICATION_TIMEOUT_MS),
                timeoutBehavior: "timedOutResult",
                maxOutputBytes: BENCHMARK_VERIFICATION_OUTPUT_BYTES,
                outputMode: "truncate",
              })
              .pipe(Effect.map((output) => ({ tag: "ran" as const, output }))),
            Deferred.await(controller.cancelSignal).pipe(Effect.as({ tag: "cancelled" as const })),
          ).pipe(Effect.catchCause((cause) => Effect.succeed({ tag: "failed" as const, cause })));
          const verificationFinished = yield* Clock.currentTimeMillis;
          verificationDurationMs = Math.max(
            0,
            Math.round(verificationFinished - verificationStarted),
          );
          if (verificationOutcome.tag === "cancelled") {
            verificationStatus = "skipped";
            completionStatus = "cancelled";
            completionError = "The benchmark run was cancelled.";
          } else if (verificationOutcome.tag === "failed") {
            verificationStatus = "error";
            verificationError = truncateBenchmarkError(
              `Verification could not run: ${errorText(verificationOutcome.cause)}`,
            );
          } else {
            const output = verificationOutcome.output;
            verificationExitCode = output.code ?? null;
            verificationOutput = truncateBenchmarkOutput(
              [output.stdout, output.stderr].filter((part) => part.trim().length > 0).join("\n"),
            );
            if (output.timedOut) verificationStatus = "timed_out";
            else verificationStatus = output.code === 0 ? "passed" : "failed";
          }
        }
      }

      threadResult = {
        ...threadResult,
        modelSelection: member.modelSelection,
        status: completionStatus,
        runCount: timing.runCount,
        retries: timing.retries,
        startedAt,
        completedAt,
        durationMs: timing.durationMs,
        queueWaitMs: timing.queueWaitMs,
        usageStatus: usageSummary.usageStatus,
        inputTokens: usageSummary.inputTokens,
        cachedInputTokens: usageSummary.cachedInputTokens,
        cacheCreationTokens: usageSummary.cacheCreationTokens,
        outputTokens: usageSummary.outputTokens,
        reasoningTokens: usageSummary.reasoningTokens,
        otherInputTokens: usageSummary.otherInputTokens,
        otherOutputTokens: usageSummary.otherOutputTokens,
        observedModels: usageSummary.observedModels,
        costUsd,
        costSource,
        worktreePath,
        verificationStatus,
        verificationExitCode,
        verificationOutput,
        verificationDurationMs,
        error:
          completionError !== null
            ? truncateBenchmarkError(completionError)
            : verificationError !== null
              ? truncateBenchmarkError(verificationError)
              : null,
      };
      return threadResult;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          const completedAt = yield* nowIso;
          const cancelled = yield* Deferred.isDone(controller.cancelSignal);
          return {
            ...threadResult,
            status: cancelled ? "cancelled" : "failed",
            completedAt,
            verificationStatus: "skipped",
            error: truncateBenchmarkError(
              cancelled ? "The benchmark run was cancelled." : errorText(cause),
            ),
          } satisfies BenchmarkThreadResult;
        }),
      ),
      Effect.ensuring(unregisterActive()),
    );
  });

  const executeAttempt = Effect.fn("BenchmarkLab.executeAttempt")(function* (input: {
    readonly runId: BenchmarkRunId;
    readonly projectId: ProjectId;
    readonly item: BenchmarkRunPlanItem;
    readonly attempt: BenchmarkAttempt;
    readonly baseCommit: string;
    readonly controller: ActiveRunController;
  }) {
    const startedAt = yield* nowIso;
    let current: BenchmarkAttempt = {
      ...input.attempt,
      status: "running",
      startedAt,
      updatedAt: startedAt,
      error: null,
    };
    yield* saveAttemptRow(current);
    yield* notifyChanged;

    const progressLock = yield* Semaphore.make(1);
    const recordMemberResult = (memberIndex: number, result: BenchmarkThreadResult) =>
      progressLock.withPermits(1)(
        Effect.gen(function* () {
          const updatedAt = yield* nowIso;
          current = {
            ...current,
            threads: current.threads.map((thread, index) =>
              index === memberIndex ? result : thread,
            ),
            updatedAt,
          };
          yield* saveAttemptRow(current);
          yield* notifyChanged;
        }),
      );
    const threadInputs = input.item.variant.members.map((member, memberIndex) => ({
      member,
      memberIndex,
    }));
    const threads = yield* Effect.forEach(
      threadInputs,
      ({ member, memberIndex }) =>
        executeMember({
          runId: input.runId,
          projectId: input.projectId,
          item: input.item,
          memberIndex,
          member,
          baseCommit: input.baseCommit,
          controller: input.controller,
        }).pipe(Effect.tap((result) => recordMemberResult(memberIndex, result))),
      { concurrency: "unbounded" },
    );
    const completedAt = yield* nowIso;
    const cancelled = yield* Deferred.isDone(input.controller.cancelSignal);
    const aggregate = aggregateBenchmarkAttempt({
      threads,
      durationMs: elapsedMs(startedAt, completedAt),
      cancelled,
    });
    current = {
      ...current,
      status: aggregate.status,
      verificationStatus: aggregate.verificationStatus,
      completedAt,
      durationMs: aggregate.durationMs,
      usageStatus: aggregate.usageStatus,
      inputTokens: aggregate.inputTokens,
      cachedInputTokens: aggregate.cachedInputTokens,
      cacheCreationTokens: aggregate.cacheCreationTokens,
      outputTokens: aggregate.outputTokens,
      reasoningTokens: aggregate.reasoningTokens,
      otherInputTokens: aggregate.otherInputTokens,
      otherOutputTokens: aggregate.otherOutputTokens,
      costUsd: aggregate.costUsd,
      costSource: aggregate.costSource,
      acceptedThreadId: aggregate.acceptedThreadId,
      threads,
      error: aggregate.error,
      updatedAt: completedAt,
    };
    yield* saveAttemptRow(current);
    yield* notifyChanged;
    return current;
  });

  const executeRun = Effect.fn("BenchmarkLab.executeRun")(function* (input: {
    readonly run: BenchmarkRunSummary;
    readonly items: ReadonlyArray<BenchmarkRunPlanItem>;
    readonly attempts: ReadonlyArray<BenchmarkAttempt>;
    readonly controller: ActiveRunController;
  }) {
    const startedAt = yield* nowIso;
    const current = (yield* readRunRow(input.run.id)) ?? null;
    if (current === null) return;
    if (yield* Deferred.isDone(input.controller.cancelSignal)) {
      yield* finalizeRun(input.run.id, "cancelled", null);
      return;
    }
    const started = yield* storageEffect(
      "save run",
      sql<{ readonly run_id: string }>`
        UPDATE benchmark_runs
        SET status = 'running', started_at = COALESCE(started_at, ${startedAt}), error = NULL
        WHERE run_id = ${input.run.id} AND status = 'queued'
        RETURNING run_id
      `,
    );
    if (started.length === 0) {
      if (yield* Deferred.isDone(input.controller.cancelSignal)) {
        yield* finalizeRun(input.run.id, "cancelled", null);
      }
      return;
    }
    yield* notifyChanged;

    for (const [index, attempt] of input.attempts.entries()) {
      if (yield* Deferred.isDone(input.controller.cancelSignal)) break;
      const item = input.items[index];
      if (item === undefined) break;
      yield* executeAttempt({
        runId: input.run.id,
        projectId: input.run.projectId,
        item,
        attempt,
        baseCommit: input.run.baseCommit ?? "",
        controller: input.controller,
      });
    }
    const cancelled = yield* Deferred.isDone(input.controller.cancelSignal);
    if (cancelled) {
      yield* finalizeRun(input.run.id, "cancelled", null);
    } else {
      yield* finalizeRun(input.run.id, "completed", null);
    }
  });

  const startRun = Effect.fn("BenchmarkLab.startRun")(function* (input: BenchmarkStartRunInput) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const suiteRows = yield* readSuiteRows(input.suiteId);
        const suiteRow = suiteRows[0];
        if (suiteRow === undefined) {
          return yield* new BenchmarkNotFoundError({
            entity: "suite",
            id: input.suiteId,
          });
        }
        const projectId = ProjectId.make(suiteRow.project_id);
        const suite = yield* suiteFromRow(suiteRow);
        const active = yield* storageEffect(
          "list runs",
          sql<{ readonly run_id: string }>`
            SELECT run_id
            FROM benchmark_runs
            WHERE status IN ('queued', 'running', 'cancelling')
            LIMIT 1
          `,
        );
        if (active.length > 0) {
          return yield* new BenchmarkConflictError({ reason: "active_run" });
        }
        const project = yield* projects.getById(projectId).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Benchmark Lab could not read a project", { cause }),
          ),
          Effect.mapError(
            () =>
              new BenchmarkInvalidRequestError({
                message: "The project could not be read.",
              }),
          ),
        );
        if (Option.isNone(project)) {
          return yield* new BenchmarkInvalidRequestError({
            message: "The project was not found.",
          });
        }
        const workspaceRoot = project.value.workspaceRoot;
        const settings = yield* settingsService.getSettings.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Benchmark Lab could not read server settings", { cause }),
          ),
          Effect.mapError(
            () =>
              new BenchmarkInvalidRequestError({
                message: "Server settings could not be read.",
              }),
          ),
        );
        const baseCommit = yield* git
          .resolveCommit({ cwd: workspaceRoot, revision: suite.baseRef })
          .pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("Benchmark Lab could not resolve the suite base ref", {
                cause,
                baseRef: suite.baseRef,
              }),
            ),
            Effect.mapError(
              () =>
                new BenchmarkInvalidRequestError({
                  message: truncateBenchmarkError(
                    `Base ref "${suite.baseRef}" does not resolve to a commit in this project.`,
                  ),
                }),
            ),
          );
        const variants = yield* resolveVariants({
          suite,
          settings,
          ceiling: settingsService.managedPolicy?.limits?.maxRuntimeMode,
          workspaceRoot,
        });
        const repeats = input.repeats ?? 1;
        const plan = planBenchmarkRun(suite.tasks, variants, repeats);
        const problem = benchmarkRunPlanProblem(plan);
        if (problem !== null) {
          return yield* new BenchmarkInvalidRequestError({ message: problem });
        }
        const createdAt = yield* nowIso;
        const runId = BenchmarkRunId.make(`benchmark-run-${NodeCrypto.randomUUID()}`);
        const label = truncate(
          input.label ?? `${suite.title} · ${createdAt.slice(0, 19).replace("T", " ")}`,
          120,
        );
        const run: BenchmarkRunSummary = {
          id: runId,
          suiteId: suite.id,
          projectId,
          suiteTitle: suite.title,
          label,
          status: "queued",
          baseRef: suite.baseRef,
          baseCommit: baseCommit.commitSha,
          repeats,
          attemptCount: plan.attemptCount,
          threadCount: plan.threadCount,
          createdAt,
          startedAt: null,
          completedAt: null,
          error: null,
        };
        const attempts = plan.items.map((item) => initialAttempt(runId, item, createdAt));
        const configJson = encodeRunConfig({ tasks: suite.tasks, variants });
        yield* storageEffect(
          "save run",
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`
                INSERT INTO benchmark_runs (
                  run_id, suite_id, project_id, suite_title, label, status, base_ref,
                  base_commit, repeats, attempt_count, thread_count, config_json, created_at,
                  started_at, completed_at, error
                ) VALUES (
                  ${run.id}, ${run.suiteId}, ${run.projectId}, ${run.suiteTitle}, ${run.label},
                  ${run.status}, ${run.baseRef}, ${run.baseCommit}, ${run.repeats},
                  ${run.attemptCount}, ${run.threadCount}, ${configJson}, ${run.createdAt},
                  ${run.startedAt}, ${run.completedAt}, ${run.error}
                )
              `;
              for (const attempt of attempts) {
                yield* insertAttemptRow(attempt);
              }
            }),
          ),
        );
        const controller: ActiveRunController = {
          cancelSignal: yield* Deferred.make<void>(),
          activeThreads: yield* Ref.make<ReadonlyMap<ThreadId, ActiveThreadRegistration>>(
            new Map(),
          ),
        };
        yield* Ref.update(controllers, (current) => {
          const next = new Map(current);
          next.set(runId, controller);
          return next;
        });
        yield* notifyChanged;
        yield* usage.refreshRates.pipe(Effect.ignore, Effect.forkIn(serviceScope));

        const runner = executeRun({
          run,
          items: plan.items,
          attempts,
          controller,
        }).pipe(
          Effect.catchCause((cause) => {
            const interrupted = Cause.hasInterruptsOnly(cause);
            return finalizeRun(
              runId,
              interrupted ? "interrupted" : "failed",
              interrupted
                ? "The server stopped before the benchmark run finished."
                : "The benchmark run stopped because of an unexpected server error.",
            ).pipe(
              Effect.tap(() =>
                Effect.logWarning("Benchmark Lab run failed", {
                  runId,
                  cause: interrupted ? undefined : cause,
                }),
              ),
            );
          }),
          Effect.ensuring(
            Ref.update(controllers, (current) => {
              if (!current.has(runId)) return current;
              const next = new Map(current);
              next.delete(runId);
              return next;
            }),
          ),
        );
        yield* runner.pipe(Effect.forkIn(serviceScope));
        return yield* readRunDetailOrFail(runId);
      }),
    );
  });

  const cancelRun = Effect.fn("BenchmarkLab.cancelRun")(function* (input: BenchmarkCancelRunInput) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const row = yield* readRunRow(input.runId);
        if (row === null) {
          return yield* new BenchmarkNotFoundError({ entity: "run", id: input.runId });
        }
        const status = runStatusFromRow(row.status);
        if (!isActiveRunStatus(status)) {
          return yield* readRunDetailOrFail(input.runId);
        }
        if (status === "queued" || status === "running") {
          const updated = yield* storageEffect(
            "save run",
            sql<{ readonly run_id: string }>`
              UPDATE benchmark_runs
              SET status = 'cancelling'
              WHERE run_id = ${input.runId} AND status IN ('queued', 'running')
              RETURNING run_id
            `,
          );
          if (updated.length === 0) {
            return yield* readRunDetailOrFail(input.runId);
          }
          yield* notifyChanged;
        }
        const controller = (yield* Ref.get(controllers)).get(input.runId);
        if (controller !== undefined) {
          yield* Deferred.succeed(controller.cancelSignal, undefined).pipe(Effect.ignore);
          const activeThreads = yield* Ref.get(controller.activeThreads);
          yield* Effect.forEach(
            activeThreads.entries(),
            ([threadId, active]) =>
              threads
                .interruptThread({
                  projectId: active.projectId,
                  threadId,
                  ...(active.runId === undefined ? {} : { runId: active.runId }),
                  commandId: CommandId.make(`benchmark-cancel-${NodeCrypto.randomUUID()}`),
                  followRestart: true,
                  reason: "Benchmark run cancelled.",
                })
                .pipe(Effect.ignore),
            { concurrency: "unbounded", discard: true },
          );
        } else {
          yield* finalizeRun(input.runId, "cancelled", null);
        }
        return yield* readRunDetailOrFail(input.runId);
      }),
    );
  });

  const updateAttempt = Effect.fn("BenchmarkLab.updateAttempt")(function* (
    input: BenchmarkAttemptUpdateInput,
  ) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const detail = yield* readRunDetailOrFail(input.runId);
        if (isActiveRunStatus(detail.run.status)) {
          return yield* new BenchmarkConflictError({ reason: "attempt_not_editable" });
        }
        const attempt = detail.attempts.find((candidate) => candidate.id === input.attemptId);
        if (attempt === undefined) {
          return yield* new BenchmarkNotFoundError({
            entity: "attempt",
            id: input.attemptId,
          });
        }
        const task = detail.tasks.find((candidate) => candidate.id === attempt.taskId);
        if (task === undefined) {
          return yield* new BenchmarkInvalidRequestError({
            message: "The benchmark task for this attempt was not found.",
          });
        }
        const updatedAt = yield* nowIso;
        const { runId: _runId, attemptId: _attemptId, ...update } = input;
        const updated = updateBenchmarkAttempt({
          attempt,
          task,
          update,
          updatedAt,
        });
        if (updated.invalidReason !== null) {
          return yield* new BenchmarkInvalidRequestError({
            message: truncateBenchmarkError(updated.invalidReason),
          });
        }
        yield* saveAttemptRow(updated.attempt);
        yield* notifyChanged;
        return yield* readRunDetailOrFail(input.runId);
      }),
    );
  });

  const deleteRun = Effect.fn("BenchmarkLab.deleteRun")(function* (input: BenchmarkDeleteRunInput) {
    return yield* mutationLock.withPermits(1)(
      Effect.gen(function* () {
        const row = yield* readRunRow(input.runId);
        if (row === null) {
          return yield* new BenchmarkNotFoundError({ entity: "run", id: input.runId });
        }
        if (isActiveRunStatus(runStatusFromRow(row.status))) {
          return yield* new BenchmarkConflictError({ reason: "run_active" });
        }
        yield* storageEffect(
          "delete run",
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM benchmark_attempts WHERE run_id = ${input.runId}`;
              yield* sql`DELETE FROM benchmark_runs WHERE run_id = ${input.runId}`;
            }),
          ),
        );
        yield* notifyChanged;
        return { runId: input.runId } satisfies BenchmarkDeleteRunResult;
      }),
    );
  });

  const subscribe = (input: BenchmarkSubscribeInput) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        const initial = yield* readSnapshot(input);
        let previousFingerprint = snapshotFingerprint(initial);
        let emittedRevision = initial.revision;
        const live = Stream.fromSubscription(subscription).pipe(
          Stream.mapEffect(() => readSnapshot(input)),
          Stream.filterMap((snapshot) => {
            const fingerprint = snapshotFingerprint(snapshot);
            if (fingerprint === previousFingerprint) return Result.failVoid;
            previousFingerprint = fingerprint;
            emittedRevision = Math.max(emittedRevision + 1, snapshot.revision);
            return Result.succeed({ ...snapshot, revision: emittedRevision });
          }),
        );
        return Stream.concat(Stream.make(initial), live);
      }),
    );

  return BenchmarkLab.of({
    subscribe,
    upsertSuite,
    deleteSuite,
    startRun,
    cancelRun,
    updateAttempt,
    deleteRun,
  });
});

export const layer = Layer.effect(BenchmarkLab, make);
