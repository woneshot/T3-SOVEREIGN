import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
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
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CommandIcon,
  FolderPlusIcon,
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

import { nexusAgentStateForStatus, resolveNexusThreadStatus, sortNexusThreads } from "./nexusData";
import styles from "./NexusHome.module.css";

const STATUS_LABELS: Record<ThreadListStatus, string> = {
  approval: msg("Approval needed"),
  input: msg("Input needed"),
  request: msg("Request"),
  connecting: msg("Connecting"),
  reconnecting: msg("Reconnecting"),
  offline: msg("Offline"),
  preparing: msg("Preparing"),
  working: msg("Working"),
  waiting: msg("Waiting"),
  failed: msg("Failed"),
  limited: msg("Limit reached"),
  ready: msg("Ready"),
};

const QUICK_PROJECT_TONES = ["chalk", "ink", "deep"] as const;

function projectKey(project: Pick<EnvironmentProject, "environmentId" | "id">) {
  return scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
}

function projectThreadKey(environmentId: string, projectId: string) {
  return `${environmentId}:${projectId}`;
}

export function NexusHome() {
  const gt = useGT();
  const messages = useMessages();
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
  const sortedThreads = sortNexusThreads(threads);
  const recentThreads = sortedThreads.slice(0, 4);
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
  const quickProjects = sortedProjects.slice(0, 3).map((project, index) => ({
    project,
    latestThread:
      threadsByProject.get(projectThreadKey(project.environmentId, project.id))?.[0] ?? null,
    tone: QUICK_PROJECT_TONES[index % QUICK_PROJECT_TONES.length]!,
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
      <WorkspacePageHeader electron={isElectron} className={styles.homeHeader}>
        <div className={styles.headerTitle}>
          <span aria-hidden="true" className={styles.headerMark} />
          <span>
            <T>Home</T>
          </span>
        </div>
        <div className={styles.headerActions}>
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

      <div className={cn(styles.homeScroll, "min-h-0 flex-1 overflow-y-auto")}>
        <section className={styles.hero} aria-labelledby="nexus-home-session-heading">
          <div className={styles.promptPane}>
            <div className={styles.promptHead}>
              <div className={styles.titleGroup}>
                <span aria-hidden="true" className={styles.titleMark} />
                <h1 id="nexus-home-session-heading" className={styles.promptTitle}>
                  <T>New session</T>
                </h1>
              </div>
              {selectedProject === null ? null : (
                <div className={styles.projectSelect}>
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
                      <span className={styles.projectSelectValue}>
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
              <div className={styles.promptState} role="status">
                <T>Loading projects…</T>
              </div>
            ) : sortedProjects.length === 0 ? (
              <div className={styles.promptEmpty}>
                <p className={styles.emptyTitle}>
                  <T>No projects yet</T>
                </p>
                <p className={styles.emptyText}>
                  <T>Add a project to start a session.</T>
                </p>
                <div className={styles.emptyActions}>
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
              <form className={styles.composer} onSubmit={submitPrompt}>
                <div className={styles.promptField}>
                  <Textarea
                    unstyled
                    rows={3}
                    value={prompt}
                    onChange={(event) => setPrompt(event.currentTarget.value)}
                    onKeyDown={handlePromptKeyDown}
                    aria-label={gt`Prompt for the new session`}
                    placeholder={gt`Describe the task`}
                  />
                </div>
                <div className={styles.composerFoot}>
                  <span className={styles.hint}>
                    <T>Enter to start · Shift+Enter for a new line</T>
                  </span>
                  <div className={styles.composerActions}>
                    {launchState === "error" ? (
                      <span className={styles.errorText} role="alert">
                        <T>Could not open a session. Try again.</T>
                      </span>
                    ) : null}
                    <Button type="submit" size="lg" disabled={launchState === "launching"}>
                      {launchState === "launching" ? (
                        <T>Starting…</T>
                      ) : prompt.trim().length > 0 ? (
                        <T>Start session</T>
                      ) : (
                        <T>Open session</T>
                      )}
                      <ArrowUpRightIcon />
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </div>

          <aside className={styles.projectsPane} aria-labelledby="nexus-home-projects-heading">
            <div className={styles.projectsPaneInner}>
              <div className={styles.paneHead}>
                <div className={styles.titleGroup}>
                  <span aria-hidden="true" className={styles.paneTitleMark} />
                  <h2 id="nexus-home-projects-heading" className={styles.paneTitle}>
                    <T>Projects</T>
                  </h2>
                </div>
                <Link to="/settings/projects" className={styles.manageLink}>
                  <T>Manage</T>
                  <ArrowRightIcon aria-hidden="true" />
                </Link>
              </div>

              {launchState === "error" ? (
                <p className={styles.paneError} role="alert">
                  <T>Could not open a session. Try again.</T>
                </p>
              ) : null}

              {!projectsReady ? (
                <div className={styles.paneState} role="status">
                  <T>Loading projects…</T>
                </div>
              ) : quickProjects.length === 0 ? (
                <div className={styles.paneEmpty}>
                  <p>
                    <T>No projects yet</T>
                  </p>
                </div>
              ) : (
                <ul className={styles.quickList}>
                  {quickProjects.map(({ project, latestThread, tone }) => {
                    const displayName = resolveProjectDisplayTitle(
                      project,
                      projects,
                      groupingSettings,
                    );
                    const latestStatus =
                      latestThread === null ? null : resolveNexusThreadStatus(latestThread);
                    const latestState =
                      latestStatus === null ? null : nexusAgentStateForStatus(latestStatus);
                    return (
                      <li key={projectKey(project)} className={styles.quickProject}>
                        <span
                          aria-hidden="true"
                          className={styles.quickProjectTile}
                          data-tone={tone}
                        >
                          <ProjectFavicon
                            project={project}
                            className={styles.quickProjectIcon}
                            defer
                          />
                        </span>
                        <span className={styles.quickProjectBody}>
                          {latestThread === null ? (
                            <span className={styles.quickProjectName}>{displayName}</span>
                          ) : (
                            <Link
                              to="/$environmentId/$threadId"
                              params={buildThreadRouteParams(
                                scopeThreadRef(latestThread.environmentId, latestThread.id),
                              )}
                              className={styles.quickProjectName}
                            >
                              {displayName}
                            </Link>
                          )}
                          <span className={styles.quickProjectMeta}>
                            {latestThread === null ||
                            latestStatus === null ||
                            latestState === null ? (
                              <T>No sessions yet</T>
                            ) : latestState === "ready" ? (
                              <span className={styles.quickProjectLatest}>
                                {latestThread.title || gt`Untitled session`}
                              </span>
                            ) : (
                              <>
                                <span
                                  className={styles.statusDiamond}
                                  data-agent-state={latestState}
                                  aria-hidden="true"
                                />
                                <span className={styles.quickProjectStatus}>
                                  {messages(STATUS_LABELS[latestStatus])}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className={styles.quickProjectLatest}>
                                  {latestThread.title || gt`Untitled session`}
                                </span>
                              </>
                            )}
                          </span>
                        </span>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={gt`Start a new session in ${{ project: displayName }}`}
                          onClick={() => void startSession(project, false)}
                        >
                          <PlusIcon />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </aside>
        </section>

        <section className={styles.recent} aria-labelledby="nexus-home-sessions-heading">
          <div className={styles.recentHead}>
            <div className={styles.titleGroup}>
              <span aria-hidden="true" className={styles.titleMark} />
              <h2 id="nexus-home-sessions-heading" className={styles.sectionTitle}>
                <T>Recent sessions</T>
              </h2>
              {shellsBootstrapped ? (
                <span className={styles.sessionCount}>
                  <Var>{sortedThreads.length}</Var>
                </span>
              ) : null}
            </div>
          </div>

          {!shellsBootstrapped ? (
            <div className={styles.sessionLoading} role="status">
              <span />
              <span />
              <span />
              <span />
              <span className="sr-only">
                <T>Loading sessions…</T>
              </span>
            </div>
          ) : recentThreads.length === 0 ? (
            <div className={styles.sessionsEmpty}>
              <p className={styles.emptyTitle}>
                <T>No sessions yet</T>
              </p>
              <p className={styles.emptyText}>
                <T>Start a session above and it will appear here.</T>
              </p>
            </div>
          ) : (
            <div className={styles.sessionGrid}>
              {recentThreads.map((thread) => (
                <NexusSessionCard key={`${thread.environmentId}:${thread.id}`} thread={thread} />
              ))}
            </div>
          )}
        </section>
      </div>
    </SidebarInset>
  );
}

function NexusSessionCard({ thread }: { readonly thread: EnvironmentThreadShell }) {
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
  const modelLabel = formatModelSlugName(thread.modelSelection.model);

  return (
    <article className={styles.sessionCard} data-agent-state={state}>
      <Link to="/$environmentId/$threadId" params={routeParams} className={styles.sessionCardLink}>
        <span className={styles.sessionCardHead}>
          <span className={styles.sessionStatus} data-agent-state={state}>
            <span aria-hidden="true" className={styles.statusDiamond} data-agent-state={state} />
            {messages(STATUS_LABELS[status])}
          </span>
          <span className={styles.sessionTime}>
            <RelativeTime timestamp={thread.updatedAt} />
          </span>
        </span>
        <span className={styles.sessionTitle}>{thread.title || gt`Untitled session`}</span>
        <span className={styles.sessionMeta}>
          <span className={styles.sessionMetaItem}>{projectName}</span>
          <span aria-hidden="true">·</span>
          <span className={styles.sessionMetaItem}>{modelLabel}</span>
          {thread.branch ? (
            <>
              <span aria-hidden="true">·</span>
              <span className={styles.sessionBranch}>{thread.branch}</span>
            </>
          ) : null}
        </span>
        <ArrowUpRightIcon aria-hidden="true" className={styles.sessionArrow} />
      </Link>
    </article>
  );
}
