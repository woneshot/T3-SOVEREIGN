import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProjectIntelligenceContextPackResult,
  type ProjectIntelligenceContextPackMode,
  type ProjectIntelligenceFileId,
  type ProjectIntelligenceFileSummary,
  type ProjectIntelligenceFreshness,
  type ProjectIntelligenceState,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  FolderIcon,
  GitBranchIcon,
  ListChecksIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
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
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { intelligenceEnvironment } from "~/state/intelligence";
import { useProjects, useAllEnvironmentProjectSnapshotsReady } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

const CONTEXT_MODES: ReadonlyArray<ProjectIntelligenceContextPackMode> = [
  "quick",
  "task",
  "architecture",
  "full",
  "emergency",
];

const FILE_LABELS: Record<ProjectIntelligenceFileId, string | Msg> = {
  manifest: msg("Manifest"),
  startHere: msg("Start here"),
  projectState: msg("Project state"),
  architecture: msg("Architecture"),
  decisions: msg("Decisions"),
  tasks: msg("Tasks"),
  activeWork: msg("Active work"),
  changelog: msg("Changelog"),
  blockers: msg("Blockers"),
  validation: msg("Validation"),
  handoff: msg("Handoff"),
};

const FRESHNESS_LABELS: Record<ProjectIntelligenceFreshness, string | Msg> = {
  uninitialized: msg("Not initialized"),
  fresh: msg("Fresh"),
  stale: msg("Stale"),
  "external-changes": msg("External changes"),
  corrupt: msg("Needs repair"),
};

const FRESHNESS_TONES: Record<ProjectIntelligenceFreshness, string> = {
  uninitialized: "bg-muted text-muted-foreground",
  fresh: "bg-success/15 text-success",
  stale: "bg-warning/15 text-warning",
  "external-changes": "bg-warning/15 text-warning",
  corrupt: "bg-destructive/15 text-destructive",
};

const MODE_LABELS: Record<ProjectIntelligenceContextPackMode, string | Msg> = {
  quick: msg("Quick"),
  task: msg("Task-specific"),
  architecture: msg("Architecture"),
  full: msg("Full"),
  emergency: msg("Emergency"),
};

const MODE_DESCRIPTIONS: Record<ProjectIntelligenceContextPackMode, string | Msg> = {
  quick: msg("Fast orientation, current repository state, and the latest handoff."),
  task: msg("Task text, matching tasks and decisions, blockers, and validation."),
  architecture: msg("Architecture notes, module structure, and recorded decisions."),
  full: msg("All Project Intelligence memory files for a complete transfer."),
  emergency: msg("Blockers, failing checks, sessions needing attention, and external changes."),
};

const ACTIVE_SESSION_STATUSES = new Set(["queued", "preparing", "starting", "running", "waiting"]);

function projectKey(project: { readonly environmentId: EnvironmentId; readonly id: ProjectId }) {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

function isContextMode(value: string | null): value is ProjectIntelligenceContextPackMode {
  return value !== null && (CONTEXT_MODES as ReadonlyArray<string>).includes(value);
}

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function freshnessBannerTone(freshness: ProjectIntelligenceFreshness): string {
  if (freshness === "corrupt") return "border-destructive/35 bg-destructive/10 text-destructive";
  return "border-warning/35 bg-warning/10 text-warning";
}

export function IntelligencePage() {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const projectsReady = useAllEnvironmentProjectSnapshotsReady();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<ProjectIntelligenceFileId>("startHere");
  const [contextMode, setContextMode] = useState<ProjectIntelligenceContextPackMode>("quick");
  const [taskInput, setTaskInput] = useState("");
  const [decisionSearch, setDecisionSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<"prompt" | "pack" | null>(null);
  const refreshCommand = useAtomCommand(intelligenceEnvironment.refresh);
  const debouncedTask = useDebouncedValue(taskInput.trim(), 250);
  const { copyToClipboard, isCopied } = useCopyToClipboard<"prompt" | "pack">({
    onCopy: (target) => setCopiedTarget(target),
    onError: (error) => {
      toastManager.add({
        type: "error",
        title: gt`Could not copy to clipboard`,
        description:
          thrownErrorMessage(error, m) ?? gt`The clipboard refused the request. Try again.`,
      });
    },
  });

  const activeProjects = projects
    .filter((project) => project.archivedAt == null && project.isScratch !== true)
    .toSorted((left, right) =>
      resolveProjectDisplayTitle(left, projects, groupingSettings).localeCompare(
        resolveProjectDisplayTitle(right, projects, groupingSettings),
      ),
    );
  const selectedProject =
    activeProjects.find((project) => projectKey(project) === selectedProjectKey) ??
    activeProjects[0] ??
    null;
  const selectedProjectTitle =
    selectedProject === null
      ? ""
      : resolveProjectDisplayTitle(selectedProject, projects, groupingSettings);
  const canRefresh = useEnvironmentScope(
    selectedProject?.environmentId ?? null,
    AuthFilesystemWriteScope,
  );

  const inspectQuery = useEnvironmentQuery(
    selectedProject === null
      ? null
      : intelligenceEnvironment.inspect({
          environmentId: selectedProject.environmentId,
          input: { projectId: selectedProject.id },
        }),
  );
  const packQuery = useEnvironmentQuery(
    selectedProject === null
      ? null
      : intelligenceEnvironment.contextPack({
          environmentId: selectedProject.environmentId,
          input: {
            projectId: selectedProject.id,
            mode: contextMode,
            ...(contextMode === "task" && debouncedTask.length > 0 ? { task: debouncedTask } : {}),
          },
        }),
  );
  const state = inspectQuery.data;
  const pack = packQuery.data;
  const selectedFile =
    state?.files.find((file) => file.id === selectedFileId) ??
    state?.files.find((file) => file.id === "startHere") ??
    null;
  const effectiveCopiedTarget = isCopied ? copiedTarget : null;

  const selectProject = (nextKey: string | null) => {
    if (nextKey === null) return;
    setSelectedProjectKey(nextKey);
    setSelectedFileId("startHere");
    setCopiedTarget(null);
  };

  const refreshProject = async () => {
    if (selectedProject === null || refreshing || !canRefresh) return;
    setRefreshing(true);
    const result = await refreshCommand({
      environmentId: selectedProject.environmentId,
      input: { projectId: selectedProject.id },
    });
    setRefreshing(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not refresh project memory`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`Check the project folder and try again.`,
      });
      return;
    }
    inspectQuery.refresh();
    packQuery.refresh();
    const changedCount = result.value.changedFiles.length;
    toastManager.add({
      type: "success",
      title: gt`Project memory refreshed`,
      description:
        changedCount === 0
          ? gt`The memory files were already current.`
          : gt`${{ count: changedCount }} memory file(s) updated.`,
    });
  };

  const copyPrompt = () => {
    if (pack === null) return;
    copyToClipboard(pack.startPrompt, "prompt");
  };

  const copyPack = () => {
    if (pack === null) return;
    copyToClipboard(pack.markdown, "pack");
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("intelligence", 1)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-intelligence-page=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpenIcon
            aria-hidden="true"
            className="hidden size-4 shrink-0 text-muted-foreground sm:block"
          />
          <h1 className="truncate text-sm font-medium text-foreground">
            <T>Intelligence</T>
          </h1>
          {state === null ? null : (
            <span
              className={cn(
                "shrink-0 rounded-md px-1.5 py-0.5 text-2xs font-medium",
                FRESHNESS_TONES[state.freshness],
              )}
            >
              {messages(FRESHNESS_LABELS[state.freshness])}
            </span>
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            aria-label={gt`Refresh project memory`}
            disabled={selectedProject === null || !canRefresh || refreshing}
            onClick={() => void refreshProject()}
          >
            {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon />}
            <span className="hidden sm:inline">
              <T>Refresh</T>
            </span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={gt`Copy Codex prompt`}
            disabled={pack === null}
            onClick={copyPrompt}
          >
            {effectiveCopiedTarget === "prompt" ? <CheckIcon /> : <CopyIcon />}
            <span className="hidden md:inline">
              <T>Copy Codex prompt</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background scrollbar-gutter-both">
        {!projectsReady ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner size="sm" />
            <T>Loading projects…</T>
          </div>
        ) : selectedProject === null ? (
          <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center gap-3 px-6 text-center">
            <FolderIcon aria-hidden="true" className="size-7 text-muted-foreground/60" />
            <h2 className="text-base font-medium text-foreground">
              <T>No projects yet</T>
            </h2>
            <p className="max-w-sm text-sm text-muted-foreground">
              <T>
                Project Intelligence keeps machine-readable memory in a project's .ai folder. Add a
                project to initialize it.
              </T>
            </p>
            <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
              <T>Add project</T>
            </Button>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-4 sm:py-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="w-full min-w-0 sm:w-72">
                <Select
                  value={projectKey(selectedProject)}
                  onValueChange={(value) => selectProject(value)}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full"
                    aria-label={gt`Project for Project Intelligence`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <ProjectFavicon project={selectedProject} className="size-4" defer />
                      <SelectValue>{selectedProjectTitle}</SelectValue>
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
                {state?.workspaceRoot ?? selectedProject.workspaceRoot}
              </span>
            </div>

            {inspectQuery.error !== null && state === null ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-10 text-center">
                <AlertTriangleIcon aria-hidden="true" className="size-5 text-destructive" />
                <p className="max-w-lg text-sm text-foreground">{inspectQuery.error}</p>
                <Button size="sm" variant="outline" onClick={inspectQuery.refresh}>
                  <RefreshCwIcon />
                  <T>Retry</T>
                </Button>
              </div>
            ) : state === null ? (
              <div className="flex min-h-72 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Spinner size="sm" />
                <T>Loading project memory…</T>
              </div>
            ) : (
              <>
                {state.freshness !== "fresh" ? (
                  <div
                    className={cn(
                      "flex flex-wrap items-start gap-3 rounded-lg border px-3 py-2.5",
                      freshnessBannerTone(state.freshness),
                    )}
                  >
                    <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">
                        {messages(FRESHNESS_LABELS[state.freshness])}
                      </p>
                      {state.freshnessDetail.length > 0 ? (
                        <ul className="mt-0.5 flex flex-col gap-0.5 text-xs text-muted-foreground">
                          {state.freshnessDetail.slice(0, 4).map((detail) => (
                            <li key={detail}>{detail}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    {state.freshness === "uninitialized" || state.freshness === "corrupt" ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!canRefresh || refreshing}
                        onClick={() => void refreshProject()}
                      >
                        {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon />}
                        {state.freshness === "uninitialized" ? (
                          <T>Initialize memory</T>
                        ) : (
                          <T>Rebuild memory</T>
                        )}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
                  <SummaryMetric
                    icon={<GitBranchIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Branch`}
                    value={
                      state.git.available ? (state.git.branch ?? gt`Detached`) : gt`Unavailable`
                    }
                    detail={
                      state.git.available && state.git.headSha !== null
                        ? state.git.headSha.slice(0, 8)
                        : gt`No Git repository`
                    }
                  />
                  <SummaryMetric
                    icon={<FileTextIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Working tree`}
                    value={
                      state.git.available
                        ? state.git.dirty
                          ? gt`${{ count: state.git.changedFileCount }} changed`
                          : gt`Clean`
                        : gt`Unavailable`
                    }
                    detail={
                      state.git.available
                        ? `+${state.git.insertions} / -${state.git.deletions}`
                        : gt`Repository state unavailable`
                    }
                  />
                  <SummaryMetric
                    icon={<BotIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Active sessions`}
                    value={String(state.liveSessions.length)}
                    detail={gt`${{ count: state.liveSessions.filter((session) => session.needsAttention).length }} need attention`}
                  />
                  <SummaryMetric
                    icon={<ListChecksIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Tasks`}
                    value={String(state.tasks.length)}
                    detail={gt`${{ count: state.blockers.length }} blockers`}
                  />
                  <SummaryMetric
                    icon={<BookOpenIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Decisions`}
                    value={String(state.decisions.length)}
                    detail={
                      state.invalidDecisionLines > 0
                        ? gt`${{ count: state.invalidDecisionLines }} invalid lines`
                        : gt`JSONL log`
                    }
                  />
                  <SummaryMetric
                    icon={<RefreshCwIcon aria-hidden="true" className="size-3.5" />}
                    label={gt`Last refresh`}
                    value={
                      state.lastRefreshedAt === null ? (
                        <T>Never</T>
                      ) : (
                        <RelativeTime timestamp={state.lastRefreshedAt} />
                      )
                    }
                    detail={messages(FRESHNESS_LABELS[state.freshness])}
                  />
                </div>

                <div className="grid min-h-[34rem] gap-3 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)_360px]">
                  <MemoryPane
                    state={state}
                    selectedFileId={selectedFileId}
                    onSelectFile={setSelectedFileId}
                    decisionSearch={decisionSearch}
                    onDecisionSearchChange={setDecisionSearch}
                  />
                  <FilePreviewPane
                    state={state}
                    selectedFile={selectedFile}
                    projectTitle={selectedProjectTitle}
                    canRefresh={canRefresh}
                    refreshing={refreshing}
                    onRefresh={() => void refreshProject()}
                  />
                  <ContextPackPane
                    state={state}
                    contextMode={contextMode}
                    onContextModeChange={setContextMode}
                    taskInput={taskInput}
                    onTaskInputChange={setTaskInput}
                    packQuery={packQuery}
                    effectiveCopiedTarget={effectiveCopiedTarget}
                    onCopyPrompt={copyPrompt}
                    onCopyPack={copyPack}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function SummaryMetric({
  icon,
  label,
  value,
  detail,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
  readonly detail: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 bg-background px-3 py-2">
      <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="truncate text-sm font-medium text-foreground tabular-nums">{value}</span>
      <span className="truncate text-2xs text-muted-foreground">{detail}</span>
    </div>
  );
}

function MemoryPane({
  state,
  selectedFileId,
  onSelectFile,
  decisionSearch,
  onDecisionSearchChange,
}: {
  readonly state: ProjectIntelligenceState;
  readonly selectedFileId: ProjectIntelligenceFileId;
  readonly onSelectFile: (id: ProjectIntelligenceFileId) => void;
  readonly decisionSearch: string;
  readonly onDecisionSearchChange: (value: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const query = decisionSearch.trim().toLowerCase();
  const filteredDecisions = state.decisions.filter((decision) => {
    if (query.length === 0) return true;
    return [
      decision.id,
      decision.decision,
      decision.context ?? "",
      decision.status ?? "",
      ...(decision.reasons ?? []),
      ...(decision.files ?? []),
    ]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
  const existingCount = state.files.filter((file) => file.exists).length;

  return (
    <section
      aria-labelledby="intelligence-memory-heading"
      className="flex min-h-[26rem] flex-col overflow-hidden rounded-lg border border-border bg-card lg:max-h-[calc(100dvh-16rem)]"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2
          id="intelligence-memory-heading"
          className="truncate text-sm font-medium text-foreground"
        >
          <T>Memory</T>
        </h2>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {existingCount}/{state.files.length}
        </span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <ul aria-label={gt`Project memory files`} className="flex list-none flex-col gap-0.5 p-0">
          {state.files.map((file) => (
            <li key={file.id}>
              <button
                type="button"
                aria-pressed={selectedFileId === file.id}
                onClick={() => onSelectFile(file.id)}
                className={cn(
                  "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selectedFileId === file.id
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    file.exists ? "bg-primary" : "bg-muted-foreground/30",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {messages(FILE_LABELS[file.id])}
                  </span>
                  <span className="block truncate font-mono text-2xs text-muted-foreground">
                    {file.relativePath}
                  </span>
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {file.exists ? formatBytes(file.sizeBytes) : gt`Missing`}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <h3 className="text-xs font-medium text-muted-foreground">
              <T>Decisions</T>
            </h3>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {state.decisions.length}
            </span>
          </div>
          <div className="px-1">
            <Input
              type="search"
              size="sm"
              value={decisionSearch}
              onChange={(event) => onDecisionSearchChange(event.currentTarget.value)}
              placeholder={gt`Search decisions`}
              aria-label={gt`Search architectural decisions`}
            />
          </div>
          {state.invalidDecisionLines > 0 ? (
            <p className="mt-1.5 px-1 text-2xs text-warning">
              <T>
                <Var>{state.invalidDecisionLines}</Var> invalid JSONL line(s) were skipped.
              </T>
            </p>
          ) : null}
          {filteredDecisions.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {state.decisions.length === 0 ? (
                <T>No decisions recorded yet.</T>
              ) : (
                <T>No decisions match this search.</T>
              )}
            </p>
          ) : (
            <ul className="mt-1.5 flex list-none flex-col gap-0.5 p-0">
              {filteredDecisions
                .slice()
                .reverse()
                .slice(0, 12)
                .map((decision) => (
                  <li key={decision.id}>
                    <button
                      type="button"
                      onClick={() => onSelectFile("decisions")}
                      className="w-full rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-mono text-2xs text-muted-foreground">
                          {decision.id}
                        </span>
                        {decision.status ? (
                          <span className="shrink-0 rounded bg-muted px-1 py-px text-2xs text-muted-foreground">
                            {decision.status}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-xs text-foreground">
                        {decision.decision}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function FilePreviewPane({
  state,
  selectedFile,
  projectTitle,
  canRefresh,
  refreshing,
  onRefresh,
}: {
  readonly state: ProjectIntelligenceState;
  readonly selectedFile: ProjectIntelligenceFileSummary | null;
  readonly projectTitle: string;
  readonly canRefresh: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const hasUnavailablePreview = selectedFile?.exists === true && selectedFile.content === null;
  return (
    <section
      aria-labelledby="intelligence-file-heading"
      className="flex min-h-[28rem] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1.5">
        <FileTextIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 id="intelligence-file-heading" className="truncate text-sm font-medium text-foreground">
          {selectedFile === null ? <T>Memory preview</T> : messages(FILE_LABELS[selectedFile.id])}
        </h2>
        {selectedFile === null ? null : (
          <span className="truncate font-mono text-2xs text-muted-foreground">
            {selectedFile.relativePath}
          </span>
        )}
        {selectedFile?.exists ? (
          <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            {formatBytes(selectedFile.sizeBytes)}
          </span>
        ) : null}
      </header>
      {selectedFile?.exists && selectedFile.content !== null ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <pre
            tabIndex={0}
            className="m-0 whitespace-pre-wrap break-words p-3 font-mono text-xs leading-relaxed text-foreground/90 select-text outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {selectedFile.content}
          </pre>
          {selectedFile.truncated ? (
            <p className="border-t border-border px-3 py-1.5 text-2xs text-muted-foreground">
              <T>Preview truncated. Open the file in the editor to see the full content.</T>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
          <FileTextIcon aria-hidden="true" className="size-7 text-muted-foreground/60" />
          <div className="max-w-md">
            <h3 className="text-sm font-medium text-foreground">
              {hasUnavailablePreview ? (
                <T>Preview unavailable</T>
              ) : state.freshness === "uninitialized" ? (
                <T>Initialize machine-readable project memory</T>
              ) : (
                <T>This memory file has not been created yet</T>
              )}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {hasUnavailablePreview ? (
                <T>This file is too large to preview here. Open it in an editor to inspect it.</T>
              ) : (
                <T>
                  T3 Code will create .ai files from real repository facts, Git history, and active
                  orchestration state. Existing AGENTS.md instructions and manual notes are
                  preserved.
                </T>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
            <span>{projectTitle}</span>
            {state.projectFacts.detectedStacks.length > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{state.projectFacts.detectedStacks.join(", ")}</span>
              </>
            ) : null}
            {state.projectFacts.scripts.length > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <T>
                    <Var>{state.projectFacts.scripts.length}</Var> scripts
                  </T>
                </span>
              </>
            ) : null}
          </div>
          {!hasUnavailablePreview &&
          (state.freshness === "uninitialized" || state.freshness === "corrupt") ? (
            <Button
              size="sm"
              disabled={!canRefresh || refreshing}
              onClick={onRefresh}
              aria-label={gt`Initialize project memory`}
            >
              {refreshing ? <Spinner size="xs" /> : <RefreshCwIcon />}
              <T>Initialize memory</T>
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function ContextPackPane({
  state,
  contextMode,
  onContextModeChange,
  taskInput,
  onTaskInputChange,
  packQuery,
  effectiveCopiedTarget,
  onCopyPrompt,
  onCopyPack,
}: {
  readonly state: ProjectIntelligenceState;
  readonly contextMode: ProjectIntelligenceContextPackMode;
  readonly onContextModeChange: (mode: ProjectIntelligenceContextPackMode) => void;
  readonly taskInput: string;
  readonly onTaskInputChange: (value: string) => void;
  readonly packQuery: {
    readonly data: ProjectIntelligenceContextPackResult | null;
    readonly error: string | null;
    readonly isPending: boolean;
    readonly refresh: () => void;
  };
  readonly effectiveCopiedTarget: "prompt" | "pack" | null;
  readonly onCopyPrompt: () => void;
  readonly onCopyPack: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <section
      aria-labelledby="intelligence-context-heading"
      className="flex min-h-[28rem] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card lg:col-span-2 lg:max-h-[calc(100dvh-16rem)] xl:col-span-1"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <ListChecksIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2
          id="intelligence-context-heading"
          className="truncate text-sm font-medium text-foreground"
        >
          <T>Context pack</T>
        </h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <label
          htmlFor="intelligence-context-mode"
          className="text-xs font-medium text-muted-foreground"
        >
          <T>Context depth</T>
        </label>
        <div className="mt-1">
          <Select
            value={contextMode}
            onValueChange={(value) => {
              if (isContextMode(value)) onContextModeChange(value);
            }}
          >
            <SelectTrigger
              id="intelligence-context-mode"
              size="sm"
              className="w-full"
              aria-label={gt`Context depth`}
            >
              <SelectValue>{messages(MODE_LABELS[contextMode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start">
              {CONTEXT_MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {messages(MODE_LABELS[mode])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {messages(MODE_DESCRIPTIONS[contextMode])}
        </p>

        {contextMode === "task" ? (
          <div className="mt-3">
            <label
              htmlFor="intelligence-task-input"
              className="text-xs font-medium text-muted-foreground"
            >
              <T>Task for handoff</T>
            </label>
            <Textarea
              id="intelligence-task-input"
              className="mt-1"
              rows={3}
              value={taskInput}
              onChange={(event) => onTaskInputChange(event.currentTarget.value)}
              placeholder={gt`Describe the task to continue in Codex Desktop`}
              aria-label={gt`Task for handoff`}
            />
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="outline"
            disabled={packQuery.data === null}
            onClick={onCopyPrompt}
            aria-label={gt`Copy start prompt`}
          >
            {effectiveCopiedTarget === "prompt" ? <CheckIcon /> : <CopyIcon />}
            <T>Copy start prompt</T>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={packQuery.data === null}
            onClick={onCopyPack}
            aria-label={gt`Copy context pack`}
          >
            {effectiveCopiedTarget === "pack" ? <CheckIcon /> : <CopyIcon />}
            <T>Copy pack</T>
          </Button>
        </div>

        {packQuery.error !== null && packQuery.data === null ? (
          <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive">
            {packQuery.error}
          </p>
        ) : packQuery.data === null ? (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-border p-3 text-xs text-muted-foreground">
            <Spinner size="xs" />
            <T>Building context pack…</T>
          </div>
        ) : (
          <div className="mt-3">
            <p className="text-xs font-medium text-foreground">{packQuery.data.title}</p>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              <T>
                <Var>{packQuery.data.fileNames.length}</Var> memory files included
              </T>
            </p>
            <pre
              tabIndex={0}
              className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background/60 p-2.5 font-mono text-2xs leading-relaxed text-foreground/85 select-text outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {packQuery.data.markdown}
            </pre>
          </div>
        )}

        <div className="mt-4 border-t border-border pt-3">
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">
            <T>Current work</T>
          </h3>
          {state.liveSessions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No active T3 sessions reported at the last refresh.</T>
            </p>
          ) : (
            <ul className="flex list-none flex-col gap-1.5 p-0">
              {state.liveSessions.slice(0, 5).map((session) => (
                <li
                  key={session.threadId}
                  className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-background/40 px-2 py-1.5"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-1.5 size-1.5 shrink-0 rounded-full",
                      session.needsAttention
                        ? "bg-warning"
                        : ACTIVE_SESSION_STATUSES.has(session.status)
                          ? "bg-primary"
                          : "bg-muted-foreground/40",
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {session.title}
                    </span>
                    <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                      {session.status}
                      {session.runningSubagents > 0 ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <T>
                            <Var>{session.runningSubagents}</Var> subagent(s)
                          </T>
                        </>
                      ) : null}
                      {session.branch ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          {session.branch}
                        </>
                      ) : null}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 flex items-center justify-between gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">
              <T>Uncommitted files</T>
            </h4>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {state.git.changedFileCount}
            </span>
          </div>
          {state.git.changedFiles.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {state.git.available ? (
                <T>No code changes outside .ai.</T>
              ) : (
                <T>Git state is unavailable for this folder.</T>
              )}
            </p>
          ) : (
            <ul className="mt-1.5 flex list-none flex-col gap-1 p-0">
              {state.git.changedFiles.slice(0, 8).map((file) => (
                <li key={file.path} className="flex min-w-0 items-center gap-2 text-2xs">
                  <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                    {file.path}
                  </span>
                  <span className="shrink-0 text-success tabular-nums">+{file.insertions}</span>
                  <span className="shrink-0 text-destructive tabular-nums">-{file.deletions}</span>
                </li>
              ))}
              {state.git.changedFileCount > 8 ? (
                <li className="text-2xs text-muted-foreground">
                  <T>
                    <Var>{state.git.changedFileCount - 8}</Var> more changed file(s)
                  </T>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
