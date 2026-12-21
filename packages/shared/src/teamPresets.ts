import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  ComposerContextId,
  TEAM_PRESET_MEMBERS_MAX,
  type ExecutionProfile,
  type ModelSelection,
  type OrchestrationMessageContext,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
  type TeamPreset,
  type TeamPresetMember,
  type UnknownContextRecord,
} from "@t3tools/contracts";

import {
  executionProfileDiagnosticMessage,
  isNativeSlashCommandPrompt,
  resolveExecutionProfile,
  type ExecutionProfileDiagnostic,
  type ExecutionProfileReasoningResolution,
} from "./executionProfiles.ts";
import { truncate } from "./String.ts";

export const TEAM_MEMBER_CONTEXT_KIND = "team-member";
const TEAM_LAUNCH_CONTEXT_KIND = "team-launch";

export interface TeamPresetMemberResolution {
  readonly member: TeamPresetMember;
  readonly profile: ExecutionProfile | null;
  readonly status: "ready" | "unavailable";
  readonly reasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly reasonDiagnostics: ReadonlyArray<ExecutionProfileDiagnostic>;
  readonly warningDiagnostics: ReadonlyArray<ExecutionProfileDiagnostic>;
  readonly modelSelection: ModelSelection | null;
  readonly provider: ServerProvider | null;
  readonly model: ServerProviderModel | null;
  readonly reasoning: ExecutionProfileReasoningResolution | null;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeAdjusted: boolean;
  readonly interactionMode: ProviderInteractionMode;
}

export interface TeamPresetDiagnostic {
  readonly memberName: string;
  readonly diagnostic: ExecutionProfileDiagnostic;
}

export interface TeamPresetResolution {
  readonly preset: TeamPreset;
  readonly status: "ready" | "partial" | "unavailable";
  readonly members: ReadonlyArray<TeamPresetMemberResolution>;
  readonly readyMemberCount: number;
  readonly unavailableMemberCount: number;
  readonly reasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly reasonDiagnostics: ReadonlyArray<TeamPresetDiagnostic>;
  readonly warningDiagnostics: ReadonlyArray<TeamPresetDiagnostic>;
}

export interface ResolveTeamPresetInput {
  readonly preset: TeamPreset;
  readonly profiles: ReadonlyArray<ExecutionProfile>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: Parameters<typeof resolveExecutionProfile>[0]["projectId"];
  readonly cwd?: string | null | undefined;
}

function resolveMember(
  input: ResolveTeamPresetInput,
  member: TeamPresetMember,
): TeamPresetMemberResolution {
  const profile = input.profiles.find((candidate) => candidate.id === member.profileId) ?? null;
  if (profile === null) {
    return {
      member,
      profile: null,
      status: "unavailable",
      reasons: [
        executionProfileDiagnosticMessage({
          code: "execution_profile_missing",
          profileId: member.profileId,
        }),
      ],
      warnings: [],
      reasonDiagnostics: [{ code: "execution_profile_missing", profileId: member.profileId }],
      warningDiagnostics: [],
      modelSelection: null,
      provider: null,
      model: null,
      reasoning: null,
      runtimeMode: "auto",
      runtimeModeAdjusted: false,
      interactionMode: "default",
    };
  }
  const resolution = resolveExecutionProfile({
    profile,
    providers: input.providers,
    settings: input.settings,
    projectId: input.projectId,
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
  });
  return {
    member,
    profile,
    status: resolution.status,
    reasons: resolution.reasons,
    warnings: resolution.warnings,
    reasonDiagnostics: resolution.reasonDiagnostics,
    warningDiagnostics: resolution.warningDiagnostics,
    modelSelection: resolution.modelSelection,
    provider: resolution.provider,
    model: resolution.model,
    reasoning: resolution.reasoning,
    runtimeMode: resolution.runtimeMode,
    runtimeModeAdjusted: resolution.runtimeModeAdjusted,
    interactionMode: resolution.interactionMode,
  };
}

function appendUnique(target: Array<string>, seen: Set<string>, value: string) {
  if (seen.has(value)) return;
  seen.add(value);
  target.push(value);
}

export function resolveTeamPreset(input: ResolveTeamPresetInput): TeamPresetResolution {
  const members = input.preset.members.map((member) => resolveMember(input, member));
  const readyMemberCount = members.filter((member) => member.status === "ready").length;
  const unavailableMemberCount = members.length - readyMemberCount;
  const reasons: Array<string> = [];
  const warnings: Array<string> = [];
  const reasonDiagnostics: Array<TeamPresetDiagnostic> = [];
  const warningDiagnostics: Array<TeamPresetDiagnostic> = [];
  const seenReasons = new Set<string>();
  const seenWarnings = new Set<string>();
  for (const member of members) {
    for (const [index, reason] of member.reasons.entries()) {
      const prefixed = `${member.member.name}: ${reason}`;
      if (seenReasons.has(prefixed)) continue;
      appendUnique(reasons, seenReasons, prefixed);
      const diagnostic = member.reasonDiagnostics[index];
      if (diagnostic !== undefined) {
        reasonDiagnostics.push({ memberName: member.member.name, diagnostic });
      }
    }
    for (const [index, warning] of member.warnings.entries()) {
      const prefixed = `${member.member.name}: ${warning}`;
      if (seenWarnings.has(prefixed)) continue;
      appendUnique(warnings, seenWarnings, prefixed);
      const diagnostic = member.warningDiagnostics[index];
      if (diagnostic !== undefined) {
        warningDiagnostics.push({ memberName: member.member.name, diagnostic });
      }
    }
  }
  return {
    preset: input.preset,
    status:
      members.length > 0 && readyMemberCount === members.length
        ? "ready"
        : readyMemberCount === 0
          ? "unavailable"
          : "partial",
    members,
    readyMemberCount,
    unavailableMemberCount,
    reasons,
    warnings,
    reasonDiagnostics,
    warningDiagnostics,
  };
}

export function resolveTeamPresets(input: {
  readonly presets: ReadonlyArray<TeamPreset>;
  readonly profiles: ReadonlyArray<ExecutionProfile>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: Parameters<typeof resolveExecutionProfile>[0]["projectId"];
  readonly cwd?: string | null | undefined;
}): ReadonlyArray<TeamPresetResolution> {
  return input.presets.map((preset) =>
    resolveTeamPreset({
      preset,
      profiles: input.profiles,
      providers: input.providers,
      settings: input.settings,
      projectId: input.projectId,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    }),
  );
}

export interface TeamMemberContextPayload {
  readonly presetId: string;
  readonly presetName: string;
  readonly memberId: string;
  readonly memberName: string;
  readonly instructions: string;
}

export interface TeamLaunchContextPayload {
  readonly presetId: string;
  readonly memberIds: ReadonlyArray<string>;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function formatTeamMemberBlock(input: {
  readonly presetName: string;
  readonly memberName: string;
  readonly instructions: string;
}): string {
  const instructions = input.instructions.trim();
  const attributes = `preset="${escapeAttribute(input.presetName.trim())}" member="${escapeAttribute(input.memberName.trim())}"`;
  return instructions.length === 0
    ? `<team_member ${attributes} />`
    : `<team_member ${attributes}>\n${instructions}\n</team_member>`;
}

export function applyTeamMemberToPrompt(
  prompt: string,
  input: {
    readonly preset: Pick<TeamPreset, "name">;
    readonly member: Pick<TeamPresetMember, "name" | "instructions">;
  },
): string {
  if (isNativeSlashCommandPrompt(prompt)) return prompt;
  return `${formatTeamMemberBlock({
    presetName: input.preset.name,
    memberName: input.member.name,
    instructions: input.member.instructions,
  })}\n\n${prompt}`;
}

export function teamMemberThreadTitle(input: {
  readonly presetName: string;
  readonly memberName: string;
  readonly prompt: string;
}): string {
  const firstLine =
    input.prompt
      .trim()
      .split(/[\r\n\u2028\u2029]/u, 1)[0]
      ?.trim() ?? "";
  const detail = firstLine.length > 0 ? firstLine : input.presetName;
  const title = `${input.memberName.trim()}: ${detail}`;
  return title.length <= 80 ? title : truncate(title, 77);
}

export function mergeTeamMemberContext(
  context: OrchestrationMessageContext | undefined,
  input: {
    readonly preset: Pick<TeamPreset, "id" | "name">;
    readonly member: Pick<TeamPresetMember, "id" | "name" | "instructions">;
  },
): OrchestrationMessageContext {
  const record: UnknownContextRecord = {
    version: 1,
    contextId: ComposerContextId.make(TEAM_MEMBER_CONTEXT_KIND),
    label: `${input.preset.name} / ${input.member.name}`,
    kind: TEAM_MEMBER_CONTEXT_KIND,
    payload: {
      presetId: input.preset.id,
      presetName: input.preset.name,
      memberId: input.member.id,
      memberName: input.member.name,
      instructions: input.member.instructions,
    } satisfies TeamMemberContextPayload,
  };
  const retained = (context?.records ?? []).filter(
    (candidate) => candidate.kind !== TEAM_MEMBER_CONTEXT_KIND,
  );
  const records = [...retained.slice(-(COMPOSER_CONTEXT_MAX_RECORDS - 1)), record];
  return {
    version: 1,
    ...(context?.guest === undefined ? {} : { guest: context.guest }),
    records,
  };
}

export function createTeamLaunchContext(input: {
  readonly preset: Pick<TeamPreset, "id" | "name"> & {
    readonly members: ReadonlyArray<Pick<TeamPresetMember, "id">>;
  };
}): OrchestrationMessageContext {
  const record: UnknownContextRecord = {
    version: 1,
    contextId: ComposerContextId.make(TEAM_LAUNCH_CONTEXT_KIND),
    label: input.preset.name,
    kind: TEAM_LAUNCH_CONTEXT_KIND,
    payload: {
      presetId: input.preset.id,
      memberIds: input.preset.members.map((member) => member.id),
    } satisfies TeamLaunchContextPayload,
  };
  return {
    version: 1,
    records: [record],
  };
}

export function readTeamLaunchContext(
  context: OrchestrationMessageContext | undefined,
): TeamLaunchContextPayload | null {
  const record = context?.records.find((candidate) => candidate.kind === TEAM_LAUNCH_CONTEXT_KIND);
  if (
    record === undefined ||
    !("payload" in record) ||
    typeof record.payload !== "object" ||
    record.payload === null
  ) {
    return null;
  }
  const payload = record.payload as Readonly<Record<string, unknown>>;
  if (
    typeof payload.presetId !== "string" ||
    !Array.isArray(payload.memberIds) ||
    payload.memberIds.length === 0 ||
    payload.memberIds.length > TEAM_PRESET_MEMBERS_MAX ||
    !payload.memberIds.every(
      (memberId): memberId is string => typeof memberId === "string" && memberId.trim().length > 0,
    )
  ) {
    return null;
  }
  return {
    presetId: payload.presetId,
    memberIds: payload.memberIds,
  };
}
