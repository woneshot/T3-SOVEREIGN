import type {
  ExecutionGraphGroup,
  ExecutionGraphNode,
  ExecutionGraphSnapshot,
} from "@t3tools/contracts";

export interface ExecutionGraphViewGroup {
  readonly group: ExecutionGraphGroup;
  readonly roots: ReadonlyArray<ExecutionGraphNode>;
  readonly totalCount: number;
  readonly activeCount: number;
}

export interface ExecutionGraphView {
  readonly groups: ReadonlyArray<ExecutionGraphViewGroup>;
  readonly ungroupedRoots: ReadonlyArray<ExecutionGraphNode>;
  readonly childrenByParent: ReadonlyMap<string, ReadonlyArray<ExecutionGraphNode>>;
  readonly nodesById: ReadonlyMap<string, ExecutionGraphNode>;
  readonly allNodes: ReadonlyArray<ExecutionGraphNode>;
  readonly activeCount: number;
  readonly subagentCount: number;
  readonly workflowCount: number;
}

export interface ExecutionGraphRow {
  readonly node: ExecutionGraphNode;
  readonly depth: number;
}

export function buildExecutionGraphView(snapshot: ExecutionGraphSnapshot): ExecutionGraphView {
  const allNodes = snapshot.nodes;
  const nodesById = new Map(allNodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, Array<ExecutionGraphNode>>();
  const roots: Array<ExecutionGraphNode> = [];

  for (const node of allNodes) {
    if (node.parentId != null && node.parentId !== node.id && nodesById.has(node.parentId)) {
      const children = childrenByParent.get(node.parentId);
      if (children === undefined) childrenByParent.set(node.parentId, [node]);
      else children.push(node);
    } else {
      roots.push(node);
    }
  }

  const groupsById = new Map<string, ExecutionGraphGroup>(
    snapshot.groups.map((group) => [group.id, group]),
  );
  const groupedRoots = new Map<string, Array<ExecutionGraphNode>>();
  const ungroupedRoots: Array<ExecutionGraphNode> = [];
  for (const root of roots) {
    const groupId = root.groupId ?? null;
    if (groupId === null) {
      ungroupedRoots.push(root);
      continue;
    }
    const list = groupedRoots.get(groupId);
    if (list === undefined) groupedRoots.set(groupId, [root]);
    else list.push(root);
  }

  const countSubtree = (rootsToCount: ReadonlyArray<ExecutionGraphNode>) => {
    let totalCount = 0;
    let activeCount = 0;
    const visited = new Set<string>();
    const stack = [...rootsToCount];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      totalCount += 1;
      if (node.active) activeCount += 1;
      const children = childrenByParent.get(node.id);
      if (children !== undefined) {
        for (const child of children) stack.push(child);
      }
    }
    return { totalCount, activeCount };
  };

  const groups: ExecutionGraphViewGroup[] = [...groupedRoots.entries()]
    .map(([id, groupRoots]) => {
      const group = groupsById.get(id) ?? { id, name: id };
      const counts = countSubtree(groupRoots);
      return {
        group,
        roots: groupRoots,
        ...counts,
      };
    })
    .sort(
      (left, right) =>
        left.group.name.localeCompare(right.group.name) ||
        left.group.id.localeCompare(right.group.id),
    );

  let activeCount = 0;
  let subagentCount = 0;
  let workflowCount = 0;
  for (const node of allNodes) {
    if (node.active) activeCount += 1;
    if (node.kind === "subagent" || node.kind === "workflow" || node.kind === "workflow_agent") {
      subagentCount += 1;
    }
    if (node.kind === "workflow_run" || node.kind === "workflow") {
      workflowCount += 1;
    }
  }

  return {
    groups,
    ungroupedRoots,
    childrenByParent,
    nodesById,
    allNodes,
    activeCount,
    subagentCount,
    workflowCount,
  };
}

export function flattenExecutionTree(
  roots: ReadonlyArray<ExecutionGraphNode>,
  childrenByParent: ReadonlyMap<string, ReadonlyArray<ExecutionGraphNode>>,
): Array<ExecutionGraphRow> {
  const rows: Array<ExecutionGraphRow> = [];
  const visited = new Set<string>();
  const stack: Array<ExecutionGraphRow> = [...roots].reverse().map((node) => ({ node, depth: 0 }));
  while (stack.length > 0) {
    const row = stack.pop()!;
    if (visited.has(row.node.id)) continue;
    visited.add(row.node.id);
    rows.push(row);
    const children = childrenByParent.get(row.node.id);
    if (children === undefined) continue;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index]!, depth: row.depth + 1 });
    }
  }
  return rows;
}

export function resolveSelectedExecutionNode(
  view: ExecutionGraphView,
  selectedNodeId: string | null,
): ExecutionGraphNode | null {
  if (selectedNodeId !== null) {
    const selected = view.nodesById.get(selectedNodeId);
    if (selected !== undefined) return selected;
  }
  const active = view.allNodes.find((node) => node.active);
  if (active !== undefined) return active;
  return view.ungroupedRoots[0] ?? view.groups[0]?.roots[0] ?? view.allNodes[0] ?? null;
}

export function workflowRunIdOf(node: ExecutionGraphNode): string | null {
  const source =
    node.kind === "workflow_run" ? node.id : node.kind === "workflow_step" ? node.parentId : null;
  if (source == null || !source.startsWith("workflow_run:")) return null;
  const runId = source.slice("workflow_run:".length);
  return runId.length > 0 ? runId : null;
}
