import { createFileRoute } from "@tanstack/react-router";

import { IntelligencePage } from "../components/intelligence/IntelligencePage";

export const Route = createFileRoute("/_chat/intelligence")({
  component: IntelligencePage,
});
