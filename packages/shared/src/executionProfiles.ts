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

export interface ExecutionProfileReasoningResolution {
  readonly preference: ExecutionReasoningPreference;
  readonly descriptorId: string | null;
  readonly value: string | boolean | null;
  readonly label: string | null;
}

export interface ExecutionProfileResolution {
  readonly profile: ExecutionProfile;
  readonly status: "ready" | "unavailable";
  readonly reasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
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

function providerUsabilityReason(
  provider: ServerProvider,
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
  projectId: ProjectId | null,
): string | null {
  if (!resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId)) {
    return `Provider instance ${provider.instanceId} is disabled for this project.`;
  }
  if (!isProviderAvailable(provider)) {
    return provider.unavailableReason ?? `Provider instance ${provider.instanceId} is unavailable.`;
  }
  if (!provider.installed) {
    return `Provider instance ${provider.instanceId} is not installed.`;
  }
  if (provider.status === "error" || provider.status === "disabled") {
    return (
      provider.message ?? `Provider instance ${provider.instanceId} has status ${provider.status}.`
    );
  }
  if (provider.auth.status === "unauthenticated") {
    return `Provider instance ${provider.instanceId} is not authenticated.`;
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
    if (providerUsabilityReason(provider, settings, projectId) !== null) return;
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
  const selectable =
    descriptor.promptInjectedValues === undefined || descriptor.promptInjectedValues.length === 0
      ? descriptor.options
      : descriptor.options.filter(
          (option) => !descriptor.promptInjectedValues?.includes(option.id),
        );
  return selectable.length > 0 ? selectable : descriptor.options;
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
      return Math.max(0, Math.round((count - 1) * 0.25));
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
  readonly warnings: Array<string>;
}): {
  readonly selection: ProviderOptionSelection | undefined;
  readonly resolution: ExecutionProfileReasoningResolution;
} {
  const { descriptor, preference, existing, warnings } = input;
  if (descriptor === undefined) {
    if (preference !== "backend-default") {
      warnings.push(
        "The selected model does not advertise a reasoning control; the backend default is used.",
      );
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
    warnings.push(
      `The reasoning control ${descriptor.id} has no selectable choices; the backend default is used.`,
    );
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
  readonly warnings: Array<string>;
}): {
  readonly options: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly reasoning: ExecutionProfileReasoningResolution;
} {
  const { model, selection, preference, warnings } = input;
  const descriptors = model.capabilities?.optionDescriptors;
  const rawOptions = normalizeOptionSelections(selection.options);
  if (descriptors === undefined) {
    return {
      options: rawOptions.length === 0 ? undefined : rawOptions,
      reasoning: {
        preference,
        descriptorId: rawOptions.find((option) => REASONING_OPTION_IDS.has(option.id))?.id ?? null,
        value: rawOptions.find((option) => REASONING_OPTION_IDS.has(option.id))?.value ?? null,
        label: null,
      },
    };
  }
  const kept = new Map<string, ProviderOptionSelection>();
  for (const option of rawOptions) {
    const descriptor = descriptors.find((candidate) => candidate.id === option.id);
    if (BLOCKED_PROFILE_OPTION_IDS.has(option.id) || descriptor?.role === "mode") {
      warnings.push(`Option ${option.id} controls the agent's own mode and was omitted.`);
      continue;
    }
    if (descriptor === undefined) {
      warnings.push(`The selected model no longer advertises option ${option.id}; it was omitted.`);
      continue;
    }
    if (!descriptorAcceptsSelection(descriptor, option)) {
      warnings.push(
        `Option ${option.id} does not accept ${String(option.value)} on this model; it was omitted.`,
      );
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
    warnings,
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
  warnings: Array<string>,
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
  warnings.push(
    `Provider instance ${provider?.instanceId ?? "unknown"} does not offer runtime mode ${requested}; ${fallback} is used instead.`,
  );
  return { mode: fallback, adjusted: true };
}

function unavailableResolution(input: {
  readonly profile: ExecutionProfile;
  readonly reasons: ReadonlyArray<string>;
  readonly warnings?: ReadonlyArray<string>;
}): ExecutionProfileResolution {
  return {
    profile: input.profile,
    status: "unavailable",
    reasons: input.reasons,
    warnings: input.warnings ?? [],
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
  const reasons: Array<string> = [];

  if (profile.modelSelection !== null) {
    provider =
      providers.find((candidate) => candidate.instanceId === profile.modelSelection?.instanceId) ??
      null;
    if (provider === null) {
      reasons.push(
        `Provider instance ${profile.modelSelection.instanceId} is not registered in this environment.`,
      );
    } else {
      const usabilityReason = providerUsabilityReason(provider, input.settings, input.projectId);
      if (usabilityReason !== null) reasons.push(usabilityReason);
      model = findAdvertisedModel(provider, profile.modelSelection.model) ?? null;
      if (model === null) {
        reasons.push(
          `Model ${profile.modelSelection.model} is not advertised by provider ${provider.instanceId}.`,
        );
      }
    }
  } else {
    const candidates = deepSeekCandidates(providers, input.settings, input.projectId);
    const candidate = candidates[0];
    if (candidate === undefined) {
      const providersWithModels = providers.filter((entry) => entry.models.length > 0);
      reasons.push(
        providersWithModels.length === 0
          ? "No provider with advertised models is available. Configure a provider or pin a model in the profile."
          : "No available provider advertises a DeepSeek model. Configure a DeepSeek model or pin one in the profile.",
      );
    } else {
      provider = candidate.provider;
      model = candidate.model;
    }
  }

  if (provider === null || model === null || reasons.length > 0) {
    return unavailableResolution({ profile, reasons });
  }

  const baseSelection =
    profile.modelSelection ?? createModelSelection(provider.instanceId, model.slug);
  const warnings: Array<string> = [];
  const resolvedOptions = resolveOptions({
    model,
    selection: baseSelection,
    preference: profile.reasoningPreference,
    warnings,
  });
  const runtime = resolveRuntimeMode(provider, profile.runtimeMode, warnings);
  return {
    profile,
    status: "ready",
    reasons: [],
    warnings,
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

export function executionProfileContextRecord(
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

export function formatExecutionProfilePrompt(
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
  return `${formatExecutionProfilePrompt(profile)}\n\n${prompt}`;
}
