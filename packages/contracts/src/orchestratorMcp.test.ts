import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { OrchestratorMcpCreateThreadsInput } from "./orchestratorMcp.ts";

const decodeCreateThreads = Schema.decodeUnknownSync(OrchestratorMcpCreateThreadsInput);

describe("OrchestratorMcpCreateThreadsInput", () => {
  it("accepts either explicit threads or a team preset with a shared prompt", () => {
    expect(decodeCreateThreads({ threads: [{ prompt: "Do the work" }] })).toEqual({
      threads: [{ prompt: "Do the work" }],
    });
    expect(
      decodeCreateThreads({
        teamPresetId: "core-team",
        prompt: "Ship the change",
      }),
    ).toEqual({
      teamPresetId: "core-team",
      prompt: "Ship the change",
    });
  });

  it("rejects missing prompts, empty input, and mixed explicit and team targets", () => {
    expect(() => decodeCreateThreads({})).toThrow();
    expect(() => decodeCreateThreads({ teamPresetId: "core-team" })).toThrow();
    expect(() =>
      decodeCreateThreads({
        teamPresetId: "core-team",
        prompt: "Ship the change",
        threads: [{ title: "One" }],
      }),
    ).toThrow();
  });
});
