import { expect, it } from "vitest";
import { saviaFlowsFramePath, workflowHref } from "./native-link";
it("opens only the workflow belonging to the selected tenant", () => {
  const params = new URLSearchParams(
    workflowHref("tenant:101", "wf-a")?.split("?")[1],
  );
  expect(saviaFlowsFramePath(101, params)).toBe(
    "/flows-ui/org/tenant:101/native-flows/wf-a",
  );
  expect(saviaFlowsFramePath(102, params)).toBe("/flows-ui/");
  params.set("workflowId", "../another");
  expect(saviaFlowsFramePath(101, params)).toBe("/flows-ui/");
});
