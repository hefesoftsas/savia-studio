import { parseMcpAddress } from "@savia/tenant-host/mcp-address";
import type { AuthWorkerEnvironment } from "./index";
import type { OAuthRuntime } from "./oauth";

export type McpConsentAccount = {
  status: "ready" | "limited" | "switch" | "signed-out" | "unavailable";
  email?: string;
  workspace?: string;
  server?: string;
  personal?: boolean;
};

function tenantAddress(params: URLSearchParams, runtime: OAuthRuntime) {
  const resources = params.getAll("resource");
  const prefix = runtime.apiResource + "/mcp/";
  if (resources.length !== 1 || !resources[0].startsWith(prefix)) return;
  const address = resources[0].slice(prefix.length);
  return parseMcpAddress(address) ? address : undefined;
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
  const address = tenantAddress(params, runtime);
  if (
    !address ||
    !params.has("sig") ||
    !params.getAll("ba_param").includes("resource")
  )
    return;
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
      return { status: "ready", email };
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
    const data = await response.json<McpConsentAccount>();
    if (data.status === "switch") return { status: "switch", email };
    if (
      (data.status !== "ready" && data.status !== "limited") ||
      typeof data.server !== "string" ||
      typeof data.workspace !== "string" ||
      typeof data.personal !== "boolean"
    )
      return unavailable("payload");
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
