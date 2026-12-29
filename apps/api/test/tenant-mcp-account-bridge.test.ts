import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { expect, it } from "vitest";
import { registerMcpAccountRoute } from "../src/tenant-mcp/account";
import { fixture } from "./tenant-mcp-fixture";

it("resolves only active OAuth server accounts through the trusted Auth binding", async () => {
  const app = new OpenAPIHono();
  const bridge = "local-test-bridge";
  registerMcpAccountRoute(app, env.DB, bridge);
  const id = crypto.randomUUID();
  const address = "meetings/" + id;
  const personal =
    "personal:custom.personal-companion-recordings:1.0.0:GET /v1/companion/sessions";
  const form = "GET /v1/public-forms";
  const check = (subject: string, key = bridge, target = address) =>
    app.request("/_internal/oauth/mcp-account", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-savia-bridge-key": key,
      },
      body: JSON.stringify({ address: target, subject }),
    });
  const update = async (operations: string[]) => {
    await env.DB.prepare(
      "UPDATE tenant_mcp_servers SET operations=? WHERE id=?",
    )
      .bind(JSON.stringify(operations), id)
      .run();
  };
  // The shared fixture creates both workspaces and three principals.
  expect((await fixture().admin()).status).toBe(200);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE identity_principal SET issuer='savia:better-auth' WHERE id IN ('admin','other')",
    ),
    env.DB.prepare(
      "INSERT INTO tenant_mcp_servers(id,tenant_id,name,enabled,operations,handle,access_mode) VALUES(?,9471,'Meetings',1,?,'meetings','oauth')",
    ).bind(id, JSON.stringify([personal])),
  ]);
  expect((await check("admin", "")).status).toBe(401);
  expect((await check("admin", "wrong")).status).toBe(401);
  expect((await check("admin", bridge, "another/" + id)).status).toBe(404);
  const ready = await check("admin");
  expect(ready.headers.get("cache-control")).toBe("no-store");
  expect(await ready.json()).toEqual({
    status: "ready",
    workspace: "Workspace 9471",
    server: "Meetings",
    personal: true,
    writeAccess: false,
  });
  for (const user of ["other", "missing", "viewer"]) {
    // A member from another issuer or another workspace receives no tenant details.
    expect(await (await check(user)).json()).toEqual({ status: "switch" });
  }
  await env.DB.prepare(
    "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES ('other','platform_admin','2026-09-05')",
  ).run();
  expect(await (await check("other")).json()).toEqual({ status: "switch" });
  await env.DB.prepare(
    "UPDATE tenant_mcp_servers SET write_access=1 WHERE id=?",
  )
    .bind(id)
    .run();
  expect(await (await check("admin")).json()).toMatchObject({
    status: "ready",
    writeAccess: true,
  });
  await update([personal, form]);
  expect(await (await check("other")).json()).toMatchObject({
    status: "limited",
    personal: true,
    writeAccess: true,
  });
  await update([form]);
  expect(await (await check("other")).json()).toMatchObject({
    status: "ready",
    personal: false,
  });
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id='admin'",
  ).run();
  expect(await (await check("admin")).json()).toEqual({ status: "switch" });
  await env.DB.prepare(
    "UPDATE identity_principal SET is_active=0 WHERE id='other'",
  ).run();
  expect(await (await check("other")).json()).toEqual({ status: "switch" });
  await env.DB.prepare(
    "UPDATE tenant_mcp_servers SET access_mode='public' WHERE id=?",
  )
    .bind(id)
    .run();
  expect((await check("admin")).status).toBe(404);
  await env.DB.prepare(
    "UPDATE tenant_mcp_servers SET access_mode='oauth',enabled=0 WHERE id=?",
  )
    .bind(id)
    .run();
  expect((await check("admin")).status).toBe(404);
});
