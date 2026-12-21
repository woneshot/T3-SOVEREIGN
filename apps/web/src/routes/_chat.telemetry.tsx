import { createFileRoute } from "@tanstack/react-router";

import { TelemetryPage } from "../components/execution/TelemetryPage";

export const Route = createFileRoute("/_chat/telemetry")({
  component: TelemetryPage,
});
