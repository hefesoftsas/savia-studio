import { expect, it } from "vitest";
import { requiredOAuthScope } from "../src/auth/oauth-resource";

const extension = "/v1/studio/1/api/extensions/custom.demo";
const scope = (path: string, method = "POST") =>
  requiredOAuthScope(new Request("https://savia.test" + path, { method }));

it("reserves the OAuth read exception for Studio's dedicated record projection path", () => {
  expect(scope(extension + "/record-reads/case-summary")).toBe(
    "savia.api.read",
  );
  for (const path of [
    extension + "/actions/case-summary",
    extension + "/actions/case-assistant",
    extension + "/actions/service-history",
    extension + "/record-reads/case-summary/extra",
    extension + "/runner-draft",
    "/v1/studio/1/api/extensions/core/record-reads/case-summary",
  ])
    expect(scope(path)).toBe("savia.api.write");
  expect(scope(extension + "/record-reads/case-summary", "DELETE")).toBe(
    "savia.api.write",
  );
});
