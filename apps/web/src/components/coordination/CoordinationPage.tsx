import { GIT_COORDINATION_MAX_WORKTREES, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ArrowUpRightIcon, GitBranchIcon, RefreshCwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { ExecutionEnvironmentSelect } from "~/components/execution/ExecutionEnvironmentSelect";
import { useExecutionEnvironment } from "~/components/execution/useExecutionEnvironment";
import { isElectron } from "~/env";
import { useDocumentVisible } from "~/hooks/useDocumentVisible";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { CoordinationWorktreeCard } from "./CoordinationWorktreeCard";

function CenteredState(props: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
      {props.children}
    </div>
  );
}

function SummaryCard(props: {
  readonly label: ReactNode;
  readonly value: number;
  readonly emphasis?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-3 py-2.5">
      <p className="truncate text-2xs text-muted-foreground">{props.label}</p>
      <p
        className={
          props.emphasis === true && props.value > 0
            ? "mt-0.5 text-lg font-medium text-warning tabular-nums"
            : "mt-0.5 text-lg font-medium text-foreground tabular-nums"
        }
      >
        {props.value}
      </p>
    </div>
  );
}

export function CoordinationPage() {
  const visible = useDocumentVisible();
  const selection = useExecutionEnvironment();

  return (
    <SidebarInset
      {...workspaceAreaProps("coordination", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-coordination-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <GitBranchIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Git coordination</T>
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ExecutionEnvironmentSelect
            environments={selection.environments}
            environmentId={selection.environmentId}
            onSelect={selection.selectEnvironment}
          />
          <Button
            size="sm"
            variant="ghost"
            render={<Link to="/pull-requests" search={{ involvement: "all", state: "open" }} />}
          >
            <PullRequestGlyph.pullRequest />
            <span className="hidden sm:inline">
              <T>Pull requests</T>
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
        <CoordinationLive key={selection.environmentId} environmentId={selection.environmentId} />
      )}
    </SidebarInset>
  );
}

function CoordinationLive(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.gitCoordination({
      environmentId: props.environmentId,
      input: {},
    }),
  );
  const snapshot = query.data;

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

  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-5">
        <section
          aria-label={gt`Coordination summary`}
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
        >
          <SummaryCard label={<T>Worktrees</T>} value={snapshot.summary.worktreeCount} />
          <SummaryCard label={<T>Active threads</T>} value={snapshot.summary.activeThreadCount} />
          <SummaryCard label={<T>Dirty worktrees</T>} value={snapshot.summary.dirtyWorktreeCount} />
          <SummaryCard
            label={<T>Linked pull requests</T>}
            value={snapshot.summary.pullRequestCount}
          />
          <SummaryCard
            label={<T>Needs attention</T>}
            value={snapshot.summary.attentionWorktreeCount}
            emphasis
          />
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-2xs text-muted-foreground">
            <T>
              Live from thread events · synced through event #<Var>{snapshot.sequence}</Var>
            </T>
          </p>
          <Button size="xs" variant="ghost" onClick={query.refresh}>
            <RefreshCwIcon />
            <T>Refresh</T>
          </Button>
        </div>

        {snapshot.truncated ? (
          <p className="rounded-lg border border-border bg-card px-3 py-2 text-2xs text-muted-foreground">
            <T>
              Showing the <Var>{GIT_COORDINATION_MAX_WORKTREES}</Var> most relevant worktrees.
            </T>
          </p>
        ) : null}

        {snapshot.worktrees.length === 0 ? (
          <div className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center">
            <GitBranchIcon aria-hidden="true" className="size-7 text-muted-foreground/60" />
            <h2 className="text-sm font-medium text-foreground">
              <T>No worktree sessions yet</T>
            </h2>
            <p className="max-w-md text-xs text-muted-foreground">
              <T>
                Start a session in a new worktree and its branch, local changes, and pull requests
                will appear here.
              </T>
            </p>
            <Button size="sm" variant="outline" render={<Link to="/agents" />}>
              <T>Agents</T>
              <ArrowUpRightIcon />
            </Button>
          </div>
        ) : (
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            {snapshot.worktrees.map((worktree) => (
              <CoordinationWorktreeCard
                key={`${worktree.projectId}:${worktree.worktreePath}`}
                environmentId={props.environmentId}
                worktree={worktree}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
