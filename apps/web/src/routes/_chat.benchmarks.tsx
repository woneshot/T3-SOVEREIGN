import { createFileRoute } from "@tanstack/react-router";

import { BenchmarksPage } from "../components/benchmarks/BenchmarksPage";

export const Route = createFileRoute("/_chat/benchmarks")({
  component: BenchmarksPage,
});
