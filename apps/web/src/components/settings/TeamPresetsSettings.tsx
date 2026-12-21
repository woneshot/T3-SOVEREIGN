import {
  DEFAULT_TEAM_PRESETS,
  TEAM_PRESET_DESCRIPTION_MAX_LENGTH,
  TEAM_PRESET_MEMBER_INSTRUCTIONS_MAX_LENGTH,
  TEAM_PRESET_MEMBER_NAME_MAX_LENGTH,
  TEAM_PRESET_MEMBERS_MAX,
  TEAM_PRESET_NAME_MAX_LENGTH,
  TEAM_PRESETS_MAX,
  TeamPresetId,
  TeamPresetMemberId,
  type EnvironmentId,
  type ExecutionProfile,
  type ExecutionProfileId,
  type ManagedPolicySummary,
  type ServerProvider,
  type TeamPreset,
  type TeamPresetMember,
  type UnifiedSettings,
} from "@t3tools/contracts";
import { resolveTeamPresets, type TeamPresetResolution } from "@t3tools/shared/teamPresets";
import { BotIcon, CheckIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { withKnownWorkspaceModels } from "../../lib/executionProfileProviders";
import { useEnvironmentProviders } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import {
  firstExecutionProfileDiagnosticText,
  firstTeamPresetDiagnosticText,
  teamPresetDiagnosticTexts,
} from "../executionProfileDiagnostics";
import { EXECUTION_PROFILE_INTERACTION_LABELS } from "../executionProfileLabels";
import { runtimeModeConfig, runtimeModeDenial } from "../chat/runtimeModeConfig";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { confirmDiscardSettingsChanges, useUnsavedSettingsGuard } from "./useUnsavedSettingsGuard";

function nextCustomTeamPreset(existing: ReadonlyArray<TeamPreset>): {
  id: TeamPresetId;
  index: number;
} {
  const ids = new Set(existing.map((preset) => preset.id as string));
  const highestIndex = existing.reduce((highest, preset) => {
    const match = /^custom-team-(\d+)(?:-|$)/.exec(preset.id);
    return match === null ? highest : Math.max(highest, Number(match[1]));
  }, 0);
  const index = Math.max(existing.length + 1, highestIndex + 1);
  let id: TeamPresetId;
  do {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    id = TeamPresetId.make(`custom-team-${index}-${suffix}`);
  } while (ids.has(id));
  return { id, index };
}

function nextMemberId(members: ReadonlyArray<TeamPresetMember>): TeamPresetMemberId {
  const ids = new Set(members.map((member) => member.id as string));
  let index = members.length + 1;
  while (ids.has(`member-${index}`)) index += 1;
  return TeamPresetMemberId.make(`member-${index}`);
}

function defaultMemberProfileId(
  profiles: ReadonlyArray<ExecutionProfile>,
): ExecutionProfileId | null {
  return profiles.find((profile) => profile.id === "standard")?.id ?? profiles[0]?.id ?? null;
}

function normalizedTeamPreset(preset: TeamPreset): TeamPreset {
  return {
    ...preset,
    name: preset.name.trim(),
    description: preset.description.trim(),
    members: preset.members.map((member) => ({
      ...member,
      name: member.name.trim(),
      instructions: member.instructions.trim(),
    })),
  };
}

function resolutionSummary(
  resolution: TeamPresetResolution,
  gt: ReturnType<typeof useGT>,
  messages: ReturnType<typeof useMessages>,
): string {
  if (resolution.status === "ready") {
    return resolution.readyMemberCount === 1
      ? gt`1 teammate ready`
      : gt`All ${{ count: resolution.readyMemberCount }} teammates ready`;
  }
  if (resolution.status === "partial") {
    return gt`${{ ready: resolution.readyMemberCount }} of ${{ total: resolution.members.length }} teammates ready`;
  }
  return (
    firstTeamPresetDiagnosticText(resolution.reasonDiagnostics, messages) ?? gt`No teammate can run`
  );
}

function firstTeamPolicyDenial(
  resolution: TeamPresetResolution,
  managedPolicy: ManagedPolicySummary | undefined,
  messages: ReturnType<typeof useMessages>,
): string | null {
  for (const member of resolution.members) {
    if (member.status !== "ready") continue;
    const denial = runtimeModeDenial(managedPolicy, member.runtimeMode, messages);
    if (denial !== undefined) return denial;
  }
  return null;
}

function TeamPresetEditor(props: {
  draft: TeamPreset;
  dirty: boolean;
  managedPolicy: ManagedPolicySummary | undefined;
  profiles: ReadonlyArray<ExecutionProfile>;
  providers: ReadonlyArray<ServerProvider>;
  settings: UnifiedSettings;
  canWrite: boolean;
  onChange: (patch: Partial<TeamPreset>) => void;
  onDiscard: () => void;
  onSave: (preset: TeamPreset) => void;
  onDelete: (presetId: TeamPresetId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const draft = props.draft;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const allProfilesKnown = draft.members.every((member) =>
    props.profiles.some((profile) => profile.id === member.profileId),
  );
  const canSave =
    props.canWrite &&
    props.dirty &&
    draft.name.trim().length > 0 &&
    draft.members.length > 0 &&
    draft.members.every((member) => member.name.trim().length > 0) &&
    allProfilesKnown;
  const resolution =
    resolveTeamPresets({
      presets: [draft],
      profiles: props.profiles,
      providers: props.providers,
      settings: props.settings,
      projectId: null,
    })[0] ?? null;
  const resolutionReasons =
    resolution === null ? [] : teamPresetDiagnosticTexts(resolution.reasonDiagnostics, messages);
  const resolutionWarnings =
    resolution === null ? [] : teamPresetDiagnosticTexts(resolution.warningDiagnostics, messages);
  const memberPolicyDenials =
    resolution?.members.map((member) =>
      member.status === "ready"
        ? runtimeModeDenial(props.managedPolicy, member.runtimeMode, messages)
        : undefined,
    ) ?? [];
  const firstPolicyDenial =
    resolution === null ? null : firstTeamPolicyDenial(resolution, props.managedPolicy, messages);
  const displayStatus =
    resolution === null
      ? null
      : resolution.status === "ready" && firstPolicyDenial !== null
        ? "unavailable"
        : resolution.status;
  const profileIds = new Set(props.profiles.map((profile) => profile.id as string));

  const updateDraft = props.onChange;

  const updateMember = (memberId: TeamPresetMemberId, patch: Partial<TeamPresetMember>) => {
    updateDraft({
      members: draft.members.map((member) =>
        member.id === memberId ? { ...member, ...patch } : member,
      ),
    });
  };

  const addMember = () => {
    if (!props.canWrite || draft.members.length >= TEAM_PRESET_MEMBERS_MAX) return;
    const profileId = defaultMemberProfileId(props.profiles);
    if (profileId === null) return;
    const member: TeamPresetMember = {
      id: nextMemberId(draft.members),
      name: gt`Teammate ${{ index: draft.members.length + 1 }}`,
      profileId,
      instructions: "",
    };
    updateDraft({ members: [...draft.members, member] });
  };

  const removeMember = (memberId: TeamPresetMemberId) => {
    if (draft.members.length <= 1) return;
    updateDraft({ members: draft.members.filter((member) => member.id !== memberId) });
  };

  return (
    <SettingsSection
      title={draft.name.trim() || gt`Edit team preset`}
      icon={<BotIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
      headerAction={
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={!props.canWrite || !props.dirty}
            onClick={() => {
              setConfirmDelete(false);
              props.onDiscard();
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            <T>Discard</T>
          </Button>
          <Button
            size="xs"
            disabled={!canSave}
            onClick={() => {
              const next = normalizedTeamPreset(draft);
              props.onSave(next);
            }}
          >
            <CheckIcon aria-hidden="true" />
            <T>Save team</T>
          </Button>
        </div>
      }
    >
      <SettingsRow
        title={gt`Team name`}
        description={gt`Shown in settings and the Agents launch panel.`}
        control={
          <Input
            aria-label={gt`Team name`}
            value={draft.name}
            maxLength={TEAM_PRESET_NAME_MAX_LENGTH}
            disabled={!props.canWrite}
            className="w-full @min-[32rem]/settings-row:w-72"
            onChange={(event) => updateDraft({ name: event.currentTarget.value })}
          />
        }
      />
      <SettingsRow
        title={gt`Description`}
        description={gt`Short summary of what this team is for.`}
        control={
          <Input
            aria-label={gt`Team description`}
            value={draft.description}
            maxLength={TEAM_PRESET_DESCRIPTION_MAX_LENGTH}
            disabled={!props.canWrite}
            className="w-full @min-[32rem]/settings-row:w-72"
            onChange={(event) => updateDraft({ description: event.currentTarget.value })}
          />
        }
      />
      <SettingsRow
        title={gt`Teammates`}
        description={gt`Each teammate launches with the selected execution profile and its own instructions.`}
      >
        <div className="flex w-full max-w-3xl flex-col gap-2 pt-1">
          {props.profiles.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
              <T>Create an execution profile before adding team members.</T>
            </p>
          ) : null}
          {draft.members.map((member, index) => {
            const memberResolution = resolution?.members[index] ?? null;
            const memberPolicyDenial = memberPolicyDenials[index];
            const knownProfile = profileIds.has(member.profileId);
            return (
              <div key={member.id} className="rounded-lg border border-border bg-background/40 p-3">
                <div className="flex flex-wrap items-start gap-2">
                  <Input
                    aria-label={gt`Member name`}
                    value={member.name}
                    maxLength={TEAM_PRESET_MEMBER_NAME_MAX_LENGTH}
                    disabled={!props.canWrite}
                    className="min-w-36 flex-1"
                    placeholder={gt`Member name`}
                    onChange={(event) =>
                      updateMember(member.id, { name: event.currentTarget.value })
                    }
                  />
                  <Select
                    value={member.profileId}
                    disabled={!props.canWrite || props.profiles.length === 0}
                    onValueChange={(value) => {
                      const profile = props.profiles.find((candidate) => candidate.id === value);
                      if (profile !== undefined) {
                        updateMember(member.id, { profileId: profile.id });
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={gt`Member execution profile`}
                      className="w-full sm:w-52"
                    >
                      <SelectValue>
                        {(value: string) =>
                          props.profiles.find((profile) => profile.id === value)?.name ??
                          (knownProfile ? value : gt`Missing profile`)
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {props.profiles.map((profile) => (
                        <SelectItem key={profile.id} value={profile.id}>
                          {profile.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Remove teammate`}
                    disabled={!props.canWrite || draft.members.length <= 1}
                    onClick={() => removeMember(member.id)}
                  >
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                </div>
                <Textarea
                  aria-label={gt`Member instructions`}
                  value={member.instructions}
                  maxLength={TEAM_PRESET_MEMBER_INSTRUCTIONS_MAX_LENGTH}
                  rows={2}
                  disabled={!props.canWrite}
                  className="mt-2"
                  placeholder={gt`Optional instructions for this teammate.`}
                  onChange={(event) =>
                    updateMember(member.id, { instructions: event.currentTarget.value })
                  }
                />
                {memberResolution ? (
                  <p
                    className={
                      memberPolicyDenial === undefined
                        ? "mt-1.5 text-2xs text-muted-foreground"
                        : "mt-1.5 text-2xs text-warning-foreground"
                    }
                  >
                    {memberPolicyDenial ??
                      (memberResolution.status === "ready" &&
                      memberResolution.model &&
                      memberResolution.provider
                        ? `${memberResolution.provider.displayName ?? memberResolution.provider.instanceId} · ${memberResolution.model.name} · ${messages(runtimeModeConfig[memberResolution.runtimeMode].label)} · ${messages(EXECUTION_PROFILE_INTERACTION_LABELS[memberResolution.interactionMode])}`
                        : (firstExecutionProfileDiagnosticText(
                            memberResolution.reasonDiagnostics,
                            messages,
                          ) ?? memberResolution.reasons[0]))}
                  </p>
                ) : null}
              </div>
            );
          })}
          <div>
            <Button
              size="xs"
              variant="outline"
              disabled={
                !props.canWrite ||
                draft.members.length >= TEAM_PRESET_MEMBERS_MAX ||
                props.profiles.length === 0
              }
              onClick={addMember}
            >
              <PlusIcon aria-hidden="true" />
              <T>Add teammate</T>
            </Button>
          </div>
        </div>
      </SettingsRow>
      {resolution ? (
        <div className="grid gap-1.5 px-3 py-3 text-xs sm:px-4">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">
              <T>Team readiness</T>
            </span>
            <Badge
              variant={
                displayStatus === "ready"
                  ? "success"
                  : displayStatus === "partial"
                    ? "warning"
                    : "error"
              }
              size="sm"
            >
              {displayStatus === "ready" ? (
                <T>Ready</T>
              ) : displayStatus === "partial" ? (
                <T>Partial</T>
              ) : (
                <T>Unavailable</T>
              )}
            </Badge>
            <span className="text-muted-foreground">
              {displayStatus === "unavailable" && firstPolicyDenial !== null
                ? firstPolicyDenial
                : resolutionSummary(resolution, gt, messages)}
            </span>
          </div>
          {resolutionReasons.map((reason) => (
            <p key={reason} className="text-muted-foreground">
              {reason}
            </p>
          ))}
          {resolutionWarnings.map((warning) => (
            <p key={warning} className="text-muted-foreground">
              {warning}
            </p>
          ))}
        </div>
      ) : null}
      <SettingsRow
        title={gt`Delete team`}
        description={gt`Remove this team preset from settings and the Agents launch panel.`}
        control={
          confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(false)}>
                <T>Cancel</T>
              </Button>
              <Button
                size="xs"
                variant="destructive"
                disabled={!props.canWrite}
                onClick={() => props.onDelete(draft.id)}
              >
                <T>Delete</T>
              </Button>
            </div>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={!props.canWrite}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2Icon aria-hidden="true" />
              <T>Delete</T>
            </Button>
          )
        }
      />
    </SettingsSection>
  );
}

export function TeamPresetsSettings(props: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(props.environmentId);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const providers = withKnownWorkspaceModels(
    useEnvironmentProviders().get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS,
  );
  const managedPolicy = useManagedPolicy(props.environmentId);
  const { writable: canWrite, reason: writeBlockReason } = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ["teamPresets"],
  });
  const [selectedPresetId, setSelectedPresetId] = useState<TeamPresetId | null>(null);
  const [editedPreset, setEditedPreset] = useState<{
    readonly presetId: TeamPresetId;
    readonly draft: TeamPreset;
  } | null>(null);
  const profiles = settings.executionProfiles;
  const presets = settings.teamPresets;
  const resolutions = resolveTeamPresets({
    presets,
    profiles,
    providers,
    settings,
    projectId: null,
  });
  const selectedPreset =
    presets.find((preset) => preset.id === selectedPresetId) ?? presets[0] ?? null;
  const selectedDraft =
    selectedPreset === null
      ? null
      : editedPreset?.presetId === selectedPreset.id
        ? editedPreset.draft
        : selectedPreset;
  const selectedDirty =
    selectedPreset !== null &&
    selectedDraft !== null &&
    JSON.stringify(selectedDraft) !== JSON.stringify(selectedPreset);
  const selectedResolution =
    selectedPreset === null
      ? null
      : (resolutions.find((resolution) => resolution.preset.id === selectedPreset.id) ?? null);
  useUnsavedSettingsGuard(selectedDirty);

  const confirmDiscard = async () =>
    !selectedDirty || confirmDiscardSettingsChanges(gt`Discard unsaved changes?`);

  const updateSelectedPreset = (patch: Partial<TeamPreset>) => {
    if (selectedPreset === null) return;
    setEditedPreset((current) => ({
      presetId: selectedPreset.id,
      draft: {
        ...(current?.presetId === selectedPreset.id ? current.draft : selectedPreset),
        ...patch,
      },
    }));
  };

  const discardSelectedPreset = async () => {
    if (!(await confirmDiscard())) return;
    setEditedPreset(null);
  };

  const editPreset = async (presetId: TeamPresetId) => {
    if (presetId === selectedPreset?.id) return;
    if (!(await confirmDiscard())) return;
    setSelectedPresetId(presetId);
    setEditedPreset(null);
  };

  const savePreset = (preset: TeamPreset) => {
    setEditedPreset({ presetId: preset.id, draft: preset });
    updateSettings({
      teamPresets: presets.map((candidate) => (candidate.id === preset.id ? preset : candidate)),
    });
  };

  const addPreset = async () => {
    if (!canWrite || presets.length >= TEAM_PRESETS_MAX) return;
    if (!(await confirmDiscard())) return;
    const profileId = defaultMemberProfileId(profiles);
    if (profileId === null) return;
    const { id, index } = nextCustomTeamPreset(presets);
    const preset: TeamPreset = {
      id,
      name: gt`Team preset ${{ index }}`,
      description: "",
      members: [
        {
          id: TeamPresetMemberId.make("member-1"),
          name: gt`Team lead`,
          profileId,
          instructions: "",
        },
      ],
    };
    updateSettings({ teamPresets: [...presets, preset] });
    setSelectedPresetId(id);
    setEditedPreset(null);
  };

  const deletePreset = (presetId: TeamPresetId) => {
    const remaining = presets.filter((preset) => preset.id !== presetId);
    updateSettings({ teamPresets: remaining });
    setSelectedPresetId(remaining[0]?.id ?? null);
    setEditedPreset(null);
  };

  const restoreDefaults = async () => {
    if (!(await confirmDiscard())) return;
    const builtInIds = new Set(DEFAULT_TEAM_PRESETS.map((preset) => preset.id as string));
    const customPresets = presets.filter((preset) => !builtInIds.has(preset.id));
    updateSettings({
      teamPresets: [...DEFAULT_TEAM_PRESETS, ...customPresets],
    });
    setEditedPreset(null);
  };

  return (
    <SettingsPageContainer width="wide">
      {!canWrite && writeBlockReason ? (
        <p className="px-3 text-xs text-muted-foreground sm:px-4">{writeBlockReason}</p>
      ) : null}
      <SettingsSection
        id="team-presets"
        title={gt`DeepSeek team presets`}
        description={gt`Named execution-profile rosters for launching coordinated agent teams.`}
        icon={<BotIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={!canWrite}
              onClick={() => void restoreDefaults()}
            >
              <RotateCcwIcon aria-hidden="true" />
              <span className="max-sm:sr-only">
                <T>Restore defaults</T>
              </span>
            </Button>
            <Button
              size="xs"
              disabled={!canWrite || presets.length >= TEAM_PRESETS_MAX || profiles.length === 0}
              onClick={() => void addPreset()}
            >
              <PlusIcon aria-hidden="true" />
              <T>New team preset</T>
            </Button>
          </div>
        }
      >
        {profiles.length === 0 ? (
          <p className="px-3 pb-2 text-xs text-muted-foreground sm:px-4">
            <T>Create an execution profile before adding team presets.</T>
          </p>
        ) : null}
        {resolutions.length === 0 ? (
          <SettingsRow
            title={gt`No team presets`}
            description={gt`Restore the built-in teams or create a custom team.`}
          />
        ) : (
          resolutions.map((resolution) => {
            const preset = resolution.preset;
            const policyDenial = firstTeamPolicyDenial(resolution, managedPolicy, messages);
            const displayStatus =
              resolution.status === "ready" && policyDenial !== null
                ? "unavailable"
                : resolution.status;
            return (
              <SettingsRow
                key={preset.id}
                title={preset.name}
                description={
                  preset.description ||
                  (preset.members.length === 1
                    ? gt`1 teammate`
                    : gt`${{ count: preset.members.length }} teammates`)
                }
                status={
                  displayStatus === "unavailable" && policyDenial !== null
                    ? policyDenial
                    : resolutionSummary(resolution, gt, messages)
                }
                control={
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant={
                        displayStatus === "ready"
                          ? "success"
                          : displayStatus === "partial"
                            ? "warning"
                            : "error"
                      }
                      size="sm"
                    >
                      {displayStatus === "ready" ? (
                        <T>Ready</T>
                      ) : displayStatus === "partial" ? (
                        <T>Partial</T>
                      ) : (
                        <T>Unavailable</T>
                      )}
                    </Badge>
                    <Button
                      size="xs"
                      variant={preset.id === selectedPreset?.id ? "secondary" : "outline"}
                      onClick={() => void editPreset(preset.id)}
                    >
                      {preset.id === selectedPreset?.id ? <T>Editing</T> : <T>Edit</T>}
                    </Button>
                  </div>
                }
              />
            );
          })
        )}
      </SettingsSection>

      {selectedPreset && selectedDraft && selectedResolution ? (
        <TeamPresetEditor
          key={selectedPreset.id}
          draft={selectedDraft}
          dirty={selectedDirty}
          managedPolicy={managedPolicy}
          profiles={profiles}
          providers={providers}
          settings={settings}
          canWrite={canWrite}
          onChange={updateSelectedPreset}
          onDiscard={() => void discardSelectedPreset()}
          onSave={savePreset}
          onDelete={deletePreset}
        />
      ) : null}
    </SettingsPageContainer>
  );
}
