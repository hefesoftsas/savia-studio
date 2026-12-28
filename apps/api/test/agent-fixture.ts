import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { agentOperationPage } from "@savia/release-catalog/agent-tools";
import { base, fixture } from "./tenant-mcp-fixture";

export const path = base + "/v1/tenants/9471/agent-tools";
export const headers = {
  authorization: "Bearer user",
  "content-type": "application/json",
};
type App = ReturnType<typeof fixture>["app"];
export async function find(app: App, query = "") {
  const response = await app.request(path + query, { headers });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = (await response.json()) as { data: unknown };
  return agentOperationPage.parse(body.data);
}
export async function run(
  app: App,
  effect: "read" | "write" | "validate",
  name: string,
  args: unknown = {},
) {
  return app.request(
    path + "/" + effect,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ name, arguments: args }),
    },
    { DB: env.DB } as never,
  );
}
