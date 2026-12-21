import {
  ComposerContextId,
  DEFAULT_SERVER_SETTINGS,
  ExecutionProfileId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ExecutionProfile,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyExecutionProfileToPrompt,
  mergeExecutionProfileContext,
  resolveExecutionProfile,
} from "./executionProfiles.ts";

const instanceId = ProviderInstanceId.make("deepseek-acp");
const driver = ProviderDriverKind.make("acpRegistry");

const deepSeekModel = (
  optionIds: ReadonlyArray<string>,
  promptInjectedValues?: ReadonlyArray<string>,
) => ({
  slug: "vendor/chat",
  name: "DeepSeek V4.1 Flash",
  isCustom: false,
  capabilities: {
    optionDescriptors: [
      {
        id: "effort",
        label: "Reasoning",
        type: "select" as const,
        role: "reasoning" as const,
        options: optionIds.map((id) => ({ id, label: id })),
        ...(promptInjectedValues === undefined
          ? {}
          : { promptInjectedValues: [...promptInjectedValues] }),
      },
    ],
  },
});

const provider = (overrides: Partial<ServerProvider> = {}): ServerProvider =>
  ({
    instanceId,
    driver,
    displayName: "DeepSeek Harness",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [deepSeekModel(["low", "medium", "high"])],
    slashCommands: [],
    skills: [],
    ...overrides,
  }) satisfies ServerProvider;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: {
    [instanceId]: { driver, enabled: true, config: {} },
  },
};

const profile = (overrides: Partial<ExecutionProfile> = {}): ExecutionProfile => ({
  id: ExecutionProfileId.make("maximum"),
  name: "DeepSeek Maximum",
  description: "",
  role: "implementation",
  instructions: "Reason carefully.",
  modelSelection: null,
  reasoningPreference: "maximum",
  runtimeMode: "auto",
  interactionMode: "default",
  ...overrides,
});

describe("execution profile resolution", () => {
  it("selects an advertised DeepSeek model without a hardcoded model id", () => {
    const resolution = resolveExecutionProfile({
      profile: profile(),
      providers: [provider()],
      settings,
      projectId: null,
    });

    expect(resolution.status).toBe("ready");
    expect(resolution.modelSelection).toEqual({
      instanceId,
      model: "vendor/chat",
      options: [{ id: "effort", value: "high" }],
    });
    expect(resolution.reasoning).toMatchObject({ descriptorId: "effort", value: "high" });
  });

  it("uses workspace-scoped models and steps an unsupported runtime mode down", () => {
    const resolution = resolveExecutionProfile({
      profile: profile({ runtimeMode: "full-access" }),
      providers: [
        provider({
          models: [],
          supportedRuntimeModes: ["approval-required", "auto"],
          workspaceSnapshots: [
            {
              cwd: "/workspace/app",
              checkedAt: "2026-01-01T00:00:00.000Z",
              slashCommands: [],
              skills: [],
              models: [deepSeekModel(["low", "medium", "high"])],
            },
          ],
        }),
      ],
      settings,
      projectId: null,
      cwd: "/workspace/app",
    });

    expect(resolution.status).toBe("ready");
    expect(resolution.runtimeMode).toBe("auto");
    expect(resolution.runtimeModeAdjusted).toBe(true);
    expect(resolution.warningDiagnostics).toEqual([
      {
        code: "runtime_mode_adjusted",
        instanceId: "deepseek-acp",
        requested: "full-access",
        fallback: "auto",
      },
    ]);
    expect(resolution.warnings.join(" ")).toContain("runtime mode full-access");
  });

  it("never invents reasoning support when the model advertises none", () => {
    const resolution = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "maximum" }),
      providers: [
        provider({
          models: [
            {
              slug: "vendor/chat",
              name: "DeepSeek V4.1 Flash",
              isCustom: false,
              capabilities: null,
            },
          ],
        }),
      ],
      settings,
      projectId: null,
    });

    expect(resolution.status).toBe("ready");
    expect(resolution.modelSelection?.options).toBeUndefined();
    expect(resolution.reasoning.value).toBeNull();
    expect(resolution.warningDiagnostics).toEqual([{ code: "option_descriptors_missing" }]);
    expect(resolution.warnings.join(" ")).toContain("does not advertise option descriptors");
  });

  it("maps low and high to the actual advertised levels", () => {
    const low = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "low" }),
      providers: [provider()],
      settings,
      projectId: null,
    });
    const high = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "high" }),
      providers: [provider()],
      settings,
      projectId: null,
    });

    expect(low.modelSelection?.options).toEqual([{ id: "effort", value: "low" }]);
    expect(high.modelSelection?.options).toEqual([{ id: "effort", value: "high" }]);
  });

  it("orders recognized reasoning choices even when a provider advertises them descending", () => {
    const descending = provider({
      models: [deepSeekModel(["high", "medium", "low"])],
    });
    const minimum = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "minimum" }),
      providers: [descending],
      settings,
      projectId: null,
    });
    const maximum = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "maximum" }),
      providers: [descending],
      settings,
      projectId: null,
    });

    expect(minimum.modelSelection?.options).toEqual([{ id: "effort", value: "low" }]);
    expect(maximum.modelSelection?.options).toEqual([{ id: "effort", value: "high" }]);
  });

  it("does not select prompt-injected reasoning values", () => {
    const resolution = resolveExecutionProfile({
      profile: profile({ reasoningPreference: "maximum" }),
      providers: [
        provider({
          models: [deepSeekModel(["low", "high"], ["low", "high"])],
        }),
      ],
      settings,
      projectId: null,
    });

    expect(resolution.modelSelection?.options).toBeUndefined();
    expect(resolution.reasoning.value).toBeNull();
    expect(resolution.warningDiagnostics).toEqual([
      { code: "reasoning_control_empty", optionId: "effort" },
    ]);
    expect(resolution.warnings.join(" ")).toContain("no selectable choices");
  });

  it("marks a pinned profile unavailable when its exact model is gone", () => {
    const resolution = resolveExecutionProfile({
      profile: profile({
        modelSelection: { instanceId, model: "vendor/retired" },
      }),
      providers: [provider()],
      settings,
      projectId: null,
    });

    expect(resolution.status).toBe("unavailable");
    expect(resolution.reasonDiagnostics).toEqual([
      {
        code: "model_not_advertised",
        instanceId: "deepseek-acp",
        model: "vendor/retired",
      },
    ]);
    expect(resolution.reasons.join(" ")).toContain("vendor/retired");
    expect(resolution.modelSelection).toBeNull();
  });

  it("replaces an older profile record and formats its role instructions", () => {
    const context = mergeExecutionProfileContext(
      {
        version: 1,
        records: [
          {
            version: 1,
            kind: "mention",
            contextId: ComposerContextId.make("mention_src"),
            label: "src/app.ts",
            path: "src/app.ts",
          },
          {
            version: 1,
            kind: "execution-profile",
            contextId: ComposerContextId.make("execution-profile"),
            label: "Old profile",
            payload: { instructions: "old" },
          },
        ],
      },
      profile({ name: "Reviewer", role: "review", instructions: "Do not edit files." }),
    );

    expect(context.records.map((candidate) => candidate.kind)).toEqual([
      "mention",
      "execution-profile",
    ]);
    expect(
      applyExecutionProfileToPrompt("Review this", {
        name: "Reviewer",
        role: "review",
        instructions: "Do not edit files.",
      }),
    ).toBe(
      '<execution_profile name="Reviewer" role="review">\nDo not edit files.\n</execution_profile>\n\nReview this',
    );
    expect(
      applyExecutionProfileToPrompt("/compact", {
        name: "Reviewer",
        role: "review",
        instructions: "Do not edit files.",
      }),
    ).toBe("/compact");
    expect(
      applyExecutionProfileToPrompt("/tmp/review.ts", {
        name: "Reviewer",
        role: "review",
        instructions: "Do not edit files.",
      }),
    ).toBe(
      '<execution_profile name="Reviewer" role="review">\nDo not edit files.\n</execution_profile>\n\n/tmp/review.ts',
    );
  });
});
