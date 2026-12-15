import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PROJECT_INTELLIGENCE_SCHEMA_VERSION = 1;
export const PROJECT_INTELLIGENCE_DIRECTORY = ".ai";

export const ProjectIntelligenceFileId = Schema.Literals([
  "manifest",
  "startHere",
  "projectState",
  "architecture",
  "decisions",
  "tasks",
  "activeWork",
  "changelog",
  "blockers",
  "validation",
  "handoff",
]);
export type ProjectIntelligenceFileId = typeof ProjectIntelligenceFileId.Type;

export const ProjectIntelligenceFreshness = Schema.Literals([
  "uninitialized",
  "fresh",
  "stale",
  "external-changes",
  "corrupt",
]);
export type ProjectIntelligenceFreshness = typeof ProjectIntelligenceFreshness.Type;

export const ProjectIntelligenceGitFile = Schema.Struct({
  path: Schema.String,
  insertions: NonNegativeInt,
  deletions: NonNegativeInt,
});
export type ProjectIntelligenceGitFile = typeof ProjectIntelligenceGitFile.Type;

export const ProjectIntelligenceGitSnapshot = Schema.Struct({
  available: Schema.Boolean,
  branch: Schema.NullOr(Schema.String),
  headSha: Schema.NullOr(Schema.String),
  headSubject: Schema.NullOr(Schema.String),
  dirty: Schema.Boolean,
  changedFileCount: NonNegativeInt,
  changedFiles: Schema.Array(ProjectIntelligenceGitFile),
  insertions: NonNegativeInt,
  deletions: NonNegativeInt,
  /** Stable digest of branch, HEAD, and working-tree changes for freshness checks. */
  fingerprint: Schema.String,
  capturedAt: IsoDateTime,
});
export type ProjectIntelligenceGitSnapshot = typeof ProjectIntelligenceGitSnapshot.Type;

export const ProjectIntelligenceManifestFile = Schema.Struct({
  sha256: Schema.String,
  updatedAt: IsoDateTime,
  generated: Schema.Boolean,
});
export type ProjectIntelligenceManifestFile = typeof ProjectIntelligenceManifestFile.Type;

export const ProjectIntelligenceManifest = Schema.Struct({
  schemaVersion: Schema.Number,
  generator: Schema.String,
  updatedAt: IsoDateTime,
  source: Schema.Literals(["t3-code", "external", "manual"]),
  git: ProjectIntelligenceGitSnapshot,
  files: Schema.Record(Schema.String, ProjectIntelligenceManifestFile),
});
export type ProjectIntelligenceManifest = typeof ProjectIntelligenceManifest.Type;

export const ProjectIntelligenceFileSummary = Schema.Struct({
  id: ProjectIntelligenceFileId,
  relativePath: Schema.String,
  exists: Schema.Boolean,
  sizeBytes: NonNegativeInt,
  sha256: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(IsoDateTime),
  /** Exact content when within the wire cap; truncated content is marked below. */
  content: Schema.NullOr(Schema.String),
  truncated: Schema.Boolean,
});
export type ProjectIntelligenceFileSummary = typeof ProjectIntelligenceFileSummary.Type;

export const ProjectIntelligenceDecision = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.optional(Schema.String),
  source: Schema.optional(Schema.String),
  context: Schema.optional(Schema.String),
  decision: Schema.String,
  reasons: Schema.optional(Schema.Array(Schema.String)),
  alternatives: Schema.optional(Schema.Array(Schema.String)),
  consequences: Schema.optional(Schema.Array(Schema.String)),
  tasks: Schema.optional(Schema.Array(Schema.String)),
  files: Schema.optional(Schema.Array(Schema.String)),
  commits: Schema.optional(Schema.Array(Schema.String)),
  status: Schema.optional(Schema.String),
});
export type ProjectIntelligenceDecision = typeof ProjectIntelligenceDecision.Type;

export const ProjectIntelligenceTask = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.String,
  priority: Schema.optional(Schema.String),
  owner: Schema.optional(Schema.String),
  dependsOn: Schema.optional(Schema.Array(Schema.String)),
  updatedAt: Schema.optional(Schema.String),
});
export type ProjectIntelligenceTask = typeof ProjectIntelligenceTask.Type;

export const ProjectIntelligenceBlocker = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.optional(Schema.String),
  owner: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
});
export type ProjectIntelligenceBlocker = typeof ProjectIntelligenceBlocker.Type;

export const ProjectIntelligenceValidationCheck = Schema.Struct({
  name: Schema.String,
  status: Schema.String,
  command: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  checkedAt: Schema.optional(Schema.String),
});
export type ProjectIntelligenceValidationCheck = typeof ProjectIntelligenceValidationCheck.Type;

export const ProjectIntelligenceActiveSession = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  status: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  runningSubagents: NonNegativeInt,
  needsAttention: Schema.Boolean,
  updatedAt: IsoDateTime,
});
export type ProjectIntelligenceActiveSession = typeof ProjectIntelligenceActiveSession.Type;

export const ProjectIntelligenceProjectFacts = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  detectedStacks: Schema.Array(Schema.String),
  scripts: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      command: Schema.String,
    }),
  ),
  topLevelDirectories: Schema.Array(Schema.String),
  entryPoints: Schema.Array(Schema.String),
});
export type ProjectIntelligenceProjectFacts = typeof ProjectIntelligenceProjectFacts.Type;

export const ProjectIntelligenceState = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: Schema.String,
  schemaVersion: Schema.Number,
  freshness: ProjectIntelligenceFreshness,
  freshnessDetail: Schema.Array(Schema.String),
  lastRefreshedAt: Schema.NullOr(IsoDateTime),
  git: ProjectIntelligenceGitSnapshot,
  files: Schema.Array(ProjectIntelligenceFileSummary),
  projectFacts: ProjectIntelligenceProjectFacts,
  decisions: Schema.Array(ProjectIntelligenceDecision),
  invalidDecisionLines: NonNegativeInt,
  tasks: Schema.Array(ProjectIntelligenceTask),
  blockers: Schema.Array(ProjectIntelligenceBlocker),
  validation: Schema.Array(ProjectIntelligenceValidationCheck),
  liveSessions: Schema.Array(ProjectIntelligenceActiveSession),
  activeWorkModifiedFiles: Schema.Array(Schema.String),
});
export type ProjectIntelligenceState = typeof ProjectIntelligenceState.Type;

export const ProjectIntelligenceInspectInput = Schema.Struct({
  projectId: ProjectId,
});
export type ProjectIntelligenceInspectInput = typeof ProjectIntelligenceInspectInput.Type;

export const ProjectIntelligenceRefreshInput = Schema.Struct({
  projectId: ProjectId,
});
export type ProjectIntelligenceRefreshInput = typeof ProjectIntelligenceRefreshInput.Type;

export const ProjectIntelligenceRefreshResult = Schema.Struct({
  state: ProjectIntelligenceState,
  changedFiles: Schema.Array(Schema.String),
});
export type ProjectIntelligenceRefreshResult = typeof ProjectIntelligenceRefreshResult.Type;

export const ProjectIntelligenceContextPackMode = Schema.Literals([
  "quick",
  "task",
  "architecture",
  "full",
  "emergency",
]);
export type ProjectIntelligenceContextPackMode = typeof ProjectIntelligenceContextPackMode.Type;

export const ProjectIntelligenceContextPackInput = Schema.Struct({
  projectId: ProjectId,
  mode: ProjectIntelligenceContextPackMode,
  task: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
});
export type ProjectIntelligenceContextPackInput = typeof ProjectIntelligenceContextPackInput.Type;

export const ProjectIntelligenceContextPackResult = Schema.Struct({
  projectId: ProjectId,
  mode: ProjectIntelligenceContextPackMode,
  generatedAt: IsoDateTime,
  title: Schema.String,
  markdown: Schema.String,
  startPrompt: Schema.String,
  fileNames: Schema.Array(Schema.String),
});
export type ProjectIntelligenceContextPackResult = typeof ProjectIntelligenceContextPackResult.Type;

export class ProjectIntelligenceProjectNotFoundError extends Schema.TaggedError<ProjectIntelligenceProjectNotFoundError>()(
  "ProjectIntelligenceProjectNotFoundError",
  {
    projectId: ProjectId,
  },
) {
  override get message(): string {
    return "The project for Project Intelligence was not found.";
  }
}

export class ProjectIntelligenceReadError extends Schema.TaggedError<ProjectIntelligenceReadError>()(
  "ProjectIntelligenceReadError",
  {
    operation: TrimmedNonEmptyString,
    projectId: ProjectId,
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Project Intelligence could not read ${this.path} during ${this.operation}.`;
  }
}

export class ProjectIntelligenceWriteError extends Schema.TaggedError<ProjectIntelligenceWriteError>()(
  "ProjectIntelligenceWriteError",
  {
    operation: TrimmedNonEmptyString,
    projectId: ProjectId,
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Project Intelligence could not write ${this.path} during ${this.operation}.`;
  }
}

export const ProjectIntelligenceError = Schema.Union([
  ProjectIntelligenceProjectNotFoundError,
  ProjectIntelligenceReadError,
  ProjectIntelligenceWriteError,
]);
export type ProjectIntelligenceError = typeof ProjectIntelligenceError.Type;
