import {
  evaluateWorkflowCondition,
  type WorkflowContext,
  type WorkflowDefinition,
} from "@savia/studio-shared/workflows";

export type PreviewResult = {
  id: string;
  success: boolean;
  httpStatus?: number;
};
export type PreviewRoute = {
  visited: string[];
  stoppedAt?: string;
  missingInput?: boolean;
};

// Evaluate one synthetic path using the same predicates as Savia Flows.
// This never schedules a workflow or reads a real response.
export function previewRoute(
  definition: WorkflowDefinition,
  results: PreviewResult[],
  trigger: Record<string, unknown>,
): PreviewRoute {
  const context: WorkflowContext = {
    trigger,
    before: {},
    steps: Object.create(null),
    system: {},
  };
  const visited: string[] = [];
  let next: string | undefined = definition.nodes[0]?.id;
  while (next) {
    const node = definition.nodes.find((item) => item.id === next);
    if (!node || visited.includes(next)) return { visited, stoppedAt: next };
    visited.push(next);
    if (node.type === "condition") {
      try {
        const matches = evaluateWorkflowCondition(node, context);
        context.steps[node.id] = { matches };
        next = matches ? node.next : node.otherwise;
      } catch {
        return { visited, stoppedAt: node.id, missingInput: true };
      }
    } else {
      const result = results.find((row) => row.id === node.id);
      if (!result?.success) return { visited, stoppedAt: node.id };
      context.steps[node.id] = { status: "success" };
      next = node.next;
    }
  }
  return { visited };
}
