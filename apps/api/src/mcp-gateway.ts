import { TENANT_SLUG_HEADER } from "@savia/tenant-host/tenant-host";
import { parseMcpAddress } from "@savia/tenant-host/mcp-address";
import { streamingRequest } from "./lib/streaming-request";
import type { AuthService } from "./auth/better-auth";
import { activeMcpServer, serverToolAliases } from "./tenant-mcp/endpoint";
import { publicCatalog } from "./tenant-mcp/public";
import { serveTenantMcp } from "./tenant-mcp/server";

export const delegatedMcpServers = new WeakMap<Request, string>();

type McpEnvironment = {
  DB?: D1Database;
  PUBLIC_FORMS_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  SAVIA_API_RESOURCE?: string;
  SAVIA_PUBLIC_ORIGIN?: string;
  SAVIA_OAUTH_ISSUER?: string;
  SAVIA_MCP_SHARED_SECRET?: string;
  SAVIA_MCP_URL?: string;
  AUTH?: AuthService;
  MCP?: { fetch: typeof fetch };
};

const responseHeaders = { "cache-control": "no-store" };
const missing = () =>
  new Response(null, { status: 404, headers: responseHeaders });
const unavailable = () =>
  Response.json(
    { error: "MCP service is unavailable" },
    { status: 503, headers: responseHeaders },
  );

/** Enforce the same limit for fixed-size and chunked JSON-RPC requests. */
async function tenantBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return null;
      }
      parts.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(parts);
}

async function allowAnonymous(
  request: Request,
  id: string,
  limiter: McpEnvironment["PUBLIC_FORMS_RATE_LIMITER"],
) {
  if (!limiter) return false;
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(id + ":" + ip),
  );
  const key =
    "mcp:" +
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
  return (await limiter.limit({ key })).success;
}

/** Only this gateway sees external credentials. Anonymous requests never enter an authenticated API. */
export async function remoteMcpResponse(
  request: Request,
  env: McpEnvironment,
  custom?: (request: Request) => Promise<Response>,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  const prefix = "/.well-known/oauth-protected-resource";
  const endpoint = url.pathname.startsWith(prefix + "/")
    ? url.pathname.slice(prefix.length)
    : url.pathname;
  const discovery = [
    "/.well-known/oauth-authorization-server/api/auth",
    "/.well-known/openid-configuration",
  ];
  const issuerDiscovery = discovery.includes(url.pathname);
  if (!issuerDiscovery && endpoint !== "/mcp" && !endpoint.startsWith("/mcp/"))
    return;
  const address = endpoint.startsWith("/mcp/") ? endpoint.slice(5) : undefined;
  if (address !== undefined && !parseMcpAddress(address)) return missing();
  if (!env.SAVIA_API_RESOURCE) return unavailable();
  const apiResource = env.SAVIA_API_RESOURCE.replace(/\/$/, "");
  // A custom endpoint is served only at its published origin. A workspace
  // subdomain or caller-supplied tenant hint must not alias that audience.
  if (
    address &&
    (url.origin !== new URL(apiResource).origin ||
      request.headers.has(TENANT_SLUG_HEADER) ||
      url.search)
  )
    return missing();
  if (address && !env.DB) return unavailable();
  const resource = apiResource + endpoint;
  const metadataUrl = apiResource + prefix + endpoint;
  const metadata = url.pathname === prefix + endpoint;
  if (issuerDiscovery || metadata) {
    if (request.method !== "GET")
      return new Response(null, { status: 405, headers: { allow: "GET" } });
  } else {
    const origin = request.headers.get("origin");
    // Cloud clients may omit Origin. Do not accept arbitrary browser origins.
    if (
      origin &&
      ![
        new URL(apiResource).origin,
        "https://chatgpt.com",
        "https://claude.ai",
        "https://gemini.google.com",
        "https://antigravity.google",
        "https://antigravity.google.com",
      ].includes(origin)
    )
      return new Response("Origin is not allowed", { status: 403 });
    if (!["POST", "GET", "DELETE"].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { allow: "POST, GET, DELETE" },
      });
  }

  try {
    const row =
      address && env.DB ? await activeMcpServer(env.DB, address) : null;
    if (address && env.DB && !row) return missing();
    const anonymous = row?.access_mode === "public";
    const scopes = ["savia.api.read"];
    if (!row || row.write_access) scopes.push("savia.api.write");
    if (!anonymous) {
      if (!env.SAVIA_OAUTH_ISSUER || !env.AUTH)
        return Response.json(
          { error: "MCP OAuth is not configured" },
          { status: 503 },
        );
      if (issuerDiscovery)
        return await env.AUTH.fetch(
          new Request(new URL(url.pathname, env.SAVIA_OAUTH_ISSUER), {
            headers: { accept: "application/json" },
          }),
        );
      if (metadata)
        return Response.json(
          {
            resource,
            authorization_servers: [env.SAVIA_OAUTH_ISSUER],
            scopes_supported: [...scopes, "offline_access"],
            bearer_methods_supported: ["header"],
          },
          { headers: responseHeaders },
        );
    } else if (metadata) return missing();

    const headers = new Headers();
    if (anonymous) {
      if (request.headers.has("authorization") || request.headers.has("dpop"))
        return Response.json(
          { error: "Use this public URL without credentials." },
          { status: 400, headers: responseHeaders },
        );
      if (!env.PUBLIC_FORMS_RATE_LIMITER) return unavailable();
      if (
        !(await allowAnonymous(request, row.id, env.PUBLIC_FORMS_RATE_LIMITER))
      )
        return new Response(null, {
          status: 429,
          headers: { ...responseHeaders, "retry-after": "60" },
        });
    } else {
      const challenge = (status: 401 | 403) =>
        Response.json(
          { error: status === 401 ? "invalid_token" : "insufficient_scope" },
          {
            status,
            headers: {
              ...responseHeaders,
              "www-authenticate": `Bearer resource_metadata="${metadataUrl}", scope="${row ? scopes.join(" ") : "savia.api.read"}", error="${status === 401 ? "invalid_token" : "insufficient_scope"}"`,
            },
          },
        );
      const authorization = request.headers.get("authorization");
      if (!authorization?.startsWith("Bearer ") || request.headers.has("dpop"))
        return challenge(401);
      if (
        address
          ? !custom
          : !env.SAVIA_MCP_SHARED_SECRET || (!env.MCP && !env.SAVIA_MCP_URL)
      )
        return Response.json(
          { error: "MCP transport is not configured" },
          { status: 503 },
        );
      const exchanged = await env.AUTH!.fetch(
        new Request(
          "https://savia-auth.internal/_internal/oauth/mcp-exchange",
          {
            method: "POST",
            headers: {
              authorization,
              ...(address ? { "x-savia-mcp-server": address } : {}),
              // This hint comes only from the current server row. Never copy
              // a client-supplied delegation header into the exchange.
              ...(address && !row?.write_access
                ? { "x-savia-mcp-read-only": "1" }
                : {}),
            },
          },
        ),
      );
      if (exchanged.status === 401 || exchanged.status === 403)
        return challenge(exchanged.status);
      if (!exchanged.ok) throw new Error("Token exchange unavailable");
      const credentials = (await exchanged.json()) as {
        access_token?: unknown;
      };
      if (
        typeof credentials.access_token !== "string" ||
        !credentials.access_token
      )
        throw new Error("Invalid exchange response");
      if (!address)
        headers.set("x-savia-mcp-secret", env.SAVIA_MCP_SHARED_SECRET!);
      headers.set(
        address ? "authorization" : "x-savia-user-authorization",
        "Bearer " + credentials.access_token,
      );
    }
    // Modern MCP validates routing headers against the JSON-RPC body.
    for (const name of [
      "content-type",
      "accept",
      "mcp-protocol-version",
      "mcp-method",
      "mcp-name",
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const body =
      request.method !== "POST"
        ? undefined
        : address
          ? await tenantBody(request, anonymous ? 65536 : 1048576)
          : (request.body ?? undefined);
    if (body === null)
      return new Response(null, { status: 413, headers: responseHeaders });
    const upstream = streamingRequest(
      address
        ? resource
        : env.MCP
          ? "https://savia-mcp.internal/mcp"
          : env.SAVIA_MCP_URL!,
      {
        method: request.method,
        headers,
        body,
        signal: request.signal,
        redirect: "manual",
      },
    );
    let response: Response;
    if (anonymous) {
      // A client can pause a streamed body while an administrator revokes a
      // server or narrows its grants. Refuse to execute a stale selection.
      const current = await activeMcpServer(env.DB!, address!);
      if (
        !current ||
        current.access_mode !== "public" ||
        current.tenant_id !== row.tenant_id ||
        current.revision !== row.revision
      )
        return missing();
      const allowed = new Set<string>(JSON.parse(current.operations));
      const { tools } = await publicCatalog(
        env.DB!,
        "tenant:" + row.tenant_id,
        env.SAVIA_PUBLIC_ORIGIN ?? apiResource,
        undefined,
        allowed,
      );
      response = await serveTenantMcp(
        upstream,
        row.tenant_id,
        row.name,
        tools.filter((tool) => allowed.has(tool.id)),
        serverToolAliases(current),
      );
    } else if (address) {
      delegatedMcpServers.set(upstream, address);
      response = await custom!(upstream);
    } else {
      response = await (env.MCP ? env.MCP.fetch(upstream) : fetch(upstream));
    }
    if (response.status >= 300 && response.status < 400)
      throw new Error("MCP redirects are not allowed");
    const outgoing = new Headers(response.headers);
    outgoing.delete("set-cookie");
    outgoing.delete("mcp-session-id");
    outgoing.set("cache-control", "no-store");
    return new Response(response.body, {
      status: response.status,
      headers: outgoing,
    });
  } catch {
    return Response.json(
      { error: "MCP service is unavailable" },
      { status: 502, headers: responseHeaders },
    );
  }
}
