import {
  GIT_COORDINATION_MAX_THREADS_PER_WORKTREE,
  GIT_COORDINATION_MAX_REPOSITORY_CHECKS,
  GIT_COORDINATION_MAX_WORKTREES,
  GitCoordinationReadError,
  GitCoordinationSnapshot,
  GitRefName as GitRefNameSchema,
  ProjectId,
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
  ThreadId,
  type ApplicationStoredEvent,
  type GitCoordinationThreadState,
  type GitCoordinationUpstream,
} from "@t3tools/contracts";
import { threadPullRequestUpdatedAtMs } from "@t3tools/shared/threadPullRequests";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as GitWorkflowService from "./GitWorkflowService.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import {
  threadPullRequestsOf,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import {
  buildGitCoordinationSnapshot,
  groupCoordinationThreads,
  type CoordinationPullRequestRecord,
  type CoordinationRepositoryStatus,
  type CoordinationThreadRecord,
  type CoordinationWorktreeObservation,
} from "./GitCoordination.logic.ts";

const THREAD_SCAN_LIMIT =
  GIT_COORDINATION_MAX_WORKTREES * (GIT_COORDINATION_MAX_THREADS_PER_WORKTREE + 2);
const NORMAL_UPDATE_WINDOW = Duration.millis(750);
const URGENT_UPDATE_WINDOW = Duration.millis(50);
const NORMAL_EVENT_BATCH = 2_048;
const URGENT_EVENT_BATCH = 512;

const UNKNOWN_UPSTREAM: GitCoordinationUpstream = {
  hasUpstream: null,
  aheadCount: null,
  behindCount: null,
};

const decodePullRequestLinks = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ThreadPullRequestLink)),
);
const decodePullRequestLinksValue = Schema.decodeUnknownOption(Schema.Array(ThreadPullRequestLink));
const decodeLinkedPullRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(ThreadLinkedPullRequest),
);
const decodeLinkedPullRequestValue = Schema.decodeUnknownOption(ThreadLinkedPullRequest);
const decodeGitRefName = Schema.decodeUnknownOption(GitRefNameSchema);

interface CoordinationThreadRow {
  readonly thread_id: string;
  readonly project_id: string;
  readonly project_title: string | null;
  readonly title: string;
  readonly branch: string | null;
  readonly worktree_path: string | null;
  readonly pull_requests_json: unknown;
  readonly linked_pull_request_json: unknown;
  readonly updated_at: string;
  readonly active_run_status: string | null;
  readonly has_pending_request: number;
}

interface RepositoryCheckTarget {
  readonly groupKey: string;
  readonly repositoryPath: string;
  readonly name: string;
  readonly worktreePath: string;
}

interface WorktreeCheckPlan {
  readonly groupKey: string;
  readonly state: "missing" | "unavailable" | "direct" | "task_folder";
  readonly repositoriesTruncated: boolean;
  readonly targets: ReadonlyArray<RepositoryCheckTarget>;
}

type CoordinationEventPriority = "normal" | "urgent";

const isGitCoordinationReadError = Schema.is(GitCoordinationReadError);

function toGitCoordinationReadError(message: string, cause: unknown): GitCoordinationReadError {
  return isGitCoordinationReadError(cause)
    ? cause
    : new GitCoordinationReadError({ message, cause });
}

function gitRefName(value: unknown): string | null {
  return typeof value === "string" ? Option.getOrNull(decodeGitRefName(value)) : null;
}

function parsePullRequestLinks(value: unknown): ReadonlyArray<ThreadPullRequestLink> | undefined {
  if (value === null || value === undefined) return undefined;
  const decoded =
    typeof value === "string" ? decodePullRequestLinks(value) : decodePullRequestLinksValue(value);
  return Option.isSome(decoded) ? decoded.value : undefined;
}

function parseLinkedPullRequest(value: unknown): ThreadLinkedPullRequest | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const decoded =
    typeof value === "string"
      ? decodeLinkedPullRequest(value)
      : decodeLinkedPullRequestValue(value);
  return Option.isSome(decoded) ? decoded.value : undefined;
}

function threadCoordinationState(
  activeRunStatus: string | null,
  hasPendingRequest: boolean,
): GitCoordinationThreadState {
  if (hasPendingRequest) return "attention";
  if (activeRunStatus === "waiting") return "waiting";
  if (activeRunStatus !== null) return "working";
  return "idle";
}

function mapThreadRow(row: CoordinationThreadRow): CoordinationThreadRecord | null {
  const branch = gitRefName(row.branch);
  const worktreePath = row.worktree_path?.trim() ?? "";
  if (branch === null || worktreePath.length === 0) return null;

  const pullRequests = parsePullRequestLinks(row.pull_requests_json);
  const linkedPullRequest = parseLinkedPullRequest(row.linked_pull_request_json);
  const links = visibleThreadPullRequests(
    threadPullRequestsOf({
      ...(pullRequests === undefined ? {} : { pullRequests }),
      ...(linkedPullRequest === undefined ? {} : { linkedPullRequest }),
    }),
  )
    .toSorted(
      (left, right) => threadPullRequestUpdatedAtMs(right) - threadPullRequestUpdatedAtMs(left),
    )
    .map((link) => {
      const snapshot = link.snapshot;
      return {
        host: link.host,
        repository: link.repository,
        number: link.number,
        title: snapshot?.title ?? null,
        url: link.url,
        state: snapshot?.state ?? null,
        isDraft: snapshot?.isDraft ?? null,
        checksState: snapshot?.checksState ?? null,
        mergeability: snapshot?.mergeability ?? null,
        rebaseRequired: snapshot?.rebaseRequired ?? null,
        headBranch: gitRefName(snapshot?.headBranch),
        baseBranch: gitRefName(snapshot?.baseBranch),
        observedAt: snapshot?.syncedAt ?? snapshot?.updatedAt ?? link.linkedAt,
      };
    }) satisfies ReadonlyArray<CoordinationPullRequestRecord>;

  return {
    id: ThreadId.make(row.thread_id),
    projectId: ProjectId.make(row.project_id),
    projectTitle: row.project_title ?? "",
    title: row.title,
    branch,
    worktreePath,
    updatedAt: row.updated_at,
    state: threadCoordinationState(row.active_run_status, row.has_pending_request === 1),
    pullRequests: links,
  };
}

function unavailableRepository(
  repositoryPath: string,
  name: string,
  worktreePath: string,
  state: CoordinationRepositoryStatus["state"],
): CoordinationRepositoryStatus {
  return {
    repositoryPath,
    name,
    worktreePath,
    state,
    branch: null,
    isDefaultRef: null,
    workingTree: null,
    upstream: UNKNOWN_UPSTREAM,
  };
}

function classifyCoordinationEvent(
  stored: ApplicationStoredEvent,
): CoordinationEventPriority | null {
  if (!("event" in stored)) return null;
  const event = stored.event;
  switch (event.type) {
    case "thread.created":
    case "thread.deleted":
    case "thread.archived":
    case "thread.unarchived":
      return "urgent";
    case "thread.metadata-updated":
    case "thread.pull-request-synced":
    case "thread.pull-request-link-updated":
      return "normal";
    case "run.created":
      return "urgent";
    case "run.updated":
      return event.payload.status === "waiting"
        ? "normal"
        : event.payload.status === "completed" ||
            event.payload.status === "failed" ||
            event.payload.status === "interrupted" ||
            event.payload.status === "cancelled" ||
            event.payload.status === "rolled_back"
          ? "urgent"
          : null;
    default:
      return null;
  }
}

function snapshotFingerprint(snapshot: GitCoordinationSnapshot): string {
  return JSON.stringify({
    summary: snapshot.summary,
    worktrees: snapshot.worktrees,
    truncated: snapshot.truncated,
  });
}

export class GitCoordination extends Context.Service<
  GitCoordination,
  {
    readonly subscribe: () => Stream.Stream<GitCoordinationSnapshot, GitCoordinationReadError>;
  }
>()("t3/git/GitCoordination") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* OrchestrationEventStore.OrchestrationEventStore;
  const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
  const taskFolders = yield* TaskFolders.TaskFolders;
  const fileSystem = yield* FileSystem.FileSystem;

  const observeRepository = Effect.fn("GitCoordination.observeRepository")(function* (
    repositoryPath: string,
    name: string,
    worktreePath: string,
  ): Effect.fn.Return<CoordinationRepositoryStatus, never> {
    const exists = yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => null));
    if (exists === false) {
      return unavailableRepository(repositoryPath, name, worktreePath, "missing");
    }
    if (exists === null) {
      return unavailableRepository(repositoryPath, name, worktreePath, "unavailable");
    }

    const local = yield* gitWorkflow
      .localStatus({ cwd: worktreePath }, { includeBranchChanges: false })
      .pipe(Effect.orElseSucceed(() => null));
    if (local === null) {
      return unavailableRepository(repositoryPath, name, worktreePath, "unavailable");
    }
    if (!local.isRepo) {
      return unavailableRepository(repositoryPath, name, worktreePath, "not_repository");
    }

    const divergence = yield* gitWorkflow.upstreamDivergence(worktreePath).pipe(
      Effect.match({
        onFailure: () => ({ available: false as const, value: null }),
        onSuccess: (value) => ({ available: true as const, value }),
      }),
    );
    return {
      repositoryPath,
      name,
      worktreePath,
      state: "ready",
      branch: gitRefName(local.refName),
      isDefaultRef: local.isDefaultRef,
      workingTree: {
        hasChanges: local.hasWorkingTreeChanges,
        fileCount: local.workingTree.files.length,
        insertions: local.workingTree.insertions,
        deletions: local.workingTree.deletions,
      },
      upstream: !divergence.available
        ? UNKNOWN_UPSTREAM
        : divergence.value === null
          ? { hasUpstream: false, aheadCount: null, behindCount: null }
          : {
              hasUpstream: true,
              aheadCount: divergence.value.aheadCount,
              behindCount: divergence.value.behindCount,
            },
    };
  });

  const readSnapshot = Effect.fn("GitCoordination.readSnapshot")(function* () {
    const sequence = yield* events.latestApplicationSequence.pipe(
      Effect.mapError((cause) =>
        toGitCoordinationReadError("Failed to read Git coordination sequence.", cause),
      ),
    );
    const rows = yield* sql<CoordinationThreadRow>`
      SELECT
        t.thread_id,
        t.project_id,
        COALESCE(p.title, '') AS project_title,
        t.title,
        CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.branch')
        END AS branch,
        CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.worktreePath')
        END AS worktree_path,
        CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.pullRequests')
        END AS pull_requests_json,
        CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.linkedPullRequest')
        END AS linked_pull_request_json,
        t.updated_at,
        active.status AS active_run_status,
        EXISTS (
          SELECT 1
          FROM orchestration_v2_projection_runtime_requests request
          WHERE request.thread_id = t.thread_id
            AND request.status = 'pending'
        ) AS has_pending_request
      FROM orchestration_v2_projection_threads t
      LEFT JOIN projection_projects p ON p.project_id = t.project_id
      LEFT JOIN orchestration_v2_projection_runs active ON active.run_id = (
        SELECT candidate.run_id
        FROM orchestration_v2_projection_runs candidate
        WHERE candidate.thread_id = t.thread_id
          AND candidate.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
        ORDER BY CASE WHEN candidate.status = 'queued' THEN 1 ELSE 0 END,
          candidate.ordinal DESC
        LIMIT 1
      )
      WHERE t.deleted_at IS NULL
        AND t.archived_at IS NULL
        AND CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.worktreePath')
        END IS NOT NULL
        AND CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.worktreePath')
        END <> ''
        AND CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.branch')
        END IS NOT NULL
        AND CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.branch')
        END <> ''
        AND CASE WHEN json_valid(t.payload_json)
          THEN json_extract(t.payload_json, '$.lineage.relationshipToParent')
        END IS NOT 'subagent'
        AND COALESCE(
          CASE WHEN json_valid(t.payload_json)
            THEN json_extract(t.payload_json, '$.lineage.sideChat')
          END,
          0
        ) <> 1
        AND COALESCE(
          CASE WHEN json_valid(t.payload_json)
            THEN json_extract(t.payload_json, '$.lineage.workflowStep')
          END,
          0
        ) <> 1
      ORDER BY CASE WHEN active.run_id IS NOT NULL THEN 0 ELSE 1 END,
        t.updated_at DESC,
        t.thread_id ASC
      LIMIT ${THREAD_SCAN_LIMIT + 1}
    `.pipe(
      Effect.mapError((cause) =>
        toGitCoordinationReadError("Failed to read worktree threads.", cause),
      ),
    );

    const scanTruncated = rows.length > THREAD_SCAN_LIMIT;
    const threads = rows
      .slice(0, THREAD_SCAN_LIMIT)
      .map(mapThreadRow)
      .filter((thread): thread is CoordinationThreadRecord => thread !== null);
    const grouped = groupCoordinationThreads(threads, GIT_COORDINATION_MAX_WORKTREES);

    const plans = yield* Effect.forEach(
      grouped.groups,
      (group): Effect.Effect<WorktreeCheckPlan, never> =>
        Effect.gen(function* () {
          const exists = yield* fileSystem
            .exists(group.worktreePath)
            .pipe(Effect.orElseSucceed(() => null));
          if (exists === false) {
            return {
              groupKey: group.key,
              state: "missing" as const,
              repositoriesTruncated: false,
              targets: [],
            };
          }
          if (exists === null) {
            return {
              groupKey: group.key,
              state: "unavailable" as const,
              repositoriesTruncated: false,
              targets: [],
            };
          }
          const taskFolder = yield* taskFolders
            .find(group.worktreePath)
            .pipe(Effect.orElseSucceed(() => null));
          if (taskFolder === null) {
            return {
              groupKey: group.key,
              state: "direct" as const,
              repositoriesTruncated: false,
              targets: [
                {
                  groupKey: group.key,
                  repositoryPath: group.worktreePath,
                  name: group.projectTitle || group.worktreePath,
                  worktreePath: group.worktreePath,
                },
              ],
            };
          }
          return {
            groupKey: group.key,
            state: "task_folder" as const,
            repositoriesTruncated: false,
            targets: taskFolder.repositories.map((repository) => ({
              groupKey: group.key,
              repositoryPath: repository.repositoryPath,
              name: repository.name,
              worktreePath: repository.worktreePath,
            })),
          };
        }),
      { concurrency: 4 },
    );

    let remainingChecks = GIT_COORDINATION_MAX_REPOSITORY_CHECKS;
    const allocatedPlans: Array<WorktreeCheckPlan> = [];
    for (let index = 0; index < plans.length; index += 1) {
      const plan = plans[index]!;
      const remainingGroups = plans.length - index - 1;
      if (plan.state !== "direct" && plan.state !== "task_folder") {
        allocatedPlans.push(plan);
        continue;
      }
      const allowance = Math.max(1, remainingChecks - remainingGroups);
      const take = Math.min(plan.targets.length, allowance, remainingChecks);
      remainingChecks -= take;
      allocatedPlans.push({
        ...plan,
        repositoriesTruncated: take < plan.targets.length,
        targets: plan.targets.slice(0, take),
      });
    }

    const targetPlans = allocatedPlans.flatMap((plan) =>
      plan.targets.map((target) => ({ plan, target })),
    );
    const observedTargets = yield* Effect.forEach(
      targetPlans,
      ({ target }) => observeRepository(target.repositoryPath, target.name, target.worktreePath),
      { concurrency: 4 },
    );
    const targetByGroup = new Map<string, Array<CoordinationRepositoryStatus>>();
    for (let index = 0; index < targetPlans.length; index += 1) {
      const { plan } = targetPlans[index]!;
      const observed = observedTargets[index]!;
      const entries = targetByGroup.get(plan.groupKey) ?? [];
      entries.push(observed);
      targetByGroup.set(plan.groupKey, entries);
    }

    const observations = new Map<string, CoordinationWorktreeObservation>();
    for (const plan of allocatedPlans) {
      if (plan.state === "missing" || plan.state === "unavailable") {
        observations.set(plan.groupKey, {
          state: plan.state,
          direct: null,
          repositories: [],
          repositoriesTruncated: false,
        });
        continue;
      }
      const targets = targetByGroup.get(plan.groupKey) ?? [];
      if (plan.state === "direct") {
        const direct = targets[0] ?? null;
        observations.set(plan.groupKey, {
          state:
            direct === null
              ? "unavailable"
              : direct.state === "ready"
                ? "ready"
                : direct.state === "missing"
                  ? "missing"
                  : direct.state === "not_repository"
                    ? "not_repository"
                    : "unavailable",
          direct,
          repositories: [],
          repositoriesTruncated: plan.repositoriesTruncated,
        });
        continue;
      }
      observations.set(plan.groupKey, {
        state: "task_folder",
        direct: null,
        repositories: targets,
        repositoriesTruncated: plan.repositoriesTruncated,
      });
    }

    return buildGitCoordinationSnapshot({
      sequence,
      generatedAt: DateTime.formatIso(yield* DateTime.now),
      groups: grouped.groups,
      observations,
      truncated: scanTruncated || grouped.truncated,
    });
  });

  const getSnapshot = Effect.fn("GitCoordination.getSnapshot")(function* () {
    return yield* readSnapshot().pipe(
      Effect.mapError((cause) =>
        toGitCoordinationReadError("Failed to load Git coordination.", cause),
      ),
    );
  });

  const subscribe = (): Stream.Stream<GitCoordinationSnapshot, GitCoordinationReadError> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const initial = yield* getSnapshot();
        const relevant = () =>
          events.streamApplicationEvents({ afterSequence: initial.sequence }).pipe(
            Stream.mapError((cause) =>
              toGitCoordinationReadError("Failed to stream Git coordination events.", cause),
            ),
            Stream.map(classifyCoordinationEvent),
            Stream.filter((priority): priority is CoordinationEventPriority => priority !== null),
          );
        const urgent = relevant().pipe(
          Stream.filter((priority) => priority === "urgent"),
          Stream.groupedWithin(URGENT_EVENT_BATCH, URGENT_UPDATE_WINDOW),
          Stream.map(() => undefined),
        );
        const normal = relevant().pipe(
          Stream.filter((priority) => priority === "normal"),
          Stream.groupedWithin(NORMAL_EVENT_BATCH, NORMAL_UPDATE_WINDOW),
          Stream.map(() => undefined),
        );
        let previousFingerprint = snapshotFingerprint(initial);
        const live = Stream.merge(urgent, normal).pipe(
          Stream.mapEffect(() => getSnapshot()),
          Stream.filter((snapshot) => {
            const fingerprint = snapshotFingerprint(snapshot);
            if (fingerprint === previousFingerprint) return false;
            previousFingerprint = fingerprint;
            return true;
          }),
        );
        return Stream.concat(Stream.make(initial), live);
      }),
    );

  return GitCoordination.of({ subscribe });
});

export const layer = Layer.effect(GitCoordination, make);
