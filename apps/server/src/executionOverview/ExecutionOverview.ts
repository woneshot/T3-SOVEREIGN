import {
  EXECUTION_TELEMETRY_MAX_ACTIVE_RUNS,
  EXECUTION_TELEMETRY_MAX_RECENT_RUNS,
  ExecutionOverviewReadError,
  NodeId,
  OrchestrationV2SubagentWorkflow,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ApplicationStoredEvent,
  type ExecutionGraphSnapshot,
  type ExecutionOverviewInput,
  type ExecutionOverviewSnapshot,
  type ExecutionTelemetrySnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as Workflows from "../workflows/Workflows.ts";
import {
  buildExecutionGraph,
  buildExecutionTelemetry,
  type ExecutionGraphSubagentRow,
  type ExecutionGraphThreadRow,
  type ExecutionGraphWorkflowRunRow,
  type GraphWorkflowRow,
  type RunStatusGroupRow,
  type RunSummaryRow,
  type RunTimingRow,
  type RunTokenRow,
  type SubagentCountsRow,
  type TurnUsageGroupRow,
  type WorkflowStatusCountRow,
} from "./ExecutionOverview.logic.ts";

const THREAD_SCAN_LIMIT = 400;
const SUBAGENT_SCAN_LIMIT = 1_000;
const WORKFLOW_SCAN_LIMIT = 60;
const TIMING_SAMPLE_LIMIT = 1_000;
const NORMAL_UPDATE_WINDOW = Duration.millis(750);
const URGENT_UPDATE_WINDOW = Duration.millis(50);
const NORMAL_EVENT_BATCH = 2_048;
const URGENT_EVENT_BATCH = 512;

const decodeWorkflow = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2SubagentWorkflow),
);
const isExecutionOverviewReadError = Schema.is(ExecutionOverviewReadError);

type TelemetryEventPriority = "normal" | "urgent";

function parseWorkflow(value: unknown): GraphWorkflowRow | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const decoded = decodeWorkflow(value);
  return Option.isSome(decoded) ? decoded.value : null;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function mapThreadRow(row: {
  readonly thread_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly provider_instance_id: string;
  readonly model: string | null;
  readonly parent_thread_id: string | null;
  readonly relationship_to_parent: string | null;
  readonly side_chat: number | null;
  readonly workflow_run_id: string | null;
  readonly workflow_name: string | null;
  readonly workflow_step_name: string | null;
  readonly branch: string | null;
  readonly worktree_path: string | null;
  readonly group_id: string | null;
  readonly group_name: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly active_run_status: string | null;
  readonly active_run_started_at: string | null;
  readonly latest_run_status: string | null;
  readonly latest_run_started_at: string | null;
  readonly latest_run_completed_at: string | null;
}): ExecutionGraphThreadRow {
  const relationship =
    row.relationship_to_parent === "fork" || row.relationship_to_parent === "subagent"
      ? row.relationship_to_parent
      : null;
  return {
    id: ThreadId.make(row.thread_id),
    projectId: ProjectId.make(row.project_id),
    title: row.title,
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    model: nullableString(row.model),
    parentThreadId: row.parent_thread_id === null ? null : ThreadId.make(row.parent_thread_id),
    relationshipToParent: relationship,
    sideChat: row.side_chat === 1,
    workflowRunId: nullableString(row.workflow_run_id),
    workflowName: nullableString(row.workflow_name),
    workflowStepName: nullableString(row.workflow_step_name),
    branch: nullableString(row.branch),
    worktreePath: nullableString(row.worktree_path),
    groupId: nullableString(row.group_id),
    groupName: nullableString(row.group_name),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activeRunStatus: nullableString(row.active_run_status),
    activeRunStartedAt: nullableString(row.active_run_started_at),
    latestRunStatus: nullableString(row.latest_run_status),
    latestRunStartedAt: nullableString(row.latest_run_started_at),
    latestRunCompletedAt: nullableString(row.latest_run_completed_at),
  };
}

function mapSubagentRow(row: {
  readonly subagent_id: string;
  readonly thread_id: string;
  readonly child_thread_id: string | null;
  readonly provider_instance_id: string;
  readonly origin: string;
  readonly status: string;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly updated_at: string;
  readonly run_status: string | null;
  readonly title: string | null;
  readonly prompt: string | null;
  readonly model: string | null;
  readonly workflow_json: string | null;
}): ExecutionGraphSubagentRow {
  return {
    id: NodeId.make(row.subagent_id),
    threadId: ThreadId.make(row.thread_id),
    childThreadId: row.child_thread_id === null ? null : ThreadId.make(row.child_thread_id),
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    origin: row.origin,
    status: row.status,
    title: nullableString(row.title),
    prompt: row.prompt ?? "",
    model: nullableString(row.model),
    startedAt: nullableString(row.started_at),
    completedAt: nullableString(row.completed_at),
    updatedAt: row.updated_at,
    runStatus: nullableString(row.run_status),
    workflow: parseWorkflow(row.workflow_json),
  };
}

function mapWorkflowRunRow(row: {
  readonly run_id: string;
  readonly workflow: string;
  readonly title: string;
  readonly status: string;
  readonly started_at: string;
  readonly ended_at: string | null;
  readonly updated_at: string;
  readonly parent_run_id: string | null;
}): ExecutionGraphWorkflowRunRow {
  return {
    runId: row.run_id,
    workflow: row.workflow,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    updatedAt: row.updated_at,
    parentRunId: row.parent_run_id,
  };
}

const readExecutionGraph = Effect.fn("ExecutionOverview.readGraph")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const data = yield* sql.withTransaction(
    Effect.gen(function* () {
      const threadRows = yield* sql<{
        readonly thread_id: string;
        readonly project_id: string;
        readonly title: string;
        readonly provider_instance_id: string;
        readonly model: string | null;
        readonly parent_thread_id: string | null;
        readonly relationship_to_parent: string | null;
        readonly side_chat: number | null;
        readonly workflow_run_id: string | null;
        readonly workflow_name: string | null;
        readonly workflow_step_name: string | null;
        readonly branch: string | null;
        readonly worktree_path: string | null;
        readonly group_id: string | null;
        readonly group_name: string | null;
        readonly created_at: string;
        readonly updated_at: string;
        readonly active_run_status: string | null;
        readonly active_run_started_at: string | null;
        readonly latest_run_status: string | null;
        readonly latest_run_started_at: string | null;
        readonly latest_run_completed_at: string | null;
      }>`
        SELECT
          t.thread_id,
          t.project_id,
          t.title,
          t.provider_instance_id,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.modelSelection.model') END AS model,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.lineage.parentThreadId') END AS parent_thread_id,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.lineage.relationshipToParent') END AS relationship_to_parent,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.lineage.sideChat') END AS side_chat,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.workflowRun.runId') END AS workflow_run_id,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.workflowRun.workflow') END AS workflow_name,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.workflowRun.step') END AS workflow_step_name,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.branch') END AS branch,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.worktreePath') END AS worktree_path,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.group.id') END AS group_id,
          CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.group.name') END AS group_name,
          t.created_at,
          t.updated_at,
          ar.status AS active_run_status,
          CASE WHEN json_valid(ar.payload_json) THEN json_extract(ar.payload_json, '$.startedAt') END AS active_run_started_at,
          lr.status AS latest_run_status,
          CASE WHEN json_valid(lr.payload_json) THEN json_extract(lr.payload_json, '$.startedAt') END AS latest_run_started_at,
          lr.completed_at AS latest_run_completed_at
        FROM orchestration_v2_projection_threads AS t
        LEFT JOIN orchestration_v2_projection_runs AS lr
          ON lr.run_id = (
            SELECT latest.run_id
            FROM orchestration_v2_projection_runs AS latest
            WHERE latest.thread_id = t.thread_id
            ORDER BY latest.ordinal DESC
            LIMIT 1
          )
        LEFT JOIN orchestration_v2_projection_runs AS ar
          ON ar.run_id = (
            SELECT active.run_id
            FROM orchestration_v2_projection_runs AS active
            WHERE active.thread_id = t.thread_id
              AND active.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
            ORDER BY CASE WHEN active.status = 'queued' THEN 1 ELSE 0 END, active.ordinal DESC
            LIMIT 1
          )
        WHERE t.deleted_at IS NULL
          AND (t.archived_at IS NULL OR ar.run_id IS NOT NULL)
        ORDER BY CASE WHEN ar.run_id IS NOT NULL THEN 0 ELSE 1 END, t.updated_at DESC, t.thread_id ASC
        LIMIT ${THREAD_SCAN_LIMIT + 1}
      `;

      const selectedThreadIds = threadRows
        .slice(0, THREAD_SCAN_LIMIT)
        .map((row) => ThreadId.make(row.thread_id));
      const subagentRows =
        selectedThreadIds.length === 0
          ? []
          : yield* sql<{
              readonly subagent_id: string;
              readonly thread_id: string;
              readonly child_thread_id: string | null;
              readonly provider_instance_id: string;
              readonly origin: string;
              readonly status: string;
              readonly started_at: string | null;
              readonly completed_at: string | null;
              readonly updated_at: string;
              readonly run_status: string | null;
              readonly title: string | null;
              readonly prompt: string | null;
              readonly model: string | null;
              readonly workflow_json: string | null;
            }>`
        SELECT
          s.subagent_id,
          s.thread_id,
          s.child_thread_id,
          s.provider_instance_id,
          s.origin,
          s.status,
          s.started_at,
          s.completed_at,
          s.updated_at,
          r.status AS run_status,
          CASE WHEN json_valid(s.payload_json) THEN json_extract(s.payload_json, '$.title') END AS title,
          CASE WHEN json_valid(s.payload_json) THEN json_extract(s.payload_json, '$.prompt') END AS prompt,
          CASE WHEN json_valid(s.payload_json) THEN json_extract(s.payload_json, '$.model') END AS model,
          CASE WHEN json_valid(s.payload_json) THEN json_extract(s.payload_json, '$.workflow') END AS workflow_json
        FROM orchestration_v2_projection_subagents AS s
        JOIN orchestration_v2_projection_threads AS t ON t.thread_id = s.thread_id
        LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = s.run_id
        WHERE s.thread_id IN ${sql.in(selectedThreadIds)}
          AND t.deleted_at IS NULL
          AND (t.archived_at IS NULL OR s.status IN ('pending', 'running', 'waiting'))
          AND COALESCE(r.status, '') <> 'rolled_back'
        ORDER BY
          CASE WHEN s.status IN ('pending', 'running', 'waiting') THEN 0 ELSE 1 END,
          s.updated_at DESC,
          s.subagent_id ASC
        LIMIT ${SUBAGENT_SCAN_LIMIT + 1}
      `;

      const workflowRows = yield* sql<{
        readonly run_id: string;
        readonly workflow: string;
        readonly title: string;
        readonly status: string;
        readonly started_at: string;
        readonly ended_at: string | null;
        readonly updated_at: string;
        readonly parent_run_id: string | null;
      }>`
        SELECT
          run_id,
          workflow,
          title,
          status,
          started_at,
          ended_at,
          updated_at,
          parent_run_id
        FROM workflow_runs
        ORDER BY
          CASE WHEN ended_at IS NULL THEN 0 ELSE 1 END,
          updated_at DESC,
          run_id ASC
        LIMIT ${WORKFLOW_SCAN_LIMIT + 1}
      `;
      return { threadRows, subagentRows, workflowRows };
    }),
  );

  const { threadRows, subagentRows, workflowRows } = data;
  const inputTruncated =
    threadRows.length > THREAD_SCAN_LIMIT ||
    subagentRows.length > SUBAGENT_SCAN_LIMIT ||
    workflowRows.length > WORKFLOW_SCAN_LIMIT;
  return buildExecutionGraph({
    threads: threadRows.slice(0, THREAD_SCAN_LIMIT).map(mapThreadRow),
    subagents: subagentRows.slice(0, SUBAGENT_SCAN_LIMIT).map(mapSubagentRow),
    workflowRuns: workflowRows.slice(0, WORKFLOW_SCAN_LIMIT).map(mapWorkflowRunRow),
    inputTruncated,
  });
});

function mapRunSummaryRow(row: {
  readonly run_id: string;
  readonly thread_id: string;
  readonly title: string;
  readonly status: string;
  readonly provider_instance_id: string;
  readonly model: string;
  readonly requested_at: string;
  readonly started_at: string | null;
  readonly completed_at: string | null;
}): RunSummaryRow {
  return {
    runId: RunId.make(row.run_id),
    threadId: ThreadId.make(row.thread_id),
    title: row.title,
    status: row.status,
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    model: row.model,
    requestedAt: row.requested_at,
    startedAt: nullableString(row.started_at),
    completedAt: nullableString(row.completed_at),
  };
}

const readExecutionTelemetry = Effect.fn("ExecutionOverview.readTelemetry")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const activeLimit = EXECUTION_TELEMETRY_MAX_ACTIVE_RUNS;
  const recentLimit = EXECUTION_TELEMETRY_MAX_RECENT_RUNS;
  const generatedAt = DateTime.formatIso(yield* DateTime.now);

  const data = yield* sql.withTransaction(
    Effect.gen(function* () {
      const runGroups = yield* sql<{
        readonly status: string;
        readonly provider_instance_id: string;
        readonly model: string;
        readonly runs: number;
        readonly duration_samples: number;
        readonly duration_ms: number | null;
      }>`
          WITH run_facts AS (
            SELECT
              r.status AS status,
              r.provider_instance_id AS provider_instance_id,
              COALESCE(
                CASE
                  WHEN json_valid(r.payload_json)
                  THEN json_extract(r.payload_json, '$.modelSelection.model')
                END,
                ''
              ) AS model,
              r.completed_at AS completed_at,
              CASE
                WHEN json_valid(r.payload_json)
                THEN json_extract(r.payload_json, '$.startedAt')
              END AS started_at
            FROM orchestration_v2_projection_runs AS r
            JOIN orchestration_v2_projection_threads AS t ON t.thread_id = r.thread_id
            WHERE t.deleted_at IS NULL
          )
          SELECT
            status,
            provider_instance_id,
            model,
            COUNT(*) AS runs,
            SUM(
              CASE
                WHEN status IN ('completed', 'failed', 'interrupted', 'cancelled')
                  AND completed_at IS NOT NULL
                  AND started_at IS NOT NULL
                THEN 1
                ELSE 0
              END
            ) AS duration_samples,
            COALESCE(SUM(
              CASE
                WHEN status IN ('completed', 'failed', 'interrupted', 'cancelled')
                  AND completed_at IS NOT NULL
                  AND started_at IS NOT NULL
                THEN MAX(
                  0,
                  CAST(ROUND(
                    (julianday(completed_at) - julianday(started_at))
                      * 86400000
                  ) AS INTEGER)
                )
                ELSE 0
              END
            ), 0) AS duration_ms
          FROM run_facts
          GROUP BY status, provider_instance_id, model
        `;

      const timingRows = yield* sql<{
        readonly status: string;
        readonly duration_ms: number | null;
        readonly queue_wait_ms: number | null;
      }>`
          WITH terminal_runs AS (
            SELECT
              r.status AS status,
              r.requested_at AS requested_at,
              r.completed_at AS completed_at,
              CASE
                WHEN json_valid(r.payload_json)
                THEN json_extract(r.payload_json, '$.startedAt')
              END AS started_at
            FROM orchestration_v2_projection_runs AS r
            JOIN orchestration_v2_projection_threads AS t ON t.thread_id = r.thread_id
            WHERE t.deleted_at IS NULL
              AND r.status IN ('completed', 'failed', 'interrupted', 'cancelled')
            ORDER BY COALESCE(r.completed_at, r.requested_at) DESC, r.run_id ASC
            LIMIT ${TIMING_SAMPLE_LIMIT}
          )
          SELECT
            status,
            CASE
              WHEN completed_at IS NOT NULL
                AND started_at IS NOT NULL
              THEN MAX(
                0,
                CAST(ROUND(
                  (julianday(completed_at) - julianday(started_at))
                    * 86400000
                ) AS INTEGER)
              )
              ELSE NULL
            END AS duration_ms,
            CASE
              WHEN started_at IS NOT NULL
              THEN MAX(
                0,
                CAST(ROUND(
                  (julianday(started_at) - julianday(requested_at))
                    * 86400000
                ) AS INTEGER)
              )
              ELSE NULL
            END AS queue_wait_ms
          FROM terminal_runs
        `;

      const activeRunRows = yield* sql<{
        readonly run_id: string;
        readonly thread_id: string;
        readonly title: string;
        readonly status: string;
        readonly provider_instance_id: string;
        readonly model: string;
        readonly requested_at: string;
        readonly started_at: string | null;
        readonly completed_at: string | null;
      }>`
          SELECT
            r.run_id,
            r.thread_id,
            t.title,
            r.status,
            r.provider_instance_id,
            COALESCE(
              CASE
                WHEN json_valid(r.payload_json)
                THEN json_extract(r.payload_json, '$.modelSelection.model')
              END,
              ''
            ) AS model,
            r.requested_at,
            CASE
              WHEN json_valid(r.payload_json)
              THEN json_extract(r.payload_json, '$.startedAt')
            END AS started_at,
            r.completed_at
          FROM orchestration_v2_projection_runs AS r
          JOIN orchestration_v2_projection_threads AS t ON t.thread_id = r.thread_id
          WHERE t.deleted_at IS NULL
            AND r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
          ORDER BY r.requested_at DESC, r.run_id ASC
          LIMIT ${activeLimit}
        `;

      const recentRunRows = yield* sql<{
        readonly run_id: string;
        readonly thread_id: string;
        readonly title: string;
        readonly status: string;
        readonly provider_instance_id: string;
        readonly model: string;
        readonly requested_at: string;
        readonly started_at: string | null;
        readonly completed_at: string | null;
      }>`
          SELECT
            r.run_id,
            r.thread_id,
            t.title,
            r.status,
            r.provider_instance_id,
            COALESCE(
              CASE
                WHEN json_valid(r.payload_json)
                THEN json_extract(r.payload_json, '$.modelSelection.model')
              END,
              ''
            ) AS model,
            r.requested_at,
            CASE
              WHEN json_valid(r.payload_json)
              THEN json_extract(r.payload_json, '$.startedAt')
            END AS started_at,
            r.completed_at
          FROM orchestration_v2_projection_runs AS r
          JOIN orchestration_v2_projection_threads AS t ON t.thread_id = r.thread_id
          WHERE t.deleted_at IS NULL
            AND r.status IN ('completed', 'failed', 'interrupted', 'cancelled')
          ORDER BY COALESCE(r.completed_at, r.requested_at) DESC, r.run_id ASC
          LIMIT ${recentLimit}
        `;

      const runIds = [
        ...new Set([
          ...activeRunRows.map((row) => RunId.make(row.run_id)),
          ...recentRunRows.map((row) => RunId.make(row.run_id)),
        ]),
      ];
      const runTokenRows =
        runIds.length === 0
          ? []
          : yield* sql<{
              readonly run_id: string;
              readonly input_tokens: number | null;
              readonly output_tokens: number | null;
              readonly input_reported: number;
              readonly output_reported: number;
            }>`
                WITH turn_usage AS (
                  SELECT
                    a.run_id AS run_id,
                    CASE
                      WHEN json_valid(pt.payload_json)
                      THEN json_extract(pt.payload_json, '$.turnTokenUsage.usageStatus')
                    END AS usage_status,
                    COALESCE(
                      CASE
                        WHEN json_valid(pt.payload_json)
                        THEN json_extract(pt.payload_json, '$.turnTokenUsage.localCommand')
                      END,
                      0
                    ) AS local_command,
                    CASE
                      WHEN json_valid(pt.payload_json)
                      THEN json_extract(pt.payload_json, '$.turnTokenUsage.inputTokens')
                    END AS input_tokens,
                    CASE
                      WHEN json_valid(pt.payload_json)
                      THEN json_extract(pt.payload_json, '$.turnTokenUsage.outputTokens')
                    END AS output_tokens,
                    COALESCE(
                      CASE
                        WHEN json_valid(pt.payload_json)
                        THEN json_extract(pt.payload_json, '$.promptDropped')
                      END,
                      0
                    ) AS prompt_dropped
                  FROM orchestration_v2_projection_provider_turns AS pt
                  JOIN orchestration_v2_projection_run_attempts AS a
                    ON a.attempt_id = pt.run_attempt_id
                   AND a.thread_id = pt.thread_id
                  WHERE a.run_id IN ${sql.in(runIds)}
                )
                SELECT
                  run_id,
                  COALESCE(SUM(
                    CASE
                      WHEN usage_status IN ('complete', 'partial')
                        AND local_command != 1
                      THEN COALESCE(input_tokens, 0)
                      ELSE 0
                    END
                  ), 0) AS input_tokens,
                  COALESCE(SUM(
                    CASE
                      WHEN usage_status IN ('complete', 'partial')
                        AND local_command != 1
                      THEN COALESCE(output_tokens, 0)
                      ELSE 0
                    END
                  ), 0) AS output_tokens,
                  SUM(
                    CASE
                      WHEN usage_status IN ('complete', 'partial')
                        AND local_command != 1
                        AND input_tokens IS NOT NULL
                      THEN 1
                      ELSE 0
                    END
                  ) AS input_reported,
                  SUM(
                    CASE
                      WHEN usage_status IN ('complete', 'partial')
                        AND local_command != 1
                        AND output_tokens IS NOT NULL
                      THEN 1
                      ELSE 0
                    END
                  ) AS output_reported
                FROM turn_usage
                WHERE prompt_dropped != 1
                GROUP BY run_id
              `;

      const turnGroups = yield* sql<{
        readonly provider_instance_id: string;
        readonly model: string;
        readonly usage_status: string | null;
        readonly local_command: number;
        readonly turns: number;
        readonly turns_with_usage: number;
        readonly input_tokens: number | null;
        readonly cached_input_tokens: number | null;
        readonly output_tokens: number | null;
        readonly reasoning_tokens: number | null;
        readonly other_input_tokens: number | null;
        readonly other_output_tokens: number | null;
      }>`
          WITH turn_usage AS (
            SELECT
              COALESCE(r.provider_instance_id, t.provider_instance_id) AS provider_instance_id,
              COALESCE(
                CASE
                  WHEN json_valid(r.payload_json)
                  THEN json_extract(r.payload_json, '$.modelSelection.model')
                END,
                CASE
                  WHEN json_valid(pt.payload_json)
                  THEN json_extract(pt.payload_json, '$.model')
                END,
                CASE
                  WHEN json_valid(t.payload_json)
                  THEN json_extract(t.payload_json, '$.modelSelection.model')
                END,
                ''
              ) AS model,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.usageStatus')
              END AS usage_status,
              COALESCE(
                CASE
                  WHEN json_valid(pt.payload_json)
                  THEN json_extract(pt.payload_json, '$.turnTokenUsage.localCommand')
                END,
                0
              ) AS local_command,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.inputTokens')
              END AS input_tokens,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.otherUsage.inputTokens')
              END AS other_input_tokens,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.cachedInputTokens')
              END AS cached_input_tokens,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.outputTokens')
              END AS output_tokens,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.otherUsage.outputTokens')
              END AS other_output_tokens,
              CASE
                WHEN json_valid(pt.payload_json)
                THEN json_extract(pt.payload_json, '$.turnTokenUsage.reasoningTokens')
              END AS reasoning_tokens,
              COALESCE(
                CASE
                  WHEN json_valid(pt.payload_json)
                  THEN json_extract(pt.payload_json, '$.promptDropped')
                END,
                0
              ) AS prompt_dropped
            FROM orchestration_v2_projection_provider_turns AS pt
            JOIN orchestration_v2_projection_threads AS t ON t.thread_id = pt.thread_id
            LEFT JOIN orchestration_v2_projection_run_attempts AS a
              ON a.attempt_id = pt.run_attempt_id
             AND a.thread_id = pt.thread_id
            LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = a.run_id
            WHERE t.deleted_at IS NULL
          )
          SELECT
            provider_instance_id,
            model,
            usage_status,
            local_command,
            COUNT(*) AS turns,
            SUM(
              CASE
                WHEN usage_status IN ('complete', 'partial')
                  AND local_command != 1
                  AND (
                    input_tokens IS NOT NULL
                    OR cached_input_tokens IS NOT NULL
                    OR output_tokens IS NOT NULL
                    OR reasoning_tokens IS NOT NULL
                    OR other_input_tokens IS NOT NULL
                    OR other_output_tokens IS NOT NULL
                  )
                THEN 1
                ELSE 0
              END
            ) AS turns_with_usage,
            COALESCE(SUM(COALESCE(input_tokens, 0)), 0) AS input_tokens,
            COALESCE(SUM(COALESCE(cached_input_tokens, 0)), 0) AS cached_input_tokens,
            COALESCE(SUM(COALESCE(output_tokens, 0)), 0) AS output_tokens,
            COALESCE(SUM(COALESCE(reasoning_tokens, 0)), 0) AS reasoning_tokens,
            COALESCE(SUM(COALESCE(other_input_tokens, 0)), 0) AS other_input_tokens,
            COALESCE(SUM(COALESCE(other_output_tokens, 0)), 0) AS other_output_tokens
          FROM turn_usage
          WHERE prompt_dropped != 1
          GROUP BY provider_instance_id, model, usage_status, local_command
        `;

      const subagentCountsRows = yield* sql<{
        readonly total: number;
        readonly active: number;
        readonly completed: number;
        readonly failed: number;
        readonly interrupted: number;
        readonly cancelled: number;
        readonly provider_workflows_total: number;
        readonly provider_workflows_active: number;
      }>`
          SELECT
            COUNT(*) AS total,
            COALESCE(SUM(
              CASE
                WHEN s.status IN ('pending', 'running', 'waiting')
                  AND (
                    s.run_id IS NULL
                    OR r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                  )
                THEN 1
                ELSE 0
              END
            ), 0) AS active,
            COALESCE(SUM(CASE WHEN s.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
            COALESCE(SUM(CASE WHEN s.status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
            COALESCE(SUM(CASE WHEN s.status = 'interrupted' THEN 1 ELSE 0 END), 0) AS interrupted,
            COALESCE(SUM(CASE WHEN s.status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
            COALESCE(SUM(
              CASE
                WHEN json_valid(s.payload_json) THEN
                  CASE WHEN json_type(s.payload_json, '$.workflow') = 'object' THEN 1 ELSE 0 END
                ELSE 0
              END
            ), 0) AS provider_workflows_total,
            COALESCE(SUM(
              CASE
                WHEN json_valid(s.payload_json) THEN
                  CASE
                    WHEN json_type(s.payload_json, '$.workflow') = 'object'
                      AND s.status IN ('pending', 'running', 'waiting')
                      AND (
                        s.run_id IS NULL
                        OR r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
                      )
                    THEN 1
                    ELSE 0
                  END
                ELSE 0
              END
            ), 0) AS provider_workflows_active
          FROM orchestration_v2_projection_subagents AS s
          JOIN orchestration_v2_projection_threads AS t ON t.thread_id = s.thread_id
          LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = s.run_id
          WHERE t.deleted_at IS NULL
            AND COALESCE(r.status, '') <> 'rolled_back'
        `;

      const workflowStatusCounts = yield* sql<{
        readonly status: string;
        readonly runs: number;
      }>`
          SELECT status, COUNT(*) AS runs
          FROM workflow_runs
          GROUP BY status
        `;

      const activeNodesRows = yield* sql<{ readonly active_nodes: number }>`
          SELECT COUNT(*) AS active_nodes
          FROM orchestration_v2_projection_nodes AS n
          JOIN orchestration_v2_projection_threads AS t ON t.thread_id = n.thread_id
          LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = n.run_id
          WHERE t.deleted_at IS NULL
            AND n.status IN ('pending', 'running', 'waiting')
            AND (
              n.run_id IS NULL
              OR r.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
            )
        `;

      return {
        runGroups,
        timingRows,
        activeRunRows,
        recentRunRows,
        runTokenRows,
        turnGroups,
        subagentCountsRows,
        workflowStatusCounts,
        activeNodesRows,
      };
    }),
  );

  const runGroups: ReadonlyArray<RunStatusGroupRow> = data.runGroups.map((row) => ({
    status: row.status,
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    model: row.model,
    runs: Number(row.runs),
    durationSamples: Number(row.duration_samples ?? 0),
    durationMs: Number(row.duration_ms ?? 0),
  }));
  const timingRows: ReadonlyArray<RunTimingRow> = data.timingRows.map((row) => ({
    status: row.status,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    queueWaitMs: row.queue_wait_ms === null ? null : Number(row.queue_wait_ms),
  }));
  const runTokens: ReadonlyArray<RunTokenRow> = data.runTokenRows.map((row) => ({
    runId: RunId.make(row.run_id),
    inputTokens: row.input_reported > 0 ? Number(row.input_tokens ?? 0) : null,
    outputTokens: row.output_reported > 0 ? Number(row.output_tokens ?? 0) : null,
  }));
  const turnGroups: ReadonlyArray<TurnUsageGroupRow> = data.turnGroups.map((row) => ({
    providerInstanceId: ProviderInstanceId.make(row.provider_instance_id),
    model: row.model,
    usageStatus:
      row.usage_status === "complete" ||
      row.usage_status === "partial" ||
      row.usage_status === "unavailable"
        ? row.usage_status
        : null,
    localCommand: row.local_command === 1,
    turns: Number(row.turns),
    turnsWithUsage: Number(row.turns_with_usage ?? 0),
    inputTokens: Number(row.input_tokens ?? 0),
    cachedInputTokens: Number(row.cached_input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    reasoningTokens: Number(row.reasoning_tokens ?? 0),
    otherInputTokens: Number(row.other_input_tokens ?? 0),
    otherOutputTokens: Number(row.other_output_tokens ?? 0),
  }));
  const subagentCounts = data.subagentCountsRows[0];
  const subagents: SubagentCountsRow = {
    total: Number(subagentCounts?.total ?? 0),
    active: Number(subagentCounts?.active ?? 0),
    completed: Number(subagentCounts?.completed ?? 0),
    failed: Number(subagentCounts?.failed ?? 0),
    interrupted: Number(subagentCounts?.interrupted ?? 0),
    cancelled: Number(subagentCounts?.cancelled ?? 0),
    providerWorkflowsTotal: Number(subagentCounts?.provider_workflows_total ?? 0),
    providerWorkflowsActive: Number(subagentCounts?.provider_workflows_active ?? 0),
  };
  const workflowStatusCounts: ReadonlyArray<WorkflowStatusCountRow> = data.workflowStatusCounts.map(
    (row) => ({
      status: row.status,
      runs: Number(row.runs),
    }),
  );

  return buildExecutionTelemetry({
    generatedAt,
    runGroups,
    timingRows,
    activeRuns: data.activeRunRows.map(mapRunSummaryRow),
    recentRuns: data.recentRunRows.map(mapRunSummaryRow),
    runTokens,
    turnGroups,
    subagents,
    workflowStatusCounts,
    activeNodes: Number(data.activeNodesRows[0]?.active_nodes ?? 0),
  });
});

const getExecutionOverviewImpl = Effect.fn("ExecutionOverview.get")(function* (
  input: ExecutionOverviewInput,
) {
  const events = yield* OrchestrationEventStore.OrchestrationEventStore;
  const sequence = yield* events.latestApplicationSequence;
  const includeGraph = input.includeGraph !== false;
  const includeTelemetry = input.includeTelemetry !== false;
  const generatedAt = DateTime.formatIso(yield* DateTime.now);
  const [graph, telemetry] = yield* Effect.all([
    includeGraph
      ? readExecutionGraph()
      : Effect.succeed<ExecutionGraphSnapshot | undefined>(undefined),
    includeTelemetry
      ? readExecutionTelemetry()
      : Effect.succeed<ExecutionTelemetrySnapshot | undefined>(undefined),
  ]);
  const snapshot: ExecutionOverviewSnapshot = {
    sequence,
    generatedAt: telemetry?.generatedAt ?? generatedAt,
    ...(graph === undefined ? {} : { graph }),
    ...(telemetry === undefined ? {} : { telemetry }),
  };
  return snapshot;
});

export const getExecutionOverview = (
  input: ExecutionOverviewInput,
): Effect.Effect<
  ExecutionOverviewSnapshot,
  ExecutionOverviewReadError,
  OrchestrationEventStore.OrchestrationEventStore | SqlClient.SqlClient
> =>
  getExecutionOverviewImpl(input).pipe(
    Effect.mapError((cause) =>
      isExecutionOverviewReadError(cause)
        ? cause
        : new ExecutionOverviewReadError({
            message: "Failed to load the execution overview.",
            cause,
          }),
    ),
  );

function classifyOverviewEvent(
  event: ApplicationStoredEvent,
  includeTelemetry: boolean,
): TelemetryEventPriority | null {
  if (!("event" in event)) return null;
  const domainEvent = event.event;
  switch (domainEvent.type) {
    case "thread.created":
    case "thread.deleted":
    case "run.created":
      return "urgent";
    case "thread.archived":
    case "thread.unarchived":
    case "thread.metadata-updated":
    case "thread.model-selection-updated":
    case "thread.provider-switched":
      return "normal";
    case "run.updated":
      return domainEvent.payload.status === "running" ||
        domainEvent.payload.status === "waiting" ||
        domainEvent.payload.status === "queued" ||
        domainEvent.payload.status === "preparing" ||
        domainEvent.payload.status === "starting"
        ? "normal"
        : "urgent";
    case "run-attempt.created":
    case "run-attempt.updated":
      return includeTelemetry ? "normal" : null;
    case "node.updated":
      if (!includeTelemetry) return null;
      return domainEvent.payload.status === "completed" ||
        domainEvent.payload.status === "failed" ||
        domainEvent.payload.status === "cancelled" ||
        domainEvent.payload.status === "interrupted" ||
        domainEvent.payload.status === "rolled_back"
        ? "urgent"
        : "normal";
    case "provider-turn.updated":
      return includeTelemetry ? "normal" : null;
    case "subagent.updated":
      return domainEvent.payload.status === "completed" ||
        domainEvent.payload.status === "failed" ||
        domainEvent.payload.status === "cancelled" ||
        domainEvent.payload.status === "interrupted"
        ? "urgent"
        : "normal";
    default:
      return null;
  }
}

function snapshotFingerprint(snapshot: ExecutionOverviewSnapshot): string {
  const telemetry = snapshot.telemetry;
  return JSON.stringify({
    graph: snapshot.graph ?? null,
    telemetry:
      telemetry === undefined
        ? null
        : {
            ...telemetry,
            generatedAt: null,
          },
  });
}

function toOverviewError(message: string, cause: unknown): ExecutionOverviewReadError {
  return isExecutionOverviewReadError(cause)
    ? cause
    : new ExecutionOverviewReadError({ message, cause });
}

export function subscribeExecutionOverview(
  input: ExecutionOverviewInput,
): Stream.Stream<
  ExecutionOverviewSnapshot,
  ExecutionOverviewReadError,
  OrchestrationEventStore.OrchestrationEventStore | SqlClient.SqlClient | Workflows.Workflows
> {
  return Stream.unwrap(
    Effect.gen(function* () {
      const initial = yield* getExecutionOverview(input);
      const includeGraph = input.includeGraph !== false;
      const includeTelemetry = input.includeTelemetry !== false;
      if (!includeGraph && !includeTelemetry) {
        return Stream.make(initial);
      }
      const events = yield* OrchestrationEventStore.OrchestrationEventStore;
      const workflows = yield* Workflows.Workflows;
      const relevant = () =>
        events.streamApplicationEvents({ afterSequence: initial.sequence }).pipe(
          Stream.mapError((cause) =>
            toOverviewError("Failed to stream execution overview events.", cause),
          ),
          Stream.map((event) => classifyOverviewEvent(event, includeTelemetry)),
          Stream.filter((priority): priority is TelemetryEventPriority => priority !== null),
        );

      const urgent = relevant().pipe(
        Stream.filter((priority) => priority === "urgent"),
        Stream.groupedWithin(URGENT_EVENT_BATCH, URGENT_UPDATE_WINDOW),
        Stream.map(() => undefined),
      );
      const normalEvents = relevant().pipe(
        Stream.filter((priority) => priority === "normal"),
        Stream.map(() => undefined),
      );
      const workflowChanges = includeTelemetry
        ? workflows.watch.pipe(Stream.map(() => undefined))
        : Stream.empty;
      const normal = Stream.merge(normalEvents, workflowChanges).pipe(
        Stream.groupedWithin(NORMAL_EVENT_BATCH, NORMAL_UPDATE_WINDOW),
        Stream.map(() => undefined),
      );
      let previousFingerprint = snapshotFingerprint(initial);
      const live = Stream.merge(urgent, normal).pipe(
        Stream.mapEffect(() => getExecutionOverview(input)),
        Stream.filter((snapshot) => {
          const fingerprint = snapshotFingerprint(snapshot);
          if (fingerprint === previousFingerprint) return false;
          previousFingerprint = fingerprint;
          return true;
        }),
      );
      return Stream.concat(Stream.make(initial), live);
    }),
  );
}
