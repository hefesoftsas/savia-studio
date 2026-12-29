import type { AuthWorkerEnvironment } from "./index";
import { registeredOAuthScopes, type OAuthRuntime } from "./oauth";
import { isTenantMcpScope, tenantMcpAddress } from "./tenant-mcp-consent";

const read = "savia.api.read";
const write = "savia.api.write";
const defaults = new Set([read, write, "offline_access"]);

function failure(
  error: "invalid_target" | "invalid_scope" | "temporarily_unavailable",
) {
  return Response.json(
    { error },
    {
      status: error === "temporarily_unavailable" ? 503 : 400,
      headers: { "cache-control": "no-store" },
    },
  );
}

// Read the same live, tenant-specific policy as an external MCP client. This
// binding also works for servers created before per-server scope filtering.
// Never follow redirects, use an arbitrary origin or forward browser headers.
async function allowsWrite(
  environment: AuthWorkerEnvironment,
  runtime: OAuthRuntime,
  address: string,
) {
  const api = environment.SAVIA_IDENTITY;
  // Standalone Auth can confirm an account, but has no trusted workspace
  // service with which to confirm a write grant at consent time.
  if (
    !environment.SAVIA_INTERNAL_BRIDGE_KEY?.trim() &&
    !environment.SAVIA_AUTH_DEPLOYMENT_REVISION
  )
    return false;
  if (!api) return failure("temporarily_unavailable");
  const path = "/mcp/" + address;
  try {
    const response = await api.fetch(
      new Request(
        runtime.apiResource + "/.well-known/oauth-protected-resource" + path,
        { redirect: "manual" },
      ),
    );
    if (response.status === 404) return failure("invalid_target");
    if (!response.ok) return failure("temporarily_unavailable");
    const {
      resource,
      scopes_supported: scopes,
      authorization_servers: issuers,
    } = await response.json<Record<string, unknown>>();
    if (
      resource !== runtime.apiResource + path ||
      !Array.isArray(issuers) ||
      !issuers.includes(runtime.issuer) ||
      !Array.isArray(scopes) ||
      !scopes.includes(read)
    )
      return failure("temporarily_unavailable");
    return scopes.includes(write);
  } catch {
    return failure("temporarily_unavailable");
  }
}

// Better Auth stores the full capability set for dynamic clients. Leaving
// scope absent would put *all* of it on the signed consent and refresh grant.
// Constrain the original request before the provider signs the OAuth query.
export async function scopeTenantMcpAuthorization(
  request: Request,
  runtime: OAuthRuntime,
  environment: AuthWorkerEnvironment,
): Promise<Request | Response> {
  const url = new URL(request.url);
  const params = url.searchParams;
  const resources = params.getAll("resource");
  const address = resources
    .map((r) => tenantMcpAddress(r, runtime))
    .find(Boolean);
  if (!address) return request;
  if (resources.length !== 1) return failure("invalid_target");
  if (params.getAll("scope").length > 1) return failure("invalid_scope");
  const client = params.get("client_id");
  if (!client) return request; // The provider rejects missing client IDs.
  const supplied = params.get("scope");
  const scopes =
    supplied === null
      ? (await registeredOAuthScopes(environment.AUTH_DB, client))?.filter(
          (scope) => defaults.has(scope),
        )
      : supplied.split(" ").filter(Boolean);
  if (!scopes) return request; // An unknown client cannot be authorized.
  const requested = new Set(scopes.filter(isTenantMcpScope));
  if (!requested.has(read)) return failure("invalid_scope");
  if (requested.has(write)) {
    const writable = await allowsWrite(environment, runtime, address);
    if (writable instanceof Response) return writable;
    if (!writable) requested.delete(write);
  }
  const scoped = [...requested].join(" ");
  if (scoped === supplied) return request;
  if (params.has("sig")) return failure("invalid_scope");
  params.set("scope", scoped);
  return new Request(url, request);
}
