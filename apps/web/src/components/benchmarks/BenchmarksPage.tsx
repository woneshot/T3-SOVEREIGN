import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  BENCHMARK_MAX_ATTEMPTS_PER_RUN,
  BENCHMARK_MAX_THREADS_PER_RUN,
  BENCHMARK_REPEATS_MAX,
  type BenchmarkAttemptId,
  type BenchmarkAttemptUpdateInput,
  type BenchmarkRunId,
  type BenchmarkSuite,
  type BenchmarkSuiteId,
  type BenchmarkSuiteUpsertInput,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { FlaskConicalIcon, PlayIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { ExecutionEnvironmentSelect } from "~/components/execution/ExecutionEnvironmentSelect";
import { useExecutionEnvironment } from "~/components/execution/useExecutionEnvironment";
import { isElectron } from "~/env";
import { useClientSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { withKnownWorkspaceModels } from "~/lib/executionProfileProviders";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { benchmarkEnvironment } from "~/state/benchmarks";
import { useAllEnvironmentProjectSnapshotsReady, useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment, EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { BenchmarkRunDetailView } from "./BenchmarkRunDetail";
import {
  BENCHMARK_RUN_STATUS_LABELS,
  BENCHMARK_RUN_STATUS_TONES,
  isActiveBenchmarkRunStatus,
} from "./benchmarkLabels";
import { BenchmarkSuiteEditor } from "./BenchmarkSuiteEditor";

function projectKey(project: { readonly environmentId: EnvironmentId; readonly id: ProjectId }) {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

function CenteredState(props: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
      {props.children}
    </div>
  );
}

export function BenchmarksPage() {
  const selection = useExecutionEnvironment();

  return (
    <SidebarInset
      {...workspaceAreaProps("benchmarks", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-benchmarks-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <FlaskConicalIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Benchmark Lab</T>
          </h1>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ExecutionEnvironmentSelect
            environments={selection.environments}
            environmentId={selection.environmentId}
            onSelect={selection.selectEnvironment}
          />
        </div>
      </WorkspacePageHeader>

      {!selection.isReady ? (
        <CenteredState>
          <Spinner size="sm" />
          <T>Loading…</T>
        </CenteredState>
      ) : selection.environmentId === null ? (
        <CenteredState>
          <T>No environment permits orchestration read access.</T>
        </CenteredState>
      ) : (
        <BenchmarksLive key={selection.environmentId} environmentId={selection.environmentId} />
      )}
    </SidebarInset>
  );
}

function BenchmarksLive(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const projectsReady = useAllEnvironmentProjectSnapshotsReady();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const settings = useEnvironmentSettings(props.environmentId);
  const providers = withKnownWorkspaceModels(
    useEnvironmentProviders().get(props.environmentId) ?? EMPTY_SERVER_PROVIDERS,
  );
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const canRun = useEnvironmentScope(props.environmentId, AuthTerminalOperateScope);

  const upsertSuiteCommand = useAtomCommand(benchmarkEnvironment.upsertSuite, {
    reportFailure: false,
  });
  const deleteSuiteCommand = useAtomCommand(benchmarkEnvironment.deleteSuite, {
    reportFailure: false,
  });
  const startRunCommand = useAtomCommand(benchmarkEnvironment.startRun, {
    reportFailure: false,
  });
  const cancelRunCommand = useAtomCommand(benchmarkEnvironment.cancelRun, {
    reportFailure: false,
  });
  const updateAttemptCommand = useAtomCommand(benchmarkEnvironment.updateAttempt, {
    reportFailure: false,
  });
  const deleteRunCommand = useAtomCommand(benchmarkEnvironment.deleteRun, {
    reportFailure: false,
  });

  const activeProjects = projects
    .filter(
      (project) =>
        project.environmentId === props.environmentId &&
        project.archivedAt == null &&
        project.isScratch !== true,
    )
    .toSorted((left, right) =>
      resolveProjectDisplayTitle(left, projects, groupingSettings).localeCompare(
        resolveProjectDisplayTitle(right, projects, groupingSettings),
      ),
    );
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [selectedSuiteId, setSelectedSuiteId] = useState<BenchmarkSuiteId | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<BenchmarkRunId | null>(null);
  const [creatingNewSuite, setCreatingNewSuite] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorSession, setEditorSession] = useState(0);
  const [repeats, setRepeats] = useState("1");
  const [runLabel, setRunLabel] = useState("");
  const [savingSuite, setSavingSuite] = useState(false);
  const [startingRun, setStartingRun] = useState(false);

  const selectedProject =
    activeProjects.find((project) => projectKey(project) === selectedProjectKey) ??
    activeProjects[0] ??
    null;

  const query = useEnvironmentQuery(
    selectedProject === null
      ? null
      : serverEnvironment.benchmarks({
          environmentId: props.environmentId,
          input: {
            projectId: selectedProject.id,
            ...(selectedSuiteId === null ? {} : { suiteId: selectedSuiteId }),
            ...(selectedRunId === null ? {} : { runId: selectedRunId }),
          },
        }),
  );
  const snapshot = query.data;

  if (!projectsReady) {
    return (
      <CenteredState>
        <Spinner size="sm" />
        <T>Loading projects…</T>
      </CenteredState>
    );
  }
  if (selectedProject === null) {
    return (
      <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-3 px-6 text-center">
        <FlaskConicalIcon aria-hidden="true" className="size-7 text-muted-foreground/60" />
        <h2 className="text-base font-medium text-foreground">
          <T>No projects yet</T>
        </h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          <T>Add a Git project to compare execution profiles and team presets.</T>
        </p>
        <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
          <T>Add project</T>
        </Button>
      </div>
    );
  }

  const selectedProjectTitle = resolveProjectDisplayTitle(
    selectedProject,
    projects,
    groupingSettings,
  );
  const suites = snapshot?.suites ?? [];
  const selectedSuite = creatingNewSuite ? null : (snapshot?.selectedSuite ?? null);
  const runs = snapshot?.runs ?? [];
  const selectedRun = snapshot?.selectedRun ?? null;
  const activeRun = runs.some((run) => isActiveBenchmarkRunStatus(run.status));
  const profiles = settings.executionProfiles;
  const teamPresets = settings.teamPresets;
  const repeatCount = Number(repeats);
  const memberCountForVariant = (variant: BenchmarkSuite["variants"][number]) => {
    const target = variant.target;
    if (target.kind === "executionProfile") return 1;
    const presetId = target.teamPresetId;
    return teamPresets.find((preset) => preset.id === presetId)?.members.length ?? 0;
  };
  const attemptEstimate =
    selectedSuite === null
      ? 0
      : selectedSuite.tasks.length * selectedSuite.variants.length * repeatCount;
  const threadEstimate =
    selectedSuite === null
      ? 0
      : selectedSuite.tasks.length *
        selectedSuite.variants.reduce(
          (total, variant) => total + memberCountForVariant(variant),
          0,
        ) *
        repeatCount;
  const runLimitsExceeded =
    attemptEstimate > BENCHMARK_MAX_ATTEMPTS_PER_RUN ||
    threadEstimate > BENCHMARK_MAX_THREADS_PER_RUN;
  const canStartRun =
    canOperate &&
    canRun &&
    selectedSuite !== null &&
    !creatingNewSuite &&
    !editorDirty &&
    !activeRun &&
    !runLimitsExceeded &&
    attemptEstimate > 0 &&
    !startingRun;

  const confirmDiscard = () =>
    !editorDirty || window.confirm(gt`Discard unsaved benchmark changes?`);

  const selectProject = (nextKey: string | null) => {
    if (nextKey === null || nextKey === projectKey(selectedProject)) return;
    if (!confirmDiscard()) return;
    setSelectedProjectKey(nextKey);
    setSelectedSuiteId(null);
    setSelectedRunId(null);
    setCreatingNewSuite(false);
    setEditorDirty(false);
    setEditorSession((session) => session + 1);
  };

  const selectSuite = (suiteId: BenchmarkSuiteId) => {
    if (!confirmDiscard()) return;
    setCreatingNewSuite(false);
    setSelectedSuiteId(suiteId);
    setSelectedRunId(null);
    setEditorDirty(false);
    setEditorSession((session) => session + 1);
  };

  const startNewSuite = () => {
    if (!confirmDiscard()) return;
    setCreatingNewSuite(true);
    setEditorDirty(false);
    setEditorSession((session) => session + 1);
  };

  const reportCommandFailure = (
    title: string,
    result: Parameters<typeof squashAtomCommandFailure>[0],
  ) => {
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? gt`The benchmark request failed.`,
    });
  };

  const saveSuite = async (input: BenchmarkSuiteUpsertInput): Promise<BenchmarkSuite | null> => {
    setSavingSuite(true);
    try {
      const result = await upsertSuiteCommand({
        environmentId: props.environmentId,
        input,
      });
      if (result._tag === "Failure") {
        reportCommandFailure(gt`Could not save benchmark suite`, result);
        return null;
      }
      setCreatingNewSuite(false);
      setSelectedSuiteId(result.value.id);
      if (creatingNewSuite) setSelectedRunId(null);
      setEditorDirty(false);
      toastManager.add({
        type: "success",
        title: gt`Benchmark suite saved`,
      });
      return result.value;
    } finally {
      setSavingSuite(false);
    }
  };

  const deleteSuite = async (suiteId: BenchmarkSuiteId) => {
    const result = await deleteSuiteCommand({
      environmentId: props.environmentId,
      input: { suiteId },
    });
    if (result._tag === "Failure") {
      reportCommandFailure(gt`Could not delete benchmark suite`, result);
      return;
    }
    setSelectedSuiteId(null);
    setSelectedRunId(null);
    setCreatingNewSuite(false);
    setEditorSession((session) => session + 1);
    toastManager.add({
      type: "success",
      title: gt`Benchmark suite deleted`,
    });
  };

  const startRun = async () => {
    if (!canStartRun || selectedSuite === null || startingRun) return;
    setStartingRun(true);
    try {
      const result = await startRunCommand({
        environmentId: props.environmentId,
        input: {
          suiteId: selectedSuite.id,
          repeats: repeatCount,
          ...(runLabel.trim().length === 0 ? {} : { label: runLabel.trim() }),
        },
      });
      if (result._tag === "Failure") {
        reportCommandFailure(gt`Could not start benchmark run`, result);
        return;
      }
      setSelectedSuiteId(result.value.run.suiteId);
      setSelectedRunId(result.value.run.id);
      setRunLabel("");
      toastManager.add({
        type: "success",
        title: gt`Benchmark run started`,
      });
    } finally {
      setStartingRun(false);
    }
  };

  const cancelRun = async () => {
    if (selectedRun === null) return;
    const result = await cancelRunCommand({
      environmentId: props.environmentId,
      input: { runId: selectedRun.run.id },
    });
    if (result._tag === "Failure") {
      reportCommandFailure(gt`Could not cancel benchmark run`, result);
    }
  };

  const deleteRun = async () => {
    if (selectedRun === null) return;
    const result = await deleteRunCommand({
      environmentId: props.environmentId,
      input: { runId: selectedRun.run.id },
    });
    if (result._tag === "Failure") {
      reportCommandFailure(gt`Could not delete benchmark run`, result);
      return;
    }
    setSelectedRunId(null);
    toastManager.add({
      type: "success",
      title: gt`Benchmark run deleted`,
    });
  };

  const updateAttempt = async (
    attemptId: BenchmarkAttemptId,
    update: Omit<BenchmarkAttemptUpdateInput, "runId" | "attemptId">,
  ) => {
    if (selectedRun === null) return;
    const result = await updateAttemptCommand({
      environmentId: props.environmentId,
      input: {
        runId: selectedRun.run.id,
        attemptId,
        ...update,
      },
    });
    if (result._tag === "Failure") {
      reportCommandFailure(gt`Could not update benchmark review`, result);
    }
  };

  if (query.error !== null && snapshot === null) {
    return (
      <CenteredState>
        <div className="flex max-w-md flex-col items-center gap-2">
          <p className="text-xs text-destructive">{query.error}</p>
          <Button size="xs" variant="outline" onClick={query.refresh}>
            <RefreshCwIcon aria-hidden="true" />
            <T>Retry</T>
          </Button>
        </div>
      </CenteredState>
    );
  }
  if (snapshot === null) {
    return (
      <CenteredState>
        <Spinner size="sm" />
        <T>Loading benchmark lab…</T>
      </CenteredState>
    );
  }

  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 p-3 sm:p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="w-full min-w-0 sm:w-80">
            <Select
              value={projectKey(selectedProject)}
              onValueChange={(value) => selectProject(value)}
            >
              <SelectTrigger size="sm" className="w-full" aria-label={gt`Benchmark project`}>
                <span className="flex min-w-0 items-center gap-2">
                  <ProjectFavicon project={selectedProject} className="size-4" defer />
                  <SelectValue>
                    <span className="truncate">{selectedProjectTitle}</span>
                  </SelectValue>
                </span>
              </SelectTrigger>
              <SelectPopup align="start">
                {activeProjects.map((project) => (
                  <SelectItem key={projectKey(project)} value={projectKey(project)}>
                    {resolveProjectDisplayTitle(project, projects, groupingSettings)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
            {selectedProject.workspaceRoot}
          </span>
          {!canOperate ? (
            <span className="text-2xs text-muted-foreground">
              <T>This connection can view benchmarks but cannot change them.</T>
            </span>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(22rem,0.95fr)_minmax(0,1.15fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <section className="min-w-0 rounded-lg border border-border bg-background/40">
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <div className="min-w-0">
                  <h2 className="text-xs font-medium text-foreground">
                    <T>Suites</T>
                  </h2>
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    <T>Reproducible tasks and compared targets for this project.</T>
                  </p>
                </div>
                <Button size="xs" variant="outline" disabled={!canOperate} onClick={startNewSuite}>
                  <PlusIcon aria-hidden="true" />
                  <T>New suite</T>
                </Button>
              </div>
              {suites.length === 0 ? (
                <p className="px-3 py-4 text-xs text-muted-foreground">
                  <T>No benchmark suites yet. Define one on the right.</T>
                </p>
              ) : (
                <ul className="flex list-none flex-col gap-1 p-2">
                  {suites.map((suite) => {
                    const active = !creatingNewSuite && selectedSuite?.id === suite.id;
                    return (
                      <li key={suite.id}>
                        <button
                          type="button"
                          className={`flex w-full min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? "border-primary/45 bg-primary/8"
                              : "border-transparent hover:border-border hover:bg-background/60"
                          }`}
                          onClick={() => selectSuite(suite.id)}
                        >
                          <span className="flex min-w-0 items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {suite.title}
                            </span>
                            <span className="shrink-0 text-2xs text-muted-foreground">
                              {suite.taskCount} × {suite.variantCount}
                            </span>
                          </span>
                          {suite.description.length > 0 ? (
                            <span className="line-clamp-2 text-2xs text-muted-foreground">
                              {suite.description}
                            </span>
                          ) : null}
                          <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                            <span>{suite.baseRef}</span>
                            <span>·</span>
                            <RelativeTime timestamp={suite.updatedAt} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <BenchmarkSuiteEditor
              key={`${selectedProject.id}:${editorSession}`}
              suite={selectedSuite}
              project={selectedProject}
              profiles={profiles}
              teamPresets={teamPresets}
              providers={providers}
              settings={settings}
              canWrite={canOperate}
              saving={savingSuite}
              onSave={saveSuite}
              onDelete={deleteSuite}
              onDirtyChange={setEditorDirty}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <section className="min-w-0 rounded-lg border border-border bg-background/40 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-xs font-medium text-foreground">
                    <T>Start a run</T>
                  </h2>
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    {selectedSuite === null ? (
                      <T>Select or save a suite first.</T>
                    ) : editorDirty ? (
                      <T>Save your suite changes before starting a run.</T>
                    ) : (
                      <T>Each member runs from the fixed base commit in its own worktree.</T>
                    )}
                  </p>
                </div>
                {selectedSuite === null ? null : (
                  <span className="rounded-md bg-background/70 px-2 py-1 text-2xs text-muted-foreground tabular-nums">
                    {attemptEstimate} <T>attempts</T> · {threadEstimate} <T>threads</T>
                  </span>
                )}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
                <Input
                  aria-label={gt`Run label`}
                  value={runLabel}
                  maxLength={120}
                  disabled={!canOperate || startingRun}
                  placeholder={gt`Optional label for this run`}
                  onChange={(event) => setRunLabel(event.currentTarget.value)}
                />
                <Select
                  value={repeats}
                  disabled={!canOperate || startingRun}
                  onValueChange={(value) => {
                    if (value !== null) setRepeats(value);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Repeats`}>
                    <SelectValue>
                      {(value: string) =>
                        value === "1" ? gt`1 repeat` : gt`${{ count: value }} repeats`
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end">
                    {Array.from({ length: BENCHMARK_REPEATS_MAX }, (_, index) => (
                      <SelectItem key={index + 1} value={String(index + 1)}>
                        {index === 0 ? (
                          <T>1 repeat</T>
                        ) : (
                          <>
                            {index + 1} <T>repeats</T>
                          </>
                        )}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <Button size="sm" disabled={!canStartRun} onClick={() => void startRun()}>
                  {startingRun ? (
                    <Spinner size="xs" aria-hidden="true" />
                  ) : (
                    <PlayIcon aria-hidden="true" />
                  )}
                  <T>Start run</T>
                </Button>
              </div>
              {runLimitsExceeded ? (
                <p className="mt-2 text-2xs text-destructive">
                  <T>
                    Reduce tasks, variants, repeats, or team size to stay within the run limits.
                  </T>
                </p>
              ) : !canRun && canOperate ? (
                <p className="mt-2 text-2xs text-muted-foreground">
                  <T>Terminal permission is required to start a benchmark run.</T>
                </p>
              ) : activeRun ? (
                <p className="mt-2 text-2xs text-muted-foreground">
                  <T>A benchmark run is already active. Cancel it or wait for it to finish.</T>
                </p>
              ) : null}
            </section>

            <section className="min-w-0 rounded-lg border border-border bg-background/40">
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <div className="min-w-0">
                  <h2 className="text-xs font-medium text-foreground">
                    <T>Recent runs</T>
                  </h2>
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    <T>Open a run to inspect attempts, usage, and review verdicts.</T>
                  </p>
                </div>
              </div>
              {runs.length === 0 ? (
                <p className="px-3 py-4 text-xs text-muted-foreground">
                  <T>No runs for this suite yet.</T>
                </p>
              ) : (
                <ul className="grid list-none gap-1 p-2 sm:grid-cols-2">
                  {runs.map((run) => {
                    const active = selectedRun?.run.id === run.id;
                    return (
                      <li key={run.id}>
                        <button
                          type="button"
                          className={`flex w-full min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? "border-primary/45 bg-primary/8"
                              : "border-transparent hover:border-border hover:bg-background/60"
                          }`}
                          onClick={() => setSelectedRunId(run.id)}
                        >
                          <span className="flex min-w-0 items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-foreground">
                              {run.label}
                            </span>
                            <Badge variant={BENCHMARK_RUN_STATUS_TONES[run.status]} size="sm">
                              {messages(BENCHMARK_RUN_STATUS_LABELS[run.status])}
                            </Badge>
                          </span>
                          <span className="text-2xs text-muted-foreground">
                            {run.attemptCount} <T>attempts</T> ·{" "}
                            <RelativeTime timestamp={run.createdAt} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <BenchmarkRunDetailView
              key={selectedRun?.run.id ?? "none"}
              environmentId={props.environmentId}
              run={selectedRun}
              canOperate={canOperate}
              onCancel={cancelRun}
              onDelete={deleteRun}
              onUpdateAttempt={updateAttempt}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
