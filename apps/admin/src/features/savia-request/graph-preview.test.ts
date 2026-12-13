import { expect, it } from "vitest";
import { previewRoute } from "./graph-preview";
import { buildNativeDefinition } from "./integration-graph-model";
const definition = buildNativeDefinition(
  [
    {
      kind: "condition",
      label: "Route",
      id: "choose",
      left: "trigger.status",
      operator: "eq",
      right: "ready",
      next: "send",
      otherwise: "review",
    },
    { kind: "request", label: "Send", flowId: "order", id: "send" },
    { kind: "request", label: "Review", flowId: "order", id: "review" },
  ],
  [{ id: "order" }],
  { order: { id: "v1", input: {} } },
);
const results = [
  { id: "send", success: true },
  { id: "review", success: false },
];
it("uses native branch evaluation and stops at the first failed node", () => {
  expect(previewRoute(definition, results, { status: "ready" })).toEqual({
    visited: ["choose", "send"],
  });
  expect(previewRoute(definition, results, { status: "pending" })).toEqual({
    visited: ["choose", "review"],
    stoppedAt: "review",
  });
  expect(previewRoute(definition, results, {})).toMatchObject({
    stoppedAt: "choose",
    missingInput: true,
  });
});
