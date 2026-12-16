import type {
  ExecutionProfileId,
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
  TeamPreset,
  TeamPresetMember,
  TeamPresetMemberId,
} from "@t3tools/contracts";
import { teamMemberThreadTitle, type TeamPresetResolution } from "@t3tools/shared/teamPresets";

export interface TeamLaunchMember {
  readonly memberId: TeamPresetMemberId;
  readonly member: TeamPresetMember;
  readonly profileId: ExecutionProfileId;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly title: string;
}

export function readyTeamLaunchMembers(input: {
  readonly preset: TeamPreset;
  readonly resolution: TeamPresetResolution;
  readonly prompt: string;
  readonly skipMemberIds?: ReadonlyArray<TeamPresetMemberId>;
}): ReadonlyArray<TeamLaunchMember> {
  if (input.resolution.status !== "ready") return [];
  const skipped = new Set(input.skipMemberIds ?? []);
  return input.resolution.members.flatMap((member) =>
    member.status === "ready" && member.modelSelection !== null && !skipped.has(member.member.id)
      ? [
          {
            memberId: member.member.id,
            member: member.member,
            profileId: member.member.profileId,
            modelSelection: member.modelSelection,
            runtimeMode: member.runtimeMode,
            interactionMode: member.interactionMode,
            title: teamMemberThreadTitle({
              presetName: input.preset.name,
              memberName: member.member.name,
              prompt: input.prompt,
            }),
          },
        ]
      : [],
  );
}
