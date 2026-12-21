import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NodeId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const EXECUTION_GRAPH_MAX_NODES = 160;
export const EXECUTION_TELEMETRY_MAX_ACTIVE_RUNS = 20;
export const EXECUTION_TELEMETRY_MAX_RECENT_RUNS = 12;
export const EXECUTION_TELEMETRY_MAX_MODELS = 8;

export const ExecutionOverviewStatus = Schema.Literals([
  "idle",
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
export type ExecutionOverviewStatus = typeof ExecutionOverviewStatus.Type;

export const ExecutionGraphNodeKind = Schema.Literals([
  "session",
  "side_chat",
  "subagent",
  "workflow",
  "workflow_agent",
  "workflow_run",
  "workflow_step",
]);
export type ExecutionGraphNodeKind = typeof ExecutionGraphNodeKind.Type;

export const ExecutionWorkflowSummary = Schema.Struct({
  name: Schema.NullOr(TrimmedNonEmptyString),
  phaseCount: NonNegativeInt,
  agentCount: NonNegativeInt,
  completedCount: NonNegativeInt,
  failedCount: NonNegativeInt,
});
export type ExecutionWorkflowSummary = typeof ExecutionWorkflowSummary.Type;

/**
 * A compact node for the live execution graph. Full transcripts, tool output, diffs and
 * per-node token usage stay out of this payload; they are read through the selected thread's
 * existing projection subscription.
 */
export const ExecutionGraphNode = Schema.Struct({
  id: TrimmedNonEmptyString,
  parentId: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  threadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  subagentId: Schema.optionalKey(Schema.NullOr(NodeId)),
  kind: ExecutionGraphNodeKind,
  title: TrimmedNonEmptyString,
  role: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  status: ExecutionOverviewStatus,
  active: Schema.Boolean,
  providerInstanceId: Schema.optionalKey(Schema.NullOr(ProviderInstanceId)),
  model: Schema.optionalKey(Schema.NullOr(Schema.String)),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  worktreePath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  groupId: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  startedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  completedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  updatedAt: IsoDateTime,
  childCount: NonNegativeInt,
  workflow: Schema.optionalKey(Schema.NullOr(ExecutionWorkflowSummary)),
});
export type ExecutionGraphNode = typeof ExecutionGraphNode.Type;

export const ExecutionGraphGroup = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type ExecutionGraphGroup = typeof ExecutionGraphGroup.Type;

export const ExecutionGraphSnapshot = Schema.Struct({
  nodes: Schema.Array(ExecutionGraphNode),
  groups: Schema.Array(ExecutionGraphGroup),
  truncated: Schema.Boolean,
});
export type ExecutionGraphSnapshot = typeof ExecutionGraphSnapshot.Type;

export const ExecutionRunSummary = Schema.Struct({
  runId: RunId,
  threadId: ThreadId,
  title: Schema.String,
  status: ExecutionOverviewStatus,
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  requestedAt: IsoDateTime,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  durationMs: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  queueWaitMs: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  /** Null when the provider reported no token counters for this run. */
  inputTokens: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  outputTokens: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
});
export type ExecutionRunSummary = typeof ExecutionRunSummary.Type;

export const ExecutionRunStatusCounts = Schema.Struct({
  total: NonNegativeInt,
  active: NonNegativeInt,
  queued: NonNegativeInt,
  preparing: NonNegativeInt,
  starting: NonNegativeInt,
  running: NonNegativeInt,
  waiting: NonNegativeInt,
  completed: NonNegativeInt,
  failed: NonNegativeInt,
  interrupted: NonNegativeInt,
  cancelled: NonNegativeInt,
  rolledBack: NonNegativeInt,
});
export type ExecutionRunStatusCounts = typeof ExecutionRunStatusCounts.Type;

export const ExecutionTelemetryTiming = Schema.Struct({
  /** Bounded to a recent sample; `samples` reports how many runs contributed. */
  samples: NonNegativeInt,
  totalMs: NonNegativeInt,
  averageMs: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  p50Ms: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  p95Ms: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type ExecutionTelemetryTiming = typeof ExecutionTelemetryTiming.Type;

export const ExecutionTelemetryTokens = Schema.Struct({
  /** Provider turns retained in the projection, excluding dropped prompts. */
  turns: NonNegativeInt,
  completeTurns: NonNegativeInt,
  partialTurns: NonNegativeInt,
  unavailableTurns: NonNegativeInt,
  unknownTurns: NonNegativeInt,
  localCommandTurns: NonNegativeInt,
  inputTokens: NonNegativeInt,
  cachedInputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  reasoningTokens: NonNegativeInt,
  /** Provider-ledger counts beyond the root agent, kept apart from model totals. */
  otherInputTokens: NonNegativeInt,
  otherOutputTokens: NonNegativeInt,
});
export type ExecutionTelemetryTokens = typeof ExecutionTelemetryTokens.Type;

export const ExecutionTelemetryProviderRow = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  runs: NonNegativeInt,
  activeRuns: NonNegativeInt,
  failedRuns: NonNegativeInt,
  durationSamples: NonNegativeInt,
  durationMs: NonNegativeInt,
  turnsWithUsage: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
});
export type ExecutionTelemetryProviderRow = typeof ExecutionTelemetryProviderRow.Type;

export const ExecutionTelemetryModelRow = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  runs: NonNegativeInt,
  activeRuns: NonNegativeInt,
  failedRuns: NonNegativeInt,
  durationSamples: NonNegativeInt,
  durationMs: NonNegativeInt,
  turnsWithUsage: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
});
export type ExecutionTelemetryModelRow = typeof ExecutionTelemetryModelRow.Type;

export const ExecutionTelemetrySubagents = Schema.Struct({
  total: NonNegativeInt,
  active: NonNegativeInt,
  completed: NonNegativeInt,
  failed: NonNegativeInt,
  interrupted: NonNegativeInt,
  cancelled: NonNegativeInt,
});
export type ExecutionTelemetrySubagents = typeof ExecutionTelemetrySubagents.Type;

export const ExecutionTelemetryWorkflows = Schema.Struct({
  providerTotal: NonNegativeInt,
  providerActive: NonNegativeInt,
  engineTotal: NonNegativeInt,
  engineActive: NonNegativeInt,
  engineWaiting: NonNegativeInt,
  enginePaused: NonNegativeInt,
  engineCompleted: NonNegativeInt,
  engineStopped: NonNegativeInt,
  engineSkipped: NonNegativeInt,
  engineCancelled: NonNegativeInt,
});
export type ExecutionTelemetryWorkflows = typeof ExecutionTelemetryWorkflows.Type;

export const ExecutionTelemetrySnapshot = Schema.Struct({
  generatedAt: IsoDateTime,
  runs: ExecutionRunStatusCounts,
  duration: ExecutionTelemetryTiming,
  queueWait: ExecutionTelemetryTiming,
  tokens: ExecutionTelemetryTokens,
  subagents: ExecutionTelemetrySubagents,
  workflows: ExecutionTelemetryWorkflows,
  activeNodes: NonNegativeInt,
  activeRuns: Schema.Array(ExecutionRunSummary),
  recentRuns: Schema.Array(ExecutionRunSummary),
  providers: Schema.Array(ExecutionTelemetryProviderRow),
  models: Schema.Array(ExecutionTelemetryModelRow),
});
export type ExecutionTelemetrySnapshot = typeof ExecutionTelemetrySnapshot.Type;

export const ExecutionOverviewInput = Schema.Struct({
  /** Include the compact execution graph. Defaults to true. */
  includeGraph: Schema.optionalKey(Schema.Boolean),
  /** Include the run/token/workflow telemetry summary. Defaults to true. */
  includeTelemetry: Schema.optionalKey(Schema.Boolean),
});
export type ExecutionOverviewInput = typeof ExecutionOverviewInput.Type;

export const ExecutionOverviewSnapshot = Schema.Struct({
  sequence: NonNegativeInt,
  generatedAt: IsoDateTime,
  graph: Schema.optionalKey(ExecutionGraphSnapshot),
  telemetry: Schema.optionalKey(ExecutionTelemetrySnapshot),
});
export type ExecutionOverviewSnapshot = typeof ExecutionOverviewSnapshot.Type;

export class ExecutionOverviewReadError extends Schema.TaggedError<ExecutionOverviewReadError>()(
  "ExecutionOverviewReadError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const ExecutionOverviewError = Schema.Union([ExecutionOverviewReadError]);
export type ExecutionOverviewError = typeof ExecutionOverviewError.Type;
