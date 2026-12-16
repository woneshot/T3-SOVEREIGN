import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ExecutionProfileId } from "./executionProfiles.ts";

export const TEAM_PRESETS_MAX = 16;
export const TEAM_PRESET_MEMBERS_MAX = 6;
export const TEAM_PRESET_NAME_MAX_LENGTH = 80;
export const TEAM_PRESET_DESCRIPTION_MAX_LENGTH = 400;
export const TEAM_PRESET_MEMBER_NAME_MAX_LENGTH = 80;
export const TEAM_PRESET_MEMBER_INSTRUCTIONS_MAX_LENGTH = 2_000;

const TEAM_PRESET_ID_MAX_LENGTH = 64;
const TEAM_PRESET_MEMBER_ID_MAX_LENGTH = 64;

export const TeamPresetId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(TEAM_PRESET_ID_MAX_LENGTH),
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/),
).pipe(Schema.brand("TeamPresetId"));
export type TeamPresetId = typeof TeamPresetId.Type;

export const TeamPresetMemberId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(TEAM_PRESET_MEMBER_ID_MAX_LENGTH),
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/),
).pipe(Schema.brand("TeamPresetMemberId"));
export type TeamPresetMemberId = typeof TeamPresetMemberId.Type;

export const TeamPresetMember = Schema.Struct({
  id: TeamPresetMemberId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(TEAM_PRESET_MEMBER_NAME_MAX_LENGTH)),
  profileId: ExecutionProfileId,
  instructions: Schema.String.check(
    Schema.isMaxLength(TEAM_PRESET_MEMBER_INSTRUCTIONS_MAX_LENGTH),
  ).pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type TeamPresetMember = typeof TeamPresetMember.Type;

export const TeamPreset = Schema.Struct({
  id: TeamPresetId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(TEAM_PRESET_NAME_MAX_LENGTH)),
  description: Schema.String.check(Schema.isMaxLength(TEAM_PRESET_DESCRIPTION_MAX_LENGTH)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  members: Schema.Array(TeamPresetMember).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(TEAM_PRESET_MEMBERS_MAX),
    Schema.makeFilter((members) =>
      new Set(members.map((member) => member.id)).size === members.length
        ? true
        : "Team preset member ids must be unique.",
    ),
  ),
});
export type TeamPreset = typeof TeamPreset.Type;

export const TeamPresets = Schema.Array(TeamPreset).check(
  Schema.isMaxLength(TEAM_PRESETS_MAX),
  Schema.makeFilter((presets) =>
    new Set(presets.map((preset) => preset.id)).size === presets.length
      ? true
      : "Team preset ids must be unique.",
  ),
);
export type TeamPresets = typeof TeamPresets.Type;

const member = (input: {
  readonly id: string;
  readonly name: string;
  readonly profileId: string;
  readonly instructions: string;
}): TeamPresetMember => ({
  id: TeamPresetMemberId.make(input.id),
  name: input.name,
  profileId: ExecutionProfileId.make(input.profileId),
  instructions: input.instructions,
});

export const DEFAULT_TEAM_PRESETS: ReadonlyArray<TeamPreset> = [
  {
    id: TeamPresetId.make("core-team"),
    name: "DeepSeek Core Team",
    description: "Coordinates a team lead, implementer, and independent reviewer.",
    members: [
      member({
        id: "lead",
        name: "Team lead",
        profileId: "orchestrator",
        instructions:
          "Break the task into concrete workstreams, coordinate the team's outputs, and integrate only verified changes.",
      }),
      member({
        id: "implementer",
        name: "Implementer",
        profileId: "standard",
        instructions:
          "Own implementation of the task. Inspect the code, make focused changes, and run the checks that prove them.",
      }),
      member({
        id: "reviewer",
        name: "Reviewer",
        profileId: "reviewer",
        instructions:
          "Inspect the work independently for defects, regressions, and missing verification. Report concrete findings.",
      }),
    ],
  },
  {
    id: TeamPresetId.make("review-board"),
    name: "DeepSeek Review Board",
    description: "Runs independent research, review, and monitoring in parallel.",
    members: [
      member({
        id: "researcher",
        name: "Researcher",
        profileId: "research",
        instructions:
          "Gather the evidence needed to understand the problem and cite concrete files or sources.",
      }),
      member({
        id: "reviewer",
        name: "Reviewer",
        profileId: "reviewer",
        instructions:
          "Assess the proposed change or decision for correctness, risk, and missing coverage.",
      }),
      member({
        id: "monitor",
        name: "Monitor",
        profileId: "monitor",
        instructions:
          "Watch project state, checks, and logs for blockers or regressions, then report the next useful action.",
      }),
    ],
  },
];
