import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments } from "../state/environments";
import { NexusHome } from "../nexus/NexusHome";
import { createFileRoute } from "@tanstack/react-router";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <NexusHome />;
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
