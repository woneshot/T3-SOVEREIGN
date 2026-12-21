import { createFileRoute } from "@tanstack/react-router";

import { ExecutionPage } from "../components/execution/ExecutionPage";

export const Route = createFileRoute("/_chat/execution")({
  component: ExecutionPage,
});
