import { expect, it } from "vitest";
import { requestRepairCandidates } from "./request-repair-candidates";
import type { RequestRun, RequestStep } from "./types";

const failed = {
  stepId: "step",
  status: "failed",
  httpStatus: 400,
  durationMs: 1,
} as RequestRun["steps"][number];

it("builds reviewed candidates for mappings, placeholders, JSON, and auth", () => {
  const step = {
    id: "step",
    name: "Create",
    method: "POST",
    pre: "",
    post: "",
    url: "https://example.test/{{ itemId }}",
    headers: {
      Authorization: "Bearer private-value",
      "Content-Type": "application/json",
    },
    body: '{"name":"safe,}","items":[1,],}',
    bodyType: "json",
    outputs: [
      { key: " orderId ", path: " data.id " },
      { key: "orderId", path: "data.id" },
    ],
    auth: { username: "client", password: "private-password" },
  } satisfies RequestStep;
  const repairs = requestRepairCandidates(step, failed, "mock");
  expect(repairs.map(({ id }) => id)).toEqual([
    "normalize-output-mappings",
    "normalize-parameters",
    "repair-json-trailing-commas",
    "remove-conflicting-auth-header",
  ]);
  expect(repairs[0].patch.outputs).toEqual([
    { key: "orderId", path: "data.id" },
  ]);
  expect(repairs[1].patch.url).toBe("https://example.test/{{itemId}}");
  expect(repairs[2].patch.body).toBe('{"name":"safe,}","items":[1]}');
  expect(repairs[3].patch.headers).toEqual({
    "Content-Type": "application/json",
  });
  expect(
    repairs.find(({ id }) => id === "remove-conflicting-auth-header")?.patch,
  ).toMatchObject({ headers: { "Content-Type": "application/json" } });
});

it("only offers a status candidate when the current run supports it", () => {
  const step = {
    id: "step",
    name: "Create",
    checks: [{ kind: "status", path: "", expected: "201" }],
    mock: { status: 200, body: "{}", contentType: "application/json" },
  } as RequestStep;
  expect(
    requestRepairCandidates(step, { ...failed, httpStatus: 200 }, "mock").map(
      (c) => c.id,
    ),
  ).toEqual(["mock-status-to-check"]);
  expect(
    requestRepairCandidates(step, { ...failed, httpStatus: 500 }, "mock"),
  ).toEqual([]);
});
