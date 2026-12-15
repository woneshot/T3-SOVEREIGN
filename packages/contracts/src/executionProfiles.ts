import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const EXECUTION_PROFILES_MAX = 32;
export const EXECUTION_PROFILE_ID_MAX_LENGTH = 64;
export const EXECUTION_PROFILE_NAME_MAX_LENGTH = 80;
export const EXECUTION_PROFILE_DESCRIPTION_MAX_LENGTH = 400;
export const EXECUTION_PROFILE_INSTRUCTIONS_MAX_LENGTH = 6_000;

export const ExecutionProfileId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(EXECUTION_PROFILE_ID_MAX_LENGTH),
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/),
).pipe(Schema.brand("ExecutionProfileId"));
export type ExecutionProfileId = typeof ExecutionProfileId.Type;

export const ExecutionProfileRole = Schema.Literals([
  "general",
  "implementation",
  "research",
  "review",
  "design",
  "test",
  "orchestrator",
  "monitor",
]);
export type ExecutionProfileRole = typeof ExecutionProfileRole.Type;

export const ExecutionReasoningPreference = Schema.Literals([
  "backend-default",
  "minimum",
  "low",
  "balanced",
  "high",
  "maximum",
]);
export type ExecutionReasoningPreference = typeof ExecutionReasoningPreference.Type;

export const ExecutionProfile = Schema.Struct({
  id: ExecutionProfileId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(EXECUTION_PROFILE_NAME_MAX_LENGTH)),
  description: Schema.String.check(
    Schema.isMaxLength(EXECUTION_PROFILE_DESCRIPTION_MAX_LENGTH),
  ).pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  role: ExecutionProfileRole.pipe(Schema.withDecodingDefault(Effect.succeed("general" as const))),
  instructions: Schema.String.check(
    Schema.isMaxLength(EXECUTION_PROFILE_INSTRUCTIONS_MAX_LENGTH),
  ).pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Null lets the resolver choose an available DeepSeek model through any configured provider. */
  modelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  reasoningPreference: ExecutionReasoningPreference.pipe(
    Schema.withDecodingDefault(Effect.succeed("backend-default" as const)),
  ),
  runtimeMode: RuntimeMode.pipe(Schema.withDecodingDefault(Effect.succeed("auto" as const))),
  interactionMode: ProviderInteractionMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("default" as const)),
  ),
});
export type ExecutionProfile = typeof ExecutionProfile.Type;

export const ExecutionProfiles = Schema.Array(ExecutionProfile).check(
  Schema.isMaxLength(EXECUTION_PROFILES_MAX),
  Schema.makeFilter((profiles) =>
    new Set(profiles.map((profile) => profile.id)).size === profiles.length
      ? true
      : "Execution profile ids must be unique.",
  ),
);
export type ExecutionProfiles = typeof ExecutionProfiles.Type;

const profile = (input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly role: ExecutionProfileRole;
  readonly instructions: string;
  readonly reasoningPreference: ExecutionReasoningPreference;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
}): ExecutionProfile => ({
  id: ExecutionProfileId.make(input.id),
  name: input.name,
  description: input.description,
  role: input.role,
  instructions: input.instructions,
  modelSelection: null,
  reasoningPreference: input.reasoningPreference,
  runtimeMode: input.runtimeMode,
  interactionMode: input.interactionMode,
});

export const DEFAULT_EXECUTION_PROFILES: ReadonlyArray<ExecutionProfile> = [
  profile({
    id: "instant",
    name: "DeepSeek Instant",
    description: "Fast answers and small, well-scoped local edits.",
    role: "general",
    instructions:
      "Complete small, well-scoped tasks as quickly as possible while staying correct. Prefer direct fixes over broad refactors. Run only the checks needed to prove the change.",
    reasoningPreference: "minimum",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
  profile({
    id: "standard",
    name: "DeepSeek Standard",
    description: "Default end-to-end implementation profile.",
    role: "implementation",
    instructions:
      "Own the task end to end. Inspect the relevant code first, make focused changes, verify them, and report what changed and any remaining risk.",
    reasoningPreference: "balanced",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
  profile({
    id: "high",
    name: "DeepSeek High",
    description: "Deeper analysis for difficult engineering work.",
    role: "implementation",
    instructions:
      "Analyze the architecture, invariants, and edge cases before editing. Choose the simplest complete design, verify with focused checks, and avoid speculative scope.",
    reasoningPreference: "high",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
  profile({
    id: "maximum",
    name: "DeepSeek Maximum",
    description: "Uses the highest reasoning level the selected model advertises.",
    role: "implementation",
    instructions:
      "Take the time to reason through the problem deeply. Consider failure modes, security implications, performance, and cross-surface effects. Verify the result thoroughly before finishing.",
    reasoningPreference: "maximum",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
  profile({
    id: "orchestrator",
    name: "DeepSeek Orchestrator",
    description: "Coordinates a team of DeepSeek agents.",
    role: "orchestrator",
    instructions:
      "Coordinate the team instead of doing all implementation alone. Clarify the goal, split work into clear independent tasks, delegate through T3 orchestration tools, track dependencies, review results, and integrate only verified work.",
    reasoningPreference: "high",
    runtimeMode: "auto",
    interactionMode: "default",
  }),
  profile({
    id: "reviewer",
    name: "DeepSeek Reviewer",
    description: "Independent review without implementation changes.",
    role: "review",
    instructions:
      "Act as an independent reviewer. Do not modify files. Inspect the relevant diff and surrounding code, report concrete defects with file references, and distinguish real risks from preferences.",
    reasoningPreference: "high",
    runtimeMode: "approval-required",
    interactionMode: "plan",
  }),
  profile({
    id: "monitor",
    name: "DeepSeek Monitor",
    description: "Watches project state and reports blockers.",
    role: "monitor",
    instructions:
      "Monitor the project state and active work without starting implementation. Inspect status, logs, checks, and repository changes, then report blockers, regressions, and the next useful action.",
    reasoningPreference: "low",
    runtimeMode: "approval-required",
    interactionMode: "plan",
  }),
  profile({
    id: "research",
    name: "DeepSeek Research",
    description: "Read-only repository and documentation investigation.",
    role: "research",
    instructions:
      "Investigate the repository and external documentation without modifying files. Cite concrete files and sources, compare alternatives, and return a concise evidence-based answer.",
    reasoningPreference: "high",
    runtimeMode: "approval-required",
    interactionMode: "plan",
  }),
];
