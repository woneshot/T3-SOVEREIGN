import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ExecutionProfileId, ProjectId, UnifiedSettings } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import type { Dispatch } from "react";
import { useEffect } from "react";
import type { ComposerThreadTarget, DraftSessionState } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  draftExecutionProfileNeedsSync,
  resolveDraftExecutionProfile,
} from "../../lib/executionProfileDraft";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import {
  type EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  type ServerProvider,
  type ThreadId,
  RuntimeMode,
} from "@t3tools/contracts";
import type { deriveThreadStructureRuntime } from "@t3tools/client-runtime/state/thread-execution";
import { type SetStateAction } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toastManager } from "../ui/toast";
import { resolveAppModelSelectionForInstance } from "../../modelSelection";
import { executionProfileDiagnosticTexts } from "../executionProfileDiagnostics";
import {
  draftModelSelectionApplies,
  resolveNewDraftStartFromOrigin,
  threadHasStarted,
} from "../../lib/chatThreadActions";
import {
  composerTargetKey,
  useComposerDraftExecutionProfileId,
  type DraftThreadEnvMode,
  isSameModel,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { cancelHeldComposerSend } from "./preparingComposerImages";
import {
  getStartedThreadModelChangeBlockReason,
  deriveLockedProvider,
  makeModelDisabledReason,
} from "../ChatView.logic";
interface ComposerSelectionInput {
  readonly environmentId: EnvironmentId;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly draftThread: DraftSessionState | null;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly activeRuntime: ReturnType<typeof deriveThreadStructureRuntime>;
  readonly activeProjectSettings: {
    readonly settings: { readonly newWorktreesStartFromOrigin: boolean };
  };
  readonly activeProjectId: ProjectId | null;
  readonly workspaceCwd: string | null;
  readonly settings: UnifiedSettings;
  readonly providerStatuses: ReadonlyArray<ServerProvider>;
  readonly lockedProvider: ReturnType<typeof deriveLockedProvider>;
  readonly supportsProviderSwitchingViaHandoff: boolean;
  readonly multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  readonly runtimeMode: RuntimeMode;
  readonly isLocalDraftThread: boolean;
  readonly canOverrideServerThreadEnvMode: boolean;
  readonly setPendingServerThreadEnvModeEntry: Dispatch<
    SetStateAction<{ readonly threadId: ThreadId; readonly mode: DraftThreadEnvMode } | null>
  >;
  readonly setPendingServerThreadStartFromOriginByThreadId: Dispatch<
    SetStateAction<Record<string, boolean>>
  >;
  readonly scheduleComposerFocus: () => void;
}

/**
 * The composer's choices for the next turn: provider and model, runtime mode,
 * and where a new thread runs (local or a new worktree, from the remote's tip or not).
 */
export function useComposerSelection(input: ComposerSelectionInput) {
  const {
    environmentId,
    composerDraftTarget,
    draftThread,
    activeThread,
    activeRuntime,
    activeProjectSettings,
    activeProjectId,
    workspaceCwd,
    settings,
    providerStatuses,
    lockedProvider,
    supportsProviderSwitchingViaHandoff,
    multipleModelSelections,
    runtimeMode,
    isLocalDraftThread,
    canOverrideServerThreadEnvMode,
    setPendingServerThreadEnvModeEntry,
    setPendingServerThreadStartFromOriginByThreadId,
    scheduleComposerFocus,
  } = input;
  const messages = useMessages();
  const navigate = useNavigate();
  const setStickyComposerModelSelection = useComposerDraftStore(
    (store) => store.setStickyModelSelection,
  );
  const setComposerDraftModelSelection = useComposerDraftStore((store) => store.setModelSelection);
  const setComposerDraftRuntimeMode = useComposerDraftStore((store) => store.setRuntimeMode);
  const setComposerDraftExecutionProfileId = useComposerDraftStore(
    (store) => store.setExecutionProfileId,
  );
  const applyComposerExecutionProfile = useComposerDraftStore(
    (store) => store.applyExecutionProfile,
  );
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const applyThreadModelPick = useApplyThreadModelPick();
  const selectedExecutionProfileId = useComposerDraftExecutionProfileId(composerDraftTarget);

  const handleRuntimeModeChange = (mode: RuntimeMode) => {
    if (mode === runtimeMode) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    setComposerDraftExecutionProfileId(composerDraftTarget, null);
    setComposerDraftRuntimeMode(composerDraftTarget, mode);
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, { runtimeMode: mode });
    }
    scheduleComposerFocus();
  };
  const handleRuntimeModeChangeStable = useStableCallback(handleRuntimeModeChange);

  const openProviderSetup = (instanceId: ProviderInstanceId) => {
    void navigate({
      to: "/settings/providers",
      search: { environmentId, instanceId },
    });
  };
  const openProviderSetupStable = useStableCallback(openProviderSetup);

  // Keyed on the fields it reads: the thread and runtime objects change with
  // every streamed event, and a new function re-renders the whole model picker.
  const hasStartedSession = activeRuntime !== null;
  const runtimeProviderInstanceId = activeRuntime?.providerInstanceId ?? null;
  const currentModelSelection = activeThread?.modelSelection ?? null;
  const getModelDisabledReason = makeModelDisabledReason(
    currentModelSelection
      ? {
          hasStartedSession,
          supportsProviderSwitchingViaHandoff,
          currentModelSelection,
          currentProviderInstanceId: runtimeProviderInstanceId,
        }
      : null,
    messages,
  );

  const onProviderModelSelect = (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => {
    if (!activeThread) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    const entry = providerStatuses.find((snapshot) => snapshot.instanceId === instanceId);
    const resolvedDriverKind = entry?.driver ?? null;
    if (
      !supportsProviderSwitchingViaHandoff &&
      lockedProvider !== null &&
      resolvedDriverKind !== null &&
      resolvedDriverKind !== lockedProvider
    ) {
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    if (
      !supportsProviderSwitchingViaHandoff &&
      lockedProvider !== null &&
      activeRuntime?.providerInstanceId
    ) {
      const currentEntry = providerStatuses.find(
        (snapshot) => snapshot.instanceId === activeRuntime.providerInstanceId,
      );
      if (
        currentEntry?.continuation?.groupKey &&
        entry?.continuation?.groupKey &&
        currentEntry.continuation.groupKey !== entry.continuation.groupKey
      ) {
        if (options?.focusComposer !== false) scheduleComposerFocus();
        return;
      }
    }
    // The picker lists an unavailable or hidden model only as the active selection, so re-picking keeps it.
    const resolvedModel = resolveAppModelSelectionForInstance(
      instanceId,
      settings,
      providerStatuses,
      model,
      {
        preserveUnavailableSelection: true,
        preserveHiddenSelection:
          threadHasStarted(activeThread) &&
          activeThread.modelSelection.instanceId === instanceId &&
          activeThread.modelSelection.model === model,
      },
    );
    const storedDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    const draft = draftModelSelectionApplies(storedDraft, threadHasStarted(activeThread))
      ? storedDraft
      : null;
    const shownInstanceId =
      draft?.activeProvider ??
      activeRuntime?.providerInstanceId ??
      activeThread.modelSelection.instanceId;
    const shownSelection =
      draft?.modelSelectionByProvider[shownInstanceId] ?? activeThread.modelSelection;
    if (
      !resolvedModel ||
      (instanceId === shownInstanceId &&
        shownSelection.instanceId === instanceId &&
        shownSelection.model === resolvedModel)
    ) {
      // Re-picking the shown model keeps its options and saves it again if that save failed.
      if (resolvedModel && !isLocalDraftThread) applyThreadModelPick(composerDraftTarget);
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    const rememberedOptions =
      useComposerDraftStore.getState().stickyOptionsByModelByProvider[instanceId]?.[resolvedModel];
    const threadSelection = activeThread.modelSelection;
    // This pick replaces the stored options, so the thread's own model carries them over.
    const pickOptions =
      rememberedOptions !== undefined && rememberedOptions.length > 0
        ? rememberedOptions
        : threadSelection.instanceId === instanceId &&
            entry !== undefined &&
            isSameModel(
              { providers: providerStatuses, selectedProvider: entry.driver, settings },
              threadSelection,
              { instanceId, model: resolvedModel },
            )
          ? threadSelection.options
          : undefined;
    const nextModelSelection: ModelSelection =
      pickOptions !== undefined && pickOptions.length > 0
        ? { instanceId, model: resolvedModel, options: [...pickOptions] }
        : { instanceId, model: resolvedModel };
    const modelChangeBlockReason = getStartedThreadModelChangeBlockReason({
      hasStartedSession: activeRuntime !== null,
      supportsProviderSwitchingViaHandoff,
      currentModelSelection: activeThread.modelSelection,
      currentProviderInstanceId: activeRuntime?.providerInstanceId ?? null,
      nextModelSelection,
    });
    if (modelChangeBlockReason) {
      toastManager.add({
        type: "warning",
        title: modelChangeBlockReason.title,
        description: modelChangeBlockReason.description,
      });
      if (options?.focusComposer !== false) scheduleComposerFocus();
      return;
    }
    setComposerDraftExecutionProfileId(composerDraftTarget, null);
    setComposerDraftModelSelection(composerDraftTarget, nextModelSelection, {
      explicit: true,
      replaceOptions: true,
    });
    setStickyComposerModelSelection(nextModelSelection);
    if (!isLocalDraftThread) applyThreadModelPick(composerDraftTarget);
    if (options?.focusComposer !== false) scheduleComposerFocus();
  };
  const onProviderModelSelectStable = useStableCallback(onProviderModelSelect);
  const applyExecutionProfile = (profileId: ExecutionProfileId | null) => {
    if (profileId === null) {
      setComposerDraftExecutionProfileId(composerDraftTarget, null);
      scheduleComposerFocus();
      return;
    }
    const profile = settings.executionProfiles.find((candidate) => candidate.id === profileId);
    if (profile === undefined) {
      setComposerDraftExecutionProfileId(composerDraftTarget, null);
      toastManager.add({
        type: "error",
        title: messages(msg("Execution profile not found")),
        description: messages(
          msg("This profile was removed. Open execution profile settings to choose another."),
        ),
      });
      return;
    }
    const resolution = resolveDraftExecutionProfile({
      profile,
      providers: providerStatuses,
      settings,
      projectId: activeProjectId,
      cwd: workspaceCwd,
    });
    if (resolution.status !== "ready" || resolution.modelSelection === null) {
      toastManager.add({
        type: "error",
        title: messages(msg`${{ profile: profile.name }} cannot run`),
        description: executionProfileDiagnosticTexts(resolution.reasonDiagnostics, messages).join(
          " ",
        ),
      });
      return;
    }
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    if (activeThread) {
      const modelChangeBlockReason = getStartedThreadModelChangeBlockReason({
        hasStartedSession: activeRuntime !== null,
        supportsProviderSwitchingViaHandoff,
        currentModelSelection: activeThread.modelSelection,
        currentProviderInstanceId: activeRuntime?.providerInstanceId ?? null,
        nextModelSelection: resolution.modelSelection,
      });
      if (modelChangeBlockReason) {
        toastManager.add({
          type: "warning",
          title: modelChangeBlockReason.title,
          description: modelChangeBlockReason.description,
        });
        return;
      }
    }
    applyComposerExecutionProfile(composerDraftTarget, {
      executionProfileId: profile.id,
      modelSelection: resolution.modelSelection,
      runtimeMode: resolution.runtimeMode,
      interactionMode: resolution.interactionMode,
    });
    setStickyComposerModelSelection(resolution.modelSelection);
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, {
        runtimeMode: resolution.runtimeMode,
        interactionMode: resolution.interactionMode,
      });
    } else {
      applyThreadModelPick(composerDraftTarget);
    }
    if (resolution.warnings.length > 0) {
      toastManager.add({
        type: "warning",
        title: messages(msg`${{ profile: profile.name }} applied with adjustments`),
        description: executionProfileDiagnosticTexts(resolution.warningDiagnostics, messages).join(
          " ",
        ),
      });
    }
    scheduleComposerFocus();
  };
  const applyExecutionProfileStable = useStableCallback(applyExecutionProfile);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Profile edits and provider refreshes must reach the selected draft before its next send.
  useEffect(() => {
    if (selectedExecutionProfileId === null) return;
    const store = useComposerDraftStore.getState();
    const liveDraft = store.getComposerDraft(composerDraftTarget);
    if (liveDraft === null || liveDraft.executionProfileId !== selectedExecutionProfileId) return;
    const profile = settings.executionProfiles.find(
      (candidate) => candidate.id === selectedExecutionProfileId,
    );
    if (profile === undefined) {
      store.setExecutionProfileId(composerDraftTarget, null);
      return;
    }
    const resolution = resolveDraftExecutionProfile({
      profile,
      providers: providerStatuses,
      settings,
      projectId: activeProjectId,
      cwd: workspaceCwd,
    });
    if (resolution.status !== "ready" || resolution.modelSelection === null) return;
    const currentProviderInstanceId =
      runtimeProviderInstanceId ?? currentModelSelection?.instanceId ?? null;
    if (
      hasStartedSession &&
      !supportsProviderSwitchingViaHandoff &&
      currentProviderInstanceId !== null &&
      currentProviderInstanceId !== resolution.modelSelection.instanceId
    ) {
      store.setExecutionProfileId(composerDraftTarget, null);
      return;
    }
    if (!draftExecutionProfileNeedsSync(liveDraft, resolution)) return;
    store.applyExecutionProfile(composerDraftTarget, {
      executionProfileId: profile.id,
      modelSelection: resolution.modelSelection,
      runtimeMode: resolution.runtimeMode,
      interactionMode: resolution.interactionMode,
    });
    if (isLocalDraftThread) {
      store.setDraftThreadContext(composerDraftTarget, {
        runtimeMode: resolution.runtimeMode,
        interactionMode: resolution.interactionMode,
      });
    }
  }, [
    composerDraftTarget,
    selectedExecutionProfileId,
    settings,
    providerStatuses,
    activeProjectId,
    workspaceCwd,
    runtimeProviderInstanceId,
    hasStartedSession,
    currentModelSelection?.instanceId,
    supportsProviderSwitchingViaHandoff,
    isLocalDraftThread,
  ]);
  const onEnvModeChange = (mode: DraftThreadEnvMode) => {
    if (multipleModelSelections !== null) return;
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    if (canOverrideServerThreadEnvMode) {
      if (activeThread) setPendingServerThreadEnvModeEntry({ threadId: activeThread.id, mode });
      scheduleComposerFocus();
      return;
    }
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, {
        envMode: mode,
        workspaceExplicit: true,
        startFromOrigin: resolveNewDraftStartFromOrigin({
          envMode: mode,
          newWorktreesStartFromOrigin: activeProjectSettings.settings.newWorktreesStartFromOrigin,
        }),
        ...(mode === "worktree" && draftThread?.worktreePath ? { worktreePath: null } : {}),
      });
    }
    scheduleComposerFocus();
  };
  const onEnvModeChangeStable = useStableCallback(onEnvModeChange);

  // Reads only the id: the shell changes on every streamed event, and a new handler
  // re-renders the branch toolbar and thread details panel with it.
  const activeThreadId = activeThread?.id;
  const onStartFromOriginChange = (nextStartFromOrigin: boolean) => {
    cancelHeldComposerSend(composerTargetKey(composerDraftTarget));
    if (canOverrideServerThreadEnvMode && activeThreadId !== undefined) {
      setPendingServerThreadStartFromOriginByThreadId((current) =>
        current[activeThreadId] === nextStartFromOrigin
          ? current
          : { ...current, [activeThreadId]: nextStartFromOrigin },
      );
      return;
    }
    if (isLocalDraftThread) {
      setDraftThreadContext(composerDraftTarget, {
        startFromOrigin: nextStartFromOrigin,
        workspaceExplicit: true,
      });
    }
  };
  return {
    getModelDisabledReason,
    applyExecutionProfileStable,
    handleRuntimeModeChangeStable,
    onEnvModeChangeStable,
    onProviderModelSelectStable,
    onStartFromOriginChange,
    openProviderSetupStable,
  };
}
