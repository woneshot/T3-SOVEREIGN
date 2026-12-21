import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import type {
  EnvironmentId,
  ExecutionGraphNode,
  ExecutionOverviewStatus,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, BotIcon, GitBranchIcon, GitForkIcon, WorkflowIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import {
  useQuietThreadProjection,
  useQuietThreadVisibleTurnItems,
  useThreadStatus,
} from "~/state/entities";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { buildThreadRouteParams } from "~/threadRoutes";
import { workflowRunIdOf } from "./executionGraphView";
import {
  EXECUTION_NODE_KIND_LABELS,
  EXECUTION_STATUS_LABELS,
  EXECUTION_STATUS_TONES,
} from "./executionLabels";

const ACTIVE_NODE_STATUSES: ReadonlySet<string> = new Set([
  "pending",
  "starting",
  "running",
  "waiting",
]);

function subagentStatus(status: string): ExecutionOverviewStatus {
  switch (status) {
    case "idle":
    case "queued":
    case "running":
    case "waiting":
    case "completed":
    case "failed":
    case "interrupted":
    case "cancelled":
      return status;
    case "pending":
      return "queued";
    default:
      return "idle";
  }
}

export function ExecutionNodeDetail(props: {
  readonly node: ExecutionGraphNode;
  readonly environmentId: EnvironmentId;
  readonly groupName: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const { node, environmentId } = props;
  const threadRef = node.threadId == null ? null : scopeThreadRef(environmentId, node.threadId);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const visibleItems = useQuietThreadVisibleTurnItems(threadRef);
  const threadStatus = useThreadStatus(threadRef);
  const activeProviderThread =
    projection?.providerThreads.find(
      (providerThread) => providerThread.id === projection.thread.activeProviderThreadId,
    ) ?? null;
  const liveUsage = latestProviderTurnTokenUsage(
    projection ? keptProviderTurns(projection) : [],
    projection,
    activeProviderThread,
  );
  const context = projection
    ? deriveLatestContextWindowSnapshot(visibleItems, liveUsage, activeProviderThread)
    : null;
  const contextPercent =
    context?.usedPercentage != null
      ? Math.round(Math.max(0, Math.min(100, context.usedPercentage)))
      : null;
  const contextTone =
    contextPercent === null
      ? "bg-muted-foreground/35"
      : contextPercent >= 90
        ? "bg-destructive"
        : contextPercent >= 80
          ? "bg-warning"
          : "bg-primary";
  const runs = projection
    ? [...projection.runs].sort((left, right) => right.ordinal - left.ordinal).slice(0, 5)
    : [];
  const nodes = projection?.nodes ?? [];
  const activeNodeCount = nodes.filter((entry) => ACTIVE_NODE_STATUSES.has(entry.status)).length;
  const failedNodeCount = nodes.filter((entry) => entry.status === "failed").length;
  const toolCallCount = nodes.filter((entry) => entry.kind === "tool_call").length;
  const subagents = projection
    ? [...projection.subagents]
        .sort(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        )
        .slice(0, 6)
    : [];
  const statusTone = EXECUTION_STATUS_TONES[node.status];
  const workflowRunId = workflowRunIdOf(node);
  const route =
    threadRef === null
      ? null
      : ({
          to: "/$environmentId/$threadId" as const,
          params: buildThreadRouteParams(threadRef),
        } as const);
  const workflowSummary = node.workflow ?? null;
  const workflowPercent =
    workflowSummary !== null && workflowSummary.agentCount > 0
      ? Math.round((workflowSummary.completedCount / workflowSummary.agentCount) * 100)
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-4" data-execution-node-detail={node.id}>
      <header className="min-w-0">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", statusTone.dot)}
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                {messages(EXECUTION_NODE_KIND_LABELS[node.kind])}
              </span>
              <span className={cn("text-2xs font-medium", statusTone.text)}>
                {messages(EXECUTION_STATUS_LABELS[node.status])}
              </span>
            </div>
            <h2 className="mt-0.5 break-words text-base font-semibold text-foreground">
              {node.title}
            </h2>
            {node.role ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{node.role}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {workflowRunId !== null ? (
              <Button
                size="xs"
                variant="outline"
                render={
                  <Link to="/workflows" search={{ env: environmentId, run: workflowRunId }} />
                }
              >
                <T>Open workflows</T>
                <ArrowUpRightIcon />
              </Button>
            ) : null}
            {route !== null ? (
              <Button size="xs" variant="outline" render={<Link {...route} />}>
                <T>Open session</T>
                <ArrowUpRightIcon />
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-border bg-background/45 p-3 text-xs">
        {node.model ? (
          <DetailField label={<T>Model</T>}>
            <span className="truncate">{formatModelSlugName(node.model)}</span>
          </DetailField>
        ) : null}
        {node.branch ? (
          <DetailField label={<T>Branch</T>}>
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{node.branch}</span>
            </span>
          </DetailField>
        ) : null}
        {props.groupName ? (
          <DetailField label={<T>Group</T>}>
            <span className="truncate">{props.groupName}</span>
          </DetailField>
        ) : null}
        {node.worktreePath ? (
          <DetailField label={<T>Worktree</T>}>
            <Tooltip>
              <TooltipTrigger render={<span className="block min-w-0 truncate" />}>
                {node.worktreePath}
              </TooltipTrigger>
              <TooltipPopup variant="path">{node.worktreePath}</TooltipPopup>
            </Tooltip>
          </DetailField>
        ) : null}
        <DetailField label={<T>Updated</T>}>
          <span>{formatRelativeTimeLabel(node.updatedAt, nowMs, messages)}</span>
        </DetailField>
        {node.startedAt ? (
          <DetailField label={<T>Started</T>}>
            <span>{formatRelativeTimeLabel(node.startedAt, nowMs, messages)}</span>
          </DetailField>
        ) : null}
        {node.completedAt ? (
          <DetailField label={<T>Completed</T>}>
            <span>{formatRelativeTimeLabel(node.completedAt, nowMs, messages)}</span>
          </DetailField>
        ) : null}
      </dl>

      {workflowSummary !== null ? (
        <section
          aria-labelledby="execution-node-workflow-heading"
          className="rounded-lg border border-border bg-background/45 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3
              id="execution-node-workflow-heading"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground"
            >
              <WorkflowIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <T>Workflow</T>
            </h3>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {workflowSummary.completedCount}/{workflowSummary.agentCount}
            </span>
          </div>
          {workflowSummary.name ? (
            <p className="mt-1 truncate text-xs text-muted-foreground">{workflowSummary.name}</p>
          ) : null}
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${workflowPercent ?? 0}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
            <span>
              <T>Completed</T>{" "}
              <span className="tabular-nums text-foreground/80">
                {workflowSummary.completedCount}
              </span>
            </span>
            <span>
              <T>Failed</T>{" "}
              <span className="tabular-nums text-foreground/80">{workflowSummary.failedCount}</span>
            </span>
            <span>
              <T>Phases</T>{" "}
              <span className="tabular-nums text-foreground/80">{workflowSummary.phaseCount}</span>
            </span>
          </div>
        </section>
      ) : null}

      {threadRef === null ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          <T>This node has no thread to inspect.</T>
        </p>
      ) : projection === null ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-background/45 p-3 text-xs text-muted-foreground">
          {threadStatus === "empty" || threadStatus === "synchronizing" ? (
            <>
              <Spinner size="xs" />
              <T>Loading…</T>
            </>
          ) : (
            <T>Thread details are unavailable.</T>
          )}
        </div>
      ) : (
        <>
          {context !== null ? (
            <section
              aria-labelledby="execution-node-context-heading"
              className="rounded-lg border border-border bg-background/45 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  id="execution-node-context-heading"
                  className="text-xs font-medium text-foreground"
                >
                  <T>Context window</T>
                </h3>
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {contextPercent !== null
                    ? `${contextPercent}%`
                    : formatContextWindowTokens(context.usedTokens, locale)}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn("block h-full rounded-full", contextTone)}
                    style={{
                      transform: `scaleX(${contextPercent !== null ? contextPercent / 100 : 0})`,
                      transformOrigin: "left",
                    }}
                  />
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {formatContextWindowTokens(context.usedTokens, locale)}
                  {context.maxTokens != null
                    ? ` / ${formatContextWindowTokens(context.maxTokens, locale)}`
                    : ""}
                </span>
              </div>
              {context.inputTokens != null || context.outputTokens != null ? (
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                  {context.inputTokens != null ? (
                    <span>
                      <T>Input</T>{" "}
                      <span className="tabular-nums text-foreground/80">
                        {formatTokens(context.inputTokens, locale)}
                      </span>
                    </span>
                  ) : null}
                  {context.outputTokens != null ? (
                    <span>
                      <T>Output</T>{" "}
                      <span className="tabular-nums text-foreground/80">
                        {formatTokens(context.outputTokens, locale)}
                      </span>
                    </span>
                  ) : null}
                  {context.reasoningOutputTokens != null ? (
                    <span>
                      <T>Reasoning</T>{" "}
                      <span className="tabular-nums text-foreground/80">
                        {formatTokens(context.reasoningOutputTokens, locale)}
                      </span>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          <section aria-labelledby="execution-node-nodes-heading">
            <h3
              id="execution-node-nodes-heading"
              className="mb-2 text-xs font-medium text-muted-foreground"
            >
              <T>Nodes</T>
            </h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <SmallMetric label={<T>Nodes</T>} value={nodes.length} />
              <SmallMetric label={<T>Tool calls</T>} value={toolCallCount} />
              <SmallMetric label={<T>Active</T>} value={activeNodeCount} />
              <SmallMetric label={<T>Failed</T>} value={failedNodeCount} />
            </div>
          </section>

          <section aria-labelledby="execution-node-runs-heading">
            <h3
              id="execution-node-runs-heading"
              className="mb-2 text-xs font-medium text-muted-foreground"
            >
              <T>Runs</T>
            </h3>
            {runs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <T>No runs yet</T>
              </p>
            ) : (
              <ul className="flex list-none flex-col gap-1.5 p-0">
                {runs.map((run) => {
                  const status = run.status as ExecutionOverviewStatus;
                  const tone = EXECUTION_STATUS_TONES[status];
                  const durationMs =
                    run.startedAt !== null && run.completedAt !== null
                      ? Math.max(
                          0,
                          DateTime.toEpochMillis(run.completedAt) -
                            DateTime.toEpochMillis(run.startedAt),
                        )
                      : null;
                  return (
                    <li
                      key={run.id}
                      className="flex min-w-0 items-center gap-2 rounded-md border border-border/70 bg-background/40 px-2.5 py-2 text-xs"
                    >
                      <span
                        aria-hidden="true"
                        className={cn("size-1.5 shrink-0 rounded-full", tone.dot)}
                      />
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        #{run.ordinal}
                      </span>
                      <span className={cn("shrink-0 font-medium", tone.text)}>
                        {messages(EXECUTION_STATUS_LABELS[status])}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {formatModelSlugName(run.modelSelection.model)}
                      </span>
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                        {durationMs !== null
                          ? formatDuration(durationMs, messages)
                          : run.startedAt !== null
                            ? formatRelativeTimeLabel(
                                DateTime.formatIso(run.startedAt),
                                nowMs,
                                messages,
                              )
                            : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="execution-node-subagents-heading">
            <h3
              id="execution-node-subagents-heading"
              className="mb-2 text-xs font-medium text-muted-foreground"
            >
              <T>Subagents</T>
            </h3>
            {subagents.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <T>No subagents yet</T>
              </p>
            ) : (
              <ul className="flex list-none flex-col gap-1.5 p-0">
                {subagents.map((subagent) => {
                  const status = subagentStatus(subagent.status);
                  const tone = EXECUTION_STATUS_TONES[status];
                  const workflow = subagent.workflow;
                  const agentCount = workflow?.agents.length ?? 0;
                  const completedCount =
                    workflow?.agents.filter((agent) => agent.state === "completed").length ?? 0;
                  const title =
                    subagent.title?.trim() || promptTitle(subagent.prompt) || gt`Subagent`;
                  return (
                    <li
                      key={subagent.id}
                      className="flex min-w-0 items-start gap-2 rounded-md border border-border/70 bg-background/40 px-2.5 py-2 text-xs"
                    >
                      <span className="mt-1 flex shrink-0 items-center">
                        {workflow !== undefined ? (
                          <WorkflowIcon
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground"
                          />
                        ) : subagent.origin === "app_owned" ? (
                          <GitForkIcon
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground"
                          />
                        ) : (
                          <BotIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                            {title}
                          </span>
                          <span className={cn("shrink-0 text-2xs", tone.text)}>
                            {messages(EXECUTION_STATUS_LABELS[status])}
                          </span>
                        </span>
                        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                          {subagent.model ? (
                            <span className="truncate">{formatModelSlugName(subagent.model)}</span>
                          ) : null}
                          {workflow !== undefined ? (
                            <span className="tabular-nums">
                              {completedCount}/{agentCount}
                            </span>
                          ) : null}
                          <span>
                            {formatRelativeTimeLabel(
                              DateTime.formatIso(subagent.updatedAt),
                              nowMs,
                              messages,
                            )}
                          </span>
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function DetailField(props: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs text-muted-foreground">{props.label}</dt>
      <dd className="mt-0.5 flex min-w-0 items-center text-foreground">{props.children}</dd>
    </div>
  );
}

function SmallMetric(props: { readonly label: ReactNode; readonly value: number }) {
  return (
    <div className="min-w-0 rounded-md border border-border/70 bg-background/40 px-2.5 py-2">
      <div className="truncate text-2xs text-muted-foreground">{props.label}</div>
      <div className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">{props.value}</div>
    </div>
  );
}
