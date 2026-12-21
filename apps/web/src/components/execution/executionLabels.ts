import type {
  ExecutionGraphNodeKind,
  ExecutionOverviewStatus,
  ExecutionRunStatusCounts,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export const EXECUTION_STATUS_LABELS: Record<ExecutionOverviewStatus, string | Msg> = {
  idle: msg("Idle"),
  queued: msg("Queued"),
  preparing: msg("Preparing"),
  starting: msg("Starting"),
  running: msg("Running"),
  waiting: msg("Waiting"),
  completed: msg("Completed"),
  interrupted: msg("Interrupted"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
  rolled_back: msg("Rolled back"),
};

export const EXECUTION_NODE_KIND_LABELS: Record<ExecutionGraphNodeKind, string | Msg> = {
  session: msg("Session"),
  side_chat: msg("Side chat"),
  subagent: msg("Subagent"),
  workflow: msg("Workflow"),
  workflow_agent: msg("Workflow agent"),
  workflow_run: msg("Workflow run"),
  workflow_step: msg("Workflow step"),
};

export const EXECUTION_STATUS_TONES: Record<
  ExecutionOverviewStatus,
  { readonly dot: string; readonly text: string; readonly bar: string }
> = {
  idle: {
    dot: "bg-muted-foreground/35",
    text: "text-muted-foreground",
    bar: "bg-muted-foreground/35",
  },
  queued: { dot: "bg-primary/55", text: "text-primary", bar: "bg-primary/55" },
  preparing: { dot: "bg-primary/65", text: "text-primary", bar: "bg-primary/65" },
  starting: { dot: "bg-primary/75", text: "text-primary", bar: "bg-primary/75" },
  running: { dot: "bg-primary", text: "text-primary", bar: "bg-primary" },
  waiting: { dot: "bg-warning", text: "text-warning", bar: "bg-warning" },
  completed: { dot: "bg-success", text: "text-success", bar: "bg-success" },
  interrupted: {
    dot: "bg-muted-foreground/45",
    text: "text-muted-foreground",
    bar: "bg-muted-foreground/45",
  },
  failed: { dot: "bg-destructive", text: "text-destructive", bar: "bg-destructive" },
  cancelled: {
    dot: "bg-muted-foreground/35",
    text: "text-muted-foreground",
    bar: "bg-muted-foreground/35",
  },
  rolled_back: {
    dot: "bg-muted-foreground/30",
    text: "text-muted-foreground",
    bar: "bg-muted-foreground/30",
  },
};

export const EXECUTION_RUN_STATUS_SEGMENTS: ReadonlyArray<{
  readonly key: keyof ExecutionRunStatusCounts;
  readonly status: ExecutionOverviewStatus;
}> = [
  { key: "running", status: "running" },
  { key: "waiting", status: "waiting" },
  { key: "queued", status: "queued" },
  { key: "preparing", status: "preparing" },
  { key: "starting", status: "starting" },
  { key: "completed", status: "completed" },
  { key: "failed", status: "failed" },
  { key: "interrupted", status: "interrupted" },
  { key: "cancelled", status: "cancelled" },
  { key: "rolledBack", status: "rolled_back" },
];
