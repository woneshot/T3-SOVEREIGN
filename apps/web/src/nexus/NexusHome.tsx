import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpIcon,
  ArrowUpRightIcon,
  CommandIcon,
  FolderPlusIcon,
  PanelsTopLeftIcon,
  PlusIcon,
} from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { useClientSettings } from "~/hooks/useSettings";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarInset } from "~/components/ui/sidebar";
import { Textarea } from "~/components/ui/textarea";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { cn } from "~/lib/utils";
import { readEnvironment, useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useVisibleThreadShells,
} from "~/state/entities";
import { sortScopedProjectsForSidebar } from "~/components/Sidebar.logic";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  nexusAgentStateForStatus,
  resolveNexusThreadStatus,
  sortNexusThreads,
  THREAD_STATUS_LABELS,
  type NexusAgentState,
} from "./nexusData";

const DOT_CLASS: Record<NexusAgentState, string> = {
  working: "bg-primary",
  attention: "bg-warning",
  error: "bg-destructive",
  ready: "bg-muted-foreground/50",
  offline: "bg-muted-foreground/35",
};

function projectKey(project: Pick<EnvironmentProject, "environmentId" | "id">) {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

function projectThreadKey(environmentId: string, projectId: string) {
  return `${environmentId}:${projectId}`;
}

function isMainThread(thread: EnvironmentThreadShell) {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.lineage.relationshipToParent !== "subagent" &&
    thread.lineage.sideChat !== true
  );
}

export function NexusHome() {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const projectsReady = useAllEnvironmentProjectSnapshotsReady();
  const shellsBootstrapped = useAllEnvironmentShellsBootstrapped();
  const { isReady: environmentsReady } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const openNewThread = useNewThreadHandler();
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [launchState, setLaunchState] = useState<"idle" | "launching" | "error">("idle");

  const activeProjects = projects.filter(
    (project) => project.archivedAt == null && project.isScratch !== true,
  );
  const sortedProjects = sortScopedProjectsForSidebar(activeProjects, threads, "updated_at");
  const selectedProject =
    sortedProjects.find((project) => projectKey(project) === selectedProjectKey) ??
    sortedProjects[0] ??
    null;
  const sortedThreads = sortNexusThreads(threads).filter(isMainThread);
  const recentThreads = sortedThreads.slice(0, 6);
  const activeAgentCount = sortedThreads.filter((thread) => {
    const state = nexusAgentStateForStatus(resolveNexusThreadStatus(thread));
    return state === "working" || state === "attention";
  }).length;
  const scratchTargetEnvironmentId = environmentsReady
    ? scratchEnvironmentId(primaryEnvironmentId)
    : null;

  const threadsByProject = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of sortedThreads) {
    const key = projectThreadKey(thread.environmentId, thread.projectId);
    const existing = threadsByProject.get(key);
    if (existing) existing.push(thread);
    else threadsByProject.set(key, [thread]);
  }
  const projectRows = sortedProjects.slice(0, 5).map((project) => ({
    project,
    latestThread:
      threadsByProject.get(projectThreadKey(project.environmentId, project.id))?.[0] ?? null,
  }));

  const startSession = async (project: EnvironmentProject, includePrompt: boolean) => {
    if (launchState === "launching") return;
    setLaunchState("launching");
    const seededPrompt = includePrompt ? prompt.trim() : "";
    try {
      const opened = await openNewThread(
        scopeProjectRef(project.environmentId, project.id),
        seededPrompt.length > 0 ? { prompt: seededPrompt } : undefined,
      );
      if (opened !== null && includePrompt) setPrompt("");
      setLaunchState("idle");
    } catch {
      setLaunchState("error");
    }
  };

  const startWithoutProject = async () => {
    if (scratchTargetEnvironmentId === null || launchState === "launching") return;
    setLaunchState("launching");
    await startScratchThread(scratchTargetEnvironmentId);
    setLaunchState("idle");
  };

  const submitPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selectedProject === null) return;
    void startSession(selectedProject, true);
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  const contentArea = workspaceAreaProps("home", 1, gt`Home`);

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
      data-nexus-home=""
    >
      <WorkspacePageHeader electron={isElectron} className="border-b border-border bg-background">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <span>
            <T>Home</T>
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="ghost" render={<Link to="/agents" />}>
            <PanelsTopLeftIcon />
            <span className="hidden sm:inline">
              <T>Agents</T>
            </span>
            {activeAgentCount > 0 ? (
              <span className="rounded-md bg-primary/15 px-1.5 py-0.5 text-2xs font-medium text-primary tabular-nums">
                {activeAgentCount}
              </span>
            ) : null}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => openCommandPalette()}
            aria-label={gt`Commands`}
          >
            <CommandIcon />
            <span className="hidden md:inline">
              <T>Commands</T>
            </span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => openCommandPalette({ open: "add-project" })}
            aria-label={gt`Add project`}
          >
            <FolderPlusIcon />
            <span className="hidden sm:inline">
              <T>Add project</T>
            </span>
          </Button>
        </div>
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background scrollbar-gutter-both">
        <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
          <section aria-labelledby="home-session-heading" className="mx-auto w-full max-w-3xl">
            <div className="mb-3 flex min-w-0 items-center justify-between gap-3">
              <h1
                id="home-session-heading"
                className="truncate text-lg font-semibold tracking-tight text-foreground sm:text-xl"
              >
                <T>New session</T>
              </h1>
              {selectedProject === null || !projectsReady ? null : (
                <div className="w-44 shrink-0 sm:w-56">
                  <Select
                    value={projectKey(selectedProject)}
                    onValueChange={(value) => {
                      if (typeof value === "string") setSelectedProjectKey(value);
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-full"
                      aria-label={gt`Project for the new session`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ProjectFavicon project={selectedProject} className="size-4" defer />
                        <SelectValue>
                          {resolveProjectDisplayTitle(selectedProject, projects, groupingSettings)}
                        </SelectValue>
                      </span>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {sortedProjects.map((project) => (
                        <SelectItem key={projectKey(project)} value={projectKey(project)}>
                          <span className="flex min-w-0 items-center gap-2">
                            <ProjectFavicon project={project} className="size-4" defer />
                            <span className="truncate">
                              {resolveProjectDisplayTitle(project, projects, groupingSettings)}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              )}
            </div>

            {!projectsReady ? (
              <p
                className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
                role="status"
              >
                <T>Loading projects…</T>
              </p>
            ) : sortedProjects.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm font-medium text-foreground">
                  <T>No projects yet</T>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  <T>Add a project to start a session.</T>
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => openCommandPalette({ open: "add-project" })}>
                    <PlusIcon />
                    <T>Add project</T>
                  </Button>
                  {scratchTargetEnvironmentId === null ? null : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={launchState === "launching"}
                      onClick={() => void startWithoutProject()}
                    >
                      <T>Start without a project</T>
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={submitPrompt}>
                <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs transition-colors focus-within:border-primary/60">
                  <div className="px-1 pb-0.5 pt-1.5">
                    <Textarea
                      unstyled
                      rows={3}
                      value={prompt}
                      onChange={(event) => setPrompt(event.currentTarget.value)}
                      onKeyDown={handlePromptKeyDown}
                      aria-label={gt`Prompt for the new session`}
                      placeholder={gt`Describe the task`}
                      className="block w-full"
                    />
                  </div>
                  <div className="flex min-w-0 items-center justify-between gap-3 px-3 pb-3">
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      <T>Enter to start · Shift+Enter for a new line</T>
                    </span>
                    <div className="ml-auto flex min-w-0 items-center gap-2">
                      {launchState === "error" ? (
                        <span className="text-xs text-destructive" role="alert">
                          <T>Could not open a session. Try again.</T>
                        </span>
                      ) : null}
                      <Button type="submit" size="sm" disabled={launchState === "launching"}>
                        {launchState === "launching" ? (
                          <T>Starting…</T>
                        ) : prompt.trim().length > 0 ? (
                          <T>Start session</T>
                        ) : (
                          <T>Open session</T>
                        )}
                        <ArrowUpIcon />
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            )}
          </section>

          <div className="mx-auto mt-10 grid max-w-4xl gap-8 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.95fr)]">
            <section aria-labelledby="home-recent-heading">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 id="home-recent-heading" className="text-sm font-medium text-foreground">
                  <T>Recent sessions</T>
                </h2>
                {shellsBootstrapped ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    <Var>{sortedThreads.length}</Var>
                  </span>
                ) : null}
              </div>
              {!shellsBootstrapped ? (
                <div className="h-32 rounded-xl border border-border bg-card" aria-hidden="true" />
              ) : recentThreads.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                  <T>No sessions yet</T>
                </div>
              ) : (
                <ul className="overflow-hidden rounded-xl border border-border bg-card">
                  {recentThreads.map((thread) => (
                    <NexusSessionRow key={`${thread.environmentId}:${thread.id}`} thread={thread} />
                  ))}
                </ul>
              )}
              {shellsBootstrapped && sortedThreads.length > recentThreads.length ? (
                <p className="mt-2 px-1 text-2xs text-muted-foreground">
                  <T>More sessions are available in the sidebar.</T>
                </p>
              ) : null}
            </section>

            <section aria-labelledby="home-projects-heading">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 id="home-projects-heading" className="text-sm font-medium text-foreground">
                  <T>Projects</T>
                </h2>
                <Link
                  to="/settings/projects"
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  <T>Manage</T>
                </Link>
              </div>
              {!projectsReady ? (
                <div className="h-32 rounded-xl border border-border bg-card" aria-hidden="true" />
              ) : projectRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                  <T>No projects yet</T>
                </div>
              ) : (
                <ul className="overflow-hidden rounded-xl border border-border bg-card">
                  {projectRows.map(({ project, latestThread }) => (
                    <NexusProjectRow
                      key={projectKey(project)}
                      project={project}
                      displayName={resolveProjectDisplayTitle(project, projects, groupingSettings)}
                      latestThread={latestThread}
                      onStart={() => void startSession(project, false)}
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

function NexusSessionRow({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const messages = useMessages();
  const projects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const status = resolveNexusThreadStatus(thread);
  const state = nexusAgentStateForStatus(status);
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
  );
  const projectName = project
    ? resolveProjectDisplayTitle(project, projects, groupingSettings)
    : (readEnvironment(thread.environmentId)?.label ?? gt`Unknown project`);
  const routeParams = buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));

  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        to="/$environmentId/$threadId"
        params={routeParams}
        className="flex min-w-0 items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT_CLASS[state])} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {thread.title || gt`Untitled session`}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
            <span className="truncate">{projectName}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{formatModelSlugName(thread.modelSelection.model)}</span>
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {messages(THREAD_STATUS_LABELS[status])}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          <RelativeTime timestamp={thread.updatedAt} />
        </span>
        <ArrowUpRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground/60"
        />
      </Link>
    </li>
  );
}

function NexusProjectRow({
  project,
  displayName,
  latestThread,
  onStart,
}: {
  readonly project: EnvironmentProject;
  readonly displayName: string;
  readonly latestThread: EnvironmentThreadShell | null;
  readonly onStart: () => void;
}) {
  const gt = useGT();
  return (
    <li className="flex min-w-0 items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
        <ProjectFavicon project={project} className="size-4" defer />
      </span>
      <span className="min-w-0 flex-1">
        {latestThread === null ? (
          <span className="block truncate text-sm font-medium text-foreground">{displayName}</span>
        ) : (
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(
              scopeThreadRef(latestThread.environmentId, latestThread.id),
            )}
            className="block truncate text-sm font-medium text-foreground hover:underline"
          >
            {displayName}
          </Link>
        )}
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {latestThread === null ? (
            <T>No sessions yet</T>
          ) : (
            latestThread.title || gt`Untitled session`
          )}
        </span>
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={gt`Start a new session in ${{ project: displayName }}`}
        onClick={onStart}
      >
        <PlusIcon />
      </Button>
    </li>
  );
}
