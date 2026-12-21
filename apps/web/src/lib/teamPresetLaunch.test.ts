import {
  ExecutionProfileId,
  ProviderInstanceId,
  TeamPresetId,
  TeamPresetMemberId,
  type TeamPreset,
} from "@t3tools/contracts";
import type { TeamPresetResolution } from "@t3tools/shared/teamPresets";
import { describe, expect, it } from "vite-plus/test";

import { readyTeamLaunchMembers } from "./teamPresetLaunch.ts";

const preset: TeamPreset = {
  id: TeamPresetId.make("delivery-team"),
  name: "Delivery Team",
  description: "",
  members: [
    {
      id: TeamPresetMemberId.make("lead"),
      name: "Lead",
      profileId: ExecutionProfileId.make("orchestrator"),
      instructions: "Coordinate the work.",
    },
  ],
};

const resolution = (status: TeamPresetResolution["status"]): TeamPresetResolution => ({
  preset,
  status,
  readyMemberCount: 1,
  unavailableMemberCount: 0,
  reasons: [],
  warnings: [],
  reasonDiagnostics: [],
  warningDiagnostics: [],
  members: [
    {
      member: preset.members[0]!,
      profile: null,
      status: "ready",
      reasons: [],
      warnings: [],
      reasonDiagnostics: [],
      warningDiagnostics: [],
      modelSelection: {
        instanceId: ProviderInstanceId.make("deepseek"),
        model: "vendor/chat",
        options: [{ id: "effort", value: "high" }],
      },
      provider: null,
      model: null,
      reasoning: null,
      runtimeMode: "approval-required",
      runtimeModeAdjusted: false,
      interactionMode: "plan",
    },
  ],
});

describe("readyTeamLaunchMembers", () => {
  it("maps a ready roster to execution-profile thread launches", () => {
    expect(
      readyTeamLaunchMembers({
        preset,
        resolution: resolution("ready"),
        prompt: "Review the authentication flow\nCheck token refresh.",
      }),
    ).toEqual([
      {
        memberId: TeamPresetMemberId.make("lead"),
        member: preset.members[0],
        profileId: ExecutionProfileId.make("orchestrator"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("deepseek"),
          model: "vendor/chat",
          options: [{ id: "effort", value: "high" }],
        },
        runtimeMode: "approval-required",
        interactionMode: "plan",
        title: "Lead: Review the authentication flow",
      },
    ]);
  });

  it("refuses partial rosters so a team never starts with missing members", () => {
    expect(
      readyTeamLaunchMembers({
        preset,
        resolution: { ...resolution("partial"), status: "partial" },
        prompt: "Review the auth flow.",
      }),
    ).toEqual([]);
  });

  it("skips teammates already started by a partial launch attempt", () => {
    const twoMembers: TeamPreset = {
      ...preset,
      members: [
        preset.members[0]!,
        {
          id: TeamPresetMemberId.make("reviewer"),
          name: "Reviewer",
          profileId: ExecutionProfileId.make("reviewer"),
          instructions: "",
        },
      ],
    };
    const twoMemberResolution: TeamPresetResolution = {
      ...resolution("ready"),
      preset: twoMembers,
      readyMemberCount: 2,
      members: [
        resolution("ready").members[0]!,
        {
          ...resolution("ready").members[0]!,
          member: twoMembers.members[1]!,
        },
      ],
    };

    expect(
      readyTeamLaunchMembers({
        preset: twoMembers,
        resolution: twoMemberResolution,
        prompt: "Ship it.",
        skipMemberIds: [TeamPresetMemberId.make("lead")],
      }).map((member) => member.memberId),
    ).toEqual(["reviewer"]);
  });
});
