import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { ChartNoAxesColumnIcon } from "lucide-react";

import { cn } from "~/lib/utils";

export function SidebarTelemetryLink() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const active = pathname === "/telemetry" || pathname.startsWith("/telemetry/");

  return (
    <Link
      to="/telemetry"
      data-sidebar-row="telemetry"
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground"
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <ChartNoAxesColumnIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate font-medium">
        <T>Telemetry</T>
      </span>
    </Link>
  );
}
