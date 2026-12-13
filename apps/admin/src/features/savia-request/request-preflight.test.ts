import { expect, it } from "vitest";
import { requestPreflight } from "./request-preflight";
import type { RequestFlow, RequestStep } from "./types";

const step: RequestStep = {
  id: "read",
  name: "Read",
  method: "GET",
  url: "https://example.invalid/orders/{{id}}",
  body: "",
  headers: {},
  pre: "",
  post: "",
};
const flow: RequestFlow = {
  id: "orders",
  name: "Orders",
  description: "",
  input: { id: "1" },
  variables: [],
  versions: [],
  steps: [step],
};
it("protects live mode without blocking simulation of a sample", () => {
  expect(requestPreflight(flow, flow.input, "mock")).toEqual([]);
  expect(requestPreflight(flow, flow.input, "live")).toMatchObject([
    { blockLive: true, index: 0 },
  ]);
});
it("checks only references not produced by prior steps and honors environment overrides", () => {
  const pipeline = {
    ...flow,
    variables: [
      { key: "token", value: "", secret: true, configured: false },
      { key: "env.test.token", secret: true, configured: true, value: "" },
    ],
    steps: [
      {
        ...step,
        url: "https://orders.test",
        outputs: [{ key: "order", path: "id" }],
      },
      {
        ...step,
        url: "https://orders.test/{{order}}",
        headers: { authorization: "{{token}}" },
      },
    ],
  };
  expect(requestPreflight(pipeline, {}, "live", "test")).toEqual([]);
  expect(requestPreflight(pipeline, {}, "live", "development")).toMatchObject([
    { target: "variables", index: 1 },
  ]);
  expect(requestPreflight(pipeline, {}, "mock")).toEqual([]);
});
it("points to invalid configuration without including private values", () => {
  const broken = {
    ...step,
    url: "https://private:pass@orders.test",
    bodyType: "json",
    method: "POST",
    body: '{"private":',
    headers: { test: "{{id}}" },
    outputs: [{ key: "", path: "" }],
  };
  const hints = requestPreflight({ ...flow, steps: [broken] }, {}, "mock");
  expect(hints.map((h) => h.target)).toEqual(["body", "body", "checks", "run"]);
  expect(JSON.stringify(hints)).not.toMatch(/private|pass|orders.test/);
});

it("detects whole URL inputs without displaying the resolved destination", () => {
  const dynamic = {
    ...flow,
    input: { endpoint: "" },
    steps: [{ ...step, url: "{{endpoint}}" }],
  };
  const findings = requestPreflight(
    dynamic,
    { endpoint: "https://EXAMPLE.invalid.:443/private" },
    "live",
  );
  expect(findings).toMatchObject([{ blockLive: true }]);
  expect(JSON.stringify(findings)).not.toContain("private");
  expect(
    requestPreflight(
      dynamic,
      { endpoint: "https://example.invalid.provider.test" },
      "live",
    ),
  ).toEqual([]);
});
