import { describe, expect, it } from "vitest";
import {
  buildNativeDefinition,
  orderedRequestIds,
  parseGraphProposal,
  validateGraph,
  type GraphNode,
} from "./integration-graph-model";

describe("integration graph", () => {
  it("validates and turns request nodes into a version-pinned native draft", () => {
    const nodes: GraphNode[] = [
      {
        id: "request_1",
        kind: "request",
        flowId: "flow-a",
        label: "Consultar",
      },
    ];
    expect(validateGraph(nodes)).toBeNull();
    const definition = buildNativeDefinition(nodes, [{ id: "flow-a" }], {
      "flow-a": { id: "version-7", input: { query: "text" } },
    });
    expect(definition.nodes[0]).toMatchObject({
      type: "savia_request",
      flowId: "flow-a",
      versionId: "version-7",
      input: { query: { ref: "trigger.request_1_1" } },
    });
  });

  it("rejects unreachable graph nodes and unknown edges", () => {
    expect(
      validateGraph([
        { id: "request_1", kind: "request", flowId: "flow-a", label: "A" },
        { id: "request_2", kind: "request", flowId: "flow-b", label: "B" },
      ]),
    ).toContain("reachable");
    expect(
      validateGraph([
        {
          id: "request_1",
          kind: "request",
          flowId: "flow-a",
          label: "A",
          next: "missing",
        },
      ]),
    ).toContain("desconocida");
  });

  it("accepts only known IDs in an AI proposal", () => {
    expect(
      orderedRequestIds('["flow-a"]', [{ id: "flow-a", name: "A", steps: [] }]),
    ).toEqual(["flow-a"]);
    expect(() =>
      orderedRequestIds('["flow-other"]', [
        { id: "flow-a", name: "A", steps: [] },
      ]),
    ).toThrow("orden válido");
  });

  it("parses and validates strict branching proposals and preserves the array fallback", () => {
    const flows = [
      { id: "flow-a", name: "A", steps: [] },
      { id: "flow-b", name: "B", steps: [] },
    ];
    const branch = parseGraphProposal(
      JSON.stringify({
        nodes: [
          {
            id: "check",
            kind: "condition",
            label: "¿Correcto?",
            left: "trigger.status",
            operator: "eq",
            right: "ok",
            next: "yes",
            otherwise: "no",
          },
          { id: "yes", kind: "request", flowId: "flow-a" },
          { id: "no", kind: "request", flowId: "flow-b" },
        ],
      }),
      flows,
    );
    expect(branch).toHaveLength(3);
    expect(branch[0]).toMatchObject({
      kind: "condition",
      next: "yes",
      otherwise: "no",
    });
    expect(parseGraphProposal('["flow-a", "flow-b"]', flows)).toHaveLength(2);
    expect(() =>
      parseGraphProposal(
        JSON.stringify({
          nodes: [
            {
              id: "check",
              kind: "condition",
              left: "trigger.status",
              operator: "eq",
              right: "ok",
              next: "check",
              extra: "ignored?",
            },
          ],
        }),
        flows,
      ),
    ).toThrow();
  });
});
