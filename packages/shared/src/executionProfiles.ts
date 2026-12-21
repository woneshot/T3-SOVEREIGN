import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  ComposerContextId,
  type ExecutionProfile,
  type ExecutionProfileRole,
  type ExecutionReasoningPreference,
  type ModelSelection,
  type OrchestrationMessageContext,
  type ProjectId,
  type ProviderInteractionMode,
  type ProviderOptionChoice,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type RuntimeMode,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
  type UnknownContextRecord,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";

import { createModelSelection } from "./model.ts";

export const EXECUTION_PROFILE_CONTEXT_KIND = "execution-profile";

const REASONING_OPTION_IDS: ReadonlySet<string> = new Set([
  "reasoningEffort",
  "effort",
  "reasoning",
  "variant",
  "reasoning_effort",
  "thinking_level",
  "thought_level",
  "thinking",
]);

const BLOCKED_PROFILE_OPTION_IDS: ReadonlySet<string> = new Set(["_t3/session-mode"]);

const DEEPSEEK_PATTERN = /deepseek/i;
const NATIVE_SLASH_COMMAND = /^\s*\/[^\s/]+(?:\s|$)/u;
const REASONING_CHOICE_RANKS: Readonly<Record<string, number>> = {
  off: 0,
  none: 0,
  disabled: 0,
  minimal: 1,
  minimum: 1,
  min: 1,
  lowest: 1,
  low: 2,
  medium: 3,
  balanced: 3,
  moderate: 3,
  high: 4,
  xhigh: 5,
  "extra-high": 5,
  "very-high": 5,
  max: 6,
  maximum: 6,
  highest: 6,
};

/** A first word with a second slash is a path, not a command. */
export function isNativeSlashCommandPrompt(text: string): boolean {
  return NATIVE_SLASH_COMMAND.test(text);
}

export interface ExecutionProfileReasoningResolution {
  readonly preference: ExecutionReasoningPreference;
  readonly descriptorId: string | null;
  readonly value: string | boolean | null;
  readonly label: string | null;
}

export type ExecutionProfileDiagnostic =
  | { readonly code: "execution_profile_missing"; readonly profileId: string }
  | { readonly code: "provider_not_registered"; readonly instanceId: string }
  | { readonly code: "provider_disabled_for_project"; readonly instanceId: string }
  | {
      readonly code: "provider_unavailable";
      readonly instanceId: string;
      readonly detail: string | null;
    }
  | { readonly code: "provider_not_installed"; readonly instanceId: string }
  | {
      readonly code: "provider_status";
      readonly instanceId: string;
      readonly status: ServerProvider["status"];
      readonly detail: string | null;
    }
  | { readonly code: "provider_not_authenticated"; readonly instanceId: string }
  | {
      readonly code: "model_not_advertised";
      readonly instanceId: string;
      readonly model: string;
    }
  | { readonly code: "no_provider_models" }
  | { readonly code: "no_deepseek_model" }
  | { readonly code: "reasoning_control_missing" }
  | { readonly code: "reasoning_control_empty"; readonly optionId: string }
  | { readonly code: "option_descriptors_missing" }
  | { readonly code: "option_mode_omitted"; readonly optionId: string }
  | { readonly code: "option_not_advertised"; readonly optionId: string }
  | {
      readonly code: "option_value_not_accepted";
      readonly optionId: string;
      readonly value: ProviderOptionSelection["value"];
    }
  | {
      readonly code: "runtime_mode_adjusted";
      readonly instanceId: string;
      readonly requested: RuntimeMode;
      readonly fallback: RuntimeMode;
    };

export function executionProfileDiagnosticMessage(diagnostic: ExecutionProfileDiagnostic): string {
  switch (diagnostic.code) {
    case "execution_profile_missing":
      return `Execution profile ${diagnostic.profileId} was not found in this environment.`;
    case "provider_not_registered":
      return `Provider instance ${diagnostic.instanceId} is not registered in this environment.`;
    case "provider_disabled_for_project":
      return `Provider instance ${diagnostic.instanceId} is disabled for this project.`;
    case "provider_unavailable":
      return diagnostic.detail ?? `Provider instance ${diagnostic.instanceId} is unavailable.`;
    case "provider_not_installed":
      return `Provider instance ${diagnostic.instanceId} is not installed.`;
    case "provider_status":
      return (
        diagnostic.detail ??
        `Provider instance ${diagnostic.instanceId} has status ${diagnostic.status}.`
      );
    case "provider_not_authenticated":
      return `Provider instance ${diagnostic.instanceId} is not authenticated.`;
    case "model_not_advertised":
      return `Model ${diagnostic.model} is not advertised by provider ${diagnostic.instanceId}.`;
    case "no_provider_models":
      return "No provider with advertised models is available. Configure a provider or pin a model in the profile.";
    case "no_deepseek_model":
      return "No available provider advertises a DeepSeek model. Configure a DeepSeek model or pin one in the profile.";
    case "reasoning_control_missing":
      return "The selected model does not advertise a reasoning control; the backend default is used.";
    case "reasoning_control_empty":
      return `The reasoning control ${diagnostic.optionId} has no selectable choices; the backend default is used.`;
    case "option_descriptors_missing":
      return "The selected model does not advertise option descriptors; the reasoning preference was not applied.";
    case "option_mode_omitted":
      return `Option ${diagnostic.optionId} controls the agent's own mode and was omitted.`;
    case "option_not_advertised":
      return `The selected model no longer advertises option ${diagnostic.optionId}; it was omitted.`;
    case "option_value_not_accepted":
      return `Option ${diagnostic.optionId} does not accept ${String(diagnostic.value)} on this model; it was omitted.`;
    case "runtime_mode_adjusted":
      return `Provider instance ${diagnostic.instanceId} does not offer runtime mode ${diagnostic.requested}; ${diagnostic.fallback} is used instead.`;
  }
}

export interface ExecutionProfileResolution {
  readonly profile: ExecutionProfile;
  readonly status: "ready" | "unavailable";
  readonly reasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly reasonDiagnostics: ReadonlyArray<ExecutionProfileDiagnostic>;
  readonly warningDiagnostics: ReadonlyArray<ExecutionProfileDiagnostic>;
  readonly modelSelection: ModelSelection | null;
  readonly provider: ServerProvider | null;
  readonly model: ServerProviderModel | null;
  readonly reasoning: ExecutionProfileReasoningResolution;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeAdjusted: boolean;
  readonly interactionMode: ProviderInteractionMode;
}

export interface ResolveExecutionProfileInput {
  readonly profile: ExecutionProfile;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: ProjectId | null;
  readonly cwd?: string | null | undefined;
}

interface ModelCandidate {
  readonly provider: ServerProvider;
  readonly model: ServerProviderModel;
  readonly providerIndex: number;
  readonly modelIndex: number;
}

function runtimeModeRank(mode: RuntimeMode): number {
  switch (mode) {
    case "approval-required":
      return 0;
    case "auto-accept-edits":
      return 1;
    case "auto":
      return 2;
    case "full-access":
      return 3;
  }
}

function providerUsabilityDiagnostic(
  provider: ServerProvider,
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
  projectId: ProjectId | null,
): ExecutionProfileDiagnostic | null {
  if (!resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId)) {
    return { code: "provider_disabled_for_project", instanceId: provider.instanceId };
  }
  if (!isProviderAvailable(provider)) {
    return {
      code: "provider_unavailable",
      instanceId: provider.instanceId,
      detail: provider.unavailableReason ?? null,
    };
  }
  if (!provider.installed) {
    return { code: "provider_not_installed", instanceId: provider.instanceId };
  }
  if (provider.status === "error" || provider.status === "disabled") {
    return {
      code: "provider_status",
      instanceId: provider.instanceId,
      status: provider.status,
      detail: provider.message ?? null,
    };
  }
  if (provider.auth.status === "unauthenticated") {
    return { code: "provider_not_authenticated", instanceId: provider.instanceId };
  }
  return null;
}

function withWorkspaceModels(
  providers: ReadonlyArray<ServerProvider>,
  cwd: string | null | undefined,
): ReadonlyArray<ServerProvider> {
  if (cwd == null || cwd.length === 0) return providers;
  return providers.map((provider) => {
    const models = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === cwd)?.models;
    return models === undefined ? provider : { ...provider, models };
  });
}

function mentionsDeepSeek(provider: ServerProvider, model: ServerProviderModel): boolean {
  const modelValues = [model.slug, model.name, model.subProvider ?? "", ...(model.aliases ?? [])];
  if (modelValues.some((value) => DEEPSEEK_PATTERN.test(value))) return true;
  return provider.driver === "acpRegistry" && DEEPSEEK_PATTERN.test(provider.displayName ?? "");
}

function deepSeekCandidates(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
  projectId: ProjectId | null,
): ReadonlyArray<ModelCandidate> {
  const candidates: Array<ModelCandidate> = [];
  providers.forEach((provider, providerIndex) => {
    if (providerUsabilityDiagnostic(provider, settings, projectId) !== null) return;
    provider.models.forEach((model, modelIndex) => {
      if (!mentionsDeepSeek(provider, model)) return;
      candidates.push({ provider, model, providerIndex, modelIndex });
    });
  });
  return [...candidates].sort(
    (left, right) =>
      Number(left.model.isLegacy === true) - Number(right.model.isLegacy === true) ||
      Number(right.model.isDefault === true) - Number(left.model.isDefault === true) ||
      left.providerIndex - right.providerIndex ||
      left.modelIndex - right.modelIndex,
  );
}

function findAdvertisedModel(
  provider: ServerProvider,
  model: string,
): ServerProviderModel | undefined {
  const exact = provider.models.find((candidate) => candidate.slug === model);
  if (exact !== undefined) return exact;
  const lower = model.toLowerCase();
  return provider.models.find(
    (candidate) =>
      candidate.slug.toLowerCase() === lower ||
      candidate.aliases?.some((alias) => alias.toLowerCase() === lower) === true,
  );
}

function normalizeOptionSelections(
  options: ModelSelection["options"],
): ReadonlyArray<ProviderOptionSelection> {
  if (options === undefined) return [];
  if (Array.isArray(options)) return options;
  return Object.entries(options).flatMap(([id, value]) => {
    if (typeof value === "string") return [{ id, value }];
    if (typeof value === "boolean") return [{ id, value }];
    return [];
  });
}

function descriptorAcceptsSelection(
  descriptor: ProviderOptionDescriptor,
  selection: ProviderOptionSelection,
): boolean {
  if (descriptor.type === "boolean") return typeof selection.value === "boolean";
  return (
    typeof selection.value === "string" &&
    descriptor.options.some((choice) => choice.id === selection.value)
  );
}

function descriptorChoices(descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>) {
  const promptInjected = descriptor.promptInjectedValues ?? [];
  const selectable =
    promptInjected.length === 0
      ? descriptor.options
      : descriptor.options.filter((option) => !promptInjected.includes(option.id));
  const ranked = selectable.map((choice) => ({
    choice,
    rank: reasoningChoiceRank(choice),
  }));
  if (ranked.some(({ rank }) => rank === undefined)) return selectable;
  const ranks = ranked.map(({ rank }) => rank!);
  if (new Set(ranks).size !== ranks.length) return selectable;
  return [...ranked].sort((left, right) => left.rank! - right.rank!).map(({ choice }) => choice);
}

function reasoningChoiceRank(choice: ProviderOptionChoice): number | undefined {
  for (const value of [choice.id, choice.label]) {
    const normalized = value.trim().toLowerCase().replaceAll("_", "-").replaceAll(" ", "-");
    const rank = REASONING_CHOICE_RANKS[normalized];
    if (rank !== undefined) return rank;
  }
  return undefined;
}

function isReasoningDescriptor(descriptor: ProviderOptionDescriptor): boolean {
  if (descriptor.role === "mode") return false;
  if (descriptor.type === "select" && descriptor.role === "reasoning") return true;
  return REASONING_OPTION_IDS.has(descriptor.id);
}

function reasoningIndex(
  count: number,
  preference: Exclude<ExecutionReasoningPreference, "backend-default">,
): number {
  if (count <= 1) return 0;
  switch (preference) {
    case "minimum":
      return 0;
    case "low":
      return Math.max(0, Math.floor((count - 1) * 0.25));
    case "balanced":
      return Math.floor((count - 1) / 2);
    case "high":
      return Math.round((count - 1) * 0.75);
    case "maximum":
      return count - 1;
  }
}

function defaultReasoningChoice(descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>) {
  const choices = descriptorChoices(descriptor);
  return (
    choices.find((choice) => choice.isDefault) ??
    choices.find((choice) => choice.id === descriptor.currentValue) ??
    choices.find((choice) => choice.id === "t3:default")
  );
}

function resolveReasoning(input: {
  readonly descriptor: ProviderOptionDescriptor | undefined;
  readonly preference: ExecutionReasoningPreference;
  readonly existing: ProviderOptionSelection | undefined;
  readonly warningDiagnostics: Array<ExecutionProfileDiagnostic>;
}): {
  readonly selection: ProviderOptionSelection | undefined;
  readonly resolution: ExecutionProfileReasoningResolution;
} {
  const { descriptor, preference, existing, warningDiagnostics } = input;
  if (descriptor === undefined) {
    if (preference !== "backend-default") {
      warningDiagnostics.push({ code: "reasoning_control_missing" });
    }
    return {
      selection: existing,
      resolution: {
        preference,
        descriptorId: existing?.id ?? null,
        value: existing?.value ?? null,
        label: null,
      },
    };
  }
  if (descriptor.type === "boolean") {
    if (preference === "backend-default") {
      const current = existing?.value ?? descriptor.currentValue;
      return {
        selection: existing,
        resolution: {
          preference,
          descriptorId: descriptor.id,
          value: typeof current === "boolean" ? current : null,
          label: typeof current === "boolean" ? (current ? "On" : "Off") : null,
        },
      };
    }
    const value =
      preference === "minimum" || preference === "low"
        ? false
        : preference === "high" || preference === "maximum"
          ? true
          : typeof existing?.value === "boolean"
            ? existing.value
            : typeof descriptor.currentValue === "boolean"
              ? descriptor.currentValue
              : undefined;
    return {
      selection: value === undefined ? undefined : { id: descriptor.id, value },
      resolution: {
        preference,
        descriptorId: descriptor.id,
        value: value ?? null,
        label: value === undefined ? null : value ? "On" : "Off",
      },
    };
  }
  const choices = descriptorChoices(descriptor);
  const existingChoice =
    existing !== undefined && typeof existing.value === "string"
      ? choices.find((choice) => choice.id === existing.value)
      : undefined;
  if (preference === "backend-default") {
    const fallback =
      existingChoice ??
      defaultReasoningChoice(descriptor) ??
      (descriptor.currentValue !== undefined
        ? choices.find((choice) => choice.id === descriptor.currentValue)
        : undefined);
    return {
      selection: existingChoice ? { id: descriptor.id, value: existingChoice.id } : undefined,
      resolution: {
        preference,
        descriptorId: descriptor.id,
        value: existingChoice?.id ?? fallback?.id ?? null,
        label: existingChoice?.label ?? fallback?.label ?? null,
      },
    };
  }
  const defaultChoice = defaultReasoningChoice(descriptor);
  const choice =
    preference === "balanced" && defaultChoice !== undefined
      ? defaultChoice
      : choices[reasoningIndex(choices.length, preference)];
  if (choice === undefined) {
    warningDiagnostics.push({ code: "reasoning_control_empty", optionId: descriptor.id });
    return {
      selection: undefined,
      resolution: {
        preference,
        descriptorId: descriptor.id,
        value: null,
        label: null,
      },
    };
  }
  return {
    selection: { id: descriptor.id, value: choice.id },
    resolution: {
      preference,
      descriptorId: descriptor.id,
      value: choice.id,
      label: choice.label,
    },
  };
}

function resolveOptions(input: {
  readonly model: ServerProviderModel;
  readonly selection: ModelSelection;
  readonly preference: ExecutionReasoningPreference;
  readonly warningDiagnostics: Array<ExecutionProfileDiagnostic>;
}): {
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly reasoning: ExecutionProfileReasoningResolution;
} {
  const { model, selection, preference, warningDiagnostics } = input;
  const descriptors = model.capabilities?.optionDescriptors;
  const rawOptions = normalizeOptionSelections(selection.options);
  if (descriptors === undefined) {
    if (preference !== "backend-default") {
      warningDiagnostics.push({ code: "option_descriptors_missing" });
    }
    const options = rawOptions.filter((option) => {
      if (!BLOCKED_PROFILE_OPTION_IDS.has(option.id)) return true;
      warningDiagnostics.push({ code: "option_mode_omitted", optionId: option.id });
      return false;
    });
    const reasoningOption = options.find((option) => REASONING_OPTION_IDS.has(option.id));
    return {
      options: options.length === 0 ? undefined : options,
      reasoning: {
        preference,
        descriptorId: reasoningOption?.id ?? null,
        value: reasoningOption?.value ?? null,
        label: null,
      },
    };
  }
  const kept = new Map<string, ProviderOptionSelection>();
  for (const option of rawOptions) {
    const descriptor = descriptors.find((candidate) => candidate.id === option.id);
    if (BLOCKED_PROFILE_OPTION_IDS.has(option.id) || descriptor?.role === "mode") {
      warningDiagnostics.push({ code: "option_mode_omitted", optionId: option.id });
      continue;
    }
    if (descriptor === undefined) {
      warningDiagnostics.push({ code: "option_not_advertised", optionId: option.id });
      continue;
    }
    if (!descriptorAcceptsSelection(descriptor, option)) {
      warningDiagnostics.push({
        code: "option_value_not_accepted",
        optionId: option.id,
        value: option.value,
      });
      continue;
    }
    kept.set(option.id, option);
  }
  const reasoningDescriptor = descriptors.find(isReasoningDescriptor);
  const existingReasoning = reasoningDescriptor ? kept.get(reasoningDescriptor.id) : undefined;
  if (reasoningDescriptor !== undefined) kept.delete(reasoningDescriptor.id);
  const resolvedReasoning = resolveReasoning({
    descriptor: reasoningDescriptor,
    preference,
    existing: existingReasoning,
    warningDiagnostics,
  });
  if (resolvedReasoning.selection !== undefined) {
    kept.set(resolvedReasoning.selection.id, resolvedReasoning.selection);
  }
  const options = [...kept.values()];
  return {
    options: options.length === 0 ? undefined : options,
    reasoning: resolvedReasoning.resolution,
  };
}

function resolveRuntimeMode(
  provider: ServerProvider | null,
  requested: RuntimeMode,
  warningDiagnostics: Array<ExecutionProfileDiagnostic>,
): { readonly mode: RuntimeMode; readonly adjusted: boolean } {
  const supported = provider?.supportedRuntimeModes;
  if (supported === undefined || supported.length === 0 || supported.includes(requested)) {
    return { mode: requested, adjusted: false };
  }
  const fallback =
    [...supported]
      .filter((mode) => runtimeModeRank(mode) <= runtimeModeRank(requested))
      .sort((left, right) => runtimeModeRank(right) - runtimeModeRank(left))[0] ??
    "approval-required";
  warningDiagnostics.push({
    code: "runtime_mode_adjusted",
    instanceId: provider?.instanceId ?? "unknown",
    requested,
    fallback,
  });
  return { mode: fallback, adjusted: true };
}

function unavailableResolution(input: {
  readonly profile: ExecutionProfile;
  readonly reasonDiagnostics: ReadonlyArray<ExecutionProfileDiagnostic>;
  readonly warningDiagnostics?: ReadonlyArray<ExecutionProfileDiagnostic>;
}): ExecutionProfileResolution {
  const reasonDiagnostics = input.reasonDiagnostics;
  const warningDiagnostics = input.warningDiagnostics ?? [];
  return {
    profile: input.profile,
    status: "unavailable",
    reasons: reasonDiagnostics.map(executionProfileDiagnosticMessage),
    warnings: warningDiagnostics.map(executionProfileDiagnosticMessage),
    reasonDiagnostics,
    warningDiagnostics,
    modelSelection: null,
    provider: null,
    model: null,
    reasoning: {
      preference: input.profile.reasoningPreference,
      descriptorId: null,
      value: null,
      label: null,
    },
    runtimeMode: input.profile.runtimeMode,
    runtimeModeAdjusted: false,
    interactionMode: input.profile.interactionMode,
  };
}

/**
 * Resolve a profile only against models and reasoning choices the environment actually
 * advertises. Unavailable profiles keep their stored definition and report why they cannot run.
 */
export function resolveExecutionProfile(
  input: ResolveExecutionProfileInput,
): ExecutionProfileResolution {
  const providers = withWorkspaceModels(input.providers, input.cwd);
  const profile = input.profile;
  let provider: ServerProvider | null = null;
  let model: ServerProviderModel | null = null;
  const reasonDiagnostics: Array<ExecutionProfileDiagnostic> = [];

  if (profile.modelSelection !== null) {
    provider =
      providers.find((candidate) => candidate.instanceId === profile.modelSelection?.instanceId) ??
      null;
    if (provider === null) {
      reasonDiagnostics.push({
        code: "provider_not_registered",
        instanceId: profile.modelSelection.instanceId,
      });
    } else {
      const usabilityDiagnostic = providerUsabilityDiagnostic(
        provider,
        input.settings,
        input.projectId,
      );
      if (usabilityDiagnostic !== null) reasonDiagnostics.push(usabilityDiagnostic);
      model = findAdvertisedModel(provider, profile.modelSelection.model) ?? null;
      if (model === null) {
        reasonDiagnostics.push({
          code: "model_not_advertised",
          instanceId: provider.instanceId,
          model: profile.modelSelection.model,
        });
      }
    }
  } else {
    const candidates = deepSeekCandidates(providers, input.settings, input.projectId);
    const candidate = candidates[0];
    if (candidate === undefined) {
      const providersWithModels = providers.filter((entry) => entry.models.length > 0);
      reasonDiagnostics.push(
        providersWithModels.length === 0
          ? { code: "no_provider_models" }
          : { code: "no_deepseek_model" },
      );
    } else {
      provider = candidate.provider;
      model = candidate.model;
    }
  }

  if (provider === null || model === null || reasonDiagnostics.length > 0) {
    return unavailableResolution({ profile, reasonDiagnostics });
  }

  const baseSelection =
    profile.modelSelection ?? createModelSelection(provider.instanceId, model.slug);
  const warningDiagnostics: Array<ExecutionProfileDiagnostic> = [];
  const resolvedOptions = resolveOptions({
    model,
    selection: baseSelection,
    preference: profile.reasoningPreference,
    warningDiagnostics,
  });
  const runtime = resolveRuntimeMode(provider, profile.runtimeMode, warningDiagnostics);
  return {
    profile,
    status: "ready",
    reasons: [],
    warnings: warningDiagnostics.map(executionProfileDiagnosticMessage),
    reasonDiagnostics: [],
    warningDiagnostics,
    modelSelection: createModelSelection(provider.instanceId, model.slug, resolvedOptions.options),
    provider,
    model,
    reasoning: resolvedOptions.reasoning,
    runtimeMode: runtime.mode,
    runtimeModeAdjusted: runtime.adjusted,
    interactionMode: profile.interactionMode,
  };
}

export function resolveExecutionProfiles(input: {
  readonly profiles: ReadonlyArray<ExecutionProfile>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: ProjectId | null;
  readonly cwd?: string | null | undefined;
}): ReadonlyArray<ExecutionProfileResolution> {
  return input.profiles.map((profile) =>
    resolveExecutionProfile({
      profile,
      providers: input.providers,
      settings: input.settings,
      projectId: input.projectId,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    }),
  );
}

export interface ExecutionProfileContextPayload {
  readonly profileId: string;
  readonly name: string;
  readonly role: ExecutionProfileRole;
  readonly instructions: string;
}

function executionProfileContextRecord(
  profile: Pick<ExecutionProfile, "id" | "name" | "role" | "instructions">,
): UnknownContextRecord {
  return {
    version: 1,
    contextId: ComposerContextId.make(EXECUTION_PROFILE_CONTEXT_KIND),
    label: profile.name,
    kind: EXECUTION_PROFILE_CONTEXT_KIND,
    payload: {
      profileId: profile.id,
      name: profile.name,
      role: profile.role,
      instructions: profile.instructions,
    } satisfies ExecutionProfileContextPayload,
  };
}

export function mergeExecutionProfileContext(
  context: OrchestrationMessageContext | undefined,
  profile: Pick<ExecutionProfile, "id" | "name" | "role" | "instructions">,
): OrchestrationMessageContext {
  const record = executionProfileContextRecord(profile);
  const retained = (context?.records ?? []).filter(
    (candidate) => candidate.kind !== EXECUTION_PROFILE_CONTEXT_KIND,
  );
  const records = [...retained.slice(-(COMPOSER_CONTEXT_MAX_RECORDS - 1)), record];
  return {
    version: 1,
    ...(context?.guest === undefined ? {} : { guest: context.guest }),
    records,
  };
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatExecutionProfilePrompt(
  profile: Pick<ExecutionProfile, "name" | "role" | "instructions">,
): string {
  const instructions = profile.instructions.trim();
  const attributes = `name="${escapeAttribute(profile.name.trim())}" role="${profile.role}"`;
  return instructions.length === 0
    ? `<execution_profile ${attributes} />`
    : `<execution_profile ${attributes}>\n${instructions}\n</execution_profile>`;
}

export function applyExecutionProfileToPrompt(
  prompt: string,
  profile: Pick<ExecutionProfile, "name" | "role" | "instructions">,
): string {
  if (isNativeSlashCommandPrompt(prompt)) return prompt;
  return `${formatExecutionProfilePrompt(profile)}\n\n${prompt}`;
}
