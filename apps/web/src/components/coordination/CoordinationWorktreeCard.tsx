import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  GitCoordinationAttention,
  GitCoordinationPullRequest,
  GitCoordinationRepository,
  GitCoordinationWorktree,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  FolderIcon,
  GitBranchIcon,
} from "lucide-react";

import { RelativeTime } from "~/components/RelativeTime";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  COORDINATION_ATTENTION_BADGE,
  COORDINATION_ATTENTION_LABELS,
  COORDINATION_CHECKS_STATE_BADGE,
  COORDINATION_CHECKS_STATE_LABELS,
  COORDINATION_MERGEABILITY_LABELS,
  COORDINATION_PULL_REQUEST_STATE_LABELS,
  COORDINATION_REPOSITORY_STATE_LABELS,
  COORDINATION_THREAD_STATE_LABELS,
  COORDINATION_THREAD_STATE_TONES,
  COORDINATION_WORKTREE_STATE_LABELS,
} from "./coordinationLabels";

function ChangedFilesLabel(props: { readonly count: number }) {
  const gt = useGT();
  return (
    <>
      {gt`${plural(
        { count: props.count },
        {
          one: part`${{ count: props.count }} changed file`,
          other: part`${{ count: props.count }} changed files`,
        },
      )}`}
    </>
  );
}

function ThreadCounts(props: { readonly active: number; readonly total: number }) {
  const gt = useGT();
  return (
    <span className="text-2xs text-muted-foreground tabular-nums">
      {gt`${plural(
        { count: props.total },
        {
          one: part`${{ count: props.total }} thread`,
          other: part`${{ count: props.total }} threads`,
        },
      )} · ${{ active: props.active }} active`}
    </span>
  );
}

function RepositoryRow(props: { readonly repository: GitCoordinationRepository }) {
  const gt = useGT();
  const messages = useMessages();
  const repository = props.repository;
  const behind = repository.upstream.behindCount ?? 0;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs">
      <FolderIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      <span className="max-w-full truncate font-medium text-foreground">{repository.name}</span>
      {repository.branch === null ? null : (
        <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
          <GitBranchIcon aria-hidden="true" className="size-2.5 shrink-0" />
          <span className="truncate">{repository.branch}</span>
        </span>
      )}
      {repository.state !== "ready" ? (
        <Badge variant={repository.state === "unavailable" ? "warning" : "error"} size="sm">
          {messages(COORDINATION_REPOSITORY_STATE_LABELS[repository.state])}
        </Badge>
      ) : repository.workingTree === null ? null : repository.workingTree.hasChanges ? (
        <>
          <Badge variant="warning" size="sm">
            <ChangedFilesLabel count={repository.workingTree.fileCount} />
          </Badge>
          <span className="text-muted-foreground tabular-nums">
            +{repository.workingTree.insertions} −{repository.workingTree.deletions}
          </span>
        </>
      ) : (
        <span className="text-muted-foreground">
          <T>Clean</T>
        </span>
      )}
      {behind > 0 ? <span className="text-warning">{gt`${{ count: behind }} behind`}</span> : null}
    </li>
  );
}

function PullRequestRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: GitCoordinationWorktree["projectId"];
  readonly pullRequest: GitCoordinationPullRequest;
}) {
  const gt = useGT();
  const messages = useMessages();
  const pullRequest = props.pullRequest;
  const fallbackTitle = gt`Pull request`;
  const title = pullRequest.title ?? fallbackTitle;
  const Icon =
    pullRequest.isDraft === true
      ? PullRequestGlyph.draft
      : pullRequest.state === "merged"
        ? PullRequestGlyph.merged
        : pullRequest.state === "closed"
          ? PullRequestGlyph.closed
          : PullRequestGlyph.pullRequest;
  return (
    <li className="border-b border-border/70 last:border-b-0">
      <Link
        to="/pull-requests"
        search={{
          involvement: "all",
          state: "all",
          selectedUrl: pullRequest.url,
          selectedProjectId: props.projectId,
          selectedEnvironmentId: props.environmentId,
        }}
        className="flex min-w-0 items-start gap-2 px-2.5 py-2 outline-none transition-colors hover:bg-accent/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-foreground">#{pullRequest.number}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{title}</span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1">
            {pullRequest.state === null ? (
              <Badge variant="outline" size="sm">
                <T>Status unknown</T>
              </Badge>
            ) : (
              <Badge variant={pullRequest.state === "open" ? "info" : "outline"} size="sm">
                {messages(COORDINATION_PULL_REQUEST_STATE_LABELS[pullRequest.state])}
              </Badge>
            )}
            {pullRequest.isDraft === true ? (
              <Badge variant="outline" size="sm">
                <T>Draft</T>
              </Badge>
            ) : null}
            {pullRequest.checksState === null ? null : (
              <Badge variant={COORDINATION_CHECKS_STATE_BADGE[pullRequest.checksState]} size="sm">
                {messages(COORDINATION_CHECKS_STATE_LABELS[pullRequest.checksState])}
              </Badge>
            )}
            {pullRequest.mergeability === "conflicting" ? (
              <Badge variant="error" size="sm">
                {messages(COORDINATION_MERGEABILITY_LABELS.conflicting)}
              </Badge>
            ) : null}
            {pullRequest.rebaseRequired === true ? (
              <Badge variant="warning" size="sm">
                <T>Rebase needed</T>
              </Badge>
            ) : null}
          </span>
        </span>
        <ArrowUpRightIcon
          aria-hidden="true"
          className="mt-0.5 size-3 shrink-0 text-muted-foreground/60"
        />
      </Link>
    </li>
  );
}

function AttentionBadge(props: { readonly attention: GitCoordinationAttention }) {
  const messages = useMessages();
  return (
    <Badge variant={COORDINATION_ATTENTION_BADGE[props.attention]} size="sm">
      <AlertTriangleIcon aria-hidden="true" />
      {messages(COORDINATION_ATTENTION_LABELS[props.attention])}
    </Badge>
  );
}

function UpstreamSummary(props: { readonly worktree: GitCoordinationWorktree }) {
  const gt = useGT();
  const upstream = props.worktree.upstream;
  if (upstream.hasUpstream === null) return null;
  if (upstream.hasUpstream === false) {
    return (
      <span className="text-2xs text-muted-foreground">
        <T>No upstream</T>
      </span>
    );
  }
  const ahead = upstream.aheadCount ?? 0;
  const behind = upstream.behindCount ?? 0;
  if (ahead === 0 && behind === 0) {
    return (
      <Badge variant="success" size="sm">
        <CheckIcon aria-hidden="true" />
        <T>Up to date with upstream</T>
      </Badge>
    );
  }
  return (
    <>
      {ahead > 0 ? (
        <Badge variant="outline" size="sm">
          {gt`${{ count: ahead }} ahead`}
        </Badge>
      ) : null}
      {behind > 0 ? (
        <Badge variant="warning" size="sm">
          {gt`${{ count: behind }} behind`}
        </Badge>
      ) : null}
    </>
  );
}

export function CoordinationWorktreeCard(props: {
  readonly environmentId: EnvironmentId;
  readonly worktree: GitCoordinationWorktree;
}) {
  const gt = useGT();
  const messages = useMessages();
  const worktree = props.worktree;
  const stateLabel = messages(COORDINATION_WORKTREE_STATE_LABELS[worktree.state]);
  const stateBadgeVariant =
    worktree.state === "missing" || worktree.state === "not_repository"
      ? "error"
      : worktree.state === "unavailable"
        ? "warning"
        : "outline";
  const branchLabel = worktree.branch ?? gt`No branch`;
  const hiddenThreads = Math.max(0, worktree.threadCount - worktree.threads.length);
  const hiddenPullRequests = Math.max(0, worktree.pullRequestCount - worktree.pullRequests.length);

  return (
    <article
      className="min-w-0 rounded-xl border border-border bg-card p-3 shadow-xs"
      data-coordination-worktree={worktree.worktreePath}
    >
      <header className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-xs text-muted-foreground">
                {worktree.projectTitle || gt`Unknown project`}
              </span>
              {worktree.state === "ready" ? null : (
                <Badge variant={stateBadgeVariant} size="sm">
                  {stateLabel}
                </Badge>
              )}
            </div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex min-w-0 items-center gap-1 text-sm font-medium text-foreground">
                <GitBranchIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{branchLabel}</span>
              </span>
              {worktree.branchMismatch ? (
                <Badge variant="warning" size="sm">
                  <T>Branch mismatch</T>
                </Badge>
              ) : null}
            </div>
          </div>
          {worktree.workingTree === null ? null : worktree.workingTree.hasChanges ? (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Badge variant="warning" size="sm">
                <ChangedFilesLabel count={worktree.workingTree.fileCount} />
              </Badge>
              <span className="text-2xs text-muted-foreground tabular-nums">
                +{worktree.workingTree.insertions} −{worktree.workingTree.deletions}
              </span>
            </div>
          ) : (
            <Badge variant="success" size="sm">
              <CheckIcon aria-hidden="true" />
              <T>Clean</T>
            </Badge>
          )}
        </div>

        <code className="block break-all rounded-md bg-background/60 px-2 py-1 text-2xs text-muted-foreground">
          {worktree.worktreePath}
        </code>

        {worktree.attention.length > 0 || worktree.upstream.hasUpstream !== null ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <UpstreamSummary worktree={worktree} />
            {worktree.attention.map((attention) => (
              <AttentionBadge key={attention} attention={attention} />
            ))}
          </div>
        ) : null}
      </header>

      {worktree.repositories.length > 0 ? (
        <section className="mt-3 min-w-0 rounded-lg border border-border/70 bg-background/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
              <T>Repositories</T>
            </h3>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {worktree.repositories.length}
            </span>
          </div>
          <ul className="mt-1.5 flex min-w-0 flex-col gap-1">
            {worktree.repositories.map((repository) => (
              <RepositoryRow
                key={`${repository.repositoryPath}:${repository.worktreePath}`}
                repository={repository}
              />
            ))}
          </ul>
          {worktree.repositoriesTruncated ? (
            <p className="mt-1.5 text-2xs text-warning">
              <T>Some repositories were not checked.</T>
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="mt-3 flex min-w-0 flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
            <T>Threads</T>
          </h3>
          <ThreadCounts active={worktree.activeThreadCount} total={worktree.threadCount} />
        </div>
        <ul className="overflow-hidden rounded-lg border border-border/70 bg-background/40">
          {worktree.threads.map((thread) => {
            const tone = COORDINATION_THREAD_STATE_TONES[thread.state];
            return (
              <li key={thread.id} className="border-b border-border/70 last:border-b-0">
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(scopeThreadRef(props.environmentId, thread.id))}
                  className="flex min-w-0 items-center gap-2 px-2.5 py-2 outline-none transition-colors hover:bg-accent/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-1.5 shrink-0 rounded-full", tone.dot)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                        {thread.title || gt`Untitled session`}
                      </span>
                      <span className={cn("shrink-0 text-2xs font-medium", tone.text)}>
                        {messages(COORDINATION_THREAD_STATE_LABELS[thread.state])}
                      </span>
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
                      {thread.branch === null ? null : (
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <GitBranchIcon aria-hidden="true" className="size-2.5 shrink-0" />
                          <span className="truncate">{thread.branch}</span>
                        </span>
                      )}
                      <span className="shrink-0">
                        <RelativeTime timestamp={thread.updatedAt} />
                      </span>
                    </span>
                  </span>
                  <ArrowUpRightIcon
                    aria-hidden="true"
                    className="size-3 shrink-0 text-muted-foreground/60"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
        {hiddenThreads > 0 ? (
          <p className="text-2xs text-muted-foreground">
            {gt`${plural(
              { count: hiddenThreads },
              {
                one: part`${{ count: hiddenThreads }} more thread`,
                other: part`${{ count: hiddenThreads }} more threads`,
              },
            )}`}
          </p>
        ) : null}
      </section>

      {worktree.pullRequestCount > 0 ? (
        <section className="mt-3 flex min-w-0 flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
              <T>Pull requests</T>
            </h3>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {worktree.pullRequestCount}
            </span>
          </div>
          <ul className="overflow-hidden rounded-lg border border-border/70 bg-background/40">
            {worktree.pullRequests.map((pullRequest) => (
              <PullRequestRow
                key={`${pullRequest.host}:${pullRequest.repository}:${pullRequest.number}`}
                environmentId={props.environmentId}
                projectId={worktree.projectId}
                pullRequest={pullRequest}
              />
            ))}
          </ul>
          {hiddenPullRequests > 0 ? (
            <p className="text-2xs text-muted-foreground">
              {gt`${plural(
                { count: hiddenPullRequests },
                {
                  one: part`${{ count: hiddenPullRequests }} more pull request`,
                  other: part`${{ count: hiddenPullRequests }} more pull requests`,
                },
              )}`}
            </p>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}
