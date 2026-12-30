import { expect, it, vi } from "vitest";
import type { Tool } from "../src/tenant-mcp/catalog";
import { serveTenantMcp } from "../src/tenant-mcp/server";
import { toolName } from "../src/tenant-mcp/tool-name";

const endpoint =
  "https://savia.example.test/mcp/claims/12df7c38-7185-4be5-9066-d2eac06d300f";
const resource = endpoint.replace(
  "/mcp/",
  "/.well-known/oauth-protected-resource/mcp/",
);

it("challenges explicitly discoverable writes before authorization or validation and never reveals submitted data", async () => {
  const execute = vi.fn(async () => ({ saved: true }));
  const dispatch = vi.fn(async () => new Response("unexpected"));
  const id = "solution:custom.application:1.0.0:save-draft:write";
  const action: Tool = {
    id,
    name: toolName("save-draft", id),
    plugin: "custom.application",
    group: "Application",
    description: "Save a draft",
    write: true,
    requestWriteScope: true,
    method: "POST",
    path: "",
    wrap: "plugin",
    inputSchema: {
      type: "object",
      properties: { approved: { type: "boolean" } },
      required: ["approved"],
      additionalProperties: false,
    },
    execute,
  };
  const hidden: Tool = {
    ...action,
    id: "POST /private",
    name: "other_write",
    requestWriteScope: undefined,
  };
  const alias = "Guardar borrador";
  const call = async (
    write: "disabled" | "request" | "granted" | "public",
    name?: string,
    args: Record<string, unknown> = {},
  ) => {
    const request = new Request(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: name ? "tools/call" : "tools/list",
        params: name ? { name, arguments: args } : {},
      }),
    });
    const response = await serveTenantMcp(
      request,
      9471,
      "Application",
      [action, hidden],
      { [id]: alias },
      write === "public" ? undefined : dispatch,
      write === "public" ? undefined : { workspaceMember: true, write },
    );
    const text = await response.text();
    expect(response.status).toBe(200);
    const message = JSON.parse(text.match(/^data: (.+)$/m)?.[1] ?? text);
    expect(message.error).toBeUndefined();
    return message.result;
  };
  for (const mode of ["public", "disabled"] as const) {
    expect((await call(mode)).tools).toEqual([]);
    const denied = await call(mode, action.name);
    expect(denied.isError).toBe(true);
    expect(denied._meta).toBeUndefined();
  }
  const awaitingConsent = await call("request");
  expect(awaitingConsent.tools).toHaveLength(1);
  const [descriptor] = awaitingConsent.tools;
  const schemes = [
    { type: "oauth2", scopes: ["savia.api.read", "savia.api.write"] },
  ];
  expect(descriptor).toMatchObject({
    name: "guardar_borrador",
    securitySchemes: schemes,
    _meta: { securitySchemes: schemes },
    annotations: { readOnlyHint: false },
  });
  for (const name of [descriptor.name, action.name]) {
    const denied = await call("request", name, { private: "do-not-echo" });
    expect(denied.isError).toBe(true);
    const challenge = denied._meta["mcp/www_authenticate"];
    expect(challenge).toHaveLength(1);
    expect(challenge[0]).toContain(`resource_metadata="${resource}"`);
    expect(challenge[0]).toContain('scope="savia.api.read savia.api.write"');
    expect(challenge[0]).toContain('error="insufficient_scope"');
    expect(challenge[0]).toContain('error_description="Grant write access');
    expect(JSON.stringify(denied)).not.toContain("do-not-echo");
  }
  const unavailable = await call("request", hidden.name, { approved: true });
  expect(unavailable.isError).toBe(true);
  expect(unavailable._meta).toBeUndefined();
  expect(execute).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
  const granted = await call("granted", descriptor.name, { approved: true });
  expect(granted.isError).not.toBe(true);
  expect(execute).toHaveBeenCalledOnce();
  expect(dispatch).not.toHaveBeenCalled();
});
