import type {
  ExecutionProfileRole,
  ExecutionReasoningPreference,
  ProviderInteractionMode,
} from "@t3tools/contracts";
import { msg, type Msg } from "gt-react";

export const EXECUTION_PROFILE_ROLE_OPTIONS: ReadonlyArray<ExecutionProfileRole> = [
  "general",
  "implementation",
  "research",
  "review",
  "design",
  "test",
  "orchestrator",
  "monitor",
];

export const EXECUTION_PROFILE_ROLE_LABELS: Record<ExecutionProfileRole, string | Msg> = {
  general: msg("General"),
  implementation: msg("Implementation"),
  research: msg("Research"),
  review: msg("Review"),
  design: msg("Design"),
  test: msg("Test"),
  orchestrator: msg("Orchestrator"),
  monitor: msg("Monitor"),
};

export const EXECUTION_PROFILE_REASONING_OPTIONS: ReadonlyArray<ExecutionReasoningPreference> = [
  "backend-default",
  "minimum",
  "low",
  "balanced",
  "high",
  "maximum",
];

export const EXECUTION_PROFILE_REASONING_LABELS: Record<
  ExecutionReasoningPreference,
  string | Msg
> = {
  "backend-default": msg("Backend default"),
  minimum: msg("Minimum"),
  low: msg("Low"),
  balanced: msg("Balanced"),
  high: msg("High"),
  maximum: msg("Maximum"),
};

export const EXECUTION_PROFILE_INTERACTION_OPTIONS: ReadonlyArray<ProviderInteractionMode> = [
  "default",
  "plan",
];

export const EXECUTION_PROFILE_INTERACTION_LABELS: Record<ProviderInteractionMode, string | Msg> = {
  default: msg("Default"),
  plan: msg("Plan mode"),
};
