import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  GitCommandError,
  type GitCoordinationSnapshot,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type TaskFolder,
  ThreadId,
  type VcsStatusLocalResult,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import * as GitCoordinationModule from "./GitCoordination.ts";
import * as GitWorkflowService from "./GitWorkflowService.ts";

const projectId = ProjectId.make("project:nexus");
const providerInstanceId = ProviderInstanceId.make("deepseek");
const at = (value: string) => DateTime.makeUnsafe(value);

const base = "/work/coordination-test";
const worktreeA = `${base}/worktree-a`;
const worktreeB = `${base}/worktree-b`;
const taskRoot = `${base}/task-folder`;
const taskApi = `${taskRoot}/api`;
const taskWeb = `${taskRoot}/web`;
const missingWorktree = `${base}/missing-worktree`;

const appThread = (input: {
  readonly id: ThreadId;
  readonly title: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly updatedAt: DateTime.Utc;
  readonly pullRequests?: OrchestrationV2AppThread["pullRequests"];
  readonly linkedPullRequest?: OrchestrationV2AppThread["linkedPullRequest"];
  readonly lineage?: Partial<OrchestrationV2AppThread["lineage"]>;
  readonly archivedAt?: DateTime.Utc | null;
}): OrchestrationV2AppThread => ({
  createdBy: "user",
  creationSource: "web",
  id: input.id,
  projectId,
  title: input.title,
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "deepseek-v4.1-flash" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: input.branch,
  worktreePath: input.worktreePath,
  ...(input.pullRequests === undefined ? {} : { pullRequests: input.pullRequests }),
  ...(input.linkedPullRequest === undefined ? {} : { linkedPullRequest: input.linkedPullRequest }),
  activeProviderThreadId: null,
  lineage: {
    parentThreadId: input.lineage?.parentThreadId ?? null,
    relationshipToParent: input.lineage?.relationshipToParent ?? null,
    rootThreadId: input.lineage?.rootThreadId ?? input.id,
    ...(input.lineage?.sideChat === true ? { sideChat: true } : {}),
    ...(input.lineage?.workflowStep === true ? { workflowStep: true } : {}),
  },
  forkedFrom: null,
  createdAt: input.updatedAt,
  updatedAt: input.updatedAt,
  archivedAt: input.archivedAt ?? null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
});

const runPayload = (input: {
  readonly id: RunId;
  readonly threadId: ThreadId;
  readonly status: OrchestrationV2Run["status"];
  readonly requestedAt: DateTime.Utc;
  readonly startedAt: DateTime.Utc | null;
}): OrchestrationV2Run => ({
  id: input.id,
  threadId: input.threadId,
  ordinal: 1,
  providerInstanceId,
  modelSelection: { instanceId: providerInstanceId, model: "deepseek-v4.1-flash" },
  providerThreadId: null,
  userMessageId: MessageId.make(`message:${input.id}`),
  rootNodeId: null,
  activeAttemptId: null,
  status: input.status,
  requestedAt: input.requestedAt,
  startedAt: input.startedAt,
  completedAt: null,
  checkpointId: null,
  contextHandoffId: null,
});

const localStatus = (
  input: Partial<VcsStatusLocalResult> & Pick<VcsStatusLocalResult, "refName">,
): VcsStatusLocalResult => ({
  isRepo: true,
  hasPrimaryRemote: true,
  isDefaultRef: false,
  hasWorkingTreeChanges: false,
  workingTree: {
    files: [],
    insertions: 0,
    deletions: 0,
  },
  ...input,
});

const fileSystemLayer = Layer.succeed(
  FileSystem.FileSystem,
  FileSystem.makeNoop({
    exists: (path: string) =>
      Effect.succeed(new Set([worktreeA, worktreeB, taskRoot, taskApi, taskWeb]).has(path)),
  }),
);

const statuses = new Map<string, VcsStatusLocalResult>([
  [
    worktreeA,
    localStatus({
      refName: "feature/a",
      hasWorkingTreeChanges: true,
      workingTree: {
        files: [
          { path: "src/a.ts", insertions: 3, deletions: 1 },
          { path: "src/b.ts", insertions: 2, deletions: 0 },
        ],
        insertions: 5,
        deletions: 1,
      },
    }),
  ],
  [worktreeB, localStatus({ refName: "main" })],
  [
    taskApi,
    localStatus({
      refName: "feature/team",
      hasWorkingTreeChanges: true,
      workingTree: {
        files: [{ path: "api.ts", insertions: 3, deletions: 0 }],
        insertions: 3,
        deletions: 0,
      },
    }),
  ],
  [taskWeb, localStatus({ refName: "feature/team" })],
]);

const divergences = new Map([
  [worktreeA, { refName: "feature/a", aheadCount: 1, behindCount: 2, details: {} }],
  [taskApi, { refName: "feature/team", aheadCount: 0, behindCount: 1, details: {} }],
]);

const taskFolder: TaskFolder = {
  root: taskRoot,
  projectId,
  projectRoot: base,
  anchor: base,
  projectPath: `${taskRoot}/project`,
  projectIsWorktree: false,
  repositories: [
    {
      repositoryPath: `${base}/api`,
      worktreePath: taskApi,
      name: "api",
    },
    {
      repositoryPath: `${base}/web`,
      worktreePath: taskWeb,
      name: "web",
    },
  ],
};

const gitLayer = Layer.succeed(GitWorkflowService.GitWorkflowService, {
  localStatus: ({ cwd }: { cwd: string }) =>
    Effect.succeed(
      statuses.get(cwd) ??
        localStatus({
          isRepo: false,
          hasPrimaryRemote: false,
          refName: null,
          workingTree: { files: [], insertions: 0, deletions: 0 },
        }),
    ),
  upstreamDivergence: (cwd: string) =>
    cwd === worktreeB
      ? Effect.fail(
          new GitCommandError({
            operation: "test.upstream",
            command: "git status",
            cwd,
            detail: "Upstream read failed.",
          }),
        )
      : Effect.succeed(divergences.get(cwd) ?? null),
} as unknown as GitWorkflowService.GitWorkflowService["Service"]);

const taskFoldersLayer = Layer.succeed(TaskFolders.TaskFolders, {
  find: (target: string) => Effect.succeed(target === taskRoot ? taskFolder : null),
} as unknown as TaskFolders.TaskFolders["Service"]);

const stores = Layer.mergeAll(
  EventStore.layer,
  OrchestrationEventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
).pipe(Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)));

const sharedStores = Layer.fresh(stores);
const eventSinkLayer = EventSink.layer.pipe(Layer.provideMerge(sharedStores));
const testLayer = GitCoordinationModule.layer.pipe(
  Layer.provideMerge(eventSinkLayer),
  Layer.provide(gitLayer),
  Layer.provide(taskFoldersLayer),
  Layer.provide(fileSystemLayer),
);

it.live("loads bounded worktree coordination and streams thread metadata changes", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sink = yield* EventSink.EventSinkV2;
    const coordination = yield* GitCoordinationModule.GitCoordination;
    const now = at("2026-12-21T11:00:00.000Z");
    yield* sql`
      INSERT INTO projection_projects (
        project_id,
        title,
        workspace_root,
        scripts_json,
        created_at,
        updated_at
      )
      VALUES (
        ${projectId},
        ${"Nexus Project"},
        ${base},
        ${"[]"},
        ${"2026-12-21T11:00:00.000Z"},
        ${"2026-12-21T11:00:00.000Z"}
      )
    `;

    const pullRequest = {
      host: "github.com",
      repository: "acme/app",
      number: 42,
      url: "https://github.com/acme/app/pull/42",
      source: "manual" as const,
      linkedAt: "2026-12-21T10:00:00.000Z",
      stack: null,
      snapshot: {
        state: "open" as const,
        title: "Coordinate worktrees",
        headBranch: "feature/a",
        baseBranch: "main",
        isDraft: false,
        updatedAt: "2026-12-21T10:30:00.000Z",
        syncedAt: "2026-12-21T10:30:00.000Z",
        checksState: "failing" as const,
        mergeability: "conflicting" as const,
        rebaseRequired: true,
      },
    };
    const threadA = appThread({
      id: ThreadId.make("thread-a"),
      title: "Feature A",
      branch: "feature/a",
      worktreePath: worktreeA,
      updatedAt: now,
      pullRequests: [pullRequest],
    });
    const threadB = appThread({
      id: ThreadId.make("thread-b"),
      title: "Feature B",
      branch: "feature/b",
      worktreePath: worktreeB,
      updatedAt: at("2026-12-21T10:59:00.000Z"),
      linkedPullRequest: {
        projectId,
        repository: "acme/app",
        number: 7,
        url: "https://github.com/acme/app/pull/7",
      },
    });
    const threadTeam = appThread({
      id: ThreadId.make("thread-team"),
      title: "Team task",
      branch: "feature/team",
      worktreePath: taskRoot,
      updatedAt: at("2026-12-21T10:58:00.000Z"),
    });
    const threadMissing = appThread({
      id: ThreadId.make("thread-missing"),
      title: "Missing worktree",
      branch: "feature/missing",
      worktreePath: missingWorktree,
      updatedAt: at("2026-12-21T10:57:00.000Z"),
    });
    const threadSubagent = appThread({
      id: ThreadId.make("thread-subagent"),
      title: "Subagent",
      branch: "feature/a",
      worktreePath: worktreeA,
      updatedAt: at("2026-12-21T10:56:00.000Z"),
      lineage: {
        parentThreadId: ThreadId.make("thread-a"),
        relationshipToParent: "subagent",
        rootThreadId: ThreadId.make("thread-a"),
      },
    });
    const threadSideChat = appThread({
      id: ThreadId.make("thread-side"),
      title: "Side chat",
      branch: "feature/a",
      worktreePath: worktreeA,
      updatedAt: at("2026-12-21T10:55:00.000Z"),
      lineage: {
        parentThreadId: ThreadId.make("thread-a"),
        rootThreadId: ThreadId.make("thread-a"),
        sideChat: true,
      },
    });
    const threadArchived = appThread({
      id: ThreadId.make("thread-archived"),
      title: "Archived",
      branch: "feature/archived",
      worktreePath: `${base}/archived`,
      updatedAt: at("2026-12-21T10:54:00.000Z"),
    });
    const archivedPayload = {
      ...threadArchived,
      archivedAt: at("2026-12-21T10:54:00.000Z"),
    };
    const queuedA = runPayload({
      id: RunId.make("run-a"),
      threadId: threadA.id,
      status: "queued",
      requestedAt: now,
      startedAt: null,
    });
    const queuedB = runPayload({
      id: RunId.make("run-b"),
      threadId: threadB.id,
      status: "queued",
      requestedAt: now,
      startedAt: null,
    });

    yield* sink.write({
      events: [
        {
          id: EventId.make("event-thread-a"),
          type: "thread.created",
          threadId: threadA.id,
          occurredAt: now,
          payload: threadA,
        },
        {
          id: EventId.make("event-thread-b"),
          type: "thread.created",
          threadId: threadB.id,
          occurredAt: now,
          payload: threadB,
        },
        {
          id: EventId.make("event-thread-team"),
          type: "thread.created",
          threadId: threadTeam.id,
          occurredAt: now,
          payload: threadTeam,
        },
        {
          id: EventId.make("event-thread-missing"),
          type: "thread.created",
          threadId: threadMissing.id,
          occurredAt: now,
          payload: threadMissing,
        },
        {
          id: EventId.make("event-thread-subagent"),
          type: "thread.created",
          threadId: threadSubagent.id,
          occurredAt: now,
          payload: threadSubagent,
        },
        {
          id: EventId.make("event-thread-side"),
          type: "thread.created",
          threadId: threadSideChat.id,
          occurredAt: now,
          payload: threadSideChat,
        },
        {
          id: EventId.make("event-thread-archived-created"),
          type: "thread.created",
          threadId: threadArchived.id,
          occurredAt: now,
          payload: threadArchived,
        },
        {
          id: EventId.make("event-thread-archived"),
          type: "thread.archived",
          threadId: threadArchived.id,
          occurredAt: now,
          payload: archivedPayload,
        },
        {
          id: EventId.make("event-run-a-created"),
          type: "run.created",
          threadId: threadA.id,
          runId: queuedA.id,
          occurredAt: now,
          payload: queuedA,
        },
        {
          id: EventId.make("event-run-a-running"),
          type: "run.updated",
          threadId: threadA.id,
          runId: queuedA.id,
          occurredAt: now,
          payload: { ...queuedA, status: "running", startedAt: now },
        },
        {
          id: EventId.make("event-run-b-created"),
          type: "run.created",
          threadId: threadB.id,
          runId: queuedB.id,
          occurredAt: now,
          payload: queuedB,
        },
        {
          id: EventId.make("event-run-b-waiting"),
          type: "run.updated",
          threadId: threadB.id,
          runId: queuedB.id,
          occurredAt: now,
          payload: { ...queuedB, status: "waiting", startedAt: now },
        },
      ],
    });

    const initial = yield* Stream.runHead(coordination.subscribe());
    assert.isTrue(initial._tag === "Some");
    if (initial._tag !== "Some") return;
    const first = initial.value;
    assert.equal(first.summary.worktreeCount, 4);
    assert.equal(first.summary.dirtyWorktreeCount, 2);
    assert.equal(first.summary.pullRequestCount, 2);

    const byPath = (path: string) =>
      first.worktrees.find((worktree) => worktree.worktreePath === path);
    const a = byPath(worktreeA);
    const b = byPath(worktreeB);
    const team = byPath(taskRoot);
    const missing = byPath(missingWorktree);
    assert.isDefined(a);
    assert.isDefined(b);
    assert.isDefined(team);
    assert.isDefined(missing);
    if (a === undefined || b === undefined || team === undefined || missing === undefined) {
      return;
    }
    assert.equal(a.state, "ready");
    assert.equal(a.branch, "feature/a");
    assert.equal(a.workingTree?.fileCount, 2);
    assert.equal(a.pullRequests[0]?.number, 42);
    assert.equal(a.pullRequests[0]?.checksState, "failing");
    assert.deepEqual(a.attention, [
      "behind_upstream",
      "pr_conflicting",
      "pr_checks_failing",
      "pr_rebase_required",
    ]);
    assert.equal(a.threadCount, 1);
    assert.equal(a.activeThreadCount, 1);
    assert.equal(a.threads[0]?.state, "working");
    assert.equal(b.branch, "main");
    assert.equal(b.branchMismatch, true);
    assert.equal(b.upstream.hasUpstream, null);
    assert.equal(b.pullRequestCount, 1);
    assert.equal(b.pullRequests[0]?.number, 7);
    assert.equal(b.threads[0]?.state, "waiting");
    assert.equal(team.state, "task_folder");
    assert.equal(team.repositories.length, 2);
    assert.deepEqual(team.workingTree, {
      hasChanges: true,
      fileCount: 1,
      insertions: 3,
      deletions: 0,
    });
    assert.deepEqual(team.attention, ["behind_upstream"]);
    assert.equal(missing.state, "missing");
    assert.deepEqual(missing.attention, ["missing_worktree"]);

    const updatedThreadA = appThread({
      id: threadA.id,
      title: "Feature A updated",
      branch: "feature/a",
      worktreePath: worktreeA,
      updatedAt: at("2026-12-21T11:01:00.000Z"),
      pullRequests: [],
    });
    const firstSeen = yield* Deferred.make<void>();
    const snapshots = yield* coordination.subscribe().pipe(
      Stream.tap((snapshot) =>
        snapshot.sequence === first.sequence
          ? Deferred.succeed(firstSeen, undefined).pipe(
              Effect.andThen(
                sink.write({
                  events: [
                    {
                      id: EventId.make("event-thread-a-updated"),
                      type: "thread.metadata-updated",
                      threadId: threadA.id,
                      occurredAt: at("2026-12-21T11:01:00.000Z"),
                      payload: updatedThreadA,
                    },
                  ],
                }),
              ),
              Effect.asVoid,
            )
          : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(firstSeen);
    const collected = yield* Fiber.join(snapshots).pipe(Effect.timeoutOption(Duration.seconds(5)));
    assert.isTrue(collected._tag === "Some");
    if (collected._tag !== "Some") return;
    const updated = collected.value[1] as GitCoordinationSnapshot;
    const updatedA = updated.worktrees.find((worktree) => worktree.worktreePath === worktreeA);
    assert.equal(updatedA?.threads[0]?.title, "Feature A updated");
    assert.equal(updatedA?.pullRequestCount, 0);
  }).pipe(Effect.provide(testLayer)),
);
