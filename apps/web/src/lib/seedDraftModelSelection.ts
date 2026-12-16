import type { ScopedProjectRef } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";
import { hasExplicitComposerModelSelection } from "./chatThreadActions";
import { resolveDefaultDraftExecutionProfile } from "./executionProfileDraft";

export function seedDraftExecutionProfile(
  draftId: DraftId,
  projectRef: ScopedProjectRef,
  cwd?: string | null,
): boolean {
  const store = useComposerDraftStore.getState();
  if (hasExplicitComposerModelSelection(store.getComposerDraft(draftId))) return false;
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  if (!settings) return false;
  const resolution = resolveDefaultDraftExecutionProfile({
    settings,
    providers: readEnvironmentProviders(projectRef.environmentId) ?? [],
    projectId: projectRef.projectId,
    cwd: cwd ?? project?.workspaceRoot ?? null,
  });
  if (resolution === null || resolution.status !== "ready" || resolution.modelSelection === null) {
    return false;
  }
  store.applyExecutionProfile(draftId, {
    executionProfileId: resolution.profile.id,
    modelSelection: resolution.modelSelection,
    runtimeMode: resolution.runtimeMode,
    interactionMode: resolution.interactionMode,
  });
  store.setDraftThreadContext(draftId, {
    runtimeMode: resolution.runtimeMode,
    interactionMode: resolution.interactionMode,
  });
  return true;
}

/** Gives a draft that moved project or machine the model a new thread there would start with. */
export function seedDraftModelSelection(draftId: DraftId, projectRef: ScopedProjectRef): void {
  const store = useComposerDraftStore.getState();
  if (hasExplicitComposerModelSelection(store.getComposerDraft(draftId))) return;
  store.applyStickyState(draftId);
  if (seedDraftExecutionProfile(draftId, projectRef)) return;
  const project = readProject(projectRef);
  const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  const providers = readEnvironmentProviders(projectRef.environmentId) ?? [];
  const defaultSelection = settings
    ? resolveProjectSettings(settings, projectRef.projectId, project ?? undefined).settings
        .defaultModelSelection
    : (project?.defaultModelSelection ?? null);
  const resolution = resolveNewThreadModelSelection({
    defaultSelection:
      defaultSelection ??
      (useComposerDraftStore.getState().stickyActiveProvider !== null || !settings
        ? null
        : resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId)),
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  const selection = resolution.fallback ? resolution.selection : defaultSelection;
  if (selection) store.setModelSelection(draftId, selection, { replaceOptions: true });
}
