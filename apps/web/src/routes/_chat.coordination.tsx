import { createFileRoute } from "@tanstack/react-router";

import { CoordinationPage } from "../components/coordination/CoordinationPage";

export const Route = createFileRoute("/_chat/coordination")({
  component: CoordinationPage,
});
