import {
  IsoDateTime,
  NonNegativeInt,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  OrchestratorMcpProjectTarget,
  ProjectId,
  ProjectIntelligenceContextPackInput,
  ProjectIntelligenceContextPackMode,
  ProjectIntelligenceContextPackResult,
  ProjectIntelligenceFileId,
  ProjectIntelligenceFreshness,
  ProjectIntelligenceGitSnapshot,
  ProjectIntelligenceProjectFacts,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ProjectIntelligence from "../../../intelligence/ProjectIntelligence.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const ProjectIntelligenceFileSummary = Schema.Struct({
  id: ProjectIntelligenceFileId,
  relativePath: Schema.String,
  exists: Schema.Boolean,
  sizeBytes: NonNegativeInt,
  updatedAt: Schema.NullOr(IsoDateTime),
  truncated: Schema.Boolean,
});

export const ProjectIntelligenceSummary = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: Schema.String,
  schemaVersion: Schema.Number,
  freshness: ProjectIntelligenceFreshness,
  freshnessDetail: Schema.Array(Schema.String),
  lastRefreshedAt: Schema.NullOr(IsoDateTime),
  git: ProjectIntelligenceGitSnapshot,
  files: Schema.Array(ProjectIntelligenceFileSummary),
  projectFacts: ProjectIntelligenceProjectFacts,
  counts: Schema.Struct({
    decisions: NonNegativeInt,
    invalidDecisionLines: NonNegativeInt,
    tasks: NonNegativeInt,
    blockers: NonNegativeInt,
    validation: NonNegativeInt,
    liveSessions: NonNegativeInt,
  }),
});
export type ProjectIntelligenceSummary = typeof ProjectIntelligenceSummary.Type;

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectIntelligence.ProjectIntelligence,
  ],
};

const ProjectIntelligenceInspectTool = Tool.make("t3_project_intelligence_inspect", {
  ...shared,
  description:
    "Read Project Intelligence status for a project: freshness, Git state, project facts, counts, and compact file summaries without file contents. Defaults to your thread's project. Use t3_project_intelligence_context_pack to read memory.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: OrchestratorMcpProjectTarget,
  }),
  success: ProjectIntelligenceSummary,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectIntelligenceContextPackTool = Tool.make("t3_project_intelligence_context_pack", {
  ...shared,
  description:
    "Build a Project Intelligence context pack (Markdown and start prompt) for a project. Defaults to your thread's project and quick mode. Use task for a specific job, architecture for design, emergency for stale or blocked work, or full for a complete handoff.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: OrchestratorMcpProjectTarget,
    mode: Schema.optional(
      ProjectIntelligenceContextPackMode.annotate({
        description: "Defaults to `quick`.",
      }),
    ),
    task: ProjectIntelligenceContextPackInput.fields.task,
  }),
  success: ProjectIntelligenceContextPackResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const ProjectIntelligenceRefreshTool = Tool.make("t3_project_intelligence_refresh", {
  ...shared,
  description:
    "Rebuild Project Intelligence memory under .ai/ and the marked AGENTS.md section for a project. Writes files; needs full-access/default caller or full-access client. Defaults to your thread's project. Returns changed files and the compact summary.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: OrchestratorMcpProjectTarget,
  }),
  success: Schema.Struct({
    changedFiles: Schema.Array(Schema.String),
    state: ProjectIntelligenceSummary,
  }),
}).annotate(Tool.Destructive, true);

export const ProjectIntelligenceToolkit = Toolkit.make(
  ProjectIntelligenceInspectTool,
  ProjectIntelligenceContextPackTool,
  ProjectIntelligenceRefreshTool,
);
