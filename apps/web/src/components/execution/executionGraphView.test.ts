import type { ExecutionGraphNode, ExecutionGraphSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildExecutionGraphView,
  flattenExecutionTree,
  resolveSelectedExecutionNode,
  workflowRunIdOf,
} from "./executionGraphView.ts";

const node = (id: string, overrides: Partial<ExecutionGraphNode> = {}): ExecutionGraphNode => ({
  id,
  kind: "session",
  title: id,
  status: "idle",
  active: false,
  updatedAt: "2025-01-01T10:00:00.000Z",
  childCount: 0,
  ...overrides,
});

describe("buildExecutionGraphView", () => {
  it("groups team roots, nests children, and counts subtrees", () => {
    const snapshot: ExecutionGraphSnapshot = {
      groups: [{ id: "core-team", name: "Core team" }],
      truncated: false,
      nodes: [
        node("thread:a", { groupId: "core-team", active: true, status: "running" }),
        node("subagent:a", { parentId: "thread:a", kind: "subagent", active: true }),
        node("workflow-agent:a", { parentId: "subagent:a", kind: "workflow_agent" }),
        node("thread:b", { groupId: "core-team" }),
        node("workflow-run:1", { kind: "workflow_run" }),
        node("thread:step", {
          parentId: "workflow-run:1",
          kind: "workflow_step",
        }),
      ],
    };
    const view = buildExecutionGraphView(snapshot);
    expect(view.groups).toHaveLength(1);
    expect(view.groups[0]?.group.name).toBe("Core team");
    expect(view.groups[0]?.roots.map((entry) => entry.id)).toEqual(["thread:a", "thread:b"]);
    expect(view.groups[0]?.totalCount).toBe(4);
    expect(view.groups[0]?.activeCount).toBe(2);
    expect(view.ungroupedRoots.map((entry) => entry.id)).toEqual(["workflow-run:1"]);
    expect(view.activeCount).toBe(2);
    expect(view.subagentCount).toBe(2);
    expect(view.workflowCount).toBe(1);

    const rows = flattenExecutionTree(view.ungroupedRoots, view.childrenByParent);
    expect(rows.map(({ node: entry, depth }) => [entry.id, depth])).toEqual([
      ["workflow-run:1", 0],
      ["thread:step", 1],
    ]);
  });

  it("chooses an active node by default and keeps an explicit selection", () => {
    const view = buildExecutionGraphView({
      groups: [],
      truncated: false,
      nodes: [node("thread:idle"), node("thread:active", { active: true, status: "running" })],
    });
    expect(resolveSelectedExecutionNode(view, null)?.id).toBe("thread:active");
    expect(resolveSelectedExecutionNode(view, "thread:idle")?.id).toBe("thread:idle");
    expect(resolveSelectedExecutionNode(view, "missing")?.id).toBe("thread:active");
  });

  it("extracts a workflow run id from its graph node id", () => {
    expect(
      workflowRunIdOf(node("workflow_run:workflow-run:release", { kind: "workflow_run" })),
    ).toBe("workflow-run:release");
    expect(
      workflowRunIdOf(
        node("thread:step", {
          kind: "workflow_step",
          parentId: "workflow_run:workflow-run:release",
        }),
      ),
    ).toBe("workflow-run:release");
    expect(workflowRunIdOf(node("thread:a"))).toBeNull();
  });
});
