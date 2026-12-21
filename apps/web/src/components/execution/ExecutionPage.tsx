import type { EnvironmentId, ExecutionGraphNode } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChartNoAxesColumnIcon,
  GitForkIcon,
  ListTreeIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  WorkflowIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { useDocumentVisible } from "~/hooks/useDocumentVisible";
import { useNowMinute } from "~/hooks/useNowMinute";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { ExecutionEnvironmentSelect } from "./ExecutionEnvironmentSelect";
import { ExecutionNodeDetail } from "./ExecutionNodeDetail";
import {
  buildExecutionGraphView,
  flattenExecutionTree,
  resolveSelectedExecutionNode,
  type ExecutionGraphRow,
  type ExecutionGraphViewGroup,
} from "./executionGraphView";
import {
  EXECUTION_NODE_KIND_LABELS,
  EXECUTION_STATUS_LABELS,
  EXECUTION_STATUS_TONES,
} from "./executionLabels";
import { useExecutionEnvironment } from "./useExecutionEnvironment";

export function ExecutionPage() {
  const visible = useDocumentVisible();
  const selection = useExecutionEnvironment();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectEnvironment = (environmentId: EnvironmentId) => {
    selection.selectEnvironment(environmentId);
    setSelectedNodeId(null);
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("execution", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-execution-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <ListTreeIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Execution</T>
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ExecutionEnvironmentSelect
            environments={selection.environments}
            environmentId={selection.environmentId}
            onSelect={selectEnvironment}
          />
          <Button size="sm" variant="ghost" render={<Link to="/telemetry" />}>
            <ChartNoAxesColumnIcon />
            <span className="hidden sm:inline">
              <T>Telemetry</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      {!selection.isReady ? (
        <CenteredState>
          <Spinner size="sm" />
          <T>Loading…</T>
        </CenteredState>
      ) : selection.environmentId === null ? (
        <CenteredState>
          <T>No environment permits orchestration read access.</T>
        </CenteredState>
      ) : !visible ? (
        <CenteredState>
          <T>Updates pause while this tab is hidden.</T>
        </CenteredState>
      ) : (
        <ExecutionGraphLive
          key={selection.environmentId}
          environmentId={selection.environmentId}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
        />
      )}
    </SidebarInset>
  );
}

function CenteredState({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}

function ExecutionGraphLive(props: {
  readonly environmentId: EnvironmentId;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const query = useEnvironmentQuery(
    serverEnvironment.executionOverview({
      environmentId: props.environmentId,
      input: { includeGraph: true, includeTelemetry: false },
    }),
  );
  const snapshot = query.data;
  const graph = snapshot?.graph ?? null;

  if (snapshot === null) {
    if (query.error !== null) {
      return (
        <CenteredState>
          <div className="flex flex-col items-center gap-2">
            <p className="max-w-md text-xs text-destructive">{query.error}</p>
            <Button size="xs" variant="outline" onClick={query.refresh}>
              <RefreshCwIcon />
              <T>Retry</T>
            </Button>
          </div>
        </CenteredState>
      );
    }
    return (
      <CenteredState>
        <Spinner size="sm" />
        <T>Loading…</T>
      </CenteredState>
    );
  }
  if (graph === null) {
    return (
      <CenteredState>
        <div className="flex flex-col items-center gap-2">
          <p className="max-w-md text-xs text-destructive">
            <T>Execution graph is unavailable.</T>
          </p>
          <Button size="xs" variant="outline" onClick={query.refresh}>
            <RefreshCwIcon />
            <T>Retry</T>
          </Button>
        </div>
      </CenteredState>
    );
  }

  const view = buildExecutionGraphView(graph);
  const selectedNode = resolveSelectedExecutionNode(view, props.selectedNodeId);
  const selectedGroupName =
    selectedNode?.groupId == null
      ? null
      : (graph.groups.find((group) => group.id === selectedNode.groupId)?.name ??
        selectedNode.groupId);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(19rem,0.85fr)] lg:overflow-hidden">
      <section
        aria-labelledby="execution-graph-heading"
        className="flex min-w-0 flex-col border-b border-border lg:min-h-0 lg:border-b-0 lg:border-e"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-xs text-muted-foreground">
          <h2 id="execution-graph-heading" className="font-medium text-foreground">
            <T>Live execution graph</T>
          </h2>
          <SummaryCount label={<T>Active</T>} value={view.activeCount} />
          <SummaryCount label={<T>Team groups</T>} value={view.groups.length} />
          <SummaryCount label={<T>Subagents</T>} value={view.subagentCount} />
          <SummaryCount label={<T>Workflows</T>} value={view.workflowCount} />
          <span className="ml-auto whitespace-nowrap text-2xs text-muted-foreground">
            <T>Synced through event</T> #{snapshot.sequence} ·{" "}
            {formatRelativeTimeLabel(snapshot.generatedAt, nowMs, messages)}
          </span>
        </div>

        <div className="max-h-[55vh] min-h-0 flex-1 overflow-y-auto p-2 lg:max-h-none">
          {view.allNodes.length === 0 ? (
            <div className="flex h-full min-h-56 flex-col items-center justify-center gap-2 px-4 text-center">
              <BotIcon aria-hidden="true" className="size-6 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">
                <T>No execution nodes yet</T>
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                <T>Start a session and its execution tree will appear here.</T>
              </p>
              <Button size="xs" variant="outline" render={<Link to="/agents" />}>
                <T>Agents</T>
                <ArrowUpRightIcon />
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {view.groups.map((group) => (
                <TeamGroupBlock
                  key={group.group.id}
                  group={group}
                  childrenByParent={view.childrenByParent}
                  selectedNodeId={selectedNode?.id ?? null}
                  nowMs={nowMs}
                  onSelectNode={props.onSelectNode}
                />
              ))}
              {view.ungroupedRoots.length > 0 ? (
                <ul className="flex list-none flex-col gap-0.5 p-0">
                  {flattenExecutionTree(view.ungroupedRoots, view.childrenByParent).map((row) => (
                    <ExecutionGraphRowView
                      key={row.node.id}
                      row={row}
                      selected={selectedNode?.id === row.node.id}
                      nowMs={nowMs}
                      messages={messages}
                      onSelect={() => props.onSelectNode(row.node.id)}
                    />
                  ))}
                </ul>
              ) : null}
              {graph.truncated ? (
                <p className="px-1 pt-1 text-2xs text-muted-foreground">
                  <T>Showing the most recent execution nodes.</T>
                </p>
              ) : null}
            </div>
          )}
        </div>
      </section>

      <aside
        aria-label={gt`Execution details`}
        className="min-w-0 p-4 lg:min-h-0 lg:overflow-y-auto"
      >
        {selectedNode === null ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
            <T>Select a node to inspect.</T>
          </p>
        ) : (
          <ExecutionNodeDetail
            node={selectedNode}
            environmentId={props.environmentId}
            groupName={selectedGroupName}
          />
        )}
      </aside>
    </div>
  );
}

function SummaryCount(props: { readonly label: ReactNode; readonly value: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <span>{props.label}</span>
      <span className="font-medium text-foreground tabular-nums">{props.value}</span>
    </span>
  );
}

function TeamGroupBlock(props: {
  readonly group: ExecutionGraphViewGroup;
  readonly childrenByParent: ReadonlyMap<string, ReadonlyArray<ExecutionGraphNode>>;
  readonly selectedNodeId: string | null;
  readonly nowMs: number;
  readonly onSelectNode: (nodeId: string) => void;
}) {
  const messages = useMessages();
  const rows = flattenExecutionTree(props.group.roots, props.childrenByParent);
  return (
    <section
      aria-label={props.group.group.name}
      className="rounded-lg border border-border bg-background/35"
      data-execution-team-group={props.group.group.id}
    >
      <header className="flex min-w-0 items-center gap-2 border-b border-border/70 px-2.5 py-2">
        <ListTreeIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {props.group.group.name}
        </h3>
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          <T>Active</T> {props.group.activeCount} · <T>Total</T> {props.group.totalCount}
        </span>
      </header>
      <ul className="flex list-none flex-col gap-0.5 p-1.5">
        {rows.map((row) => (
          <ExecutionGraphRowView
            key={row.node.id}
            row={row}
            selected={props.selectedNodeId === row.node.id}
            nowMs={props.nowMs}
            messages={messages}
            onSelect={() => props.onSelectNode(row.node.id)}
          />
        ))}
      </ul>
    </section>
  );
}

function ExecutionGraphRowView(props: {
  readonly row: ExecutionGraphRow;
  readonly selected: boolean;
  readonly nowMs: number;
  readonly messages: ReturnType<typeof useMessages>;
  readonly onSelect: () => void;
}) {
  const { node, depth } = props.row;
  const tone = EXECUTION_STATUS_TONES[node.status];
  const kindLabel = props.messages(EXECUTION_NODE_KIND_LABELS[node.kind]);
  const statusLabel = props.messages(EXECUTION_STATUS_LABELS[node.status]);
  const workflow = node.workflow ?? null;
  const workflowLabel =
    workflow !== null && workflow.agentCount > 0
      ? `${workflow.completedCount}/${workflow.agentCount}`
      : null;

  return (
    <li className="min-w-0" style={{ paddingLeft: depth * 14 }}>
      <button
        type="button"
        aria-pressed={props.selected}
        onClick={props.onSelect}
        className={cn(
          "flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          depth > 0 && "border-s border-border/70",
          props.selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/45",
        )}
      >
        <span
          aria-hidden="true"
          className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", tone.dot)}
        />
        <ExecutionNodeIcon
          kind={node.kind}
          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
              {node.title}
            </span>
            <span className={cn("shrink-0 text-2xs font-medium", tone.text)}>{statusLabel}</span>
          </span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
            <span>{kindLabel}</span>
            {node.role ? <span className="truncate">{node.role}</span> : null}
            {workflowLabel !== null ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <WorkflowIcon aria-hidden="true" className="size-2.5" />
                {workflowLabel}
              </span>
            ) : null}
            {node.model ? (
              <span className="truncate">{formatModelSlugName(node.model)}</span>
            ) : null}
            <span className="ml-auto whitespace-nowrap">
              {formatRelativeTimeLabel(node.updatedAt, props.nowMs, props.messages)}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

function ExecutionNodeIcon(props: {
  readonly kind: ExecutionGraphNode["kind"];
  readonly className?: string;
}) {
  switch (props.kind) {
    case "side_chat":
      return <MessageSquareIcon aria-hidden="true" className={props.className} />;
    case "subagent":
      return <GitForkIcon aria-hidden="true" className={props.className} />;
    case "workflow":
    case "workflow_agent":
    case "workflow_run":
    case "workflow_step":
      return <WorkflowIcon aria-hidden="true" className={props.className} />;
    default:
      return <BotIcon aria-hidden="true" className={props.className} />;
  }
}
