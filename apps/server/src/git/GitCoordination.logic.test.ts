import { describe, expect, it } from "@effect/vitest";
import {
  GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE,
  GIT_COORDINATION_MAX_THREADS_PER_WORKTREE,
  ProjectId,
  ThreadId,
  type GitCoordinationPullRequest,
  type GitCoordinationRepository,
  type GitCoordinationUpstream,
} from "@t3tools/contracts";

import {
  buildGitCoordinationSnapshot,
  groupCoordinationThreads,
  type CoordinationRepositoryStatus,
  type CoordinationThreadRecord,
  type CoordinationWorktreeObservation,
} from "./GitCoordination.logic.ts";

const projectId = ProjectId.make("project:nexus");

const pullRequest = (
  number: number,
  overrides: Partial<GitCoordinationPullRequest> = {},
): GitCoordinationPullRequest => ({
  host: "github.com",
  repository: "acme/app",
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  state: "open",
  isDraft: false,
  checksState: "passing",
  mergeability: "mergeable",
  rebaseRequired: false,
  headBranch: "feature/a",
  baseBranch: "main",
  ...overrides,
});

const thread = (
  id: string,
  overrides: Partial<CoordinationThreadRecord> = {},
): CoordinationThreadRecord => ({
  id: ThreadId.make(id),
  projectId,
  projectTitle: "Nexus",
  title: `Thread ${id}`,
  branch: "feature/a",
  worktreePath: "C:\\worktrees\\feature-a",
  updatedAt: "2026-12-21T10:00:00.000Z",
  state: "idle",
  pullRequests: [],
  ...overrides,
});

const unknownUpstream: GitCoordinationUpstream = {
  hasUpstream: null,
  aheadCount: null,
  behindCount: null,
};

const repository = (
  path: string,
  overrides: Partial<CoordinationRepositoryStatus> = {},
): CoordinationRepositoryStatus => ({
  repositoryPath: path,
  name: path.split(/[\\/]/).findLast(Boolean) ?? "repo",
  worktreePath: path,
  state: "ready",
  branch: "feature/a",
  isDefaultRef: false,
  workingTree: {
    hasChanges: false,
    fileCount: 0,
    insertions: 0,
    deletions: 0,
  },
  upstream: { hasUpstream: true, aheadCount: 0, behindCount: 0 },
  ...overrides,
});

const observation = (
  overrides: Partial<CoordinationWorktreeObservation> = {},
): CoordinationWorktreeObservation => ({
  state: "ready",
  direct: repository("C:\\worktrees\\feature-a"),
  repositories: [],
  repositoriesTruncated: false,
  ...overrides,
});

describe("Git coordination grouping", () => {
  it("groups normalized worktree paths and keeps active or attention threads first", () => {
    const threads = [
      thread("idle", {
        worktreePath: "C:/Worktrees/Feature-A/",
        state: "idle",
        updatedAt: "2026-12-21T10:00:00.000Z",
      }),
      thread("working", {
        worktreePath: "c:\\worktrees\\feature-a",
        state: "working",
        updatedAt: "2026-12-21T10:03:00.000Z",
      }),
      thread("attention", {
        worktreePath: "c:\\worktrees\\feature-a",
        state: "attention",
        updatedAt: "2026-12-21T10:01:00.000Z",
      }),
      thread("other", {
        worktreePath: "C:\\worktrees\\other",
        state: "idle",
        updatedAt: "2026-12-21T10:02:00.000Z",
      }),
    ];

    const grouped = groupCoordinationThreads(threads, 20);

    expect(grouped.truncated).toBe(false);
    expect(grouped.groups).toHaveLength(2);
    expect(grouped.groups[0]?.threads.map((entry) => entry.id)).toEqual([
      ThreadId.make("attention"),
      ThreadId.make("working"),
      ThreadId.make("idle"),
    ]);
    expect(grouped.groups[0]?.worktreePath).toBe("c:\\worktrees\\feature-a");
    expect(grouped.groups[0]?.activeThreadCount).toBe(2);
    expect(grouped.groups[1]?.threads.map((entry) => entry.id)).toEqual([ThreadId.make("other")]);

    const capped = groupCoordinationThreads(threads, 1);
    expect(capped.truncated).toBe(true);
    expect(capped.groups).toHaveLength(1);
    expect(capped.groups[0]?.activeThreadCount).toBe(2);
  });
});

describe("Git coordination snapshot", () => {
  it("aggregates newest pull request state and attention without counting closed PRs", () => {
    const group = groupCoordinationThreads(
      [
        thread("newer", {
          pullRequests: [
            {
              ...pullRequest(42, {
                checksState: "failing",
                mergeability: "conflicting",
                rebaseRequired: true,
              }),
              observedAt: "2026-12-21T11:00:00.000Z",
            },
          ],
        }),
        thread("older", {
          updatedAt: "2026-12-21T09:00:00.000Z",
          pullRequests: [
            {
              ...pullRequest(42, {
                title: "Older title",
                checksState: "passing",
                mergeability: "mergeable",
              }),
              observedAt: "2026-12-21T08:00:00.000Z",
            },
            {
              ...pullRequest(7, {
                state: "closed",
                checksState: "failing",
                mergeability: "conflicting",
              }),
              observedAt: "2026-12-21T08:00:00.000Z",
            },
          ],
        }),
      ],
      20,
    ).groups;
    const worktreeKey = group[0]!.key;
    const snapshot = buildGitCoordinationSnapshot({
      sequence: 12,
      generatedAt: "2026-12-21T11:05:00.000Z",
      groups: group,
      observations: new Map([
        [
          worktreeKey,
          observation({
            direct: repository("C:\\worktrees\\feature-a", {
              branch: "main",
              workingTree: {
                hasChanges: true,
                fileCount: 2,
                insertions: 5,
                deletions: 1,
              },
              upstream: { hasUpstream: true, aheadCount: 1, behindCount: 2 },
            }),
          }),
        ],
      ]),
      truncated: false,
    });

    const worktree = snapshot.worktrees[0]!;
    expect(worktree.pullRequestCount).toBe(2);
    expect(worktree.pullRequests.map((entry) => entry.number)).toEqual([42, 7]);
    expect(worktree.pullRequests[0]).toMatchObject({
      title: "Pull request 42",
      checksState: "failing",
      mergeability: "conflicting",
      rebaseRequired: true,
    });
    expect(worktree.branch).toBe("main");
    expect(worktree.branchMismatch).toBe(true);
    expect(worktree.attention).toEqual([
      "branch_mismatch",
      "behind_upstream",
      "pr_conflicting",
      "pr_checks_failing",
      "pr_rebase_required",
    ]);
    expect(snapshot.summary).toEqual({
      worktreeCount: 1,
      activeThreadCount: 0,
      dirtyWorktreeCount: 1,
      pullRequestCount: 2,
      attentionWorktreeCount: 1,
    });
  });

  it("reports task folder repository statuses and aggregates clean checkout counts", () => {
    const group = groupCoordinationThreads([thread("team")], 20).groups;
    const repos: ReadonlyArray<GitCoordinationRepository> = [
      repository("C:\\worktrees\\task\\api", {
        workingTree: {
          hasChanges: true,
          fileCount: 1,
          insertions: 3,
          deletions: 0,
        },
        upstream: { hasUpstream: true, aheadCount: 2, behindCount: 1 },
      }),
      repository("C:\\worktrees\\task\\web", {
        branch: "main",
        workingTree: {
          hasChanges: false,
          fileCount: 1,
          insertions: 0,
          deletions: 2,
        },
        upstream: unknownUpstream,
      }),
    ];
    const snapshot = buildGitCoordinationSnapshot({
      sequence: 13,
      generatedAt: "2026-12-21T11:05:00.000Z",
      groups: group,
      observations: new Map([
        [
          group[0]!.key,
          observation({
            state: "task_folder",
            direct: null,
            repositories: repos,
          }),
        ],
      ]),
      truncated: false,
    });

    const worktree = snapshot.worktrees[0]!;
    expect(worktree.state).toBe("task_folder");
    expect(worktree.repositories).toEqual(repos);
    expect(worktree.workingTree).toEqual({
      hasChanges: true,
      fileCount: 2,
      insertions: 3,
      deletions: 2,
    });
    expect(worktree.upstream).toEqual(unknownUpstream);
    expect(worktree.branchMismatch).toBe(true);
    expect(worktree.attention).toEqual(["branch_mismatch", "behind_upstream"]);

    const truncated = buildGitCoordinationSnapshot({
      sequence: 14,
      generatedAt: "2026-12-21T11:05:00.000Z",
      groups: group,
      observations: new Map([
        [
          group[0]!.key,
          observation({
            state: "task_folder",
            direct: null,
            repositories: repos.slice(0, 1),
            repositoriesTruncated: true,
          }),
        ],
      ]),
      truncated: false,
    });
    expect(truncated.worktrees[0]?.workingTree).toBeNull();
    expect(truncated.worktrees[0]?.repositoriesTruncated).toBe(true);
  });

  it("preserves unknown statuses and caps threads and pull requests per worktree", () => {
    const threads = Array.from(
      { length: GIT_COORDINATION_MAX_THREADS_PER_WORKTREE + 4 },
      (_, index) =>
        thread(`thread-${index}`, {
          state: index === 0 ? "working" : "idle",
          updatedAt: `2026-12-21T10:${String(index).padStart(2, "0")}:00.000Z`,
          pullRequests: Array.from(
            { length: index === 0 ? GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE + 2 : 0 },
            (_, prIndex) => ({
              ...pullRequest(prIndex + 1),
              observedAt: "2026-12-21T10:00:00.000Z",
            }),
          ),
        }),
    );
    const group = groupCoordinationThreads(threads, 20).groups;
    const snapshot = buildGitCoordinationSnapshot({
      sequence: 15,
      generatedAt: "2026-12-21T11:05:00.000Z",
      groups: group,
      observations: new Map([
        [
          group[0]!.key,
          observation({
            state: "unavailable",
            direct: null,
          }),
        ],
      ]),
      truncated: true,
    });

    const worktree = snapshot.worktrees[0]!;
    expect(snapshot.truncated).toBe(true);
    expect(worktree.threadCount).toBe(GIT_COORDINATION_MAX_THREADS_PER_WORKTREE + 4);
    expect(worktree.threads).toHaveLength(GIT_COORDINATION_MAX_THREADS_PER_WORKTREE);
    expect(worktree.pullRequestCount).toBe(GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE + 2);
    expect(worktree.pullRequests).toHaveLength(GIT_COORDINATION_MAX_PULL_REQUESTS_PER_WORKTREE);
    expect(worktree.state).toBe("unavailable");
    expect(worktree.upstream).toEqual(unknownUpstream);
    expect(worktree.attention).toEqual([]);
  });
});
