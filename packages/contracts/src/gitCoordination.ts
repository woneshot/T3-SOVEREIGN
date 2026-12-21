import * as Schema from "effect/Schema";

import {
  GitRefName,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  PullRequestChecksState,
  PullRequestMergeability,
  PullRequestState,
} from "./pullRequest.ts";

export const GIT_COORDINATION_MAX_WORKTREES = 20;
export const GIT_COORDINATION_MAX_THREADS_PER_WORKTREE = 8;
export const GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE = 8;
export const GIT_COORDINATION_MAX_REPOSITORY_CHECKS = 40;

export const GitCoordinationWorktreeState = Schema.Literals([
  "ready",
  "task_folder",
  "missing",
  "not_repository",
  "unavailable",
]);
export type GitCoordinationWorktreeState = typeof GitCoordinationWorktreeState.Type;

export const GitCoordinationRepositoryState = Schema.Literals([
  "ready",
  "missing",
  "not_repository",
  "unavailable",
]);
export type GitCoordinationRepositoryState = typeof GitCoordinationRepositoryState.Type;

export const GitCoordinationThreadState = Schema.Literals([
  "working",
  "waiting",
  "attention",
  "idle",
]);
export type GitCoordinationThreadState = typeof GitCoordinationThreadState.Type;

export const GitCoordinationAttention = Schema.Literals([
  "missing_worktree",
  "missing_repository",
  "branch_mismatch",
  "behind_upstream",
  "pr_conflicting",
  "pr_checks_failing",
  "pr_rebase_required",
]);
export type GitCoordinationAttention = typeof GitCoordinationAttention.Type;

export const GitCoordinationWorkingTree = Schema.Struct({
  hasChanges: Schema.Boolean,
  fileCount: NonNegativeInt,
  insertions: NonNegativeInt,
  deletions: NonNegativeInt,
});
export type GitCoordinationWorkingTree = typeof GitCoordinationWorkingTree.Type;

export const GitCoordinationUpstream = Schema.Struct({
  hasUpstream: Schema.NullOr(Schema.Boolean),
  aheadCount: Schema.NullOr(NonNegativeInt),
  behindCount: Schema.NullOr(NonNegativeInt),
});
export type GitCoordinationUpstream = typeof GitCoordinationUpstream.Type;

export const GitCoordinationRepository = Schema.Struct({
  repositoryPath: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  worktreePath: TrimmedNonEmptyString,
  state: GitCoordinationRepositoryState,
  branch: Schema.NullOr(GitRefName),
  isDefaultRef: Schema.NullOr(Schema.Boolean),
  workingTree: Schema.NullOr(GitCoordinationWorkingTree),
  upstream: GitCoordinationUpstream,
});
export type GitCoordinationRepository = typeof GitCoordinationRepository.Type;

export const GitCoordinationThread = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  branch: Schema.NullOr(GitRefName),
  state: GitCoordinationThreadState,
  updatedAt: IsoDateTime,
});
export type GitCoordinationThread = typeof GitCoordinationThread.Type;

export const GitCoordinationPullRequest = Schema.Struct({
  host: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  title: Schema.NullOr(TrimmedNonEmptyString),
  url: TrimmedNonEmptyString,
  state: Schema.NullOr(PullRequestState),
  isDraft: Schema.NullOr(Schema.Boolean),
  checksState: Schema.NullOr(PullRequestChecksState),
  mergeability: Schema.NullOr(PullRequestMergeability),
  rebaseRequired: Schema.NullOr(Schema.Boolean),
  headBranch: Schema.NullOr(GitRefName),
  baseBranch: Schema.NullOr(GitRefName),
});
export type GitCoordinationPullRequest = typeof GitCoordinationPullRequest.Type;

export const GitCoordinationWorktree = Schema.Struct({
  projectId: ProjectId,
  projectTitle: Schema.String,
  worktreePath: TrimmedNonEmptyString,
  state: GitCoordinationWorktreeState,
  branch: Schema.NullOr(GitRefName),
  branchMismatch: Schema.Boolean,
  workingTree: Schema.NullOr(GitCoordinationWorkingTree),
  upstream: GitCoordinationUpstream,
  repositories: Schema.Array(GitCoordinationRepository),
  repositoriesTruncated: Schema.Boolean,
  threadCount: NonNegativeInt,
  activeThreadCount: NonNegativeInt,
  threads: Schema.Array(GitCoordinationThread),
  pullRequestCount: NonNegativeInt,
  pullRequests: Schema.Array(GitCoordinationPullRequest),
  attention: Schema.Array(GitCoordinationAttention),
});
export type GitCoordinationWorktree = typeof GitCoordinationWorktree.Type;

export const GitCoordinationSummary = Schema.Struct({
  worktreeCount: NonNegativeInt,
  activeThreadCount: NonNegativeInt,
  dirtyWorktreeCount: NonNegativeInt,
  pullRequestCount: NonNegativeInt,
  attentionWorktreeCount: NonNegativeInt,
});
export type GitCoordinationSummary = typeof GitCoordinationSummary.Type;

export const GitCoordinationSnapshot = Schema.Struct({
  sequence: NonNegativeInt,
  generatedAt: IsoDateTime,
  summary: GitCoordinationSummary,
  worktrees: Schema.Array(GitCoordinationWorktree),
  truncated: Schema.Boolean,
});
export type GitCoordinationSnapshot = typeof GitCoordinationSnapshot.Type;

export const GitCoordinationSubscribeInput = Schema.Struct({});
export type GitCoordinationSubscribeInput = typeof GitCoordinationSubscribeInput.Type;

export class GitCoordinationReadError extends Schema.TaggedError<GitCoordinationReadError>()(
  "GitCoordinationReadError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const GitCoordinationError = Schema.Union([GitCoordinationReadError]);
export type GitCoordinationError = typeof GitCoordinationError.Type;
