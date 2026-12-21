import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  formatSubagentDisplayTitle,
  summarizeSubagentStatuses,
} from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle, type RuntimeSubagent } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type OrchestrationV2TurnItemStatus,
  type ThreadId,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  ArrowUpRightIcon,
  BotIcon,
  ChevronDownIcon,
  CommandIcon,
  GitForkIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareIcon,
  WorkflowIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { resolvePanelSubagentStopTarget } from "~/components/chat/threadSubagentsPanel.logic";
import { threadRelationshipStatusLabel } from "~/components/chat/ThreadRelationshipIcon";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { useWorkflowEnvironmentIds } from "~/components/workflows/useWorkflowEnvironmentIds";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useClientSettings } from "~/hooks/useSettings";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  nexusAgentStateForStatus,
  resolveNexusThreadStatus,
  sortNexusThreads,
  THREAD_STATUS_LABELS,
  type NexusAgentState,
} from "~/nexus/nexusData";
import { useOpenThreadFamily } from "~/components/ThreadRouteView";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  useAllEnvironmentShellsBootstrapped,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useProjects,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
  useReopenedRemoteTasks,
  useVisibleThreadShells,
} from "~/state/entities";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { popOutThread } from "~/threadPopoutActions";
import { threadPopoutsSupported } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

import styles from "./AgentsPage.module.css";
import { TeamPresetLaunchCard } from "./TeamPresetLaunchCard";

const STATE_DOT: Record<NexusAgentState, string> = {
  working: "bg-primary",
  attention: "bg-warning",
  error: "bg-destructive",
  ready: "bg-muted-foreground/50",
  offline: "bg-muted-foreground/30",
};

const STATE_TEXT: Record<NexusAgentState, string> = {
  working: "text-primary",
  attention: "text-warning",
  error: "text-destructive",
  ready: "text-muted-foreground",
  offline: "text-muted-foreground",
};

const ACTIVE_THREAD_PRIORITY: Record<ThreadListStatus, number> = {
  approval: 0,
  input: 0,
  request: 0,
  preparing: 1,
  working: 1,
  failed: 2,
  limited: 2,
  connecting: 3,
  reconnecting: 3,
  waiting: 4,
  ready: 5,
  offline: 6,
};

function isMainThread(thread: EnvironmentThreadShell) {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.lineage.relationshipToParent !== "subagent" &&
    thread.lineage.sideChat !== true &&
    thread.workflowRun === null
  );
}

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function isActiveAgentThread(thread: EnvironmentThreadShell) {
  const state = nexusAgentStateForStatus(resolveNexusThreadStatus(thread));
  return (
    state === "working" ||
    state === "attention" ||
    state === "error" ||
    (thread.runningSubagentCount ?? 0) > 0 ||
    thread.pendingBackgroundTasks.length > 0
  );
}

function subagentState(status: OrchestrationV2TurnItemStatus): NexusAgentState {
  if (status === "pending" || status === "running" || status === "waiting") return "working";
  if (status === "failed") return "error";
  if (status === "completed") return "ready";
  return "offline";
}

function sessionRoute(environmentId: EnvironmentId, threadId: ThreadId) {
  return {
    to: "/$environmentId/$threadId" as const,
    params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
  };
}

export function AgentsPage() {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const openNewThread = useNewThreadHandler();
  const [scope, setScope] = useState<"all" | "active">("all");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const activeProjects = projects.filter(
    (project) => project.archivedAt == null && project.isScratch !== true,
  );
  const mainThreads = sortNexusThreads(threads)
    .filter(isMainThread)
    .toSorted((left, right) => {
      const priority =
        ACTIVE_THREAD_PRIORITY[resolveNexusThreadStatus(left)] -
        ACTIVE_THREAD_PRIORITY[resolveNexusThreadStatus(right)];
      return priority !== 0 ? priority : Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    });
  const activeThreads = mainThreads.filter(isActiveAgentThread);
  const shownThreads = (scope === "active" ? activeThreads : mainThreads).slice(0, 16);
  const selectedThread =
    mainThreads.find((thread) => threadKeyOf(thread) === selectedKey) ??
    shownThreads[0] ??
    mainThreads[0] ??
    null;

  const startNewSession = () => {
    if (activeProjects.length === 0) {
      openCommandPalette({ open: "add-project" });
      return;
    }
    if (activeProjects.length === 1) {
      const project = activeProjects[0]!;
      void openNewThread(scopeProjectRef(project.environmentId, project.id));
      return;
    }
    openCommandPalette({ open: "new-thread-in" });
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("agents", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-agents-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <PanelsTopLeftIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Agents</T>
          </h1>
          {activeThreads.length > 0 ? (
            <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-2xs font-medium text-primary tabular-nums">
              {activeThreads.length}
            </span>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            aria-label={gt`Commands`}
            onClick={() => openCommandPalette()}
          >
            <CommandIcon />
            <span className="hidden sm:inline">
              <T>Commands</T>
            </span>
          </Button>
          <Button size="sm" onClick={startNewSession}>
            <PlusIcon />
            <T>New session</T>
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className={styles.windowGrid}>
        <section
          aria-labelledby="agents-parallel-heading"
          className={cn(styles.pane, styles.paneParallel)}
        >
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
            <PanelsTopLeftIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <h2
              id="agents-parallel-heading"
              className="truncate text-sm font-medium text-foreground"
            >
              <T>Parallel agents</T>
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              {scope === "active" ? activeThreads.length : mainThreads.length}
            </span>
            <div className="ml-auto shrink-0">
              <ToggleGroup
                aria-label={gt`Filter parallel agents`}
                size="sm"
                value={[scope]}
                onValueChange={(next) => {
                  if (next[0] === "all" || next[0] === "active") setScope(next[0]);
                }}
              >
                <Toggle value="active">
                  <T>Active</T>
                </Toggle>
                <Toggle value="all">
                  <T>All</T>
                </Toggle>
              </ToggleGroup>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {!bootstrapped ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <Spinner size="sm" />
                <T>Loading…</T>
              </div>
            ) : shownThreads.length === 0 ? (
              <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-4 text-center">
                <BotIcon aria-hidden="true" className="size-6 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  {scope === "active" ? <T>No active agents</T> : <T>No agent sessions yet</T>}
                </p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  {scope === "active" ? (
                    <T>Start a session and it will appear here while it works.</T>
                  ) : (
                    <T>Start a session to open your first agent window.</T>
                  )}
                </p>
                {scope === "active" && mainThreads.length > 0 ? (
                  <Button size="xs" variant="outline" onClick={() => setScope("all")}>
                    <T>Show all</T>
                  </Button>
                ) : (
                  <Button size="xs" variant="outline" onClick={startNewSession}>
                    <PlusIcon />
                    <T>New session</T>
                  </Button>
                )}
              </div>
            ) : (
              <ul aria-label={gt`Parallel agents`} className="flex flex-col gap-1.5">
                {shownThreads.map((thread) => (
                  <li key={threadKeyOf(thread)}>
                    <ParallelAgentCard
                      thread={thread}
                      selected={
                        selectedThread !== null &&
                        threadKeyOf(selectedThread) === threadKeyOf(thread)
                      }
                      onSelect={() => setSelectedKey(threadKeyOf(thread))}
                    />
                  </li>
                ))}
              </ul>
            )}
            {scope === "all" && mainThreads.length > shownThreads.length ? (
              <p className="px-1 pt-2 text-xs text-muted-foreground">
                <T>More sessions are available in the sidebar.</T>
              </p>
            ) : null}
          </div>
        </section>

        {selectedThread === null ? (
          <>
            <EmptyInspectorWindow
              title={gt`Subagents`}
              icon={<GitForkIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
            />
            <EmptyInspectorWindow
              title={gt`Orchestration`}
              icon={<WorkflowIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
            />
          </>
        ) : (
          <InspectorWindows
            thread={selectedThread}
            projects={activeProjects}
            onNewSession={(project) =>
              void openNewThread(scopeProjectRef(project.environmentId, project.id))
            }
          />
        )}
      </div>
    </SidebarInset>
  );
}

function EmptyInspectorWindow({
  title,
  icon,
}: {
  readonly title: string;
  readonly icon: ReactNode;
}) {
  return (
    <section className={styles.pane} aria-label={title}>
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        {icon}
        <h2 className="truncate text-sm font-medium text-foreground">{title}</h2>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-center text-xs text-muted-foreground">
        <T>Select a session to inspect its agents.</T>
      </div>
    </section>
  );
}

function ParallelAgentCard({
  thread,
  selected,
  onSelect,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const popoutEnabled = useClientSettings((settings) => settings.threadPopoutWindowsEnabled);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const visibleItems = useQuietThreadVisibleTurnItems(ref);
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
    context !== null && context.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, context.usedPercentage)))
      : null;
  const contextLabel =
    context === null
      ? messages(msg("n/a"))
      : contextPercent !== null
        ? `${contextPercent}%`
        : formatContextWindowTokens(context.usedTokens, locale);
  const contextTone =
    contextPercent === null
      ? "bg-muted-foreground/35"
      : contextPercent >= 90
        ? "bg-destructive"
        : contextPercent >= 80
          ? "bg-warning"
          : "bg-primary";
  const status = resolveNexusThreadStatus(thread);
  const state = nexusAgentStateForStatus(status);
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
  );
  const projectName = project
    ? resolveProjectDisplayTitle(project, projects, groupingSettings)
    : thread.projectId;
  const runningSubagents = thread.runningSubagentCount ?? 0;
  const canPopout = threadPopoutsSupported && popoutEnabled;
  const route = sessionRoute(thread.environmentId, thread.id);

  return (
    <div
      data-agent-window={thread.id}
      className={cn(
        "rounded-lg border p-2.5 transition-colors",
        selected
          ? "border-primary/45 bg-accent/35"
          : "border-border bg-background/40 hover:bg-accent/25",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span
            aria-hidden="true"
            className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATE_DOT[state])}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {thread.title || gt`Untitled session`}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
              <span className="truncate">{projectName}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{formatModelSlugName(thread.modelSelection.model)}</span>
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {canPopout ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Open thread window`}
              onClick={() => popOutThread(ref)}
            >
              <AppWindowIcon />
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open session`}
            render={<Link {...route} />}
          >
            <ArrowUpRightIcon />
          </Button>
        </div>
      </div>

      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 pt-2 text-xs">
        <span className={cn("inline-flex items-center gap-1.5 font-medium", STATE_TEXT[state])}>
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", STATE_DOT[state])} />
          {messages(THREAD_STATUS_LABELS[status])}
        </span>
        {runningSubagents > 0 ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <GitForkIcon aria-hidden="true" className="size-3" />
            <span className="tabular-nums">{runningSubagents}</span>
            <T>running</T>
          </span>
        ) : null}
        <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span>
            <T>Context</T>
          </span>
          <span className="block h-1 w-8 overflow-hidden rounded-full bg-muted">
            <span
              className={cn("block h-full rounded-full", contextTone)}
              style={{
                transform: `scaleX(${contextPercent !== null ? contextPercent / 100 : 0})`,
                transformOrigin: "left",
              }}
            />
          </span>
          <span className="tabular-nums text-foreground/80">{contextLabel}</span>
        </span>
        <span className="ml-auto whitespace-nowrap text-muted-foreground tabular-nums">
          <RelativeTime timestamp={thread.updatedAt} />
        </span>
      </div>
    </div>
  );
}

interface InspectorWindowsProps {
  readonly thread: EnvironmentThreadShell;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onNewSession: (project: EnvironmentProject) => void;
}

function InspectorWindows({ thread, projects, onNewSession }: InspectorWindowsProps) {
  const gt = useGT();
  const messages = useMessages();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const [stoppingKey, setStoppingKey] = useState<string | null>(null);
  useOpenThreadFamily(ref, true);
  const familyReadState = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(thread.environmentId, thread.id)),
  );
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const currentShell = useQuietThreadShell(ref);
  const descendantShells = useDescendantSubagentShells(ref);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(ref);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflowCommand = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(thread.environmentId),
  );
  const workflowEnvironmentIds = useWorkflowEnvironmentIds();
  const workflowsEnabled = workflowEnvironmentIds.includes(thread.environmentId);
  const selectedProject =
    projects.find(
      (project) =>
        project.environmentId === thread.environmentId && project.id === thread.projectId,
    ) ?? null;

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: thread.id,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetThreadId) =>
      hiddenKeys.has(threadKey({ environmentId: thread.environmentId, threadId: targetThreadId })),
    resolve: messages,
  });
  const workflowRows = overview.rows.filter((row) => row.workflowGroup !== null);
  const loadingEmpty =
    familyReadState === "pending" ||
    (familyReadState !== "failed" &&
      ((currentShell?.runningSubagentCount ?? 0) > 0 ||
        currentShell?.pendingBackgroundTasks.some((task) => task.kind === "subagent") === true));

  const stopTarget = async (
    key: string,
    target: NonNullable<ReturnType<typeof resolvePanelSubagentStopTarget>>,
  ) => {
    if (stoppingKey !== null) return;
    setStoppingKey(key);
    const result =
      target.kind === "workflow"
        ? await stopWorkflowCommand({ environmentId: thread.environmentId, input: target.input })
        : await interruptTurn({ environmentId: thread.environmentId, input: target.input });
    setStoppingKey(null);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title:
          target.kind === "workflow" ? gt`Could not stop workflow` : gt`Could not stop subagent`,
      });
    }
  };

  return (
    <>
      <section aria-labelledby="agents-subagents-heading" className={styles.pane}>
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
          <GitForkIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2
            id="agents-subagents-heading"
            className="truncate text-sm font-medium text-foreground"
          >
            <T>Subagents</T>
          </h2>
          {overview.totalCount > 0 ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground tabular-nums">
              {overview.totalCount}
            </span>
          ) : null}
          <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
            {thread.title}
          </span>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {overview.rows.length === 0 ? (
            loadingEmpty ? (
              <div className="flex h-full min-h-44 items-center justify-center gap-2 text-xs text-muted-foreground">
                <Spinner size="sm" />
                <T>Loading…</T>
              </div>
            ) : (
              <div className="flex h-full min-h-44 flex-col items-center justify-center gap-2 px-4 text-center">
                <BotIcon aria-hidden="true" className="size-6 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  {familyReadState === "failed" ? (
                    <T>Could not load subagents</T>
                  ) : (
                    <T>No subagents yet</T>
                  )}
                </p>
                {familyReadState === "failed" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      threadFamilies.refresh(appAtomRegistry, thread.environmentId, thread.id)
                    }
                  >
                    <RefreshCwIcon />
                    <T>Retry</T>
                  </Button>
                ) : (
                  <p className="max-w-xs text-xs text-muted-foreground">
                    <T>When this session delegates work, agents and workflows appear here.</T>
                  </p>
                )}
              </div>
            )
          ) : (
            <ul aria-label={gt`Subagents`} className="flex list-none flex-col gap-1 p-0">
              {overview.rows.map((row) => (
                <SubagentTreeRow
                  key={row.key}
                  row={row}
                  environmentId={thread.environmentId}
                  workflowMemberDescendants={overview.workflowMemberDescendants}
                  canOperate={canOperate}
                  canOperateWorkflow={canOperateWorkflow}
                  stoppingKey={stoppingKey}
                  onStop={(key, target) => void stopTarget(key, target)}
                />
              ))}
            </ul>
          )}
          {familyReadState === "failed" && overview.rows.length > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-border px-2 pt-2 text-xs text-muted-foreground">
              <span>
                <T>Could not load subagents</T>
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  threadFamilies.refresh(appAtomRegistry, thread.environmentId, thread.id)
                }
              >
                <T>Retry</T>
              </Button>
            </div>
          ) : null}
        </div>

        {overview.totalCount > 0 ? (
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              {summarizeSubagentStatuses(overview.statuses, messages)}
            </span>
            <span className="shrink-0 tabular-nums">{overview.totalCount}</span>
          </footer>
        ) : null}
      </section>

      <section aria-labelledby="agents-orchestration-heading" className={styles.pane}>
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
          <WorkflowIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2
            id="agents-orchestration-heading"
            className="truncate text-sm font-medium text-foreground"
          >
            <T>Orchestration</T>
          </h2>
          <Link
            to="/workflows"
            search={workflowsEnabled ? { env: thread.environmentId } : {}}
            className="ml-auto shrink-0 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <T>Open workflows</T>
          </Link>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <section aria-labelledby="agents-family-heading">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 id="agents-family-heading" className="text-xs font-medium text-muted-foreground">
                <T>Selected session</T>
              </h3>
              <Button
                size="xs"
                variant="ghost"
                render={<Link {...sessionRoute(thread.environmentId, thread.id)} />}
              >
                <T>Open</T>
                <ArrowUpRightIcon />
              </Button>
            </div>
            <div className="rounded-lg border border-border bg-background/50 p-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    STATE_DOT[nexusAgentStateForStatus(resolveNexusThreadStatus(thread))],
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {thread.title || gt`Untitled session`}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    <span>{formatModelSlugName(thread.modelSelection.model)}</span>
                    {thread.branch ? (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>{thread.branch}</span>
                      </>
                    ) : null}
                  </p>
                </div>
              </div>
              <div className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
                {overview.totalCount === 0 ? (
                  <T>No delegated agents in this session.</T>
                ) : (
                  <span>{summarizeSubagentStatuses(overview.statuses, messages)}</span>
                )}
              </div>
            </div>
          </section>

          <section aria-labelledby="agents-workflows-heading" className="mt-4">
            <h3
              id="agents-workflows-heading"
              className="mb-2 text-xs font-medium text-muted-foreground"
            >
              <T>Workflow runs</T>
            </h3>
            {!workflowsEnabled ? (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs leading-relaxed text-muted-foreground">
                <p>
                  <T>Workflows are off for this environment.</T>
                </p>
                <Link
                  to="/settings/labs"
                  className="mt-1 inline-block text-foreground underline underline-offset-2"
                >
                  <T>Open Labs settings</T>
                </Link>
              </div>
            ) : workflowRows.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <T>No workflow runs for this session.</T>
              </p>
            ) : (
              <ul className="flex list-none flex-col gap-2 p-0">
                {workflowRows.map((row) => (
                  <WorkflowSummaryCard
                    key={row.key}
                    row={row}
                    environmentId={thread.environmentId}
                  />
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="agents-launch-heading" className="mt-4">
            <h3
              id="agents-launch-heading"
              className="mb-2 text-xs font-medium text-muted-foreground"
            >
              <T>Launch parallel session</T>
            </h3>
            {selectedProject ? (
              <TeamPresetLaunchCard
                key={`${thread.environmentId}:${selectedProject.id}`}
                environmentId={thread.environmentId}
                project={selectedProject}
                baseBranch={thread.branch}
              />
            ) : null}
            {projects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <p>
                  <T>No projects yet</T>
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  className="mt-2"
                  onClick={() => openCommandPalette({ open: "add-project" })}
                >
                  <PlusIcon />
                  <T>Add project</T>
                </Button>
              </div>
            ) : (
              <ul className="flex list-none flex-col gap-1 p-0">
                {projects.slice(0, 6).map((project) => (
                  <li
                    key={`${project.environmentId}:${project.id}`}
                    className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-background/40 px-2.5 py-2"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background">
                      <ProjectFavicon project={project} className="size-3.5" defer />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {resolveProjectDisplayTitle(project, projects, groupingSettings)}
                      </span>
                      <span className="block truncate text-2xs text-muted-foreground">
                        {project.workspaceRoot}
                      </span>
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Start a new session in ${{
                        project: resolveProjectDisplayTitle(project, projects, groupingSettings),
                      }}`}
                      onClick={() => onNewSession(project)}
                    >
                      <PlusIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </section>
    </>
  );
}

function SubagentTreeRow({
  row,
  environmentId,
  workflowMemberDescendants,
  canOperate,
  canOperateWorkflow,
  stoppingKey,
  onStop,
}: {
  readonly row: ThreadSubagentOverviewRow;
  readonly environmentId: EnvironmentId;
  readonly workflowMemberDescendants: ReadonlyMap<
    ThreadId,
    ReadonlyArray<ThreadSubagentOverviewRow>
  >;
  readonly canOperate: boolean;
  readonly canOperateWorkflow: boolean;
  readonly stoppingKey: string | null;
  readonly onStop: (
    key: string,
    target: NonNullable<ReturnType<typeof resolvePanelSubagentStopTarget>>,
  ) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(true);
  const workflowGroup = row.workflowGroup;
  const state = subagentState(row.status);
  const rawTitle =
    workflowGroup?.workflow.workflowName?.trim() ||
    workflowGroup?.workflow.title?.trim() ||
    row.rawSubagent?.title?.trim() ||
    row.subagent?.title?.trim() ||
    row.childShell?.title?.trim() ||
    (row.rawSubagent?.prompt.trim() ? promptTitle(row.rawSubagent.prompt) : "") ||
    gt`Subagent`;
  const title = formatSubagentDisplayTitle(rawTitle);
  const modelSlug =
    row.rawSubagent?.model ??
    row.subagent?.model ??
    row.rawSubagent?.modelSelection?.model ??
    row.childShell?.modelSelection.model ??
    null;
  const preview =
    row.rawSubagent?.progress ??
    row.subagent?.progress ??
    row.rawSubagent?.result ??
    row.subagent?.result ??
    null;
  const stopTarget = resolvePanelSubagentStopTarget({
    subagent: row.rawSubagent ?? row.subagent,
    childThreadId: row.childThreadId,
    childThread: row.childShell,
    active: row.active,
    canOperate,
    canOperateWorkflow,
  });
  const stopKey = `${row.key}:${stopTarget?.kind ?? "none"}`;
  const remoteLabel = row.rawSubagent?.remoteChild?.label ?? null;
  const canOpen = row.childThreadId !== null;
  const updateTimestamp = row.updatedAt === null ? null : DateTime.formatIso(row.updatedAt);
  const phases = workflowGroup?.phases.filter((phase) => phase.members.length > 0) ?? [];

  return (
    <li
      data-subagent-row={row.key}
      className="list-none"
      style={{ paddingLeft: `${Math.min(row.depth, 3) * 0.9}rem` }}
    >
      <div className="group flex min-w-0 items-start gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-accent/50">
        <span
          aria-hidden="true"
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATE_DOT[state])}
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
              {title}
            </span>
            {workflowGroup !== null ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={
                  expanded ? gt`Collapse ${{ label: title }}` : gt`Expand ${{ label: title }}`
                }
                onClick={() => setExpanded((value) => !value)}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className={cn("size-3.5 transition-transform", !expanded && "-rotate-90")}
                />
              </button>
            ) : null}
            <span className={cn("shrink-0 text-xs font-medium", STATE_TEXT[state])}>
              {threadRelationshipStatusLabel(row.status, messages)}
            </span>
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {workflowGroup !== null ? (
              <span className="inline-flex items-center gap-1">
                <WorkflowIcon aria-hidden="true" className="size-3" />
                <T>Workflow</T>
              </span>
            ) : null}
            {modelSlug ? <span>{formatModelSlugName(modelSlug)}</span> : null}
            {remoteLabel ? <span>{remoteLabel}</span> : null}
            {row.childCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <GitForkIcon aria-hidden="true" className="size-3" />
                {row.childCount}
              </span>
            ) : null}
            {updateTimestamp !== null && !row.active ? (
              <span className="whitespace-nowrap">
                <RelativeTime timestamp={updateTimestamp} />
              </span>
            ) : null}
          </div>
          {preview ? (
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {preview}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {stopTarget !== null ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={
                stopTarget.kind === "workflow" ? gt`Stop entire workflow` : gt`Stop subagent`
              }
              disabled={stoppingKey !== null}
              onClick={() => onStop(stopKey, stopTarget)}
            >
              {stoppingKey === stopKey ? (
                <Spinner size="xs" />
              ) : (
                <SquareIcon aria-hidden="true" className="size-3 fill-current text-destructive" />
              )}
            </Button>
          ) : null}
          {canOpen && row.childThreadId !== null ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Open session`}
              render={<Link {...sessionRoute(environmentId, row.childThreadId)} />}
            >
              <ArrowUpRightIcon />
            </Button>
          ) : null}
        </div>
      </div>

      {workflowGroup !== null && expanded ? (
        <div className="mb-1 ml-4 border-l border-border pl-2">
          {phases.map((phase) => (
            <div key={phase.index} className="py-1">
              <div className="flex items-center justify-between gap-2 text-2xs font-medium text-muted-foreground">
                <span className="min-w-0 truncate">{phase.title}</span>
                <span className="shrink-0 tabular-nums">
                  {phase.settledCount}/{phase.members.length}
                </span>
              </div>
              <ul className="mt-0.5 flex list-none flex-col p-0">
                {phase.members.map((member) => (
                  <WorkflowMemberRow
                    key={member.id}
                    member={member}
                    environmentId={environmentId}
                    descendants={
                      member.childThreadId === null
                        ? []
                        : (workflowMemberDescendants.get(member.childThreadId as ThreadId) ?? [])
                    }
                  />
                ))}
              </ul>
            </div>
          ))}
          {workflowGroup.unphasedMembers.length > 0 ? (
            <ul className="flex list-none flex-col gap-0.5 p-0 py-1">
              {workflowGroup.unphasedMembers.map((member) => (
                <WorkflowMemberRow
                  key={member.id}
                  member={member}
                  environmentId={environmentId}
                  descendants={
                    member.childThreadId === null
                      ? []
                      : (workflowMemberDescendants.get(member.childThreadId as ThreadId) ?? [])
                  }
                />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function WorkflowMemberRow({
  member,
  environmentId,
  descendants,
}: {
  readonly member: RuntimeSubagent;
  readonly environmentId: EnvironmentId;
  readonly descendants: ReadonlyArray<ThreadSubagentOverviewRow>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const state = subagentState(member.status);
  const detail =
    member.status === "failed"
      ? (member.error ?? member.result ?? member.progress)
      : (member.progress ?? member.result);
  const threadId = member.childThreadId as ThreadId | null;
  return (
    <li className="flex min-w-0 items-start gap-2 rounded-md px-1.5 py-1 hover:bg-accent/40">
      <span
        aria-hidden="true"
        className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", STATE_DOT[state])}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
            {formatSubagentDisplayTitle(member.title)}
          </span>
          <span className={cn("shrink-0 text-2xs", STATE_TEXT[state])}>
            {threadRelationshipStatusLabel(member.status, messages)}
          </span>
          {threadId !== null ? (
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Open session`}
              render={<Link {...sessionRoute(environmentId, threadId)} />}
            >
              <ArrowUpRightIcon />
            </Button>
          ) : null}
        </div>
        {member.model || detail ? (
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
            {member.model ? (
              <span className="shrink-0">{formatModelSlugName(member.model)}</span>
            ) : null}
            {detail ? <span className="min-w-0 truncate">{detail}</span> : null}
          </div>
        ) : null}
        {descendants.length > 0 ? (
          <div className="mt-0.5 text-2xs text-muted-foreground">
            +{descendants.length} <T>nested</T>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function WorkflowSummaryCard({
  row,
  environmentId,
}: {
  readonly row: ThreadSubagentOverviewRow;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const workflowGroup = row.workflowGroup;
  if (workflowGroup === null) return null;
  const workflow = workflowGroup.workflow;
  const state = subagentState(workflow.status);
  const runId = workflow.runHandles?.runId ?? null;
  const phases = workflowGroup.phases.filter((phase) => phase.members.length > 0);
  return (
    <li className="rounded-lg border border-border bg-background/50 p-3">
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATE_DOT[state])}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">
            {workflow.workflowName ?? workflow.title}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {threadRelationshipStatusLabel(workflow.status, messages)}
          </p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Open workflows`}
          render={
            <Link
              to="/workflows"
              search={{
                env: environmentId,
                ...(runId === null ? {} : { run: runId }),
              }}
            />
          }
        >
          <ArrowUpRightIcon />
        </Button>
      </div>
      {phases.length > 0 ? (
        <ul className="mt-2 flex list-none flex-col gap-1 border-t border-border pt-2 p-0">
          {phases.map((phase) => (
            <li key={phase.index} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{phase.title}</span>
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {phase.settledCount}/{phase.members.length}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  phase.state === "running"
                    ? "bg-primary"
                    : phase.state === "done"
                      ? "bg-success"
                      : "bg-muted-foreground/35",
                )}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {isOrchestrationV2WorkActive(workflow.status) ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full rounded-full bg-primary"
            style={{
              transform: `scaleX(${
                phases.length === 0
                  ? 0
                  : phases.reduce((sum, phase) => sum + phase.settledCount, 0) /
                    Math.max(
                      1,
                      phases.reduce((sum, phase) => sum + phase.members.length, 0),
                    )
              })`,
              transformOrigin: "left",
            }}
          />
        </div>
      ) : null}
    </li>
  );
}
