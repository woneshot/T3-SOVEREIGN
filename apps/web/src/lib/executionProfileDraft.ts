import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type {
  ExecutionProfile,
  ProjectId,
  ServerProvider,
  UnifiedSettings,
} from "@t3tools/contracts";
import {
  resolveExecutionProfile,
  type ExecutionProfileResolution,
} from "@t3tools/shared/executionProfiles";
import * as Equal from "effect/Equal";

import type { ComposerThreadDraftState } from "../composerDraftStore";

type DraftExecutionProfileSettings = Pick<
  UnifiedSettings,
  | "defaultExecutionProfileId"
  | "executionProfiles"
  | "providerInstances"
  | "projectSettingsOverrides"
>;

export interface ResolveDraftExecutionProfileInput {
  readonly profile: ExecutionProfile;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings: Pick<UnifiedSettings, "providerInstances" | "projectSettingsOverrides">;
  readonly projectId: ProjectId | null;
  readonly cwd?: string | null | undefined;
}

export function resolveDraftExecutionProfile(
  input: ResolveDraftExecutionProfileInput,
): ExecutionProfileResolution {
  return resolveExecutionProfile({
    profile: input.profile,
    providers: resolveProvidersForCwd(input.providers, input.cwd),
    settings: input.settings,
    projectId: input.projectId,
    cwd: input.cwd,
  });
}

export function resolveDefaultDraftExecutionProfile(input: {
  readonly settings: DraftExecutionProfileSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly projectId: ProjectId | null;
  readonly cwd?: string | null | undefined;
}): ExecutionProfileResolution | null {
  const profileId = input.settings.defaultExecutionProfileId;
  if (profileId === null) return null;
  const profile = input.settings.executionProfiles.find((candidate) => candidate.id === profileId);
  if (profile === undefined) return null;
  return resolveDraftExecutionProfile({
    profile,
    providers: input.providers,
    settings: input.settings,
    projectId: input.projectId,
    cwd: input.cwd,
  });
}

export function draftExecutionProfileNeedsSync(
  draft: Pick<
    ComposerThreadDraftState,
    "activeProvider" | "modelSelectionByProvider" | "runtimeMode" | "interactionMode"
  >,
  resolution: ExecutionProfileResolution,
): boolean {
  if (resolution.status !== "ready" || resolution.modelSelection === null) return false;
  const selection = resolution.modelSelection;
  const currentSelection =
    draft.activeProvider === selection.instanceId
      ? draft.modelSelectionByProvider[selection.instanceId]
      : undefined;
  return (
    !Equal.equals(currentSelection, selection) ||
    draft.runtimeMode !== resolution.runtimeMode ||
    draft.interactionMode !== resolution.interactionMode
  );
}
