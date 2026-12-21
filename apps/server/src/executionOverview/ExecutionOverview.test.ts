import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Workflows from "../workflows/Workflows.ts";
import { getExecutionOverview, subscribeExecutionOverview } from "./ExecutionOverview.ts";
import {
  buildExecutionGraph,
  buildExecutionTelemetry,
  type ExecutionGraphSubagentRow,
  type ExecutionGraphThreadRow,
  type ExecutionGraphWorkflowRunRow,
} from "./ExecutionOverview.logic.ts";

const at = (value: string) => DateTime.makeUnsafe(value);
const providerInstanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const projectId = ProjectId.make("project:nexus");
const threadAlpha = ThreadId.make("thread:alpha");
const threadBeta = ThreadId.make("thread:beta");
const threadChild = ThreadId.make("thread:child");
const threadWorkflowStep = ThreadId.make("thread:workflow-step");
const runAlpha = RunId.make("run:alpha:1");
const runBeta = RunId.make("run:beta:1");
const attemptAlpha = RunAttemptId.make("attempt:alpha:1");
const attemptBeta = RunAttemptId.make("attempt:beta:1");
const providerThreadAlpha = ProviderThreadId.make("provider-thread:alpha");
const providerThreadBeta = ProviderThreadId.make("provider-thread:beta");
const providerTurnAlpha = ProviderTurnId.make("provider-turn:alpha");
const providerTurnBetaLocal = ProviderTurnId.make("provider-turn:beta:local");
const providerTurnBetaDropped = ProviderTurnId.make("provider-turn:beta:dropped");
const rootAlpha = NodeId.make("node:alpha:root");
const rootBeta = NodeId.make("node:beta:root");

const graphThread = (
  id: ThreadId,
  overrides: Partial<ExecutionGraphThreadRow> = {},
): ExecutionGraphThreadRow => ({
  id,
  projectId,
  title: `Thread ${id}`,
  providerInstanceId,
  model: "deepseek-v4.1-flash",
  parentThreadId: null,
  relationshipToParent: null,
  sideChat: false,
  workflowRunId: null,
  workflowName: null,
  workflowStepName: null,
  branch: null,
  worktreePath: null,
  groupId: null,
  groupName: null,
  createdAt: "2025-01-01T10:00:00.000Z",
  updatedAt: "2025-01-01T10:00:00.000Z",
  activeRunStatus: null,
  activeRunStartedAt: null,
  latestRunStatus: null,
  latestRunStartedAt: null,
  latestRunCompletedAt: null,
  ...overrides,
});

const graphSubagent = (
  overrides: Partial<ExecutionGraphSubagentRow> = {},
): ExecutionGraphSubagentRow => ({
  id: NodeId.make("node:subagent:one"),
  threadId: threadAlpha,
  childThreadId: threadChild,
  providerInstanceId,
  origin: "provider_native",
  status: "running",
  title: "Code Reviewer",
  prompt: "Review the change",
  model: "deepseek-v4.1-flash",
  startedAt: "2025-01-01T10:00:00.000Z",
  completedAt: null,
  updatedAt: "2025-01-01T10:00:10.000Z",
  runStatus: "running",
  workflow: null,
  ...overrides,
});

const graphWorkflowRun = (
  overrides: Partial<ExecutionGraphWorkflowRunRow> = {},
): ExecutionGraphWorkflowRunRow => ({
  runId: "workflow-run:release",
  workflow: "release",
  title: "Release verification",
  status: "running",
  startedAt: "2025-01-01T10:00:00.000Z",
  endedAt: null,
  updatedAt: "2025-01-01T10:00:10.000Z",
  parentRunId: null,
  ...overrides,
});

describe("execution graph projection", () => {
  it("builds team groups, deduplicates child shells, and nests provider workflow agents", () => {
    const workflowSubagent = graphSubagent({
      status: "completed",
      title: "Review flow",
      completedAt: "2025-01-01T10:00:30.000Z",
      updatedAt: "2025-01-01T10:00:30.000Z",
      workflow: {
        name: "Review flow",
        phases: [
          { index: 0, title: "Inspect" },
          { index: 1, title: "Verify" },
        ],
        agents: [
          {
            index: 0,
            label: "Inspector",
            state: "completed",
            phaseTitle: "Inspect",
            startedAt: 1_735_725_600_000,
            completedAt: 1_735_725_620_000,
          },
          {
            index: 1,
            label: "Verifier",
            state: "failed",
            phaseTitle: "Verify",
            startedAt: 1_735_725_620_000,
            completedAt: 1_735_725_640_000,
          },
        ],
      },
    });
    const nestedSubagent = graphSubagent({
      id: NodeId.make("node:subagent:nested"),
      threadId: threadChild,
      childThreadId: null,
      status: "running",
      title: "Nested checker",
      updatedAt: "2025-01-01T10:00:15.000Z",
    });
    const snapshot = buildExecutionGraph({
      threads: [
        graphThread(threadAlpha, {
          groupId: "core-team",
          groupName: "DeepSeek Core Team",
          latestRunStatus: "completed",
          latestRunStartedAt: "2025-01-01T10:00:00.000Z",
          latestRunCompletedAt: "2025-01-01T10:00:30.000Z",
        }),
        graphThread(threadChild, {
          parentThreadId: threadAlpha,
          relationshipToParent: "subagent",
        }),
        graphThread(threadWorkflowStep, {
          workflowRunId: "workflow-run:release",
          workflowName: "release",
          workflowStepName: "verify",
        }),
      ],
      subagents: [workflowSubagent, nestedSubagent],
      workflowRuns: [graphWorkflowRun()],
    });

    const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
    assert.deepEqual(snapshot.groups, [{ id: "core-team", name: "DeepSeek Core Team" }]);
    assert.isUndefined(nodes.get(`thread:${threadChild}`));
    assert.deepEqual(nodes.get(`subagent:${workflowSubagent.id}`)?.workflow, {
      name: "Review flow",
      phaseCount: 2,
      agentCount: 2,
      completedCount: 1,
      failedCount: 1,
    });
    assert.equal(nodes.get(`subagent:${workflowSubagent.id}`)?.parentId, `thread:${threadAlpha}`);
    assert.equal(
      nodes.get(`workflow_agent:${workflowSubagent.id}:0`)?.parentId,
      `subagent:${workflowSubagent.id}`,
    );
    assert.equal(
      nodes.get(`subagent:${nestedSubagent.id}`)?.parentId,
      `subagent:${workflowSubagent.id}`,
    );
    assert.equal(
      nodes.get(`thread:${threadWorkflowStep}`)?.parentId,
      "workflow_run:workflow-run:release",
    );
    assert.equal(nodes.get(`thread:${threadWorkflowStep}`)?.role, "verify");
    assert.equal(nodes.get(`thread:${threadAlpha}`)?.groupId, "core-team");
    assert.isTrue(snapshot.nodes.every((node) => node.childCount >= 0));
  });

  it("caps the graph without leaving orphaned parents", () => {
    const threads = Array.from({ length: 20 }, (_, index) =>
      graphThread(ThreadId.make(`thread:cap:${index}`), {
        activeRunStatus: index === 19 ? "running" : null,
        latestRunStatus: "completed",
        updatedAt: `2025-01-01T10:${String(index).padStart(2, "0")}:00.000Z`,
      }),
    );
    const snapshot = buildExecutionGraph({
      threads,
      subagents: [],
      workflowRuns: [],
      maxNodes: 5,
    });
    const ids = new Set(snapshot.nodes.map((node) => node.id));
    assert.isTrue(snapshot.truncated);
    assert.isAtMost(snapshot.nodes.length, 5);
    assert.isTrue(snapshot.nodes.some((node) => node.active));
    assert.isTrue(snapshot.nodes.every((node) => node.parentId == null || ids.has(node.parentId)));
  });

  it("does not report stale active subagents or workflow agents from finished runs as live", () => {
    const snapshot = buildExecutionGraph({
      threads: [graphThread(threadAlpha)],
      subagents: [graphSubagent({ status: "running", runStatus: "interrupted" })],
      workflowRuns: [],
    });
    const subagent = snapshot.nodes.find((node) => node.kind === "subagent");
    assert.equal(subagent?.status, "interrupted");
    assert.isFalse(subagent?.active);

    const rolledBack = buildExecutionGraph({
      threads: [graphThread(threadAlpha)],
      subagents: [
        graphSubagent({
          status: "running",
          runStatus: "rolled_back",
          workflow: {
            name: "flow",
            phases: [],
            agents: [{ index: 0, label: "Worker", state: "running" }],
          },
        }),
      ],
      workflowRuns: [],
    });
    const coordinator = rolledBack.nodes.find((node) => node.kind === "workflow");
    const agent = rolledBack.nodes.find((node) => node.kind === "workflow_agent");
    assert.equal(coordinator?.status, "rolled_back");
    assert.isFalse(coordinator?.active);
    assert.equal(agent?.status, "rolled_back");
    assert.isFalse(agent?.active);
  });
});

describe("execution telemetry projection", () => {
  it("reports timings, token coverage, provider models, and active runs without inventing zeros", () => {
    const snapshot = buildExecutionTelemetry({
      generatedAt: "2025-01-01T11:00:00.000Z",
      runGroups: [
        {
          status: "completed",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          runs: 2,
          durationSamples: 2,
          durationMs: 30_000,
        },
        {
          status: "failed",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          runs: 1,
          durationSamples: 1,
          durationMs: 5_000,
        },
        {
          status: "running",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          runs: 1,
          durationSamples: 0,
          durationMs: 0,
        },
        {
          status: "rolled_back",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          runs: 1,
          durationSamples: 0,
          durationMs: 99_999,
        },
      ],
      timingRows: [
        { status: "completed", durationMs: 1_000, queueWaitMs: 100 },
        { status: "completed", durationMs: 2_000, queueWaitMs: 100 },
        { status: "failed", durationMs: 3_000, queueWaitMs: 200 },
        { status: "cancelled", durationMs: 4_000, queueWaitMs: 200 },
        { status: "rolled_back", durationMs: 99_999, queueWaitMs: 99_999 },
      ],
      activeRuns: [
        {
          runId: runBeta,
          threadId: threadBeta,
          title: "Running thread",
          status: "running",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          requestedAt: "2025-01-01T10:01:00.000Z",
          startedAt: "2025-01-01T10:01:05.000Z",
          completedAt: null,
        },
      ],
      recentRuns: [
        {
          runId: runAlpha,
          threadId: threadAlpha,
          title: "Completed thread",
          status: "completed",
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          requestedAt: "2025-01-01T10:00:00.000Z",
          startedAt: "2025-01-01T10:00:05.000Z",
          completedAt: "2025-01-01T10:00:35.000Z",
        },
      ],
      runTokens: [{ runId: runAlpha, inputTokens: 100, outputTokens: 20 }],
      turnGroups: [
        {
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          usageStatus: "complete",
          localCommand: false,
          turns: 2,
          turnsWithUsage: 2,
          inputTokens: 100,
          cachedInputTokens: 20,
          outputTokens: 30,
          reasoningTokens: 5,
          otherInputTokens: 7,
          otherOutputTokens: 3,
        },
        {
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          usageStatus: "partial",
          localCommand: false,
          turns: 1,
          turnsWithUsage: 1,
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 10,
          reasoningTokens: 0,
          otherInputTokens: 0,
          otherOutputTokens: 0,
        },
        {
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          usageStatus: "unavailable",
          localCommand: false,
          turns: 1,
          turnsWithUsage: 0,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          otherInputTokens: 0,
          otherOutputTokens: 0,
        },
        {
          providerInstanceId,
          model: "deepseek-v4.1-flash",
          usageStatus: "complete",
          localCommand: true,
          turns: 1,
          turnsWithUsage: 0,
          inputTokens: 999,
          cachedInputTokens: 0,
          outputTokens: 999,
          reasoningTokens: 0,
          otherInputTokens: 0,
          otherOutputTokens: 0,
        },
      ],
      subagents: {
        total: 4,
        active: 1,
        completed: 2,
        failed: 1,
        interrupted: 0,
        cancelled: 0,
        providerWorkflowsTotal: 1,
        providerWorkflowsActive: 1,
      },
      workflowStatusCounts: [
        { status: "running", runs: 1 },
        { status: "waiting", runs: 1 },
        { status: "paused", runs: 1 },
        { status: "completed", runs: 2 },
        { status: "stopped", runs: 1 },
        { status: "skipped", runs: 1 },
        { status: "cancelled", runs: 1 },
      ],
      activeNodes: 2,
    });

    assert.deepEqual(snapshot.runs, {
      total: 5,
      active: 1,
      queued: 0,
      preparing: 0,
      starting: 0,
      running: 1,
      waiting: 0,
      completed: 2,
      failed: 1,
      interrupted: 0,
      cancelled: 0,
      rolledBack: 1,
    });
    assert.deepEqual(snapshot.duration, {
      samples: 4,
      totalMs: 10_000,
      averageMs: 2_500,
      p50Ms: 2_500,
      p95Ms: 3_850,
    });
    assert.deepEqual(snapshot.queueWait, {
      samples: 4,
      totalMs: 600,
      averageMs: 150,
      p50Ms: 150,
      p95Ms: 200,
    });
    assert.equal(snapshot.tokens.turns, 5);
    assert.equal(snapshot.tokens.completeTurns, 3);
    assert.equal(snapshot.tokens.partialTurns, 1);
    assert.equal(snapshot.tokens.unavailableTurns, 1);
    assert.equal(snapshot.tokens.localCommandTurns, 1);
    assert.equal(snapshot.tokens.inputTokens, 150);
    assert.equal(snapshot.tokens.outputTokens, 40);
    assert.equal(snapshot.tokens.cachedInputTokens, 20);
    assert.equal(snapshot.tokens.reasoningTokens, 5);
    assert.equal(snapshot.tokens.otherInputTokens, 7);
    assert.equal(snapshot.tokens.otherOutputTokens, 3);
    assert.equal(snapshot.subagents.active, 1);
    assert.deepEqual(snapshot.workflows, {
      providerTotal: 1,
      providerActive: 1,
      engineTotal: 8,
      engineActive: 3,
      engineWaiting: 1,
      enginePaused: 1,
      engineCompleted: 2,
      engineStopped: 1,
      engineSkipped: 1,
      engineCancelled: 1,
    });
    assert.equal(snapshot.activeNodes, 2);
    assert.equal(snapshot.activeRuns[0]?.runId, runBeta);
    assert.isUndefined(snapshot.activeRuns[0]?.inputTokens);
    assert.equal(snapshot.recentRuns[0]?.runId, runAlpha);
    assert.equal(snapshot.recentRuns[0]?.durationMs, 30_000);
    assert.equal(snapshot.recentRuns[0]?.queueWaitMs, 5_000);
    assert.equal(snapshot.recentRuns[0]?.inputTokens, 100);
    assert.equal(snapshot.recentRuns[0]?.outputTokens, 20);
    const provider = snapshot.providers[0];
    assert.equal(provider?.durationSamples, 3);
    assert.equal(provider?.turnsWithUsage, 3);
    assert.equal(provider?.inputTokens, 150);
    assert.equal(provider?.outputTokens, 40);
  });
});

const layerStores = Layer.mergeAll(
  EventStore.layer,
  OrchestrationEventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
).pipe(Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)));

const layerTest = Layer.mergeAll(
  EventSink.layer.pipe(Layer.provideMerge(Layer.fresh(layerStores))),
  Workflows.layerDisabled,
);

const baseThread = (input: {
  readonly id: ThreadId;
  readonly title: string;
  readonly parentThreadId?: ThreadId | null;
  readonly relationshipToParent?: "fork" | "subagent" | null;
  readonly rootThreadId?: ThreadId;
  readonly sideChat?: boolean;
  readonly workflowRun?: OrchestrationV2AppThread["workflowRun"];
  readonly group?: OrchestrationV2AppThread["group"];
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
}): OrchestrationV2AppThread => ({
  createdBy: "user",
  creationSource: "web",
  id: input.id,
  projectId,
  title: input.title,
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "deepseek-v4.1-flash" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: "main",
  worktreePath: null,
  activeProviderThreadId: null,
  ...(input.workflowRun === undefined ? {} : { workflowRun: input.workflowRun }),
  ...(input.group === undefined ? {} : { group: input.group }),
  lineage: {
    parentThreadId: input.parentThreadId ?? null,
    relationshipToParent: input.relationshipToParent ?? null,
    rootThreadId: input.rootThreadId ?? input.id,
    ...(input.sideChat === true ? { sideChat: true } : {}),
    ...(input.workflowRun === undefined ? {} : { workflowStep: true }),
  },
  forkedFrom: null,
  createdAt: input.createdAt,
  updatedAt: input.updatedAt,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

const runPayload = (input: {
  readonly id: RunId;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly status: OrchestrationV2Run["status"];
  readonly requestedAt: DateTime.Utc;
  readonly startedAt: DateTime.Utc | null;
  readonly completedAt: DateTime.Utc | null;
  readonly rootNodeId: NodeId;
  readonly userMessageId: MessageId;
  readonly activeAttemptId: RunAttemptId | null;
}): OrchestrationV2Run => ({
  id: input.id,
  threadId: input.threadId,
  ordinal: input.ordinal,
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "deepseek-v4.1-flash" },
  providerThreadId: input.threadId === threadAlpha ? providerThreadAlpha : null,
  userMessageId: input.userMessageId,
  rootNodeId: input.rootNodeId,
  activeAttemptId: input.activeAttemptId,
  status: input.status,
  requestedAt: input.requestedAt,
  startedAt: input.startedAt,
  completedAt: input.completedAt,
  checkpointId: null,
  contextHandoffId: null,
});

const betaNodePayload = (
  status: "running" | "completed",
  completedAt: DateTime.Utc | null,
): OrchestrationV2ExecutionNode => ({
  id: rootBeta,
  threadId: threadBeta,
  runId: runBeta,
  parentNodeId: null,
  rootNodeId: rootBeta,
  kind: "root_turn",
  status,
  countsForRun: true,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  runtimeRequestId: null,
  checkpointScopeId: null,
  startedAt: at("2025-01-01T10:01:01.000Z"),
  completedAt,
});

const seedOverview = Effect.fn("test.seedExecutionOverview")(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const sql = yield* SqlClient.SqlClient;
  const requestedAlpha = at("2025-01-01T10:00:00.000Z");
  const startedAlpha = at("2025-01-01T10:00:05.000Z");
  const completedAlpha = at("2025-01-01T10:00:35.000Z");
  const requestedBeta = at("2025-01-01T10:01:00.000Z");
  const startedBeta = at("2025-01-01T10:01:01.000Z");
  const subagentId = NodeId.make("node:alpha:subagent");

  const threadAlphaPayload = baseThread({
    id: threadAlpha,
    title: "Alpha session",
    group: { id: "core-team", name: "DeepSeek Core Team" },
    createdAt: requestedAlpha,
    updatedAt: completedAlpha,
  });
  const threadChildPayload = baseThread({
    id: threadChild,
    title: "Child review",
    parentThreadId: threadAlpha,
    relationshipToParent: "subagent",
    rootThreadId: threadAlpha,
    createdAt: startedAlpha,
    updatedAt: completedAlpha,
  });
  const threadBetaPayload = baseThread({
    id: threadBeta,
    title: "Beta session",
    createdAt: requestedBeta,
    updatedAt: startedBeta,
  });
  const workflowRunOrigin = {
    environmentId: EnvironmentId.make("env:test"),
    runId: "workflow-run:release",
    workflow: "release",
    step: "verify",
  } as const;
  const threadWorkflowStepPayload = baseThread({
    id: threadWorkflowStep,
    title: "Verify release",
    workflowRun: workflowRunOrigin,
    createdAt: requestedBeta,
    updatedAt: startedBeta,
  });

  const alphaQueued = runPayload({
    id: runAlpha,
    threadId: threadAlpha,
    ordinal: 1,
    status: "queued",
    requestedAt: requestedAlpha,
    startedAt: null,
    completedAt: null,
    rootNodeId: rootAlpha,
    userMessageId: MessageId.make("message:alpha:1"),
    activeAttemptId: null,
  });
  const betaRunning = runPayload({
    id: runBeta,
    threadId: threadBeta,
    ordinal: 1,
    status: "running",
    requestedAt: requestedBeta,
    startedAt: startedBeta,
    completedAt: null,
    rootNodeId: rootBeta,
    userMessageId: MessageId.make("message:beta:1"),
    activeAttemptId: attemptBeta,
  });
  const alphaAttempt: OrchestrationV2RunAttempt = {
    id: attemptAlpha,
    runId: runAlpha,
    attemptOrdinal: 1,
    rootNodeId: rootAlpha,
    providerInstanceId,
    providerThreadId: providerThreadAlpha,
    providerTurnId: providerTurnAlpha,
    reason: "initial",
    status: "completed",
    startedAt: startedAlpha,
    completedAt: completedAlpha,
  };
  const alphaTurn: OrchestrationV2ProviderTurn = {
    id: providerTurnAlpha,
    providerThreadId: providerThreadAlpha,
    nodeId: rootAlpha,
    runAttemptId: attemptAlpha,
    nativeTurnRef: null,
    ordinal: 1,
    status: "completed",
    startedAt: startedAlpha,
    completedAt: completedAlpha,
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: "complete",
      inputTokens: 100,
      cachedInputTokens: 10,
      outputTokens: 20,
      reasoningTokens: 5,
      otherUsage: { inputTokens: 7, outputTokens: 3 },
      hasSubagents: false,
      models: ["deepseek-v4.1-flash"],
    },
  };
  const betaAttempt: OrchestrationV2RunAttempt = {
    id: attemptBeta,
    runId: runBeta,
    attemptOrdinal: 1,
    rootNodeId: rootBeta,
    providerInstanceId,
    providerThreadId: providerThreadBeta,
    providerTurnId: null,
    reason: "initial",
    status: "running",
    startedAt: startedBeta,
    completedAt: null,
  };
  const betaLocalTurn: OrchestrationV2ProviderTurn = {
    id: providerTurnBetaLocal,
    providerThreadId: providerThreadBeta,
    nodeId: rootBeta,
    runAttemptId: attemptBeta,
    nativeTurnRef: null,
    ordinal: 1,
    status: "completed",
    startedAt: startedBeta,
    completedAt: startedBeta,
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: "complete",
      inputTokens: 999,
      outputTokens: 999,
      localCommand: true,
      hasSubagents: false,
    },
  };
  const betaDroppedTurn: OrchestrationV2ProviderTurn = {
    id: providerTurnBetaDropped,
    providerThreadId: providerThreadBeta,
    nodeId: rootBeta,
    runAttemptId: attemptBeta,
    nativeTurnRef: null,
    ordinal: 2,
    status: "completed",
    startedAt: startedBeta,
    completedAt: startedBeta,
    promptDropped: true,
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: "complete",
      inputTokens: 500,
      outputTokens: 500,
      hasSubagents: false,
    },
  };
  const alphaNode: OrchestrationV2ExecutionNode = {
    id: rootAlpha,
    threadId: threadAlpha,
    runId: runAlpha,
    parentNodeId: null,
    rootNodeId: rootAlpha,
    kind: "root_turn",
    status: "completed",
    countsForRun: true,
    providerThreadId: providerThreadAlpha,
    providerTurnId: providerTurnAlpha,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: startedAlpha,
    completedAt: completedAlpha,
  };
  const betaNode = betaNodePayload("running", null);
  const subagent: OrchestrationV2Subagent = {
    id: subagentId,
    threadId: threadAlpha,
    runId: runAlpha,
    parentNodeId: rootAlpha,
    origin: "provider_native",
    createdBy: "agent",
    driver,
    providerInstanceId,
    providerThreadId: null,
    childThreadId: threadChild,
    nativeTaskRef: null,
    prompt: "Review the patch",
    title: "Code Review",
    model: "deepseek-v4.1-flash",
    status: "completed",
    workflow: {
      name: "review-flow",
      phases: [
        { index: 0, title: "Inspect" },
        { index: 1, title: "Verify" },
      ],
      agents: [
        {
          index: 0,
          label: "Inspector",
          state: "completed",
          phaseIndex: 0,
          phaseTitle: "Inspect",
          model: "deepseek-v4.1-flash",
          startedAt: 1_735_725_600_000,
          completedAt: 1_735_725_620_000,
        },
        {
          index: 1,
          label: "Verifier",
          state: "completed",
          phaseIndex: 1,
          phaseTitle: "Verify",
          model: "deepseek-v4.1-flash",
          startedAt: 1_735_725_620_000,
          completedAt: 1_735_725_640_000,
        },
      ],
      totalTokens: 42,
      toolCalls: 2,
      durationMs: 40_000,
    },
    result: "Looks good",
    startedAt: startedAlpha,
    completedAt: completedAlpha,
    updatedAt: completedAlpha,
  };

  const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
    {
      id: EventId.make("event:alpha:thread"),
      type: "thread.created",
      threadId: threadAlpha,
      occurredAt: requestedAlpha,
      payload: threadAlphaPayload,
    },
    {
      id: EventId.make("event:alpha:run:queued"),
      type: "run.created",
      threadId: threadAlpha,
      occurredAt: requestedAlpha,
      runId: runAlpha,
      payload: alphaQueued,
    },
    {
      id: EventId.make("event:alpha:node:completed"),
      type: "node.updated",
      threadId: threadAlpha,
      occurredAt: completedAlpha,
      runId: runAlpha,
      nodeId: rootAlpha,
      payload: alphaNode,
    },
    {
      id: EventId.make("event:alpha:attempt"),
      type: "run-attempt.created",
      threadId: threadAlpha,
      occurredAt: startedAlpha,
      runId: runAlpha,
      payload: alphaAttempt,
    },
    {
      id: EventId.make("event:alpha:turn"),
      type: "provider-turn.updated",
      threadId: threadAlpha,
      occurredAt: completedAlpha,
      runId: runAlpha,
      payload: alphaTurn,
    },
    {
      id: EventId.make("event:alpha:run:completed"),
      type: "run.updated",
      threadId: threadAlpha,
      occurredAt: completedAlpha,
      runId: runAlpha,
      payload: {
        ...alphaQueued,
        status: "completed",
        startedAt: startedAlpha,
        completedAt: completedAlpha,
        activeAttemptId: attemptAlpha,
      },
    },
    {
      id: EventId.make("event:alpha:subagent"),
      type: "subagent.updated",
      threadId: threadAlpha,
      occurredAt: completedAlpha,
      runId: runAlpha,
      nodeId: subagentId,
      payload: subagent,
    },
    {
      id: EventId.make("event:alpha:child:thread"),
      type: "thread.created",
      threadId: threadChild,
      occurredAt: startedAlpha,
      payload: threadChildPayload,
    },
    {
      id: EventId.make("event:beta:thread"),
      type: "thread.created",
      threadId: threadBeta,
      occurredAt: requestedBeta,
      payload: threadBetaPayload,
    },
    {
      id: EventId.make("event:beta:run"),
      type: "run.created",
      threadId: threadBeta,
      occurredAt: requestedBeta,
      runId: runBeta,
      payload: betaRunning,
    },
    {
      id: EventId.make("event:beta:node"),
      type: "node.updated",
      threadId: threadBeta,
      occurredAt: startedBeta,
      runId: runBeta,
      nodeId: rootBeta,
      payload: betaNode,
    },
    {
      id: EventId.make("event:beta:attempt"),
      type: "run-attempt.created",
      threadId: threadBeta,
      occurredAt: startedBeta,
      runId: runBeta,
      payload: betaAttempt,
    },
    {
      id: EventId.make("event:beta:turn:local"),
      type: "provider-turn.updated",
      threadId: threadBeta,
      occurredAt: startedBeta,
      runId: runBeta,
      payload: betaLocalTurn,
    },
    {
      id: EventId.make("event:beta:turn:dropped"),
      type: "provider-turn.updated",
      threadId: threadBeta,
      occurredAt: startedBeta,
      runId: runBeta,
      payload: betaDroppedTurn,
    },
    {
      id: EventId.make("event:workflow-step:thread"),
      type: "thread.created",
      threadId: threadWorkflowStep,
      occurredAt: requestedBeta,
      payload: threadWorkflowStepPayload,
    },
  ];

  yield* sink.write({ events });
  yield* sql`
    INSERT INTO workflow_runs (
      run_id, workflow, version, engine_tag, idempotency_key, title, status,
      pauses, started_at, updated_at
    )
    VALUES (
      'workflow-run:release', 'release', 1, 'test', 'release-1',
      'Release verification', 'running', 0,
      '2025-01-01T10:02:00.000Z', '2025-01-01T10:02:00.000Z'
    )
  `;
});

const completeBetaRun = Effect.gen(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const completedBeta = at("2025-01-01T10:01:31.000Z");
  const betaRunning = runPayload({
    id: runBeta,
    threadId: threadBeta,
    ordinal: 1,
    status: "running",
    requestedAt: at("2025-01-01T10:01:00.000Z"),
    startedAt: at("2025-01-01T10:01:01.000Z"),
    completedAt: null,
    rootNodeId: NodeId.make("node:beta:root"),
    userMessageId: MessageId.make("message:beta:1"),
    activeAttemptId: attemptBeta,
  });
  yield* sink.write({
    events: [
      {
        id: EventId.make("event:beta:run:completed"),
        type: "run.updated",
        threadId: threadBeta,
        occurredAt: completedBeta,
        runId: runBeta,
        payload: { ...betaRunning, status: "completed", completedAt: completedBeta },
      },
    ],
  });
});

const completeBetaNode = Effect.gen(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const completedBeta = at("2025-01-01T10:01:20.000Z");
  yield* sink.write({
    events: [
      {
        id: EventId.make("event:beta:node:completed"),
        type: "node.updated",
        threadId: threadBeta,
        occurredAt: completedBeta,
        runId: runBeta,
        nodeId: rootBeta,
        payload: betaNodePayload("completed", completedBeta),
      },
    ],
  });
});

it.live("reads the persisted graph and telemetry and streams a terminal completion", () =>
  Effect.gen(function* () {
    yield* seedOverview();
    const initial = yield* getExecutionOverview({
      includeGraph: true,
      includeTelemetry: true,
    });
    assert.isDefined(initial.graph);
    assert.isDefined(initial.telemetry);
    if (initial.graph === undefined || initial.telemetry === undefined) return;
    const nodeIds = new Set(initial.graph.nodes.map((node) => node.id));
    assert.isTrue(nodeIds.has(`thread:${threadAlpha}`));
    assert.isFalse(nodeIds.has(`thread:${threadChild}`));
    assert.isTrue(nodeIds.has(`subagent:${NodeId.make("node:alpha:subagent")}`));
    assert.isTrue(nodeIds.has("workflow_run:workflow-run:release"));
    assert.isTrue(nodeIds.has(`thread:${threadWorkflowStep}`));
    assert.isTrue(initial.graph.nodes.some((node) => node.kind === "workflow_agent"));
    assert.deepEqual(initial.graph.groups, [{ id: "core-team", name: "DeepSeek Core Team" }]);

    assert.equal(initial.telemetry.runs.completed, 1);
    assert.equal(initial.telemetry.runs.running, 1);
    assert.equal(initial.telemetry.duration.samples, 1);
    assert.equal(initial.telemetry.duration.totalMs, 30_000);
    assert.equal(initial.telemetry.queueWait.averageMs, 5_000);
    assert.equal(initial.telemetry.tokens.inputTokens, 100);
    assert.equal(initial.telemetry.tokens.outputTokens, 20);
    assert.equal(initial.telemetry.tokens.turns, 2);
    assert.equal(initial.telemetry.tokens.completeTurns, 2);
    assert.equal(initial.telemetry.tokens.localCommandTurns, 1);
    assert.equal(initial.telemetry.tokens.otherInputTokens, 7);
    assert.equal(initial.telemetry.tokens.otherOutputTokens, 3);
    assert.equal(initial.telemetry.subagents.completed, 1);
    assert.equal(initial.telemetry.workflows.engineActive, 1);
    assert.equal(initial.telemetry.activeNodes, 1);
    assert.equal(initial.telemetry.activeRuns[0]?.runId, runBeta);
    assert.isUndefined(initial.telemetry.activeRuns[0]?.inputTokens);
    assert.isUndefined(initial.telemetry.activeRuns[0]?.outputTokens);
    assert.equal(initial.telemetry.recentRuns[0]?.runId, runAlpha);
    assert.equal(initial.telemetry.recentRuns[0]?.inputTokens, 100);
    assert.equal(initial.telemetry.providers[0]?.runs, 2);
    assert.equal(initial.telemetry.providers[0]?.turnsWithUsage, 1);

    const firstSeen = yield* Deferred.make<void>();
    const liveFiber = yield* subscribeExecutionOverview({
      includeGraph: false,
      includeTelemetry: true,
    }).pipe(
      Stream.tap((snapshot) =>
        snapshot.sequence === initial.sequence
          ? Deferred.succeed(firstSeen, undefined).pipe(
              Effect.andThen(completeBetaRun),
              Effect.asVoid,
            )
          : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(firstSeen);
    const snapshots = yield* Fiber.join(liveFiber).pipe(Effect.timeoutOption(Duration.seconds(5)));
    assert.isTrue(snapshots._tag === "Some");
    if (snapshots._tag !== "Some") return;
    assert.equal(snapshots.value.length, 2);
    const updated = snapshots.value[1]!;
    assert.isUndefined(updated.graph);
    assert.isDefined(updated.telemetry);
    if (updated.telemetry === undefined) return;
    assert.equal(updated.telemetry.runs.completed, 2);
    assert.equal(updated.telemetry.runs.running, 0);
    assert.equal(updated.telemetry.activeRuns.length, 0);
    assert.equal(updated.telemetry.activeNodes, 0);
    assert.equal(updated.telemetry.recentRuns[0]?.runId, runBeta);
    assert.equal(updated.telemetry.recentRuns[0]?.durationMs, 30_000);
    assert.equal(updated.telemetry.recentRuns[0]?.queueWaitMs, 1_000);
    assert.isUndefined(updated.telemetry.recentRuns[0]?.inputTokens);
    assert.equal(updated.telemetry.tokens.inputTokens, 100);
  }).pipe(Effect.scoped, Effect.provide(Layer.fresh(layerTest))),
);

it.live("streams node completions and suppresses unchanged snapshots", () =>
  Effect.gen(function* () {
    yield* seedOverview();
    const initial = yield* getExecutionOverview({
      includeGraph: false,
      includeTelemetry: true,
    });
    assert.equal(initial.telemetry?.activeNodes, 1);
    assert.equal(initial.telemetry?.runs.active, 1);

    const firstSeen = yield* Deferred.make<void>();
    const liveFiber = yield* subscribeExecutionOverview({
      includeGraph: false,
      includeTelemetry: true,
    }).pipe(
      Stream.tap((snapshot) =>
        snapshot.sequence === initial.sequence
          ? Deferred.succeed(firstSeen, undefined).pipe(
              Effect.andThen(completeBetaNode),
              Effect.asVoid,
            )
          : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(firstSeen);
    const snapshots = yield* Fiber.join(liveFiber).pipe(Effect.timeoutOption(Duration.seconds(5)));
    assert.isTrue(snapshots._tag === "Some");
    if (snapshots._tag !== "Some") return;
    assert.equal(snapshots.value.length, 2);
    const updated = snapshots.value[1]!;
    assert.equal(updated.telemetry?.activeNodes, 0);
    assert.equal(updated.telemetry?.runs.active, 1);
  }).pipe(Effect.scoped, Effect.provide(Layer.fresh(layerTest))),
);
