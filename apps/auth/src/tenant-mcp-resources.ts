import type { OAuthRuntime } from "./oauth";
import { parseMcpAddress } from "@savia/tenant-host/mcp-address";

// The API creates IDs. Copy the provider's persisted policy, including its
// native representation of scopes, without allowing arbitrary resource URLs.
export async function configureMcpResource(
  db: D1Database,
  runtime: OAuthRuntime,
  id: string,
  remove: boolean,
) {
  if (!parseMcpAddress(id)) return new Response(null, { status: 400 });
  const base = runtime.apiResource + "/mcp";
  const resource = base + "/" + id;
  if (remove) {
    await db
      .prepare('DELETE FROM "oauthResource" WHERE identifier=?')
      .bind(resource)
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO "oauthResource" (id,identifier,name,"accessTokenTtl","allowedScopes","dpopBoundAccessTokensRequired",disabled,"policyVersion","createdAt","updatedAt")
      SELECT ?,?,?,"accessTokenTtl","allowedScopes","dpopBoundAccessTokensRequired",disabled,"policyVersion",?,? FROM "oauthResource" WHERE identifier=?
      ON CONFLICT (identifier) DO NOTHING`,
      )
      .bind(
        crypto.randomUUID(),
        resource,
        "Savia MCP " + id,
        new Date().toISOString(),
        new Date().toISOString(),
        base,
      )
      .run();
    if (
      !(await db
        .prepare('SELECT id FROM "oauthResource" WHERE identifier=?')
        .bind(resource)
        .first())
    )
      return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 204 });
}

// Only clients already registered for Savia MCP can request a custom audience.
// This link permits the OAuth flow. The provider still requires user consent.
export async function linkMcpResource(
  db: D1Database,
  runtime: OAuthRuntime,
  url: URL,
) {
  const resource = url.searchParams.get("resource");
  const client = url.searchParams.get("client_id");
  const base = runtime.apiResource + "/mcp";
  if (
    !client ||
    !resource?.startsWith(base + "/") ||
    !parseMcpAddress(resource.slice(base.length + 1))
  )
    return;
  await db
    .prepare(
      `INSERT INTO "oauthClientResource" (id,"clientId","resourceId","createdAt")
 SELECT ?,c."clientId",r.identifier,? FROM "oauthClientResource" c JOIN "oauthResource" r ON r.identifier=?
 WHERE c."clientId"=? AND c."resourceId"=?
 ON CONFLICT ("clientId","resourceId") DO NOTHING`,
    )
    .bind(crypto.randomUUID(), new Date().toISOString(), resource, client, base)
    .run();
}
