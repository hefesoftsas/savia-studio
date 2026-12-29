import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { expect, it } from "vitest";

// The ordinary Auth tests execute the handler in Bun. Run the actual bridge
// code in workerd too, where the Request constructor has different semantics.
const requireWrangler = createRequire(
  createRequire(import.meta.url).resolve("wrangler"),
);
const { build } = requireWrangler("esbuild");

it("checks the account in workerd and refuses redirects from the identity binding", async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
      contents: `
        import { confirmMcpAccount, mcpConsentAccount } from "./tenant-mcp-consent";
        import { scopeTenantMcpAuthorization } from "./tenant-mcp-scopes";
        export default {
          async fetch(request, env) {
            const { origin, pathname } = new URL(request.url);
            const runtime = { apiResource: origin, issuer: origin + "/api/auth" };
            if (pathname === "/api/auth/oauth2/authorize") {
              const scoped = await scopeTenantMcpAuthorization(request, runtime, env);
              if (scoped instanceof Response) return scoped;
              const params = new URL(confirmMcpAccount(scoped, runtime).url).searchParams;
              return Response.json({ scope: params.get("scope"), prompt: params.get("prompt") });
            }
            const session = async () => ({
              user: { id: "member", email: "member@example.test" },
              session: { id: "current" },
            });
            return Response.json(await mcpConsentAccount(request, runtime, env, session));
          }
        };`,
    },
    bundle: true,
    format: "esm",
    write: false,
  });
  const origin = "https://savia.example";
  const address = "recordings/" + crypto.randomUUID();
  const query = new URLSearchParams({
    resource: origin + "/mcp/" + address,
    scope: "savia.api.read",
    ba_param: "resource",
    sig: "fixture",
    ba_pl: "current",
  });
  query.append("ba_param", "scope");
  const calls: Request[] = [];
  const account = {
    status: "ready",
    workspace: "Team",
    server: "Meetings",
    personal: true,
    writeAccess: false,
  };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      compatibilityDate: "2026-08-31",
      script: outputFiles[0].text,
      bindings: {
        SAVIA_INTERNAL_BRIDGE_KEY: "test-only",
        SAVIA_AUTH_DEPLOYMENT_REVISION: "managed",
      },
      serviceBindings: {
        SAVIA_IDENTITY(request: Request) {
          if (
            request.url ===
            origin + "/.well-known/oauth-protected-resource/mcp/" + address
          )
            return Response.json({
              resource: origin + "/mcp/" + address,
              authorization_servers: [origin + "/api/auth"],
              scopes_supported: ["savia.api.read", "offline_access"],
            });
          calls.push(request.clone());
          if (calls.length === 2)
            return Response.redirect("https://unexpected.example/", 307);
          return Response.json(account);
        },
      },
    }),
  );
  try {
    const params = new URLSearchParams({
      resource: origin + "/mcp/" + address,
      client_id: "dcr-client",
      scope: "savia.api.read savia.api.write recordings:read offline_access",
    });
    const authorize = await mf.dispatchFetch(
      origin + "/api/auth/oauth2/authorize?" + params,
    );
    expect(await authorize.json()).toEqual({
      scope: "savia.api.read offline_access",
      prompt: "consent",
    });
    const show = await mf.dispatchFetch(origin + "/api/auth/consent?" + query);
    expect(await show.json()).toEqual({
      status: account.status,
      workspace: account.workspace,
      server: account.server,
      personal: account.personal,
      email: "member@example.test",
    });
    const approve = await mf.dispatchFetch(
      origin + "/api/auth/oauth2/consent",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accept: true, oauth_query: String(query) }),
      },
    );
    expect(await approve.json()).toEqual({ status: "unavailable" });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.url).toBe(
        "https://savia-api.internal/_internal/oauth/mcp-account",
      );
      expect(await call.json()).toEqual({ address, subject: "member" });
      expect(call.headers.get("x-savia-bridge-key")).toBe("test-only");
    }
  } finally {
    await mf.dispose();
  }
});
