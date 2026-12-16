import {
  DEFAULT_EXECUTION_PROFILES,
  EXECUTION_PROFILE_DESCRIPTION_MAX_LENGTH,
  EXECUTION_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  EXECUTION_PROFILE_NAME_MAX_LENGTH,
  EXECUTION_PROFILES_MAX,
  ExecutionProfileId,
  type EnvironmentId,
  type ExecutionProfile,
  type ExecutionProfileRole,
  type ExecutionReasoningPreference,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ServerProvider,
  type UnifiedSettings,
} from "@t3tools/contracts";
import {
  resolveExecutionProfile,
  resolveExecutionProfiles,
} from "@t3tools/shared/executionProfiles";
import { CheckIcon, LayersIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { withKnownWorkspaceModels } from "../../lib/executionProfileProviders";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import {
  EXECUTION_PROFILE_INTERACTION_LABELS,
  EXECUTION_PROFILE_INTERACTION_OPTIONS,
  EXECUTION_PROFILE_REASONING_LABELS,
  EXECUTION_PROFILE_REASONING_OPTIONS,
  EXECUTION_PROFILE_ROLE_LABELS,
  EXECUTION_PROFILE_ROLE_OPTIONS,
} from "../executionProfileLabels";
import {
  runtimeModeConfig,
  resolveRuntimeModeOption,
  runtimeModeOptions,
} from "../chat/runtimeModeConfig";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";

const NO_DEFAULT_PROFILE_VALUE = "__none__";

function isExecutionProfileRole(value: string | null): value is ExecutionProfileRole {
  return (
    value !== null && (EXECUTION_PROFILE_ROLE_OPTIONS as ReadonlyArray<string>).includes(value)
  );
}

function isExecutionReasoningPreference(
  value: string | null,
): value is ExecutionReasoningPreference {
  return (
    value !== null && (EXECUTION_PROFILE_REASONING_OPTIONS as ReadonlyArray<string>).includes(value)
  );
}

function isProviderInteractionMode(value: string | null): value is ProviderInteractionMode {
  return value === "default" || value === "plan";
}

function firstModelSelection(
  providers: ReadonlyArray<ServerProvider>,
  settings: UnifiedSettings,
): ExecutionProfile["modelSelection"] {
  const first = providerInstanceEntriesFor(providers, settings, null).find(
    (entry) => entry.enabled && entry.models.length > 0,
  );
  const model = first?.models.find((candidate) => candidate.isDefault) ?? first?.models[0];
  return first && model ? { instanceId: first.instanceId, model: model.slug } : null;
}

function nextCustomProfile(existing: ReadonlyArray<ExecutionProfile>): {
  id: ExecutionProfileId;
  index: number;
} {
  const ids = new Set(existing.map((profile) => profile.id as string));
  const highestIndex = existing.reduce((highest, profile) => {
    const match = /^custom-(\d+)(?:-|$)/.exec(profile.id);
    return match === null ? highest : Math.max(highest, Number(match[1]));
  }, 0);
  const index = Math.max(existing.length + 1, highestIndex + 1);
  let id: ExecutionProfileId;
  do {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    id = ExecutionProfileId.make(`custom-${index}-${suffix}`);
  } while (ids.has(id));
  return { id, index };
}

function normalizedProfile(profile: ExecutionProfile): ExecutionProfile {
  return {
    ...profile,
    name: profile.name.trim(),
    description: profile.description.trim(),
    instructions: profile.instructions.trim(),
  };
}

function ExecutionProfileEditor(props: {
  profile: ExecutionProfile;
  providers: ReadonlyArray<ServerProvider>;
  settings: UnifiedSettings;
  canWrite: boolean;
  affectedTeamNames: ReadonlyArray<string>;
  onSave: (profile: ExecutionProfile) => void;
  onDelete: (profileId: ExecutionProfileId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [draft, setDraft] = useState<ExecutionProfile>(() => ({ ...props.profile }));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(props.profile);
  const canSave = props.canWrite && dirty && draft.name.trim().length > 0;
  const resolution = resolveExecutionProfile({
    profile: draft,
    providers: props.providers,
    settings: props.settings,
    projectId: null,
  });
  const entries = providerInstanceEntriesFor(props.providers, props.settings, null);
  const selectableEntries = entries.filter((entry) => entry.enabled && entry.models.length > 0);
  const currentInstanceId = draft.modelSelection?.instanceId ?? selectableEntries[0]?.instanceId;
  const currentEntry = entries.find((entry) => entry.instanceId === currentInstanceId) ?? null;
  const models = currentEntry?.models ?? [];
  const currentModelSlug = draft.modelSelection?.model ?? models[0]?.slug ?? "";
  const autoModel = draft.modelSelection === null;
  const runtimeOptions = runtimeModeOptions.map((mode) => resolveRuntimeModeOption(mode, messages));
  const selectedRuntime = runtimeOptions.find((option) => option.mode === draft.runtimeMode);

  const updateDraft = (patch: Partial<ExecutionProfile>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const selectProvider = (instanceId: string | null) => {
    if (instanceId === null) return;
    const entry = entries.find((candidate) => candidate.instanceId === instanceId);
    const model = entry?.models.find((candidate) => candidate.isDefault) ?? entry?.models[0];
    if (!entry || !model) return;
    updateDraft({ modelSelection: { instanceId: entry.instanceId, model: model.slug } });
  };

  const selectModel = (model: string | null) => {
    if (!currentEntry || model === null) return;
    updateDraft({
      modelSelection: {
        instanceId: currentEntry.instanceId,
        model,
        ...(draft.modelSelection?.model === model && draft.modelSelection.options !== undefined
          ? { options: draft.modelSelection.options }
          : {}),
      },
    });
  };

  return (
    <SettingsSection
      title={draft.name.trim() || gt`Edit profile`}
      icon={<LayersIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
      headerAction={
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={!props.canWrite || !dirty}
            onClick={() => {
              setDraft({ ...props.profile });
              setConfirmDelete(false);
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            <T>Discard</T>
          </Button>
          <Button
            size="xs"
            disabled={!canSave}
            onClick={() => {
              const next = normalizedProfile(draft);
              setDraft(next);
              props.onSave(next);
            }}
          >
            <CheckIcon aria-hidden="true" />
            <T>Save profile</T>
          </Button>
        </div>
      }
    >
      <SettingsRow
        title={gt`Name`}
        description={gt`Shown in the composer profile picker.`}
        control={
          <Input
            aria-label={gt`Profile name`}
            value={draft.name}
            maxLength={EXECUTION_PROFILE_NAME_MAX_LENGTH}
            disabled={!props.canWrite}
            className="w-full @min-[32rem]/settings-row:w-72"
            onChange={(event) => updateDraft({ name: event.currentTarget.value })}
          />
        }
      />
      <SettingsRow
        title={gt`Description`}
        description={gt`Short summary of when to use this profile.`}
        control={
          <Input
            aria-label={gt`Profile description`}
            value={draft.description}
            maxLength={EXECUTION_PROFILE_DESCRIPTION_MAX_LENGTH}
            disabled={!props.canWrite}
            className="w-full @min-[32rem]/settings-row:w-72"
            onChange={(event) => updateDraft({ description: event.currentTarget.value })}
          />
        }
      />
      <SettingsRow
        title={gt`Role`}
        description={gt`Agent role used in delegation and instructions.`}
        control={
          <Select
            value={draft.role}
            disabled={!props.canWrite}
            onValueChange={(value) => {
              if (isExecutionProfileRole(value)) updateDraft({ role: value });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Profile role`}>
              <SelectValue>
                {(value: string) =>
                  messages(EXECUTION_PROFILE_ROLE_LABELS[value as ExecutionProfileRole])
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {EXECUTION_PROFILE_ROLE_OPTIONS.map((role) => (
                <SelectItem key={role} value={role}>
                  {messages(EXECUTION_PROFILE_ROLE_LABELS[role])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Automatic model`}
        description={gt`Choose an available DeepSeek model at launch.`}
        control={
          <Switch
            aria-label={gt`Choose model automatically`}
            checked={autoModel}
            disabled={!props.canWrite}
            onCheckedChange={(checked) => {
              if (checked) {
                updateDraft({ modelSelection: null });
                return;
              }
              const selection = firstModelSelection(props.providers, props.settings);
              if (selection) updateDraft({ modelSelection: selection });
            }}
          />
        }
      />
      {!autoModel ? (
        <>
          <SettingsRow
            title={gt`Provider`}
            description={gt`Provider instance used by this profile.`}
            control={
              <Select
                value={currentInstanceId ?? ""}
                disabled={!props.canWrite || selectableEntries.length === 0}
                onValueChange={selectProvider}
              >
                <SelectTrigger size="sm" aria-label={gt`Profile provider`}>
                  <SelectValue>
                    {(value: string) =>
                      entries.find((entry) => entry.instanceId === value)?.displayName ??
                      gt`No providers available`
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {selectableEntries.map((entry) => (
                    <SelectItem key={entry.instanceId} value={entry.instanceId}>
                      {entry.displayName}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`Model`}
            description={
              selectableEntries.length === 0
                ? gt`Configure a provider and model first.`
                : gt`Concrete model pinned by this profile.`
            }
            control={
              <Select
                value={currentModelSlug}
                disabled={!props.canWrite || models.length === 0}
                onValueChange={selectModel}
              >
                <SelectTrigger size="sm" aria-label={gt`Profile model`}>
                  <SelectValue>
                    {(value: string) => models.find((model) => model.slug === value)?.name ?? value}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {models.map((model) => (
                    <SelectItem key={model.slug} value={model.slug}>
                      {model.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        </>
      ) : null}
      <SettingsRow
        title={gt`Reasoning`}
        description={gt`Maps to an advertised reasoning choice on the resolved model.`}
        control={
          <Select
            value={draft.reasoningPreference}
            disabled={!props.canWrite}
            onValueChange={(value) => {
              if (isExecutionReasoningPreference(value)) {
                updateDraft({ reasoningPreference: value });
              }
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Profile reasoning`}>
              <SelectValue>
                {(value: string) =>
                  messages(
                    EXECUTION_PROFILE_REASONING_LABELS[value as ExecutionReasoningPreference],
                  )
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {EXECUTION_PROFILE_REASONING_OPTIONS.map((preference) => (
                <SelectItem key={preference} value={preference}>
                  {messages(EXECUTION_PROFILE_REASONING_LABELS[preference])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Permissions`}
        description={
          selectedRuntime?.description ?? messages(runtimeModeConfig[draft.runtimeMode].description)
        }
        control={
          <Select
            value={draft.runtimeMode}
            disabled={!props.canWrite}
            onValueChange={(value) => {
              if (value !== null && (runtimeModeOptions as ReadonlyArray<string>).includes(value)) {
                updateDraft({ runtimeMode: value as RuntimeMode });
              }
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Profile permissions`}>
              <SelectValue>
                {(value: string) =>
                  runtimeOptions.find((option) => option.mode === value)?.label ?? value
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {runtimeOptions.map((option) => (
                <SelectItem key={option.mode} value={option.mode}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Work mode`}
        description={gt`Plan mode investigates without implementation.`}
        control={
          <Select
            value={draft.interactionMode}
            disabled={!props.canWrite}
            onValueChange={(value) => {
              if (isProviderInteractionMode(value)) updateDraft({ interactionMode: value });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Profile work mode`}>
              <SelectValue>
                {(value: string) =>
                  messages(EXECUTION_PROFILE_INTERACTION_LABELS[value as ProviderInteractionMode])
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {EXECUTION_PROFILE_INTERACTION_OPTIONS.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {messages(EXECUTION_PROFILE_INTERACTION_LABELS[mode])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Instructions`}
        description={gt`Added to agent prompts launched with this profile.`}
      >
        <div className="w-full max-w-2xl pt-1">
          <Textarea
            aria-label={gt`Profile instructions`}
            value={draft.instructions}
            maxLength={EXECUTION_PROFILE_INSTRUCTIONS_MAX_LENGTH}
            rows={7}
            disabled={!props.canWrite}
            placeholder={gt`Describe how agents using this profile should work.`}
            onChange={(event) => updateDraft({ instructions: event.currentTarget.value })}
          />
        </div>
      </SettingsRow>
      <div className="grid gap-2 px-3 py-3 text-xs sm:px-4">
        {resolution.status === "ready" && resolution.provider && resolution.model ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                <T>Provider and model</T>
              </span>
              <span className="font-medium">
                {resolution.provider.displayName ?? resolution.provider.instanceId} ·{" "}
                {resolution.model.name}
              </span>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                <T>Reasoning</T>
              </span>
              <span className="font-medium">
                {resolution.reasoning.label ?? gt`Backend default`}
              </span>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                <T>Permissions</T>
              </span>
              <span className="font-medium">
                {messages(runtimeModeConfig[resolution.runtimeMode].label)}
              </span>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                <T>Work mode</T>
              </span>
              <span className="font-medium">
                {messages(EXECUTION_PROFILE_INTERACTION_LABELS[resolution.interactionMode])}
              </span>
            </div>
          </>
        ) : (
          <div className="space-y-1">
            <div className="font-medium text-destructive">
              <T>Cannot resolve this profile yet</T>
            </div>
            {resolution.reasons.map((reason) => (
              <p key={reason} className="text-muted-foreground">
                {reason}
              </p>
            ))}
          </div>
        )}
        {resolution.warnings.map((warning) => (
          <p key={warning} className="text-muted-foreground">
            {warning}
          </p>
        ))}
      </div>
      <SettingsRow
        title={gt`Delete profile`}
        description={
          <>
            {gt`Remove this profile from the composer and MCP tools.`}
            {props.affectedTeamNames.length > 0 ? (
              <>
                {" "}
                <span className="text-warning-foreground">
                  {gt`This also removes it from team presets:`} {props.affectedTeamNames.join(", ")}
                </span>
              </>
            ) : null}
          </>
        }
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
                onClick={() => props.onDelete(props.profile.id)}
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

export function ExecutionProfilesSettings(props: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useEnvironmentSettings(props.environmentId);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const providers = withKnownWorkspaceModels(
    useEnvironmentProviders().get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS,
  );
  const { writable: canWrite, reason: writeBlockReason } = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ["executionProfiles", "defaultExecutionProfileId"],
  });
  const [selectedProfileId, setSelectedProfileId] = useState<ExecutionProfileId | null>(null);
  const profiles = settings.executionProfiles;
  const defaultProfileValue =
    settings.defaultExecutionProfileId !== null &&
    profiles.some((profile) => profile.id === settings.defaultExecutionProfileId)
      ? settings.defaultExecutionProfileId
      : NO_DEFAULT_PROFILE_VALUE;
  const resolutions = resolveExecutionProfiles({
    profiles,
    providers,
    settings,
    projectId: null,
  });
  const selectedProfile =
    profiles.find((profile) => profile.id === selectedProfileId) ?? profiles[0] ?? null;
  const selectedResolution =
    selectedProfile === null
      ? null
      : (resolutions.find((resolution) => resolution.profile.id === selectedProfile.id) ?? null);
  const affectedTeamNames =
    selectedProfile === null
      ? []
      : settings.teamPresets
          .filter((preset) =>
            preset.members.some((member) => member.profileId === selectedProfile.id),
          )
          .map((preset) => preset.name);

  const saveProfile = (profile: ExecutionProfile) => {
    updateSettings({
      executionProfiles: profiles.map((candidate) =>
        candidate.id === profile.id ? profile : candidate,
      ),
    });
  };

  const addProfile = () => {
    if (!canWrite || profiles.length >= EXECUTION_PROFILES_MAX) return;
    const { id, index } = nextCustomProfile(profiles);
    const profile: ExecutionProfile = {
      id,
      name: gt`Custom profile ${{ index }}`,
      description: "",
      role: "general",
      instructions: "",
      modelSelection: null,
      reasoningPreference: "backend-default",
      runtimeMode: "auto",
      interactionMode: "default",
    };
    updateSettings({ executionProfiles: [...profiles, profile] });
    setSelectedProfileId(id);
  };

  const deleteProfile = (profileId: ExecutionProfileId) => {
    const remaining = profiles.filter((profile) => profile.id !== profileId);
    updateSettings({
      executionProfiles: remaining,
      ...(settings.defaultExecutionProfileId === profileId
        ? { defaultExecutionProfileId: null }
        : {}),
    });
    setSelectedProfileId(remaining[0]?.id ?? null);
  };

  const restoreDefaults = () => {
    const builtInIds = new Set(DEFAULT_EXECUTION_PROFILES.map((profile) => profile.id));
    const customProfiles = profiles.filter((profile) => !builtInIds.has(profile.id));
    updateSettings({
      executionProfiles: [...DEFAULT_EXECUTION_PROFILES, ...customProfiles],
    });
  };

  return (
    <SettingsPageContainer width="wide">
      {!canWrite && writeBlockReason ? (
        <p className="px-3 text-xs text-muted-foreground sm:px-4">{writeBlockReason}</p>
      ) : null}
      <SettingsSection
        id="execution-profiles"
        title={gt`DeepSeek execution profiles`}
        description={gt`Reusable model, reasoning, policy, and role instructions for DeepSeek agents.`}
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button size="xs" variant="outline" disabled={!canWrite} onClick={restoreDefaults}>
              <RotateCcwIcon aria-hidden="true" />
              <span className="max-sm:sr-only">
                <T>Restore defaults</T>
              </span>
            </Button>
            <Button
              size="xs"
              disabled={!canWrite || profiles.length >= EXECUTION_PROFILES_MAX}
              onClick={addProfile}
            >
              <PlusIcon aria-hidden="true" />
              <T>New profile</T>
            </Button>
          </div>
        }
      >
        <SettingsRow
          title={gt`Default for new threads`}
          description={gt`Applied when a new draft opens. No default uses the composer's saved selection.`}
          control={
            <Select
              value={defaultProfileValue}
              disabled={!canWrite || profiles.length === 0}
              onValueChange={(value) => {
                if (value === null) return;
                if (value === NO_DEFAULT_PROFILE_VALUE) {
                  updateSettings({ defaultExecutionProfileId: null });
                  return;
                }
                const profile = profiles.find((candidate) => candidate.id === value);
                if (profile !== undefined) {
                  updateSettings({ defaultExecutionProfileId: profile.id });
                }
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Default execution profile`}>
                <SelectValue>
                  {(value: string) =>
                    value === NO_DEFAULT_PROFILE_VALUE
                      ? gt`No default`
                      : (profiles.find((profile) => profile.id === value)?.name ?? value)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={NO_DEFAULT_PROFILE_VALUE}>
                  <T>No default</T>
                </SelectItem>
                {profiles.map((profile) => (
                  <SelectItem key={profile.id} value={profile.id}>
                    {profile.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        {resolutions.length === 0 ? (
          <SettingsRow
            title={gt`No execution profiles`}
            description={gt`Restore the built-in profiles or create a custom profile.`}
          />
        ) : (
          resolutions.map((resolution) => {
            const profile = resolution.profile;
            const ready = resolution.status === "ready";
            return (
              <SettingsRow
                key={profile.id}
                title={profile.name}
                description={
                  profile.description || messages(EXECUTION_PROFILE_ROLE_LABELS[profile.role])
                }
                status={
                  ready && resolution.model
                    ? gt`Resolved model: ${{ model: resolution.model.name }}`
                    : resolution.reasons[0]
                }
                control={
                  <div className="flex items-center gap-1.5">
                    <Badge variant={ready ? "success" : "warning"} size="sm">
                      {ready ? <T>Ready</T> : <T>Unavailable</T>}
                    </Badge>
                    <Button
                      size="xs"
                      variant={profile.id === selectedProfile?.id ? "secondary" : "outline"}
                      onClick={() => setSelectedProfileId(profile.id)}
                    >
                      {profile.id === selectedProfile?.id ? <T>Editing</T> : <T>Edit</T>}
                    </Button>
                  </div>
                }
              />
            );
          })
        )}
      </SettingsSection>

      {selectedProfile && selectedResolution ? (
        <ExecutionProfileEditor
          key={JSON.stringify(selectedProfile)}
          profile={selectedProfile}
          providers={providers}
          settings={settings}
          canWrite={canWrite}
          affectedTeamNames={affectedTeamNames}
          onSave={saveProfile}
          onDelete={deleteProfile}
        />
      ) : null}
    </SettingsPageContainer>
  );
}
