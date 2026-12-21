import type {
  GitCoordinationAttention,
  GitCoordinationRepositoryState,
  GitCoordinationThreadState,
  GitCoordinationWorktreeState,
  PullRequestChecksState,
  PullRequestMergeability,
  PullRequestState,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export const COORDINATION_THREAD_STATE_LABELS: Record<GitCoordinationThreadState, string | Msg> = {
  working: msg("Working"),
  waiting: msg("Waiting"),
  attention: msg("Needs attention"),
  idle: msg("Idle"),
};

export const COORDINATION_THREAD_STATE_TONES: Record<
  GitCoordinationThreadState,
  { readonly dot: string; readonly text: string }
> = {
  working: { dot: "bg-primary", text: "text-primary" },
  waiting: { dot: "bg-warning", text: "text-warning" },
  attention: { dot: "bg-warning", text: "text-warning" },
  idle: { dot: "bg-muted-foreground/40", text: "text-muted-foreground" },
};

export const COORDINATION_ATTENTION_LABELS: Record<GitCoordinationAttention, string | Msg> = {
  missing_worktree: msg("Worktree missing"),
  missing_repository: msg("Repository checkout missing"),
  branch_mismatch: msg("Branch mismatch"),
  behind_upstream: msg("Behind upstream"),
  pr_conflicting: msg("PR conflict"),
  pr_checks_failing: msg("PR checks failing"),
  pr_rebase_required: msg("PR needs rebase"),
};

export const COORDINATION_ATTENTION_BADGE: Record<GitCoordinationAttention, "warning" | "error"> = {
  missing_worktree: "error",
  missing_repository: "error",
  branch_mismatch: "warning",
  behind_upstream: "warning",
  pr_conflicting: "error",
  pr_checks_failing: "error",
  pr_rebase_required: "warning",
};

export const COORDINATION_WORKTREE_STATE_LABELS: Record<
  GitCoordinationWorktreeState,
  string | Msg
> = {
  ready: msg("Ready"),
  task_folder: msg("Task folder"),
  missing: msg("Worktree missing"),
  not_repository: msg("Not a repository"),
  unavailable: msg("Status unavailable"),
};

export const COORDINATION_REPOSITORY_STATE_LABELS: Record<
  GitCoordinationRepositoryState,
  string | Msg
> = {
  ready: msg("Ready"),
  missing: msg("Repository checkout missing"),
  not_repository: msg("Not a repository"),
  unavailable: msg("Status unavailable"),
};

export const COORDINATION_PULL_REQUEST_STATE_LABELS: Record<PullRequestState, string | Msg> = {
  open: msg("Open"),
  closed: msg("Closed"),
  merged: msg("Merged"),
};

export const COORDINATION_CHECKS_STATE_LABELS: Record<PullRequestChecksState, string | Msg> = {
  passing: msg("Checks passing"),
  failing: msg("Checks failing"),
  pending: msg("Checks pending"),
};

export const COORDINATION_CHECKS_STATE_BADGE: Record<
  PullRequestChecksState,
  "success" | "error" | "warning"
> = {
  passing: "success",
  failing: "error",
  pending: "warning",
};

export const COORDINATION_MERGEABILITY_LABELS: Record<PullRequestMergeability, string | Msg> = {
  mergeable: msg("Mergeable"),
  conflicting: msg("Conflicting"),
  unknown: msg("Merge status unknown"),
};
