import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { PanelsTopLeftIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { nexusAgentStateForStatus, resolveNexusThreadStatus } from "~/nexus/nexusData";
import { useVisibleThreadShells } from "~/state/entities";

export function SidebarAgentsLink() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const threads = useVisibleThreadShells();
  const activeCount = threads.filter((thread) => {
    if (
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.lineage.relationshipToParent === "subagent" ||
      thread.lineage.sideChat === true ||
      thread.workflowRun !== null
    ) {
      return false;
    }
    const state = nexusAgentStateForStatus(resolveNexusThreadStatus(thread));
    return state === "working" || state === "attention";
  }).length;
  const active = pathname === "/agents" || pathname.startsWith("/agents/");

  return (
    <Link
      to="/agents"
      data-sidebar-row="agents"
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <PanelsTopLeftIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate font-medium">
        <T>Agents</T>
      </span>
      {activeCount > 0 ? (
        <span className="shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary tabular-nums">
          {activeCount}
        </span>
      ) : null}
    </Link>
  );
}
