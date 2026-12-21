import type {
  ExecutionGraphGroup,
  ExecutionGraphNode,
  ExecutionGraphNodeKind,
  ExecutionGraphSnapshot,
  ExecutionOverviewStatus,
  ExecutionRunSummary,
  ExecutionTelemetryModelRow,
  ExecutionTelemetryProviderRow,
  ExecutionTelemetrySnapshot,
  ExecutionTelemetryTiming,
  ExecutionTelemetryTokens,
  ExecutionTelemetryWorkflows,
  ExecutionWorkflowSummary,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import {
  EXECUTION_GRAPH_MAX_NODES,
  EXECUTION_TELEMETRY_MAX_ACTIVE_RUNS,
  EXECUTION_TELEMETRY_MAX_MODELS,
  EXECUTION_TELEMETRY_MAX_RECENT_RUNS,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const ACTIVE_STATUSES: ReadonlySet<ExecutionOverviewStatus> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

const TERMINAL_TIMED_STATUSES: ReadonlySet<ExecutionOverviewStatus> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);

const isExecutionOverviewActive = (status: ExecutionOverviewStatus): boolean =>
  ACTIVE_STATUSES.has(status);

function executionStatusFromRunStatus(status: string | null | undefined): ExecutionOverviewStatus {
  switch (status) {
    case "queued":
    case "preparing":
    case "starting":
    case "running":
    case "waiting":
    case "completed":
    case "interrupted":
    case "failed":
    case "cancelled":
    case "rolled_back":
      return status;
    default:
      return "idle";
  }
}

function executionStatusFromSubagentStatus(
  status: string | null | undefined,
): ExecutionOverviewStatus {
  switch (status) {
    case "idle":
      return "idle";
    case "queued":
      return "queued";
    case "pending":
    case "preparing":
      return "queued";
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "completed":
      return "completed";
    case "interrupted":
      return "interrupted";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return "idle";
  }
}

export interface GraphWorkflowAgentRow {
  readonly index: number;
  readonly label: string;
  readonly childThreadId?: ThreadId | null | undefined;
  readonly state: "queued" | "running" | "completed" | "failed";
  readonly phaseTitle?: string | undefined;
  readonly model?: string | undefined;
  readonly queuedAt?: number | undefined;
  readonly startedAt?: number | undefined;
  readonly completedAt?: number | undefined;
}

export interface GraphWorkflowRow {
  readonly name?: string | undefined;
  readonly phases?: ReadonlyArray<{ readonly index: number; readonly title: string }> | undefined;
  readonly agents?: ReadonlyArray<GraphWorkflowAgentRow> | undefined;
}

export interface ExecutionGraphThreadRow {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string | null;
  readonly parentThreadId: ThreadId | null;
  readonly relationshipToParent: "fork" | "subagent" | null;
  readonly sideChat: boolean;
  readonly workflowRunId: string | null;
  readonly workflowName: string | null;
  readonly workflowStepName: string | null;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string;
  readonly activeRunStatus: string | null;
  readonly activeRunStartedAt: string | null;
  readonly latestRunStatus: string | null;
  readonly latestRunStartedAt: string | null;
  readonly latestRunCompletedAt: string | null;
}

export interface ExecutionGraphSubagentRow {
  readonly id: NodeId;
  readonly threadId: ThreadId;
  readonly childThreadId: ThreadId | null;
  readonly providerInstanceId: ProviderInstanceId;
  readonly origin: string;
  readonly status: string;
  readonly title: string | null;
  readonly prompt: string;
  readonly model: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string;
  readonly runStatus: string | null;
  readonly workflow: GraphWorkflowRow | null;
}

export interface ExecutionGraphWorkflowRunRow {
  readonly runId: string;
  readonly workflow: string;
  readonly title: string;
  readonly status: string;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly updatedAt: string;
  readonly parentRunId: string | null;
}

export interface BuildExecutionGraphInput {
  readonly threads: ReadonlyArray<ExecutionGraphThreadRow>;
  readonly subagents: ReadonlyArray<ExecutionGraphSubagentRow>;
  readonly workflowRuns: ReadonlyArray<ExecutionGraphWorkflowRunRow>;
  readonly maxNodes?: number;
  readonly inputTruncated?: boolean;
}

function threadGraphId(threadId: ThreadId): string {
  return `thread:${threadId}`;
}

function subagentGraphId(subagentId: NodeId): string {
  return `subagent:${subagentId}`;
}

function workflowRunGraphId(runId: string): string {
  return `workflow_run:${runId}`;
}

function workflowAgentGraphId(subagentId: NodeId, index: number): string {
  return `workflow_agent:${subagentId}:${index}`;
}

function isoFromEpochMs(value: number | undefined): string | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  return DateTime.formatIso(DateTime.makeUnsafe(value));
}

function promptTitle(prompt: string): string {
  const trimmed = prompt.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.length <= 80) return trimmed;
  return `${trimmed.slice(0, 77)}...`;
}

function mapWorkflowRunStatus(status: string): ExecutionOverviewStatus {
  switch (status) {
    case "running":
      return "running";
    case "waiting":
    case "paused":
      return "waiting";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "stopped":
    case "skipped":
    case "cancelled":
      return "cancelled";
    default:
      return "idle";
  }
}

function workflowSummary(workflow: GraphWorkflowRow | null): ExecutionWorkflowSummary | null {
  if (workflow === null) return null;
  const agents = workflow.agents ?? [];
  return {
    name: workflow.name?.trim() || null,
    phaseCount: workflow.phases?.length ?? 0,
    agentCount: agents.length,
    completedCount: agents.filter((agent) => agent.state === "completed").length,
    failedCount: agents.filter((agent) => agent.state === "failed").length,
  };
}

function preferredSubagent(
  candidate: ExecutionGraphSubagentRow,
  current: ExecutionGraphSubagentRow,
): boolean {
  const candidateActive = isExecutionOverviewActive(subagentGraphStatus(candidate));
  const currentActive = isExecutionOverviewActive(subagentGraphStatus(current));
  if (candidateActive !== currentActive) return candidateActive;
  if (candidate.updatedAt !== current.updatedAt) return candidate.updatedAt > current.updatedAt;
  return candidate.id > current.id;
}

function subagentGraphStatus(subagent: ExecutionGraphSubagentRow): ExecutionOverviewStatus {
  const status = executionStatusFromSubagentStatus(subagent.status);
  if (!isExecutionOverviewActive(status) || subagent.runStatus === null) return status;
  const runStatus = executionStatusFromRunStatus(subagent.runStatus);
  return isExecutionOverviewActive(runStatus) ? status : runStatus;
}

/**
 * Follow-ups can reuse a child thread. The graph keeps the newest live row per child thread, matching
 * the subagent overview, while keeping threadless provider-native agents as their own nodes.
 */
function dedupeSubagents(
  rows: ReadonlyArray<ExecutionGraphSubagentRow>,
): ReadonlyArray<ExecutionGraphSubagentRow> {
  const byChildThread = new Map<ThreadId, ExecutionGraphSubagentRow>();
  const threadless: Array<ExecutionGraphSubagentRow> = [];
  for (const row of rows) {
    if (row.childThreadId === null) {
      threadless.push(row);
      continue;
    }
    const previous = byChildThread.get(row.childThreadId);
    if (previous === undefined || preferredSubagent(row, previous)) {
      byChildThread.set(row.childThreadId, row);
    }
  }
  return [...byChildThread.values(), ...threadless];
}

function workflowAgentStatus(
  agentState: GraphWorkflowAgentRow["state"],
  coordinatorStatus: ExecutionOverviewStatus,
): ExecutionOverviewStatus {
  if (
    (agentState === "queued" || agentState === "running") &&
    (coordinatorStatus === "completed" ||
      coordinatorStatus === "failed" ||
      coordinatorStatus === "cancelled" ||
      coordinatorStatus === "interrupted" ||
      coordinatorStatus === "rolled_back")
  ) {
    return coordinatorStatus;
  }
  switch (agentState) {
    case "queued":
      return "queued";
    case "running":
      return "running";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
  }
}

function nodePriority(node: ExecutionGraphNode): number {
  if (node.active) return 0;
  if (node.kind === "workflow_run" || node.kind === "workflow") return 1;
  if (node.kind === "session" || node.kind === "workflow_step") return 2;
  return 3;
}

function compareNodes(left: ExecutionGraphNode, right: ExecutionGraphNode): number {
  const priority = nodePriority(left) - nodePriority(right);
  if (priority !== 0) return priority;
  if (left.updatedAt !== right.updatedAt) return left.updatedAt < right.updatedAt ? 1 : -1;
  return left.id.localeCompare(right.id);
}

function capGraph(
  nodes: ReadonlyArray<ExecutionGraphNode>,
  groups: ReadonlyArray<ExecutionGraphGroup>,
  maxNodes: number,
  inputTruncated: boolean,
): ExecutionGraphSnapshot {
  if (nodes.length <= maxNodes) {
    const childCounts = new Map<string, number>();
    for (const node of nodes) {
      if (node.parentId == null) continue;
      childCounts.set(node.parentId, (childCounts.get(node.parentId) ?? 0) + 1);
    }
    const complete = nodes.map((node) => ({
      ...node,
      childCount: childCounts.get(node.id) ?? 0,
    }));
    return {
      nodes: orderGraphNodes(complete),
      groups,
      truncated: inputTruncated,
    };
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const selected = new Set<string>();
  for (const candidate of [...nodes].sort(compareNodes)) {
    const chain: Array<ExecutionGraphNode> = [];
    const seen = new Set<string>();
    let current: ExecutionGraphNode | undefined = candidate;
    while (current !== undefined && !selected.has(current.id) && !seen.has(current.id)) {
      seen.add(current.id);
      chain.push(current);
      current = current.parentId == null ? undefined : byId.get(current.parentId);
    }
    if (chain.length === 0) continue;
    if (selected.size + chain.length > maxNodes) continue;
    for (const node of chain) selected.add(node.id);
  }

  // If a very deep chain prevents filling the cap, add whatever nodes still fit individually.
  if (selected.size < maxNodes) {
    for (const candidate of [...nodes].sort(compareNodes)) {
      if (selected.size >= maxNodes) break;
      selected.add(candidate.id);
    }
  }

  const childCounts = new Map<string, number>();
  for (const id of selected) {
    const node = byId.get(id);
    if (node?.parentId == null) continue;
    childCounts.set(node.parentId, (childCounts.get(node.parentId) ?? 0) + 1);
  }
  const kept = [...selected].flatMap((id) => {
    const node = byId.get(id);
    return node === undefined ? [] : [{ ...node, childCount: childCounts.get(id) ?? 0 }];
  });
  const keptIds = new Set(kept.map((node) => node.id));
  const normalized = kept.map((node) =>
    node.parentId != null && !keptIds.has(node.parentId) ? { ...node, parentId: null } : node,
  );
  return {
    nodes: orderGraphNodes(normalized),
    groups,
    truncated: true,
  };
}

function orderGraphNodes(nodes: ReadonlyArray<ExecutionGraphNode>): ExecutionGraphNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<string, ExecutionGraphNode[]>();
  const roots: ExecutionGraphNode[] = [];
  for (const node of nodes) {
    if (node.parentId == null || !byId.has(node.parentId)) {
      roots.push(node);
      continue;
    }
    const list = children.get(node.parentId);
    if (list === undefined) children.set(node.parentId, [node]);
    else list.push(node);
  }
  roots.sort(compareNodes);
  for (const list of children.values()) list.sort(compareNodes);

  const ordered: ExecutionGraphNode[] = [];
  const visited = new Set<string>();
  const visit = (node: ExecutionGraphNode) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push(node);
    for (const child of children.get(node.id) ?? []) visit(child);
  };
  for (const root of roots) visit(root);
  for (const node of nodes) visit(node);
  return ordered;
}

export function buildExecutionGraph(input: BuildExecutionGraphInput): ExecutionGraphSnapshot {
  const subagents = dedupeSubagents(input.subagents);
  const subagentByChildThread = new Map<ThreadId, ExecutionGraphSubagentRow>();
  for (const subagent of subagents) {
    if (subagent.childThreadId !== null) {
      subagentByChildThread.set(subagent.childThreadId, subagent);
    }
  }

  const threadById = new Map(input.threads.map((thread) => [thread.id, thread]));
  const workflowRunById = new Map(input.workflowRuns.map((run) => [run.runId, run]));
  const graphNodeIdByThread = new Map<ThreadId, string>();
  const nodes: ExecutionGraphNode[] = [];
  const groupsById = new Map<string, ExecutionGraphGroup>();

  // A child thread represented by a subagent row is drawn as that subagent node.
  for (const thread of input.threads) {
    if (thread.relationshipToParent === "subagent" && subagentByChildThread.has(thread.id)) {
      continue;
    }
    const graphNodeId = threadGraphId(thread.id);
    graphNodeIdByThread.set(thread.id, graphNodeId);
  }

  for (const subagent of subagents) {
    if (subagent.childThreadId !== null) {
      graphNodeIdByThread.set(subagent.childThreadId, subagentGraphId(subagent.id));
    }
  }

  for (const run of input.workflowRuns) {
    const status = mapWorkflowRunStatus(run.status);
    const parentId =
      run.parentRunId !== null && workflowRunById.has(run.parentRunId)
        ? workflowRunGraphId(run.parentRunId)
        : null;
    nodes.push({
      id: workflowRunGraphId(run.runId),
      ...(parentId === null ? {} : { parentId }),
      kind: "workflow_run",
      title: run.title.trim() || run.workflow.trim() || run.runId,
      role: run.workflow,
      status,
      active: isExecutionOverviewActive(status),
      startedAt: run.startedAt,
      ...(run.endedAt === null ? {} : { completedAt: run.endedAt }),
      updatedAt: run.updatedAt,
      childCount: 0,
    });
  }

  for (const thread of input.threads) {
    if (thread.relationshipToParent === "subagent" && subagentByChildThread.has(thread.id)) {
      continue;
    }
    const status = executionStatusFromRunStatus(thread.activeRunStatus ?? thread.latestRunStatus);
    const active = isExecutionOverviewActive(status);
    const kind: ExecutionGraphNodeKind =
      thread.workflowRunId !== null
        ? "workflow_step"
        : thread.sideChat
          ? "side_chat"
          : thread.relationshipToParent === "subagent"
            ? "subagent"
            : "session";
    const parentId =
      thread.workflowRunId !== null && workflowRunById.has(thread.workflowRunId)
        ? workflowRunGraphId(thread.workflowRunId)
        : thread.sideChat &&
            thread.parentThreadId !== null &&
            graphNodeIdByThread.has(thread.parentThreadId)
          ? threadGraphId(thread.parentThreadId)
          : thread.relationshipToParent === "fork" &&
              thread.parentThreadId !== null &&
              graphNodeIdByThread.has(thread.parentThreadId)
            ? threadGraphId(thread.parentThreadId)
            : null;
    const groupId = thread.groupId?.trim() || null;
    const groupName = thread.groupName?.trim() || null;
    if (groupId !== null && groupName !== null) {
      groupsById.set(groupId, { id: groupId, name: groupName });
    }
    const startedAt =
      thread.activeRunStatus !== null ? thread.activeRunStartedAt : thread.latestRunStartedAt;
    nodes.push({
      id: threadGraphId(thread.id),
      ...(parentId === null ? {} : { parentId }),
      threadId: thread.id,
      kind,
      title: thread.title.trim() || String(thread.id),
      ...(kind === "workflow_step" && thread.workflowStepName?.trim()
        ? { role: thread.workflowStepName.trim() }
        : {}),
      status,
      active,
      providerInstanceId: thread.providerInstanceId,
      ...(thread.model === null ? {} : { model: thread.model }),
      projectId: thread.projectId,
      ...(thread.branch === null ? {} : { branch: thread.branch }),
      ...(thread.worktreePath === null ? {} : { worktreePath: thread.worktreePath }),
      ...(groupId === null ? {} : { groupId }),
      ...(startedAt === null ? {} : { startedAt }),
      ...(!active && thread.latestRunCompletedAt !== null
        ? { completedAt: thread.latestRunCompletedAt }
        : {}),
      updatedAt: thread.updatedAt,
      childCount: 0,
    });
  }

  for (const subagent of subagents) {
    const coordinatorStatus = subagentGraphStatus(subagent);
    const workflow = subagent.workflow;
    const graphId = subagentGraphId(subagent.id);
    const parentThread = threadById.get(subagent.threadId);
    let parentId = graphNodeIdByThread.get(subagent.threadId) ?? null;
    if (parentId === null && parentThread !== undefined) {
      const parentThreadId =
        parentThread.parentThreadId !== null
          ? graphNodeIdByThread.get(parentThread.parentThreadId)
          : undefined;
      parentId = parentThreadId ?? null;
    }
    if (parentId === graphId) parentId = null;
    const active = isExecutionOverviewActive(coordinatorStatus);
    nodes.push({
      id: graphId,
      ...(parentId === null ? {} : { parentId }),
      ...(subagent.childThreadId === null ? {} : { threadId: subagent.childThreadId }),
      subagentId: subagent.id,
      kind: workflow === null ? "subagent" : "workflow",
      title: subagent.title?.trim() || promptTitle(subagent.prompt) || String(subagent.id),
      ...(workflow?.name?.trim() ? { role: workflow.name.trim() } : {}),
      status: coordinatorStatus,
      active,
      providerInstanceId: subagent.providerInstanceId,
      ...(subagent.model === null ? {} : { model: subagent.model }),
      ...(subagent.startedAt === null ? {} : { startedAt: subagent.startedAt }),
      ...(subagent.completedAt === null ? {} : { completedAt: subagent.completedAt }),
      updatedAt: subagent.updatedAt,
      childCount: 0,
      ...(workflow === null ? {} : { workflow: workflowSummary(workflow) }),
    });

    for (const agent of workflow?.agents ?? []) {
      const agentStatus = workflowAgentStatus(agent.state, coordinatorStatus);
      const agentStartedAt = isoFromEpochMs(agent.startedAt);
      const agentCompletedAt = isoFromEpochMs(agent.completedAt);
      const agentId = workflowAgentGraphId(subagent.id, agent.index);
      if (agent.childThreadId != null && !graphNodeIdByThread.has(agent.childThreadId)) {
        graphNodeIdByThread.set(agent.childThreadId, agentId);
      }
      nodes.push({
        id: agentId,
        parentId: graphId,
        ...(agent.childThreadId == null ? {} : { threadId: agent.childThreadId }),
        kind: "workflow_agent",
        title: agent.label.trim() || String(subagent.id),
        ...(agent.phaseTitle?.trim() ? { role: agent.phaseTitle.trim() } : {}),
        status: agentStatus,
        active: isExecutionOverviewActive(agentStatus),
        providerInstanceId: subagent.providerInstanceId,
        ...(agent.model?.trim()
          ? { model: agent.model }
          : subagent.model === null
            ? {}
            : { model: subagent.model }),
        ...(agentStartedAt === null ? {} : { startedAt: agentStartedAt }),
        ...(agentCompletedAt === null ? {} : { completedAt: agentCompletedAt }),
        updatedAt: agentCompletedAt ?? agentStartedAt ?? subagent.updatedAt,
        childCount: 0,
      });
    }
  }

  return capGraph(
    nodes,
    [...groupsById.values()].sort((left, right) => left.name.localeCompare(right.name)),
    input.maxNodes ?? EXECUTION_GRAPH_MAX_NODES,
    input.inputTruncated === true,
  );
}

export interface RunStatusGroupRow {
  readonly status: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly runs: number;
  readonly durationSamples: number;
  readonly durationMs: number;
}

export interface RunTimingRow {
  readonly status: string;
  readonly durationMs: number | null;
  readonly queueWaitMs: number | null;
}

export interface RunSummaryRow {
  readonly runId: RunId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly status: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly requestedAt: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
}

export interface RunTokenRow {
  readonly runId: RunId;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

export interface TurnUsageGroupRow {
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly usageStatus: "complete" | "partial" | "unavailable" | null;
  readonly localCommand: boolean;
  readonly turns: number;
  readonly turnsWithUsage: number;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly otherInputTokens: number;
  readonly otherOutputTokens: number;
}

export interface SubagentCountsRow {
  readonly total: number;
  readonly active: number;
  readonly completed: number;
  readonly failed: number;
  readonly interrupted: number;
  readonly cancelled: number;
  readonly providerWorkflowsTotal: number;
  readonly providerWorkflowsActive: number;
}

export interface WorkflowStatusCountRow {
  readonly status: string;
  readonly runs: number;
}

export interface BuildExecutionTelemetryInput {
  readonly generatedAt: string;
  readonly runGroups: ReadonlyArray<RunStatusGroupRow>;
  readonly timingRows: ReadonlyArray<RunTimingRow>;
  readonly activeRuns: ReadonlyArray<RunSummaryRow>;
  readonly recentRuns: ReadonlyArray<RunSummaryRow>;
  readonly runTokens: ReadonlyArray<RunTokenRow>;
  readonly turnGroups: ReadonlyArray<TurnUsageGroupRow>;
  readonly subagents: SubagentCountsRow;
  readonly workflowStatusCounts: ReadonlyArray<WorkflowStatusCountRow>;
  readonly activeNodes: number;
}

function nonNegative(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function timingSummary(values: ReadonlyArray<number | null | undefined>): ExecutionTelemetryTiming {
  const samples = values
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .map((value) => Math.max(0, Math.round(value)))
    .sort((left, right) => left - right);
  if (samples.length === 0) {
    return { samples: 0, totalMs: 0, averageMs: null, p50Ms: null, p95Ms: null };
  }
  const totalMs = samples.reduce((sum, value) => sum + value, 0);
  return {
    samples: samples.length,
    totalMs,
    averageMs: Math.round(totalMs / samples.length),
    p50Ms: percentile(samples, 0.5),
    p95Ms: percentile(samples, 0.95),
  };
}

function percentile(sortedValues: ReadonlyArray<number>, percentileValue: number): number {
  if (sortedValues.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, percentileValue));
  const position = (sortedValues.length - 1) * clamped;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sortedValues[lower]!;
  const weight = position - lower;
  return Math.round(sortedValues[lower]! * (1 - weight) + sortedValues[upper]! * weight);
}

function runStatusCounts(
  rows: ReadonlyArray<RunStatusGroupRow>,
): ExecutionTelemetrySnapshot["runs"] {
  const counts = {
    total: 0,
    active: 0,
    queued: 0,
    preparing: 0,
    starting: 0,
    running: 0,
    waiting: 0,
    completed: 0,
    failed: 0,
    interrupted: 0,
    cancelled: 0,
    rolledBack: 0,
  };
  for (const row of rows) {
    const runs = nonNegative(row.runs);
    counts.total += runs;
    switch (row.status) {
      case "queued":
        counts.queued += runs;
        counts.active += runs;
        break;
      case "preparing":
        counts.preparing += runs;
        counts.active += runs;
        break;
      case "starting":
        counts.starting += runs;
        counts.active += runs;
        break;
      case "running":
        counts.running += runs;
        counts.active += runs;
        break;
      case "waiting":
        counts.waiting += runs;
        counts.active += runs;
        break;
      case "completed":
        counts.completed += runs;
        break;
      case "failed":
        counts.failed += runs;
        break;
      case "interrupted":
        counts.interrupted += runs;
        break;
      case "cancelled":
        counts.cancelled += runs;
        break;
      case "rolled_back":
        counts.rolledBack += runs;
        break;
      default:
        break;
    }
  }
  return counts;
}

function buildTokenTotals(turnGroups: ReadonlyArray<TurnUsageGroupRow>): ExecutionTelemetryTokens {
  const totals = {
    turns: 0,
    completeTurns: 0,
    partialTurns: 0,
    unavailableTurns: 0,
    unknownTurns: 0,
    localCommandTurns: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    otherInputTokens: 0,
    otherOutputTokens: 0,
  };
  for (const group of turnGroups) {
    const turns = nonNegative(group.turns);
    totals.turns += turns;
    if (group.localCommand) totals.localCommandTurns += turns;
    switch (group.usageStatus) {
      case "complete":
        totals.completeTurns += turns;
        break;
      case "partial":
        totals.partialTurns += turns;
        break;
      case "unavailable":
        totals.unavailableTurns += turns;
        break;
      default:
        totals.unknownTurns += turns;
        break;
    }
    if (
      !group.localCommand &&
      (group.usageStatus === "complete" || group.usageStatus === "partial")
    ) {
      totals.inputTokens += nonNegative(group.inputTokens);
      totals.cachedInputTokens += nonNegative(group.cachedInputTokens);
      totals.outputTokens += nonNegative(group.outputTokens);
      totals.reasoningTokens += nonNegative(group.reasoningTokens);
      totals.otherInputTokens += nonNegative(group.otherInputTokens);
      totals.otherOutputTokens += nonNegative(group.otherOutputTokens);
    }
  }
  return totals;
}

function runSummary(
  row: RunSummaryRow,
  tokensByRun: ReadonlyMap<RunId, RunTokenRow>,
): ExecutionRunSummary {
  const status = executionStatusFromRunStatus(row.status);
  const startedMs = row.startedAt === null ? null : parseTime(row.startedAt);
  const completedMs = row.completedAt === null ? null : parseTime(row.completedAt);
  const requestedMs = parseTime(row.requestedAt);
  const queuedAtMs = row.startedAt === null ? null : parseTime(row.startedAt);
  const durationMs =
    startedMs !== null && completedMs !== null ? Math.max(0, completedMs - startedMs) : null;
  const queueWaitMs =
    requestedMs !== null && queuedAtMs !== null ? Math.max(0, queuedAtMs - requestedMs) : null;
  const tokens = tokensByRun.get(row.runId);
  return {
    runId: row.runId,
    threadId: row.threadId,
    title: row.title,
    status,
    providerInstanceId: row.providerInstanceId,
    model: row.model,
    requestedAt: row.requestedAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    ...(durationMs === null ? {} : { durationMs }),
    ...(queueWaitMs === null ? {} : { queueWaitMs }),
    ...(tokens?.inputTokens == null ? {} : { inputTokens: tokens.inputTokens }),
    ...(tokens?.outputTokens == null ? {} : { outputTokens: tokens.outputTokens }),
  };
}

function parseTime(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function workflowCounts(
  provider: {
    readonly total: number;
    readonly active: number;
  },
  rows: ReadonlyArray<WorkflowStatusCountRow>,
): ExecutionTelemetryWorkflows {
  const counts = {
    providerTotal: nonNegative(provider.total),
    providerActive: nonNegative(provider.active),
    engineTotal: 0,
    engineActive: 0,
    engineWaiting: 0,
    enginePaused: 0,
    engineCompleted: 0,
    engineStopped: 0,
    engineSkipped: 0,
    engineCancelled: 0,
  };
  for (const row of rows) {
    const runs = nonNegative(row.runs);
    counts.engineTotal += runs;
    switch (row.status) {
      case "running":
        counts.engineActive += runs;
        break;
      case "waiting":
        counts.engineWaiting += runs;
        counts.engineActive += runs;
        break;
      case "paused":
        counts.enginePaused += runs;
        counts.engineActive += runs;
        break;
      case "completed":
        counts.engineCompleted += runs;
        break;
      case "stopped":
        counts.engineStopped += runs;
        break;
      case "skipped":
        counts.engineSkipped += runs;
        break;
      case "cancelled":
        counts.engineCancelled += runs;
        break;
      default:
        break;
    }
  }
  return counts;
}

export function buildExecutionTelemetry(
  input: BuildExecutionTelemetryInput,
): ExecutionTelemetrySnapshot {
  const runs = runStatusCounts(input.runGroups);
  const durations = input.timingRows
    .filter((row) => TERMINAL_TIMED_STATUSES.has(executionStatusFromRunStatus(row.status)))
    .map((row) => row.durationMs);
  const queueWaits = input.timingRows
    .filter((row) => TERMINAL_TIMED_STATUSES.has(executionStatusFromRunStatus(row.status)))
    .map((row) => row.queueWaitMs);
  const tokens = buildTokenTotals(input.turnGroups);

  const providers = new Map<
    ProviderInstanceId,
    {
      providerInstanceId: ProviderInstanceId;
      runs: number;
      activeRuns: number;
      failedRuns: number;
      durationSamples: number;
      durationMs: number;
      turnsWithUsage: number;
      inputTokens: number;
      outputTokens: number;
    }
  >();
  const models = new Map<
    string,
    {
      providerInstanceId: ProviderInstanceId;
      model: string;
      runs: number;
      activeRuns: number;
      failedRuns: number;
      durationSamples: number;
      durationMs: number;
      turnsWithUsage: number;
      inputTokens: number;
      outputTokens: number;
    }
  >();

  const ensureProvider = (providerInstanceId: ProviderInstanceId) => {
    let row = providers.get(providerInstanceId);
    if (row === undefined) {
      row = {
        providerInstanceId,
        runs: 0,
        activeRuns: 0,
        failedRuns: 0,
        durationSamples: 0,
        durationMs: 0,
        turnsWithUsage: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      providers.set(providerInstanceId, row);
    }
    return row;
  };
  const ensureModel = (providerInstanceId: ProviderInstanceId, model: string) => {
    const key = `${providerInstanceId}\u0000${model}`;
    let row = models.get(key);
    if (row === undefined) {
      row = {
        providerInstanceId,
        model,
        runs: 0,
        activeRuns: 0,
        failedRuns: 0,
        durationSamples: 0,
        durationMs: 0,
        turnsWithUsage: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      models.set(key, row);
    }
    return row;
  };

  for (const group of input.runGroups) {
    const provider = ensureProvider(group.providerInstanceId);
    const model = ensureModel(group.providerInstanceId, group.model);
    const count = nonNegative(group.runs);
    provider.runs += count;
    model.runs += count;
    provider.durationSamples += nonNegative(group.durationSamples);
    model.durationSamples += nonNegative(group.durationSamples);
    provider.durationMs += nonNegative(group.durationMs);
    model.durationMs += nonNegative(group.durationMs);
    if (isExecutionOverviewActive(executionStatusFromRunStatus(group.status))) {
      provider.activeRuns += count;
      model.activeRuns += count;
    }
    if (group.status === "failed") {
      provider.failedRuns += count;
      model.failedRuns += count;
    }
  }
  for (const group of input.turnGroups) {
    if (
      group.localCommand ||
      (group.usageStatus !== "complete" && group.usageStatus !== "partial")
    ) {
      continue;
    }
    const provider = ensureProvider(group.providerInstanceId);
    const model = ensureModel(group.providerInstanceId, group.model);
    const turnsWithUsage = nonNegative(group.turnsWithUsage);
    provider.turnsWithUsage += turnsWithUsage;
    model.turnsWithUsage += turnsWithUsage;
    provider.inputTokens += nonNegative(group.inputTokens);
    provider.outputTokens += nonNegative(group.outputTokens);
    model.inputTokens += nonNegative(group.inputTokens);
    model.outputTokens += nonNegative(group.outputTokens);
  }

  const providerRows: ExecutionTelemetryProviderRow[] = [...providers.values()].sort(
    (left, right) =>
      right.runs - left.runs ||
      right.inputTokens + right.outputTokens - (left.inputTokens + left.outputTokens) ||
      left.providerInstanceId.localeCompare(right.providerInstanceId),
  );
  const modelRows: ExecutionTelemetryModelRow[] = [...models.values()]
    .sort(
      (left, right) =>
        right.runs - left.runs ||
        right.inputTokens + right.outputTokens - (left.inputTokens + left.outputTokens) ||
        left.providerInstanceId.localeCompare(right.providerInstanceId) ||
        left.model.localeCompare(right.model),
    )
    .slice(0, EXECUTION_TELEMETRY_MAX_MODELS);

  const tokensByRun = new Map(input.runTokens.map((row) => [row.runId, row]));
  const activeRuns = [...input.activeRuns]
    .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
    .slice(0, EXECUTION_TELEMETRY_MAX_ACTIVE_RUNS)
    .map((row) => runSummary(row, tokensByRun));
  const recentRuns = [...input.recentRuns]
    .sort((left, right) =>
      (right.completedAt ?? right.requestedAt).localeCompare(left.completedAt ?? left.requestedAt),
    )
    .slice(0, EXECUTION_TELEMETRY_MAX_RECENT_RUNS)
    .map((row) => runSummary(row, tokensByRun));

  return {
    generatedAt: input.generatedAt,
    runs,
    duration: timingSummary(durations),
    queueWait: timingSummary(queueWaits),
    tokens,
    subagents: {
      total: nonNegative(input.subagents.total),
      active: nonNegative(input.subagents.active),
      completed: nonNegative(input.subagents.completed),
      failed: nonNegative(input.subagents.failed),
      interrupted: nonNegative(input.subagents.interrupted),
      cancelled: nonNegative(input.subagents.cancelled),
    },
    workflows: workflowCounts(
      {
        total: input.subagents.providerWorkflowsTotal,
        active: input.subagents.providerWorkflowsActive,
      },
      input.workflowStatusCounts,
    ),
    activeNodes: nonNegative(input.activeNodes),
    activeRuns,
    recentRuns,
    providers: providerRows,
    models: modelRows,
  };
}
