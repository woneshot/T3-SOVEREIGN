import {
  type ExecutionProfileId,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { resolveExecutionProfile } from "@t3tools/shared/executionProfiles";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

export class ExecutionProfileResolutionError extends Schema.TaggedError<ExecutionProfileResolutionError>()(
  "ExecutionProfileResolutionError",
  {
    profileId: Schema.optional(Schema.String),
    reasons: Schema.Array(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reasons[0] ?? "The execution profile could not be resolved.";
  }
}

export type StoredExecutionProfileResolution = {
  readonly status: "ready";
  readonly profile: ReturnType<typeof resolveExecutionProfile>["profile"];
  readonly reasons: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly modelSelection: ModelSelection;
  readonly provider: ServerProvider;
  readonly model: ServerProviderModel;
  readonly reasoning: ReturnType<typeof resolveExecutionProfile>["reasoning"];
  readonly runtimeMode: ReturnType<typeof resolveExecutionProfile>["runtimeMode"];
  readonly runtimeModeAdjusted: boolean;
  readonly interactionMode: ReturnType<typeof resolveExecutionProfile>["interactionMode"];
};

export const resolveStoredExecutionProfile = Effect.fn("ExecutionProfiles.resolveStored")(
  function* (input: {
    readonly profileId: ExecutionProfileId;
    readonly projectId: ProjectId | null;
    readonly cwd?: string | null | undefined;
  }): Effect.fn.Return<
    StoredExecutionProfileResolution,
    ExecutionProfileResolutionError,
    | ServerSettings.ServerSettingsService
    | ProviderRegistry.ProviderRegistry
    | ProjectService.ProjectService
  > {
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new ExecutionProfileResolutionError({
            profileId: input.profileId,
            reasons: ["Server settings could not be read."],
            cause,
          }),
      ),
    );
    const profile = settings.executionProfiles.find(
      (candidate) => candidate.id === input.profileId,
    );
    if (profile === undefined) {
      return yield* new ExecutionProfileResolutionError({
        profileId: input.profileId,
        reasons: [`Execution profile ${input.profileId} was not found in this environment.`],
      });
    }
    const resolve = (providers: ReadonlyArray<ServerProvider>) =>
      resolveExecutionProfile({
        profile,
        providers,
        settings,
        projectId: input.projectId,
        ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      });
    let resolution = resolve(yield* providerRegistry.getProviders);
    const cwd = input.cwd;
    if (resolution.status !== "ready" && cwd !== undefined && cwd !== null) {
      const projectService = yield* ProjectService.ProjectService;
      const scanCwd = yield* projectService
        .workspaceScanDirectory(cwd)
        .pipe(Effect.orElseSucceed(() => cwd));
      const providers = yield* providerRegistry.getProviders;
      const candidates = providers.filter((provider) => {
        if (!provider.enabled) return false;
        if (
          profile.modelSelection !== null &&
          provider.instanceId !== profile.modelSelection.instanceId
        ) {
          return false;
        }
        const snapshot = provider.workspaceSnapshots?.find((entry) => entry.cwd === cwd);
        return snapshot === undefined || snapshot.modelsPending === true;
      });
      if (candidates.length > 0) {
        yield* Effect.forEach(
          candidates,
          (provider) =>
            providerRegistry.refreshWorkspaceSnapshot({
              instanceId: provider.instanceId,
              cwd,
              scanCwd,
            }),
          { concurrency: "unbounded", discard: true },
        );
        resolution = resolve(yield* providerRegistry.getProviders);
      }
    }
    if (
      resolution.status !== "ready" ||
      resolution.modelSelection === null ||
      resolution.provider === null ||
      resolution.model === null
    ) {
      return yield* new ExecutionProfileResolutionError({
        profileId: input.profileId,
        reasons:
          resolution.reasons.length > 0
            ? resolution.reasons
            : ["No available model can run this execution profile."],
      });
    }
    return {
      ...resolution,
      status: "ready",
      modelSelection: resolution.modelSelection,
      provider: resolution.provider,
      model: resolution.model,
    };
  },
);
