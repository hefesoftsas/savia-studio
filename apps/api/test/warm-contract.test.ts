import { expect, it } from "bun:test";
import { createApiShell } from "../src/api-shell";
import { publicAuthUrls } from "../src/public-origin";

const database = {} as D1Database;

it("generates a static contract lazily, retries failures and observes new definitions", async () => {
  const app = createApiShell(database);
  let calls = 0;
  const generate = app.getOpenAPI31Document.bind(app);
  app.getOpenAPI31Document = (...options) => {
    if (++calls === 1) throw new Error("fixture registration failed");
    return generate(...options);
  };
  expect((await app.request("/openapi.json")).status).toBe(500);
  const first = await app.request("/openapi.json");
  expect(first.status).toBe(200);
  expect(first.headers.get("content-type")).toBe("application/json");
  const original = await first.text();
  expect(await (await app.request("/openapi.json")).text()).toBe(original);
  expect(calls).toBe(2);
  app.openAPIRegistry.registerComponent("schemas", "LateFixture", {
    type: "string",
  });
  const next = await app.request("/openapi.json");
  expect(await next.text()).toContain("LateFixture");
  expect(calls).toBe(3);
  expect(
    await (await createApiShell(database).request("/openapi.json")).text(),
  ).not.toContain("LateFixture");
});

it("refreshes Scalar clients and isolates OAuth URLs from the public contract", async () => {
  let clientId = "first-fixture-client";
  const auth = {
    fetch: async () =>
      Response.json({
        clientId,
        redirectUri: "https://docs.example/oauth",
        resource: "https://docs.example",
        scopes: ["openid"],
      }),
  };
  const application = (host: string) =>
    createApiShell(
      database,
      undefined,
      auth,
      undefined,
      publicAuthUrls("https://" + host + "/docs"),
    );
  const app = application("first.example");
  const first = await (await app.request("/docs")).text();
  expect(first).toContain("first-fixture-client");
  expect(first).toContain("first.example");
  clientId = "second-fixture-client";
  const second = await (await app.request("/docs")).text();
  expect(second).toContain(clientId);
  expect(second).not.toContain("first-fixture-client");
  const other = await (
    await application("second.example").request("/docs")
  ).text();
  expect(other).toContain("second.example");
  expect(other).not.toContain("first.example");
  const contract = await (await app.request("/openapi.json")).text();
  expect(contract).not.toContain("first-fixture-client");
  expect(contract).not.toContain(clientId);
});
