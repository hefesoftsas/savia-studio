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
        import { mcpConsentAccount } from "./tenant-mcp-consent";
        export default {
          async fetch(request, env) {
            const runtime = { apiResource: new URL(request.url).origin };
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
    ba_param: "resource",
    sig: "fixture",
    ba_pl: "current",
  });
  const calls: Request[] = [];
  const account = {
    status: "ready",
    workspace: "Team",
    server: "Meetings",
    personal: true,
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
          calls.push(request.clone());
          if (calls.length === 2)
            return Response.redirect("https://unexpected.example/", 307);
          return Response.json(account);
        },
      },
    }),
  );
  try {
    const show = await mf.dispatchFetch(origin + "/api/auth/consent?" + query);
    expect(await show.json()).toEqual({
      ...account,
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
