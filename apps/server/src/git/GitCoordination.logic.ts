import {
  GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE,
  GIT_COORDINATION_MAX_THREADS_PER_WORKTREE,
  type GitCoordinationAttention as GitCoordinationAttentionValue,
  type GitCoordinationPullRequest,
  type GitCoordinationRepository,
  type GitCoordinationRepositoryState,
  type GitCoordinationSnapshot,
  type GitCoordinationThreadState,
  type GitCoordinationUpstream,
  type GitCoordinationWorkingTree,
  type GitCoordinationWorktree,
  type GitCoordinationWorktreeState,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

export interface CoordinationPullRequestRecord extends GitCoordinationPullRequest {
  readonly observedAt: string | null;
}

export interface CoordinationThreadRecord {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly branch: string | null;
  readonly worktreePath: string;
  readonly updatedAt: string;
  readonly state: GitCoordinationThreadState;
  readonly pullRequests: ReadonlyArray<CoordinationPullRequestRecord>;
}

export interface CoordinationRepositoryStatus extends GitCoordinationRepository {
  readonly state: GitCoordinationRepositoryState;
}

export interface CoordinationWorktreeObservation {
  readonly state: GitCoordinationWorktreeState;
  readonly direct: CoordinationRepositoryStatus | null;
  readonly repositories: ReadonlyArray<CoordinationRepositoryStatus>;
  readonly repositoriesTruncated: boolean;
}

export interface CoordinationWorktreeGroup {
  readonly key: string;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly worktreePath: string;
  readonly latestUpdatedAt: string;
  readonly activeThreadCount: number;
  readonly threads: ReadonlyArray<CoordinationThreadRecord>;
}

const UNKNOWN_UPSTREAM: GitCoordinationUpstream = {
  hasUpstream: null,
  aheadCount: null,
  behindCount: null,
};

const THREAD_STATE_PRIORITY: Record<GitCoordinationThreadState, number> = {
  attention: 0,
  working: 1,
  waiting: 2,
  idle: 3,
};

const ATTENTION_ORDER: ReadonlyArray<GitCoordinationAttentionValue> = [
  "missing_worktree",
  "missing_repository",
  "branch_mismatch",
  "behind_upstream",
  "pr_conflicting",
  "pr_checks_failing",
  "pr_rebase_required",
];

function coordinationWorktreeKey(projectId: ProjectId, worktreePath: string): string {
  return `${projectId}\u0000${normalizeProjectPathForComparison(worktreePath)}`;
}

function latestTimestamp(current: string, candidate: string): string {
  const currentMs = Date.parse(current);
  const candidateMs = Date.parse(candidate);
  if (Number.isNaN(currentMs)) return Number.isNaN(candidateMs) ? current : candidate;
  if (Number.isNaN(candidateMs)) return current;
  return candidateMs > currentMs ? candidate : current;
}

export function groupCoordinationThreads(
  threads: ReadonlyArray<CoordinationThreadRecord>,
  maxWorktrees: number,
): {
  readonly groups: ReadonlyArray<CoordinationWorktreeGroup>;
  readonly truncated: boolean;
} {
  const groups = new Map<
    string,
    {
      key: string;
      projectId: ProjectId;
      projectTitle: string;
      worktreePath: string;
      latestUpdatedAt: string;
      threads: Array<CoordinationThreadRecord>;
    }
  >();
  for (const thread of threads) {
    const key = coordinationWorktreeKey(thread.projectId, thread.worktreePath);
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, {
        key,
        projectId: thread.projectId,
        projectTitle: thread.projectTitle,
        worktreePath: thread.worktreePath,
        latestUpdatedAt: thread.updatedAt,
        threads: [thread],
      });
      continue;
    }
    const previousLatest = existing.latestUpdatedAt;
    existing.threads.push(thread);
    existing.latestUpdatedAt = latestTimestamp(existing.latestUpdatedAt, thread.updatedAt);
    if (existing.projectTitle.length === 0 && thread.projectTitle.length > 0) {
      existing.projectTitle = thread.projectTitle;
    }
    if (Date.parse(thread.updatedAt) > Date.parse(previousLatest)) {
      existing.worktreePath = thread.worktreePath;
    }
  }

  const ordered = [...groups.values()]
    .map((group): CoordinationWorktreeGroup => {
      const orderedThreads = [...group.threads].toSorted((left, right) => {
        const priority = THREAD_STATE_PRIORITY[left.state] - THREAD_STATE_PRIORITY[right.state];
        if (priority !== 0) return priority;
        const updated = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
        return !Number.isNaN(updated) && updated !== 0 ? updated : left.id.localeCompare(right.id);
      });
      return {
        key: group.key,
        projectId: group.projectId,
        projectTitle: group.projectTitle,
        worktreePath: group.worktreePath,
        latestUpdatedAt: group.latestUpdatedAt,
        activeThreadCount: orderedThreads.filter((thread) => thread.state !== "idle").length,
        threads: orderedThreads,
      };
    })
    .toSorted((left, right) => {
      if (left.activeThreadCount !== right.activeThreadCount) {
        return right.activeThreadCount - left.activeThreadCount;
      }
      const updated = Date.parse(right.latestUpdatedAt) - Date.parse(left.latestUpdatedAt);
      if (updated !== 0 && !Number.isNaN(updated)) return updated;
      return left.worktreePath.localeCompare(right.worktreePath);
    });

  return {
    groups: ordered.slice(0, maxWorktrees),
    truncated: ordered.length > maxWorktrees,
  };
}

function pullRequestKey(
  pullRequest: Pick<GitCoordinationPullRequest, "host" | "repository" | "number">,
) {
  return `${pullRequest.host.toLowerCase()}\u0000${pullRequest.repository.toLowerCase()}\u0000${pullRequest.number}`;
}

function mergePullRequest(
  current: CoordinationPullRequestRecord,
  incoming: CoordinationPullRequestRecord,
): CoordinationPullRequestRecord {
  const currentTime = current.observedAt === null ? null : Date.parse(current.observedAt);
  const incomingTime = incoming.observedAt === null ? null : Date.parse(incoming.observedAt);
  const incomingIsNewer =
    incomingTime !== null &&
    !Number.isNaN(incomingTime) &&
    (currentTime === null || Number.isNaN(currentTime) || incomingTime > currentTime);
  const preferred = incomingIsNewer ? incoming : current;
  const fallback = incomingIsNewer ? current : incoming;
  const pick = <T>(preferred: T | null, fallback: T | null): T | null =>
    preferred !== null ? preferred : fallback;
  return {
    ...preferred,
    observedAt: preferred.observedAt ?? fallback.observedAt,
    title: pick(preferred.title, fallback.title),
    state: pick(preferred.state, fallback.state),
    isDraft: pick(preferred.isDraft, fallback.isDraft),
    checksState: pick(preferred.checksState, fallback.checksState),
    mergeability: pick(preferred.mergeability, fallback.mergeability),
    rebaseRequired: pick(preferred.rebaseRequired, fallback.rebaseRequired),
    headBranch: pick(preferred.headBranch, fallback.headBranch),
    baseBranch: pick(preferred.baseBranch, fallback.baseBranch),
  };
}

function toWirePullRequest(pullRequest: CoordinationPullRequestRecord): GitCoordinationPullRequest {
  const { observedAt: _observedAt, ...wire } = pullRequest;
  return wire;
}

function aggregatePullRequests(
  threads: ReadonlyArray<CoordinationThreadRecord>,
): ReadonlyArray<GitCoordinationPullRequest> {
  const byKey = new Map<string, CoordinationPullRequestRecord>();
  for (const thread of threads) {
    for (const pullRequest of thread.pullRequests) {
      const key = pullRequestKey(pullRequest);
      const existing = byKey.get(key);
      byKey.set(
        key,
        existing === undefined ? pullRequest : mergePullRequest(existing, pullRequest),
      );
    }
  }
  return [...byKey.values()]
    .toSorted((left, right) => {
      const statePriority = (value: GitCoordinationPullRequest) =>
        value.state === "open" || value.state === null ? 0 : value.state === "merged" ? 1 : 2;
      const states = statePriority(left) - statePriority(right);
      return states !== 0 ? states : left.number - right.number;
    })
    .map(toWirePullRequest);
}

function distinctNonNull(values: ReadonlyArray<string | null>): ReadonlyArray<string> {
  return [...new Set(values.filter((value): value is string => value !== null))];
}

function sumWorkingTrees(
  repositories: ReadonlyArray<CoordinationRepositoryStatus>,
): GitCoordinationWorkingTree | null {
  if (repositories.length === 0) return null;
  if (
    repositories.some(
      (repository) => repository.state !== "ready" || repository.workingTree === null,
    )
  ) {
    return null;
  }
  const workingTrees = repositories.map((repository) => repository.workingTree!);
  return {
    hasChanges: workingTrees.some((workingTree) => workingTree.hasChanges),
    fileCount: workingTrees.reduce((total, workingTree) => total + workingTree.fileCount, 0),
    insertions: workingTrees.reduce((total, workingTree) => total + workingTree.insertions, 0),
    deletions: workingTrees.reduce((total, workingTree) => total + workingTree.deletions, 0),
  };
}

function computeBranchState(
  group: CoordinationWorktreeGroup,
  observation: CoordinationWorktreeObservation,
): {
  readonly branch: string | null;
  readonly branchMismatch: boolean;
} {
  const recordedBranches = distinctNonNull(group.threads.map((thread) => thread.branch));
  const readyBranches: ReadonlyArray<string | null> =
    observation.state === "ready" && observation.direct?.state === "ready"
      ? [observation.direct.branch]
      : observation.state === "task_folder"
        ? observation.repositories
            .filter((repository) => repository.state === "ready")
            .map((repository) => repository.branch)
        : [];
  const actualNonNull = distinctNonNull(readyBranches);
  const hasDetachedReady = readyBranches.some((branch) => branch === null);
  const recorded = recordedBranches[0] ?? null;
  const branchMismatch =
    recordedBranches.length > 1 ||
    actualNonNull.length > 1 ||
    (recorded !== null &&
      (hasDetachedReady || actualNonNull.some((branch) => branch !== recorded)));

  let branch: string | null = recorded;
  if (observation.state === "ready" && observation.direct !== null) {
    branch = observation.direct.branch;
  } else if (observation.state === "task_folder" && readyBranches.length > 0) {
    branch = readyBranches.every((value) => value === readyBranches[0])
      ? (readyBranches[0] ?? recorded)
      : recorded;
  }

  return { branch, branchMismatch };
}

function computeAttention(input: {
  readonly observation: CoordinationWorktreeObservation;
  readonly branchMismatch: boolean;
  readonly pullRequests: ReadonlyArray<GitCoordinationPullRequest>;
}): ReadonlyArray<GitCoordinationAttentionValue> {
  const attention = new Set<GitCoordinationAttentionValue>();
  if (input.observation.state === "missing") attention.add("missing_worktree");
  if (input.observation.repositories.some((repository) => repository.state === "missing")) {
    attention.add("missing_repository");
  }
  if (input.branchMismatch) attention.add("branch_mismatch");
  if (
    (input.observation.direct?.upstream.behindCount ?? 0) > 0 ||
    input.observation.repositories.some((repository) => (repository.upstream.behindCount ?? 0) > 0)
  ) {
    attention.add("behind_upstream");
  }
  for (const pullRequest of input.pullRequests) {
    if (pullRequest.state === "closed" || pullRequest.state === "merged") continue;
    if (pullRequest.mergeability === "conflicting") attention.add("pr_conflicting");
    if (pullRequest.checksState === "failing") attention.add("pr_checks_failing");
    if (pullRequest.rebaseRequired === true) attention.add("pr_rebase_required");
  }
  return ATTENTION_ORDER.filter((reason) => attention.has(reason));
}

export function buildGitCoordinationSnapshot(input: {
  readonly sequence: number;
  readonly generatedAt: string;
  readonly groups: ReadonlyArray<CoordinationWorktreeGroup>;
  readonly observations: ReadonlyMap<string, CoordinationWorktreeObservation>;
  readonly truncated: boolean;
}): GitCoordinationSnapshot {
  const uniquePullRequests = new Set<string>();
  const worktrees = input.groups
    .map(
      (group): { readonly worktree: GitCoordinationWorktree; readonly latestUpdatedAt: string } => {
        const observation = input.observations.get(group.key) ?? {
          state: "unavailable" as const,
          direct: null,
          repositories: [],
          repositoriesTruncated: false,
        };
        const pullRequests = aggregatePullRequests(group.threads);
        for (const pullRequest of pullRequests) uniquePullRequests.add(pullRequestKey(pullRequest));
        const { branch, branchMismatch } = computeBranchState(group, observation);
        const workingTree =
          observation.state === "ready"
            ? (observation.direct?.workingTree ?? null)
            : observation.state === "task_folder" && !observation.repositoriesTruncated
              ? sumWorkingTrees(observation.repositories)
              : null;
        const upstream =
          observation.state === "ready" && observation.direct !== null
            ? observation.direct.upstream
            : UNKNOWN_UPSTREAM;
        const attention = computeAttention({ observation, branchMismatch, pullRequests });

        return {
          latestUpdatedAt: group.latestUpdatedAt,
          worktree: {
            projectId: group.projectId,
            projectTitle: group.projectTitle,
            worktreePath: group.worktreePath,
            state: observation.state,
            branch,
            branchMismatch,
            workingTree,
            upstream,
            repositories: observation.repositories,
            repositoriesTruncated: observation.repositoriesTruncated,
            threadCount: group.threads.length,
            activeThreadCount: group.activeThreadCount,
            threads: group.threads
              .slice(0, GIT_COORDINATION_MAX_THREADS_PER_WORKTREE)
              .map((thread) => ({
                id: thread.id,
                title: thread.title,
                branch: thread.branch,
                state: thread.state,
                updatedAt: thread.updatedAt,
              })),
            pullRequestCount: pullRequests.length,
            pullRequests: pullRequests.slice(0, GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE),
            attention,
          },
        };
      },
    )
    .toSorted((left, right) => {
      const leftAttention = left.worktree.attention.length > 0 ? 0 : 1;
      const rightAttention = right.worktree.attention.length > 0 ? 0 : 1;
      if (leftAttention !== rightAttention) return leftAttention - rightAttention;
      const active = right.worktree.activeThreadCount - left.worktree.activeThreadCount;
      if (active !== 0) return active;
      const updated = Date.parse(right.latestUpdatedAt) - Date.parse(left.latestUpdatedAt);
      if (updated !== 0 && !Number.isNaN(updated)) return updated;
      return left.worktree.worktreePath.localeCompare(right.worktree.worktreePath);
    })
    .map(({ worktree }) => worktree);

  return {
    sequence: input.sequence,
    generatedAt: input.generatedAt,
    summary: {
      worktreeCount: worktrees.length,
      activeThreadCount: worktrees.reduce(
        (total, worktree) => total + worktree.activeThreadCount,
        0,
      ),
      dirtyWorktreeCount: worktrees.filter((worktree) => worktree.workingTree?.hasChanges === true)
        .length,
      pullRequestCount: uniquePullRequests.size,
      attentionWorktreeCount: worktrees.filter((worktree) => worktree.attention.length > 0).length,
    },
    worktrees,
    truncated: input.truncated,
  };
}
