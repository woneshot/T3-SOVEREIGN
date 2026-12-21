import {
  OrchestratorMcpFailure,
  type ProjectIntelligenceError,
  type ProjectIntelligenceState,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ProjectIntelligence from "../../../intelligence/ProjectIntelligence.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, resolveProjectId } from "../../threadAccess.ts";
import { ProjectIntelligenceToolkit, type ProjectIntelligenceSummary } from "./tools.ts";

const intelligenceFailure = (error: ProjectIntelligenceError) =>
  error._tag === "ProjectIntelligenceProjectNotFoundError"
    ? new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "The project was not found.",
      })
    : new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: error.message,
      });

function summarizeProjectIntelligence(state: ProjectIntelligenceState): ProjectIntelligenceSummary {
  return {
    projectId: state.projectId,
    workspaceRoot: state.workspaceRoot,
    schemaVersion: state.schemaVersion,
    freshness: state.freshness,
    freshnessDetail: [...state.freshnessDetail],
    lastRefreshedAt: state.lastRefreshedAt,
    git: state.git,
    files: state.files.map((file) => ({
      id: file.id,
      relativePath: file.relativePath,
      exists: file.exists,
      sizeBytes: file.sizeBytes,
      updatedAt: file.updatedAt,
      truncated: file.truncated,
    })),
    projectFacts: state.projectFacts,
    counts: {
      decisions: state.decisions.length,
      invalidDecisionLines: state.invalidDecisionLines,
      tasks: state.tasks.length,
      blockers: state.blockers.length,
      validation: state.validation.length,
      liveSessions: state.liveSessions.length,
    },
  };
}

export const layer = McpToolAccess.toLayer(ProjectIntelligenceToolkit, {
  t3_project_intelligence_inspect: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const caller = yield* readCaller();
      const projectId = yield* resolveProjectId(caller, input.projectId);
      const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
      const state = yield* intelligence
        .inspect({ projectId })
        .pipe(Effect.mapError(intelligenceFailure));
      return summarizeProjectIntelligence(state);
    }),
  ),
  t3_project_intelligence_context_pack: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const caller = yield* readCaller();
      const projectId = yield* resolveProjectId(caller, input.projectId);
      const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
      return yield* intelligence
        .contextPack({
          projectId,
          mode: input.mode ?? "quick",
          ...(input.task === undefined ? {} : { task: input.task }),
        })
        .pipe(Effect.mapError(intelligenceFailure));
    }),
  ),
  t3_project_intelligence_refresh: McpToolAccess.writesEnvironment((input, check) =>
    Effect.gen(function* () {
      const caller = yield* check;
      const projectId = yield* resolveProjectId(caller, input.projectId);
      const intelligence = yield* ProjectIntelligence.ProjectIntelligence;
      const result = yield* intelligence
        .refresh({ projectId })
        .pipe(Effect.mapError(intelligenceFailure));
      return {
        changedFiles: result.changedFiles,
        state: summarizeProjectIntelligence(result.state),
      };
    }),
  ),
});
