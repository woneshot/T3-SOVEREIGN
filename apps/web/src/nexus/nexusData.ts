import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

export type NexusAgentState = "working" | "attention" | "error" | "ready" | "offline";

export function resolveNexusThreadStatus(thread: EnvironmentThreadShell): ThreadListStatus {
  return resolveThreadListStatus(thread);
}

export function nexusAgentStateForStatus(status: ThreadListStatus): NexusAgentState {
  switch (status) {
    case "working":
    case "preparing":
      return "working";
    case "approval":
    case "input":
    case "request":
      return "attention";
    case "failed":
    case "limited":
      return "error";
    case "connecting":
    case "reconnecting":
    case "offline":
      return "offline";
    case "waiting":
    case "ready":
      return "ready";
  }
}

export function sortNexusThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  return threads
    .filter((thread) => thread.archivedAt === null && thread.deletedAt === null)
    .toSorted(
      (left, right) =>
        getThreadSortTimestamp(right, "updated_at") - getThreadSortTimestamp(left, "updated_at") ||
        left.id.localeCompare(right.id),
    );
}
