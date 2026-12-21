import {
  DEFAULT_SERVER_SETTINGS,
  ExecutionProfileId,
  ProviderDriverKind,
  ProviderInstanceId,
  TeamPresetId,
  TeamPresetMemberId,
  type ExecutionProfile,
  type ServerProvider,
  type TeamPreset,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyTeamMemberToPrompt,
  createTeamLaunchContext,
  mergeTeamMemberContext,
  readTeamLaunchContext,
  resolveTeamPreset,
  teamMemberThreadTitle,
} from "./teamPresets.ts";

const instanceId = ProviderInstanceId.make("deepseek-acp");
const driver = ProviderDriverKind.make("acpRegistry");

const provider = (overrides: Partial<ServerProvider> = {}): ServerProvider => ({
  instanceId,
  driver,
  displayName: "DeepSeek Harness",
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [
    {
      slug: "vendor/chat",
      name: "DeepSeek V4.1 Flash",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Reasoning",
            type: "select",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    },
  ],
  slashCommands: [],
  skills: [],
  ...overrides,
});

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: {
    [instanceId]: { driver, enabled: true, config: {} },
  },
};

const profile = (id: string, overrides: Partial<ExecutionProfile> = {}): ExecutionProfile => ({
  id: ExecutionProfileId.make(id),
  name: id,
  description: "",
  role: "general",
  instructions: "",
  modelSelection: null,
  reasoningPreference: "balanced",
  runtimeMode: "auto",
  interactionMode: "default",
  ...overrides,
});

const teamPreset = (members: TeamPreset["members"]): TeamPreset => ({
  id: TeamPresetId.make("test-team"),
  name: 'Test "Team"',
  description: "",
  members,
});

const member = (
  id: string,
  name: string,
  profileId: string,
  instructions = "",
): TeamPreset["members"][number] => ({
  id: TeamPresetMemberId.make(id),
  name,
  profileId: ExecutionProfileId.make(profileId),
  instructions,
});

describe("team preset resolution", () => {
  it("resolves each member through the shared execution-profile rules", () => {
    const preset = teamPreset([
      member("lead", "Lead", "orchestrator", "Coordinate the work."),
      member("implementer", "Implementer", "standard", "Implement the task."),
      member("reviewer", "Reviewer", "reviewer", "Review the result."),
    ]);
    const resolution = resolveTeamPreset({
      preset,
      profiles: [
        profile("orchestrator", { reasoningPreference: "high" }),
        profile("standard", { reasoningPreference: "balanced" }),
        profile("reviewer", { reasoningPreference: "high", interactionMode: "plan" }),
      ],
      providers: [provider()],
      settings,
      projectId: null,
    });

    expect(resolution.status).toBe("ready");
    expect(resolution.readyMemberCount).toBe(3);
    expect(resolution.unavailableMemberCount).toBe(0);
    expect(resolution.members.map((entry) => entry.status)).toEqual(["ready", "ready", "ready"]);
    expect(resolution.members[0]?.modelSelection?.options).toEqual([
      { id: "effort", value: "high" },
    ]);
    expect(resolution.members[1]?.modelSelection?.options).toEqual([
      { id: "effort", value: "medium" },
    ]);
    expect(resolution.members[2]?.interactionMode).toBe("plan");
  });

  it("reports partial teams with member-prefixed reasons", () => {
    const preset = teamPreset([
      member("ready", "Ready teammate", "standard"),
      member("broken", "Broken teammate", "retired"),
      member("pinned", "Pinned teammate", "pinned"),
    ]);
    const resolution = resolveTeamPreset({
      preset,
      profiles: [
        profile("standard"),
        profile("pinned", {
          modelSelection: { instanceId, model: "vendor/retired" },
        }),
      ],
      providers: [provider()],
      settings,
      projectId: null,
    });

    expect(resolution.status).toBe("partial");
    expect(resolution.readyMemberCount).toBe(1);
    expect(resolution.unavailableMemberCount).toBe(2);
    expect(resolution.reasons).toEqual([
      "Broken teammate: Execution profile retired was not found in this environment.",
      "Pinned teammate: Model vendor/retired is not advertised by provider deepseek-acp.",
    ]);
    expect(resolution.reasonDiagnostics).toEqual([
      {
        memberName: "Broken teammate",
        diagnostic: { code: "execution_profile_missing", profileId: "retired" },
      },
      {
        memberName: "Pinned teammate",
        diagnostic: {
          code: "model_not_advertised",
          instanceId: "deepseek-acp",
          model: "vendor/retired",
        },
      },
    ]);
  });

  it("is unavailable when no member can resolve", () => {
    const resolution = resolveTeamPreset({
      preset: teamPreset([member("one", "One", "missing")]),
      profiles: [],
      providers: [],
      settings: { ...DEFAULT_SERVER_SETTINGS, providerInstances: {} },
      projectId: null,
    });

    expect(resolution.status).toBe("unavailable");
    expect(resolution.readyMemberCount).toBe(0);
    expect(resolution.unavailableMemberCount).toBe(1);
  });
});

describe("team launch context", () => {
  it("round-trips the original roster for idempotent retries", () => {
    const context = createTeamLaunchContext({
      preset: teamPreset([
        member("lead", "Lead", "orchestrator"),
        member("reviewer", "Reviewer", "reviewer"),
      ]),
    });
    expect(context.records).toHaveLength(1);
    expect(readTeamLaunchContext(context)).toEqual({
      presetId: "test-team",
      memberIds: ["lead", "reviewer"],
    });
  });

  it("ignores missing or malformed launch metadata", () => {
    expect(readTeamLaunchContext(undefined)).toBeNull();
    expect(
      readTeamLaunchContext({
        version: 1,
        records: [
          {
            version: 1,
            contextId: "team-launch" as never,
            label: "Broken",
            kind: "team-launch",
            payload: { presetId: "test-team", memberIds: [] },
          },
        ],
      }),
    ).toBeNull();
    expect(
      readTeamLaunchContext({
        version: 1,
        records: [
          {
            version: 1,
            contextId: "team-launch" as never,
            label: "Broken",
            kind: "team-launch",
            payload: { presetId: "test-team", memberIds: ["lead", 42] },
          },
        ],
      }),
    ).toBeNull();
  });
});

describe("team member prompt and context", () => {
  it("adds a team member block for normal prompts but skips native slash commands", () => {
    const input = {
      preset: { name: 'Core "Team"' },
      member: {
        name: "Reviewer",
        instructions: "Check <security> & regressions.",
      },
    };
    expect(applyTeamMemberToPrompt("Review the change.", input)).toBe(
      '<team_member preset="Core &quot;Team&quot;" member="Reviewer">\nCheck <security> & regressions.\n</team_member>\n\nReview the change.',
    );
    expect(applyTeamMemberToPrompt("/compact", input)).toBe("/compact");
    expect(applyTeamMemberToPrompt("/tmp/file.ts", input)).toContain("<team_member ");
  });

  it("titles team threads with the member and first prompt line", () => {
    expect(
      teamMemberThreadTitle({
        presetName: "Review Board",
        memberName: "Reviewer",
        prompt: "Review the auth flow\nPay attention to refresh tokens.",
      }),
    ).toBe("Reviewer: Review the auth flow");
    expect(
      teamMemberThreadTitle({
        presetName: "Review Board",
        memberName: "Reviewer",
        prompt: "",
      }),
    ).toBe("Reviewer: Review Board");
  });

  it("replaces the previous team member record and keeps other context", () => {
    const preset = { id: TeamPresetId.make("test-team"), name: "Test Team" };
    const first = mergeTeamMemberContext(
      {
        version: 1,
        records: [
          {
            version: 1,
            contextId: "file" as never,
            label: "README.md",
            kind: "file",
            path: "README.md",
          } as never,
        ],
      },
      {
        preset,
        member: {
          id: TeamPresetMemberId.make("reviewer"),
          name: "Reviewer",
          instructions: "Old instruction.",
        },
      },
    );
    const second = mergeTeamMemberContext(first, {
      preset,
      member: {
        id: TeamPresetMemberId.make("reviewer"),
        name: "Reviewer",
        instructions: "New instruction.",
      },
    });

    expect(second.records.map((record) => record.kind)).toEqual(["file", "team-member"]);
    expect(second.records.at(-1)).toMatchObject({
      kind: "team-member",
      payload: {
        presetId: "test-team",
        presetName: "Test Team",
        memberId: "reviewer",
        memberName: "Reviewer",
        instructions: "New instruction.",
      },
    });
  });
});
