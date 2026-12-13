import { workflowDefinitionSchema } from "@savia/studio-shared/workflows";
import type { FlowSummary } from "./types";

export type GraphRequestNode = {
  id: string;
  kind: "request";
  flowId: string;
  label: string;
  next?: string;
};
export type GraphConditionNode = {
  id: string;
  kind: "condition";
  label: string;
  left: string;
  operator: "eq" | "neq" | "contains" | "empty";
  right: string;
  next?: string;
  otherwise?: string;
};
export type GraphNode = GraphRequestNode | GraphConditionNode;

export function validateGraph(nodes: GraphNode[]): string | null {
  if (!nodes.length) return "Añade al menos un nodo.";
  if (nodes.length > 50) return "El gráfico admite hasta 50 nodos.";
  const ids = new Set(nodes.map((node) => node.id));
  if (ids.size !== nodes.length) return "Los identificadores deben ser únicos.";
  for (const node of nodes) {
    if (node.kind === "condition" && !node.left.trim())
      return "Completa el campo de entrada de la condición.";
    if (node.next && !ids.has(node.next))
      return `Conexión desconocida: ${node.next}.`;
    if (node.kind === "condition" && node.otherwise && !ids.has(node.otherwise))
      return `Conexión desconocida: ${node.otherwise}.`;
  }
  const schemaNodes = nodes.map((node) => ({
    id: node.id,
    type: node.kind === "request" ? "transform" : "condition",
    label: node.label,
    ...(node.next ? { next: node.next } : {}),
    ...(node.kind === "condition"
      ? {
          left: { ref: node.left || "trigger.id" },
          operator: node.operator,
          right: node.operator === "empty" ? { ref: "trigger.id" } : node.right,
          ...(node.otherwise ? { otherwise: node.otherwise } : {}),
        }
      : { values: {} }),
  }));
  // Structural graph checks use Studio's own DAG and reachability rules.
  const parsed = workflowDefinitionSchema.safeParse({
    trigger: { type: "manual" },
    nodes: schemaNodes,
  });
  return parsed.success
    ? null
    : (parsed.error.issues[0]?.message ?? "El gráfico no es válido.");
}

export function orderedRequestIds(
  answer: string,
  flows: FlowSummary[],
): string[] {
  const parsed: unknown = JSON.parse(
    answer
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
  if (
    !Array.isArray(parsed) ||
    parsed.length < 1 ||
    parsed.length > 20 ||
    parsed.some(
      (id) => typeof id !== "string" || !flows.some((flow) => flow.id === id),
    )
  )
    throw new Error(
      "La propuesta del asistente no contiene un orden válido de flujos.",
    );
  return parsed;
}

export function parseGraphProposal(
  answer: string,
  flows: FlowSummary[],
): GraphNode[] {
  const parsed: unknown = JSON.parse(
    answer
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
  if (Array.isArray(parsed)) {
    const ids = orderedRequestIds(JSON.stringify(parsed), flows);
    const nodes = ids.map((flowId, index): GraphNode => ({
      id: `request_${index + 1}`,
      kind: "request",
      flowId,
      label: flows.find((flow) => flow.id === flowId)!.name,
      ...(index + 1 < ids.length ? { next: `request_${index + 2}` } : {}),
    }));
    return nodes;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Object.keys(parsed).some((key) => key !== "nodes")
  )
    throw new Error(
      "La propuesta debe ser una lista de IDs o un objeto con nodos.",
    );
  const rawNodes = (parsed as { nodes?: unknown }).nodes;
  if (!Array.isArray(rawNodes) || rawNodes.length < 1 || rawNodes.length > 20)
    throw new Error("La propuesta debe contener entre 1 y 20 nodos.");
  const knownFlows = new Set(flows.map((flow) => flow.id));
  const nodes = rawNodes.map((raw): GraphNode => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error("Cada nodo propuesto debe ser un objeto.");
    const item = raw as Record<string, unknown>;
    const kind = item.kind;
    const allowed =
      kind === "request"
        ? ["id", "kind", "flowId", "label", "next"]
        : [
            "id",
            "kind",
            "label",
            "left",
            "operator",
            "right",
            "next",
            "otherwise",
          ];
    if (
      (kind !== "request" && kind !== "condition") ||
      Object.keys(item).some((key) => !allowed.includes(key))
    )
      throw new Error(
        "La propuesta contiene campos o tipos de nodo no permitidos.",
      );
    if (typeof item.id !== "string" || !/^[a-z][a-z0-9_]{0,47}$/.test(item.id))
      throw new Error("Identificador de nodo inválido.");
    const label =
      typeof item.label === "string"
        ? item.label.trim().slice(0, 100)
        : "Nodo propuesto";
    const edge = (value: unknown) => {
      if (value === undefined) return undefined;
      if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,47}$/.test(value))
        throw new Error("Conexión inválida.");
      return value;
    };
    if (kind === "request") {
      if (typeof item.flowId !== "string" || !knownFlows.has(item.flowId))
        throw new Error("La propuesta contiene un flujo desconocido.");
      return {
        id: item.id,
        kind,
        flowId: item.flowId,
        label,
        ...(edge(item.next) ? { next: edge(item.next) } : {}),
      };
    }
    if (
      typeof item.left !== "string" ||
      item.left.length > 250 ||
      !["eq", "neq", "contains", "empty"].includes(String(item.operator)) ||
      typeof item.right !== "string" ||
      item.right.length > 4000
    )
      throw new Error("La propuesta contiene una condición no permitida.");
    return {
      id: item.id,
      kind,
      label,
      left: item.left,
      operator: item.operator as GraphConditionNode["operator"],
      right: item.right,
      ...(edge(item.next) ? { next: edge(item.next) } : {}),
      ...(edge(item.otherwise) ? { otherwise: edge(item.otherwise) } : {}),
    };
  });
  const validation = validateGraph(nodes);
  if (validation)
    throw new Error(`La propuesta no es un gráfico válido: ${validation}`);
  return nodes;
}

export function buildNativeDefinition(
  nodes: GraphNode[],
  flows: Array<{ id: string }>,
  versions: Record<string, { id: string; input: Record<string, string> }>,
) {
  const validation = validateGraph(nodes);
  if (validation) throw new Error(validation);
  const nativeNodes = nodes.map((node) => {
    const next = node.next;
    if (node.kind === "condition")
      return {
        id: node.id,
        type: "condition",
        label: node.label,
        left: { ref: node.left || "trigger.id" },
        operator: node.operator,
        right: node.operator === "empty" ? { ref: "trigger.id" } : node.right,
        ...(next ? { next } : {}),
        ...(node.otherwise ? { otherwise: node.otherwise } : {}),
      };
    const flow = flows.find((item) => item.id === node.flowId);
    const version = versions[node.flowId];
    if (!flow || !version)
      throw new Error(`No se pudo fijar una versión para ${node.label}.`);
    return {
      id: node.id,
      type: "savia_request",
      label: node.label,
      flowId: flow.id,
      versionId: version.id,
      input: Object.fromEntries(
        Object.keys(version.input).map((key, inputIndex) => [
          key,
          { ref: `trigger.${node.id}_${inputIndex + 1}` },
        ]),
      ),
      ...(next ? { next } : {}),
    };
  });
  return workflowDefinitionSchema.parse({
    trigger: { type: "manual" },
    nodes: nativeNodes,
  });
}
