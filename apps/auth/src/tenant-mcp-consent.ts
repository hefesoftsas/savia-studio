import { parseMcpAddress } from "@savia/tenant-host/mcp-address";
import type { AuthWorkerEnvironment } from "./index";
import type { OAuthRuntime } from "./oauth";

export type McpConsentAccount = {
  status:
    "ready" | "limited" | "switch" | "signed-out" | "unavailable" | "scope";
  email?: string;
  workspace?: string;
  server?: string;
  personal?: boolean;
};

const tenantScopes = new Set([
  "openid",
  "email",
  "profile",
  "offline_access",
  "savia.api.read",
  "savia.api.write",
]);

export function isTenantMcpScope(scope: string) {
  return tenantScopes.has(scope);
}

export function tenantMcpAddress(resource: string, runtime: OAuthRuntime) {
  const prefix = runtime.apiResource + "/mcp/";
  if (!resource.startsWith(prefix)) return;
  const address = resource.slice(prefix.length);
  return parseMcpAddress(address) ? address : undefined;
}

function tenantAddress(params: URLSearchParams, runtime: OAuthRuntime) {
  const resources = params.getAll("resource");
  return resources.length === 1
    ? tenantMcpAddress(resources[0], runtime)
    : undefined;
}

// A reconnect must give the user a chance to change the account even when
// the OAuth provider remembers an earlier grant. Never alter a signed query,
// a refresh, a silent request or the general API/Admin login.
export function confirmMcpAccount(request: Request, runtime: OAuthRuntime) {
  const url = new URL(request.url);
  const params = url.searchParams;
  if (
    !tenantAddress(params, runtime) ||
    params.has("sig") ||
    params.getAll("prompt").length > 1
  )
    return request;
  const prompts = new Set(
    (params.get("prompt") ?? "").split(/\s+/).filter(Boolean),
  );
  if (prompts.has("none")) return request;
  if (prompts.delete("select_account")) prompts.add("login");
  prompts.add("consent");
  params.set("prompt", [...prompts].join(" "));
  return new Request(url, request);
}

type CurrentSession = {
  session: { id: string };
  user: { id: string; email: string };
};

function unavailable(
  reason: "binding" | "http" | "payload" | "request",
  status?: number,
): McpConsentAccount {
  // Never log the signed query, account, response body or bridge credentials.
  console.warn("MCP workspace verification failed", { reason, status });
  return { status: "unavailable" };
}

export async function mcpConsentAccount(
  request: Request,
  runtime: OAuthRuntime,
  environment: AuthWorkerEnvironment,
  currentSession: () => Promise<CurrentSession | null>,
): Promise<McpConsentAccount | undefined> {
  const url = new URL(request.url);
  let params: URLSearchParams;
  if (request.method === "GET" && url.pathname === "/api/auth/consent") {
    params = url.searchParams;
  } else if (
    request.method === "POST" &&
    url.pathname === "/api/auth/oauth2/consent"
  ) {
    const body = await request
      .clone()
      .json<{ accept?: boolean; oauth_query?: string }>()
      .catch(() => null);
    if (body?.accept !== true || typeof body.oauth_query !== "string") return;
    params = new URLSearchParams(body.oauth_query);
  } else return;
  const resources = params.getAll("resource");
  const tenantAddresses = resources.flatMap((resource) => {
    const address = tenantMcpAddress(resource, runtime);
    return address ? [address] : [];
  });
  if (!tenantAddresses.length || !params.has("sig")) return;
  // A signed request cannot be rewritten. Reject ambiguous requests and scopes
  // outside the MCP audience before the provider can approve them.
  const scopeValues = params.getAll("scope");
  const scopes = (scopeValues[0] ?? "").split(/\s+/).filter(Boolean);
  if (
    resources.length !== 1 ||
    scopeValues.length !== 1 ||
    params.getAll("sig").length !== 1 ||
    !params.getAll("ba_param").includes("resource") ||
    !params.getAll("ba_param").includes("scope") ||
    !scopes.includes("savia.api.read") ||
    new Set(scopes).size !== scopes.length ||
    !scopes.every(isTenantMcpScope)
  )
    return { status: "scope" };
  const address = tenantAddresses[0];
  const wantsWrite = scopes.includes("savia.api.write");
  try {
    const signedIn = await currentSession();
    // Better Auth binds the post-login consent page to the current session.
    // A different tab can change accounts while the page is still open.
    if (!signedIn || params.get("ba_pl") !== signedIn.session.id)
      return { status: "signed-out" };
    const { id: subject, email } = signedIn.user;
    const key = environment.SAVIA_INTERNAL_BRIDGE_KEY;
    const identity = environment.SAVIA_IDENTITY;
    // Standalone Auth without a configured bridge can show the account only.
    // Execution always checks the current membership in the API.
    if (!key?.trim() && !environment.SAVIA_AUTH_DEPLOYMENT_REVISION)
      return wantsWrite ? { status: "scope" } : { status: "ready", email };
    if (!identity || !key?.trim()) return unavailable("binding");
    const response = await identity.fetch(
      new Request("https://savia-api.internal/_internal/oauth/mcp-account", {
        method: "POST",
        // workerd supports manual and follow. Keep the bridge key on this
        // binding and let the non-2xx check below reject any redirect.
        redirect: "manual",
        headers: {
          "x-savia-bridge-key": key,
          "content-type": "application/json",
        },
        body: JSON.stringify({ address, subject }),
      }),
    );
    if (!response.ok) return unavailable("http", response.status);
    const data = await response.json<
      McpConsentAccount & { writeAccess?: unknown }
    >();
    if (data.status === "switch") return { status: "switch", email };
    if (
      (data.status !== "ready" && data.status !== "limited") ||
      typeof data.server !== "string" ||
      typeof data.workspace !== "string" ||
      typeof data.personal !== "boolean"
    )
      return unavailable("payload");
    if (wantsWrite && data.writeAccess !== true) return { status: "scope" };
    return {
      status: data.status,
      email,
      workspace: data.workspace,
      server: data.server,
      personal: data.personal,
    };
  } catch {
    return unavailable("request");
  }
}
