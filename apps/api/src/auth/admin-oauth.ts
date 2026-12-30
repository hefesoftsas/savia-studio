import type { OpenAPIHono } from "@hono/zod-openapi";
import { serializeBatchOn } from "@savia/db/dialect";
import { readTenantBrandingForRequest } from "../tenant-branding/service";
import {
  cookieDomainForHost,
  DEFAULT_CANONICAL_HOST,
  isAllowedPublicOrigin,
  isAllowedTenantOrigin,
  tenantDomainForHost,
} from "@savia/tenant-host/tenant-host";
import type { AuthService } from "./better-auth";
import { adminSessionHome, type AdminSessionHome } from "./admin-session-home";
import { authenticationErrorResponse } from "./middleware";
import { AuthenticationError, type Authenticator } from "./types";
import { tenantHostMismatch } from "./workspace-host";
import { authorizationUnavailable } from "./authorization-unavailable";
import {
  clearImpersonationCookies,
  impersonationTokenFromRequest,
  stopImpersonation,
} from "./impersonation";
import {
  adminResumeQueryParam,
  isAdminResumeRoute,
  oauthAuthorizationLifetimeSeconds,
  readAdminOAuthState,
  readAdminResume,
  type AdminResume,
} from "@savia/tenant-host/admin-resume";

type AdminOAuthClient = {
  clientId: string;
  redirectUri: string;
  resource: string;
  scopes: string[];
};

type OAuthTokenResponse = {
  access_token?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
  token_type?: unknown;
};

type OAuthTransaction = {
  clientId: string;
  codeVerifier: string;
  redirectUri: string;
  initiatedOrigin: string | null;
  expired: boolean;
};

const transactionLifetimeMilliseconds =
  oauthAuthorizationLifetimeSeconds * 1000;
const transactionRecoveryMilliseconds = 5 * 60 * 1000;
const authProviderTimeoutMilliseconds = 10_000;
const authClientLookupTimeoutMilliseconds = 4_000;
const branchPreviewAuthClientLookupTimeoutMilliseconds = 8_000;
const branchPreviewHostname =
  /^savia-preview-[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/;
const refreshCookieName = "savia.admin_refresh_token";
const refreshCookiePath = "/api/auth/admin";
const refreshTokenLifetimeSeconds = 30 * 24 * 60 * 60;
const betterAuthSessionCookieNames = [
  "savia.session_token",
  "savia.session_data",
  "savia.dont_remember",
  "savia_two_factor",
] as const;

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function randomValue(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function codeChallenge(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  return base64url(new Uint8Array(digest));
}

function error(code: string, message: string, status: number): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: cacheHeaders() },
  );
}

function cacheHeaders(headers: HeadersInit = {}): Headers {
  const result = new Headers(headers);
  result.set("cache-control", "no-store");
  return result;
}

function serverTiming(phases: Array<[string, number]>): string {
  return phases
    .map(([name, duration]) => {
      const safeDuration = Number.isFinite(duration)
        ? Math.max(0, duration)
        : 0;
      return `${name};dur=${safeDuration.toFixed(2)}`;
    })
    .join(", ");
}

function refreshCookieNameForOrigin(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    // Opaque or malformed caller origins must still receive an auth denial.
    return refreshCookieName;
  }
  // The callback uses the canonical host, so the cookie must retain the
  // verified origin in its name while sharing the canonical cookie domain.
  if (url.protocol !== "https:") return refreshCookieName;
  return `${refreshCookieName}.${base64url(new TextEncoder().encode(url.origin))}`;
}

function sessionOriginFromRequest(request: Request): string {
  return request.headers.get("origin") ?? new URL(request.url).origin;
}

function refreshCookie(
  token: string,
  requestUrl: string,
  cookieDomain?: string,
  sessionOrigin: string = new URL(requestUrl).origin,
): string {
  const attributes = [
    `${refreshCookieNameForOrigin(sessionOrigin)}=${encodeURIComponent(token)}`,
    "HttpOnly",
    `Max-Age=${refreshTokenLifetimeSeconds}`,
    `Path=${refreshCookiePath}`,
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearRefreshCookie(
  requestUrl: string,
  cookieDomain?: string,
  name: string = refreshCookieName,
): string {
  const attributes = [
    `${name}=`,
    "HttpOnly",
    "Max-Age=0",
    `Path=${refreshCookiePath}`,
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearRefreshCookies(
  requestUrl: string,
  cookieDomain?: string,
  sessionOrigin: string = new URL(requestUrl).origin,
): string[] {
  const names = new Set([
    refreshCookieNameForOrigin(sessionOrigin),
    refreshCookieName,
  ]);
  return [...names].flatMap((name) => [
    clearRefreshCookie(requestUrl, undefined, name),
    ...(cookieDomain
      ? [clearRefreshCookie(requestUrl, cookieDomain, name)]
      : []),
  ]);
}

function clearBetterAuthCookie(
  name: string,
  requestUrl: string,
  cookieDomain?: string,
): string {
  const attributes = [
    `${name}=`,
    "HttpOnly",
    "Max-Age=0",
    "Path=/",
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearBetterAuthCookies(
  name: string,
  requestUrl: string,
  cookieDomain?: string,
): string[] {
  const list = [clearBetterAuthCookie(name, requestUrl)];
  if (cookieDomain)
    list.push(clearBetterAuthCookie(name, requestUrl, cookieDomain));
  return list;
}

const returnOriginCookieName = "savia.return_origin";
const returnOriginLifetimeSeconds = 10 * 60;

function returnOriginCookie(
  origin: string,
  requestUrl: string,
  cookieDomain?: string,
): string {
  const attributes = [
    `${returnOriginCookieName}=${encodeURIComponent(origin)}`,
    "HttpOnly",
    `Max-Age=${returnOriginLifetimeSeconds}`,
    "Path=/",
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearReturnOriginCookie(
  requestUrl: string,
  cookieDomain?: string,
): string {
  const attributes = [
    `${returnOriginCookieName}=`,
    "HttpOnly",
    "Max-Age=0",
    "Path=/",
    "SameSite=Lax",
  ];
  if (cookieDomain) attributes.push(`Domain=${cookieDomain}`);
  if (new URL(requestUrl).protocol === "https:") attributes.push("Secure");
  return attributes.join("; ");
}

function clearReturnOriginCookies(
  requestUrl: string,
  cookieDomain?: string,
): string[] {
  const list = [clearReturnOriginCookie(requestUrl)];
  if (cookieDomain)
    list.push(clearReturnOriginCookie(requestUrl, cookieDomain));
  return list;
}

export function returnOriginFromRequest(
  request: Request,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): string | undefined {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const entry = cookies
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${returnOriginCookieName}=`));
  if (!entry) return undefined;
  try {
    const raw = decodeURIComponent(
      entry.slice(returnOriginCookieName.length + 1),
    );
    if (!raw) return undefined;
    const url = new URL(raw);
    if (isAllowedTenantOrigin(url.origin, canonicalHost)) {
      return url.origin;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function resolveInitiatedOrigin(
  request: Request,
  callback: URL,
  canonicalHost: string,
): string | undefined {
  const domain = tenantDomainForHost(callback.hostname, canonicalHost);
  if (!domain || callback.protocol !== "https:") return;
  const url = new URL(request.url);
  for (const candidate of [url.searchParams.get("return_to"), url.origin]) {
    if (!candidate || !isAllowedTenantOrigin(candidate, domain)) continue;
    const target = new URL(candidate);
    if (
      target.port === callback.port &&
      tenantDomainForHost(target.hostname, domain) === domain
    )
      return target.origin;
  }
}

function appendSetCookies(source: Headers, target: Headers): void {
  const getSetCookie = (source as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const cookies = getSetCookie?.call(source);
  if (cookies?.length) {
    for (const cookie of cookies) target.append("set-cookie", cookie);
    return;
  }
  const cookie = source.get("set-cookie");
  if (cookie) target.append("set-cookie", cookie);
}

function refreshTokenFromRequest(request: Request): string | undefined {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  const entries = cookies.map((cookie) => cookie.trim());
  const name = refreshCookieNameForOrigin(sessionOriginFromRequest(request));
  const entry =
    entries.find((cookie) => cookie.startsWith(`${name}=`)) ??
    entries.find((cookie) => cookie.startsWith(`${refreshCookieName}=`));
  if (!entry) return undefined;
  try {
    const token = decodeURIComponent(entry.slice(entry.indexOf("=") + 1));
    return token || undefined;
  } catch {
    return undefined;
  }
}

/** A visit to another subdomain sends the shared, origin-named cookies.
 * A live binding is a navigation hint only. Never redeem a different
 * origin's refresh token or return credentials to the visiting host. */
async function otherSessionHome(
  db: D1Database,
  request: Request,
  canonicalHost: string,
) {
  const origin = sessionOriginFromRequest(request);
  if (!isAllowedPublicOrigin(origin, canonicalHost)) return;
  const current = new URL(origin);
  const domain = tenantDomainForHost(current.hostname, canonicalHost);
  if (!domain) return;
  const scoped = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((entry) => entry.trim())
    .filter(
      (entry) =>
        entry.startsWith(`${refreshCookieName}.`) ||
        entry.startsWith(`${refreshCookieName}=`),
    )
    .slice(0, 16);
  if (!scoped.length) return;
  const tokens = new Map<string, string>();
  await Promise.all(
    scoped.map(async (cookie) => {
      const separator = cookie.indexOf("=");
      if (separator < 0) return;
      let token: string;
      try {
        token = decodeURIComponent(cookie.slice(separator + 1));
      } catch {
        return;
      }
      if (token)
        tokens.set(await codeChallenge(token), cookie.slice(0, separator));
    }),
  );
  if (!tokens.size) return;
  const records = await db
    .prepare(
      `SELECT token_hash, origin FROM admin_oauth_session_origins
     WHERE token_hash IN (${Array.from(tokens, () => "?").join(",")})
       AND expires_at > ? ORDER BY expires_at DESC`,
    )
    .bind(...tokens.keys(), new Date().toISOString())
    .all<{ token_hash: string; origin: string }>();
  for (const record of records.results) {
    const name = tokens.get(record.token_hash);
    if (
      (name !== refreshCookieName &&
        name !== refreshCookieNameForOrigin(record.origin)) ||
      !isAllowedPublicOrigin(record.origin, domain)
    )
      continue;
    const target = new URL(record.origin);
    if (
      target.port === current.port &&
      target.origin !== current.origin &&
      tenantDomainForHost(target.hostname, domain) === domain
    )
      return { hostname: target.hostname, domain };
  }
}

function corsHeaders(
  origin: string | null,
  client: AdminOAuthClient | undefined,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): Headers {
  const headers = cacheHeaders();
  if (
    origin &&
    ((client && origin === new URL(client.redirectUri).origin) ||
      isAllowedPublicOrigin(origin, canonicalHost))
  ) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");
    headers.set("access-control-allow-headers", "content-type");
    headers.set("access-control-allow-methods", "POST, OPTIONS");
    headers.set("vary", "Origin");
  }
  return headers;
}

function validClient(value: unknown): value is AdminOAuthClient {
  if (!value || typeof value !== "object") return false;
  const client = value as Partial<AdminOAuthClient>;
  return (
    typeof client.clientId === "string" &&
    typeof client.redirectUri === "string" &&
    /^https?:\/\//i.test(client.redirectUri) &&
    URL.canParse(client.redirectUri) &&
    typeof client.resource === "string" &&
    Array.isArray(client.scopes) &&
    client.scopes.every((scope) => typeof scope === "string")
  );
}

async function adminClient(
  service: AuthService | undefined,
  timeoutMilliseconds: number,
  retryLookup = false,
): Promise<AdminOAuthClient | undefined> {
  if (!service) return undefined;
  const deadline = Date.now() + timeoutMilliseconds;
  const read = (remaining: number) =>
    requestAuthJson(
      service,
      "https://savia-auth.internal/_internal/oauth/admin-client",
      undefined,
      remaining,
    );
  let result = await read(timeoutMilliseconds);
  // This metadata read precedes all one-time state. Give a fast transport
  // failure one more chance within the original deadline, respecting backoff.
  const remaining = deadline - Date.now();
  if (
    retryLookup &&
    remaining >= 250 &&
    (!result ||
      ([502, 503, 504].includes(result.response.status) &&
        !result.response.headers.has("retry-after")))
  ) {
    result = await read(remaining);
  }
  return result?.response.ok && validClient(result.payload)
    ? result.payload
    : undefined;
}

async function createTransaction(
  d1: D1Database,
  client: AdminOAuthClient,
  initiatedOrigin: string,
  destination: AdminResume | undefined,
): Promise<{ codeChallenge: string; state: string }> {
  // Bind the allowlisted destination to the one-time server-side transaction.
  const state =
    randomValue() +
    (destination
      ? `.${destination.route}${destination.query ? `?${destination.query}` : ""}`
      : "");
  const codeVerifier = randomValue(64);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + transactionLifetimeMilliseconds,
  ).toISOString();
  // Concurrent tabs can both scan expired rows before inserting fresh state.
  // Serialize this short PostgreSQL batch before taking its transaction snapshot.
  await d1.batch([
    serializeBatchOn(
      d1
        .prepare("DELETE FROM admin_oauth_transactions WHERE expires_at <= ?")
        .bind(transactionRecoveryCutoff(now)),
      "admin-oauth:transactions",
    ),
    d1
      .prepare(
        `INSERT INTO admin_oauth_transactions
          (state, client_id, redirect_uri, code_verifier, expires_at, created_at, initiated_origin)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        state,
        client.clientId,
        client.redirectUri,
        codeVerifier,
        expiresAt,
        now.toISOString(),
        initiatedOrigin,
      ),
  ]);
  return { state, codeChallenge: await codeChallenge(codeVerifier) };
}

function transactionRecoveryCutoff(now: Date): string {
  return new Date(
    now.getTime() - transactionRecoveryMilliseconds,
  ).toISOString();
}

async function consumeTransaction(
  d1: D1Database,
  state: string,
): Promise<OAuthTransaction | undefined> {
  const now = new Date();
  const row = await d1
    .prepare(
      `DELETE FROM admin_oauth_transactions
       WHERE state = ? AND expires_at > ?
       RETURNING client_id, redirect_uri, code_verifier, initiated_origin, expires_at`,
    )
    .bind(state, transactionRecoveryCutoff(now))
    .first<{
      client_id: string;
      code_verifier: string;
      redirect_uri: string;
      initiated_origin: string | null;
      expires_at: string;
    }>();
  return row
    ? {
        clientId: row.client_id,
        codeVerifier: row.code_verifier,
        redirectUri: row.redirect_uri,
        initiatedOrigin: row.initiated_origin,
        expired: row.expires_at <= now.toISOString(),
      }
    : undefined;
}

async function rememberSessionOrigin(
  d1: D1Database,
  token: string,
  origin: string,
  previousHash?: string,
): Promise<void> {
  const now = new Date();
  await d1.batch([
    serializeBatchOn(
      d1
        .prepare(
          "DELETE FROM admin_oauth_session_origins WHERE expires_at <= ? OR token_hash = ?",
        )
        .bind(now.toISOString(), previousHash ?? ""),
      "admin-oauth:session-origins",
    ),
    d1
      .prepare(
        "INSERT INTO admin_oauth_session_origins (token_hash, origin, expires_at) VALUES (?, ?, ?)",
      )
      .bind(
        await codeChallenge(token),
        origin,
        new Date(
          now.getTime() + refreshTokenLifetimeSeconds * 1000,
        ).toISOString(),
      ),
  ]);
}

type CallbackInput =
  | { state: string; code: string }
  | { state: string; authorizationFailed: true };

function callbackInput(value: unknown): CallbackInput | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { code, state, authorizationFailed } = value as {
    code?: unknown;
    state?: unknown;
    authorizationFailed?: unknown;
  };
  if (typeof state !== "string" || !state) return undefined;
  if (authorizationFailed === true)
    return code === undefined ? { state, authorizationFailed } : undefined;
  return typeof code === "string" && code ? { state, code } : undefined;
}

async function requestAuthJson(
  service: AuthService,
  url: string | URL,
  init?: RequestInit,
  timeoutMilliseconds = authProviderTimeoutMilliseconds,
) {
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const exchange = service
      .fetch(new Request(url, { ...init, signal: controller.signal }))
      .then(async (response) => ({
        response,
        payload: await response.json().catch(() => undefined),
      }));
    const timeout = new Promise<undefined>((resolve) => {
      deadline = setTimeout(() => {
        resolve(undefined);
        controller.abort();
      }, timeoutMilliseconds);
    });
    return await Promise.race([exchange, timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(deadline);
  }
}

function tokenResponse(
  value: unknown,
): (OAuthTokenResponse & { access_token: string }) | undefined {
  if (!value || typeof value !== "object") return undefined;
  const token = value as OAuthTokenResponse;
  if (
    typeof token.access_token !== "string" ||
    token.access_token.length === 0 ||
    token.token_type !== "Bearer"
  ) {
    return undefined;
  }
  return { ...token, access_token: token.access_token };
}

function refreshToken(token: OAuthTokenResponse): string | undefined {
  return typeof token.refresh_token === "string" &&
    token.refresh_token.length > 0
    ? token.refresh_token
    : undefined;
}

function oauthErrorCode(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" && /^[a-z_]+$/.test(error)
    ? error
    : undefined;
}

function publicTokenResponse(token: OAuthTokenResponse) {
  return {
    access_token: token.access_token,
    token_type: token.token_type,
    ...(typeof token.expires_in === "number"
      ? { expires_in: token.expires_in }
      : {}),
    ...(typeof token.scope === "string" ? { scope: token.scope } : {}),
  };
}

function providerRedirect(
  value: unknown,
  client: AdminOAuthClient,
  publicUrl: string,
): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const payload = value as { redirect?: unknown; url?: unknown };
  if (
    payload.redirect !== true ||
    typeof payload.url !== "string" ||
    !URL.canParse(payload.url, publicUrl)
  )
    return undefined;

  const destination = new URL(payload.url, publicUrl);
  const publicOrigin = new URL(publicUrl).origin;
  const callback = new URL(client.redirectUri);
  const authPage =
    destination.origin === publicOrigin &&
    destination.pathname.startsWith("/api/auth/");
  const callbackPage =
    destination.origin === callback.origin &&
    destination.pathname === callback.pathname;
  return authPage || callbackPage ? destination.toString() : undefined;
}

async function authorizationRedirect(
  service: AuthService,
  client: AdminOAuthClient,
  authorization: URL,
  request: Request,
): Promise<string | undefined> {
  const providerRequest = new URL(
    "/api/auth/oauth2/authorize",
    "https://savia-auth.internal",
  );
  providerRequest.search = authorization.search;
  const headers = new Headers({ accept: "application/json" });
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const result = await requestAuthJson(service, providerRequest, { headers });
  return result?.response.ok
    ? providerRedirect(result.payload, client, request.url)
    : undefined;
}

export function registerAdminOAuthRoutes(
  app: OpenAPIHono,
  d1: D1Database,
  authenticator: Authenticator,
  service?: AuthService,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): void {
  const getAdminClient = (retryLookup = false) =>
    adminClient(
      service,
      branchPreviewHostname.test(canonicalHost)
        ? branchPreviewAuthClientLookupTimeoutMilliseconds
        : authClientLookupTimeoutMilliseconds,
      retryLookup,
    );
  const cors = (origin: string | null, client: AdminOAuthClient) =>
    corsHeaders(origin, client, canonicalHost);
  const cookieDomain = (url: string) =>
    cookieDomainForHost(new URL(url).hostname, canonicalHost);

  function sessionFailure(cause: unknown, request: Request, headers: Headers) {
    const failure =
      cause instanceof AuthenticationError
        ? cause
        : new AuthenticationError(
            "AUTHENTICATION_UNAVAILABLE",
            "The workspace for this session could not be verified.",
          );
    if (failure.code === "IMPERSONATION_EXPIRED") {
      for (const cookie of clearImpersonationCookies(
        request.url,
        cookieDomain(request.url),
      ))
        headers.append("set-cookie", cookie);
    }
    return authenticationErrorResponse(failure, headers);
  }

  async function signOutSession(
    request: Request,
    headers: Headers,
    prechecked?: {
      knownSessionRecord: { origin: string } | null;
      tokenHash: string;
    },
  ): Promise<void> {
    const token = refreshTokenFromRequest(request);
    if (token) {
      const tokenHash = prechecked?.tokenHash ?? (await codeChallenge(token));
      const session =
        prechecked !== undefined
          ? prechecked.knownSessionRecord
          : await d1
              .prepare(
                "SELECT origin FROM admin_oauth_session_origins WHERE token_hash = ?",
              )
              .bind(tokenHash)
              .first<{ origin: string }>();
      // A shared legacy cookie can belong to another workspace's active tab.
      // It must not let this origin revoke that tab's bridge or provider session.
      if (session && session.origin !== sessionOriginFromRequest(request))
        return;
      if (session) {
        await d1
          .prepare(
            "DELETE FROM admin_oauth_session_origins WHERE token_hash = ?",
          )
          .bind(tokenHash)
          .run();
      }
    }
    for (const cookie of clearRefreshCookies(
      request.url,
      cookieDomain(request.url),
      sessionOriginFromRequest(request),
    )) {
      headers.append("set-cookie", cookie);
    }
    for (const name of betterAuthSessionCookieNames) {
      for (const cookie of clearBetterAuthCookies(
        name,
        request.url,
        cookieDomain(request.url),
      )) {
        headers.append("set-cookie", cookie);
      }
    }
    const authHeaders = new Headers({
      accept: "application/json",
      "content-type": "application/json",
      origin: request.headers.get("origin") ?? new URL(request.url).origin,
    });
    const cookie = request.headers.get("cookie");
    if (cookie) authHeaders.set("cookie", cookie);
    try {
      const signOut = await service!.fetch(
        new Request("https://savia-auth.internal/api/auth/sign-out", {
          method: "POST",
          headers: authHeaders,
          body: "{}",
        }),
      );
      if (!signOut.ok) {
        console.error("Savia Better Auth sign-out failed", signOut.status);
      }
      appendSetCookies(signOut.headers, headers);
      await signOut.body?.cancel().catch(() => undefined);
    } catch {
      // The browser and bridge session stay signed out if the provider is unavailable.
      console.error("Savia Better Auth sign-out unavailable");
    }
  }

  app.use("/api/auth/admin/*", async (context, next) => {
    // A configured central API can serve a tenant browser. A sibling
    // workspace must never exchange, renew or end another host's session.
    if (context.req.method === "POST") {
      const url = new URL(context.req.url);
      const domain = cookieDomain(context.req.url)?.slice(1);
      if (
        domain &&
        url.hostname !== domain &&
        (sessionOriginFromRequest(context.req.raw) !== url.origin ||
          !tenantDomainForHost(url.hostname, canonicalHost))
      )
        return error(
          "INVALID_ORIGIN",
          "The request origin is not allowed",
          403,
        );
    }
    await next();
  });

  app.get("/api/auth/admin/authorize", async (context) => {
    const phases: Array<[string, number]> = [];
    const unavailable = () =>
      authorizationUnavailable(context.req.raw, serverTiming(phases));
    if (!service) return unavailable();
    let phaseStarted = performance.now();
    const client = await getAdminClient(true);
    phases.push(["oauth_client", performance.now() - phaseStarted]);
    if (!client) return unavailable();
    const callback = new URL(client.redirectUri);
    const targetOrigin = resolveInitiatedOrigin(
      context.req.raw,
      callback,
      canonicalHost,
    );
    const initiatedOrigin = targetOrigin ?? callback.origin;
    const route = context.req.query("resume");
    const resume = isAdminResumeRoute(route)
      ? readAdminResume(route, context.req.query(adminResumeQueryParam[route]))
      : undefined;
    if (resume && targetOrigin) {
      const navigation = new URLSearchParams(resume.query);
      navigation.set("return_to", targetOrigin);
      resume.query = navigation.toString();
    }
    phaseStarted = performance.now();
    const transaction = await createTransaction(
      d1,
      client,
      initiatedOrigin,
      resume,
    ).catch(() => undefined);
    phases.push(["oauth_transaction", performance.now() - phaseStarted]);
    if (!transaction) return unavailable();
    const authorization = new URL(
      "/api/auth/oauth2/authorize",
      context.req.url,
    );
    authorization.search = new URLSearchParams({
      client_id: client.clientId,
      code_challenge: transaction.codeChallenge,
      code_challenge_method: "S256",
      redirect_uri: client.redirectUri,
      resource: client.resource,
      response_type: "code",
      prompt: "login",
      scope: client.scopes.join(" "),
      state: transaction.state,
    }).toString();
    phaseStarted = performance.now();
    const destination = await authorizationRedirect(
      service,
      client,
      authorization,
      context.req.raw,
    );
    phases.push(["oauth_authorize", performance.now() - phaseStarted]);
    if (!destination) return unavailable();
    const headers = cacheHeaders({ location: destination });
    headers.set("server-timing", serverTiming(phases));
    if (targetOrigin) {
      headers.append(
        "set-cookie",
        returnOriginCookie(
          targetOrigin,
          context.req.url,
          cookieDomain(context.req.url),
        ),
      );
    }
    return new Response(null, {
      status: 302,
      headers,
    });
  });

  app.options("/api/auth/admin/callback", async (context) => {
    const client = await getAdminClient();
    if (!client)
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    return new Response(null, {
      status: 204,
      headers: cors(context.req.header("origin") ?? null, client),
    });
  });

  app.options("/api/auth/admin/refresh", async (context) => {
    const client = await getAdminClient();
    if (!client)
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    return new Response(null, {
      status: 204,
      headers: cors(context.req.header("origin") ?? null, client),
    });
  });

  app.options("/api/auth/admin/logout", async (context) => {
    const client = await getAdminClient();
    if (!client)
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    return new Response(null, {
      status: 204,
      headers: cors(context.req.header("origin") ?? null, client),
    });
  });

  app.post("/api/auth/admin/callback", async (context) => {
    const client = await getAdminClient();
    if (!client)
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    const origin = context.req.header("origin") ?? null;
    const headers = cors(origin, client);
    const callback = new URL(client.redirectUri);
    // A tenant may initiate authorization, but only the application's
    // registered callback origin may consume the one-time code and state.
    if (
      (origin || tenantDomainForHost(callback.hostname, canonicalHost)) &&
      sessionOriginFromRequest(context.req.raw) !== callback.origin
    )
      return Response.json(
        {
          error: {
            code: "INVALID_ORIGIN",
            message: "The request origin is not allowed",
          },
        },
        { status: 403, headers },
      );
    const input = callbackInput(
      await context.req.json().catch(() => undefined),
    );
    if (!input)
      return Response.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "A callback state and authorization result are required",
          },
        },
        { status: 400, headers },
      );
    const invalidState = (
      reason: "not_found" | "binding_mismatch" | "expired",
    ) => {
      // Keep the public error uniform and the callback inputs out of logs.
      console.info("Savia admin OAuth callback rejected", { reason });
      return {
        code: "INVALID_OAUTH_STATE",
        message: "The login transaction is invalid or expired",
      };
    };
    const transaction = await consumeTransaction(d1, input.state);
    if (
      !transaction ||
      !transaction.initiatedOrigin ||
      transaction.clientId !== client.clientId ||
      transaction.redirectUri !== client.redirectUri
    )
      return Response.json(
        { error: invalidState(transaction ? "binding_mismatch" : "not_found") },
        { status: 400, headers },
      );
    // The transaction is authoritative; a shared return cookie may belong to
    // another tab or an earlier tenant login.
    const returnOrigin = isAllowedTenantOrigin(
      transaction.initiatedOrigin,
      canonicalHost,
    )
      ? transaction.initiatedOrigin
      : undefined;
    const resume = readAdminOAuthState(input.state);
    const destination = {
      returnOrigin,
      returnRoute: resume?.route,
      ...(resume?.route === "bookings" &&
        resume.query && { returnBookingQuery: resume.query }),
      ...(resume?.route === "studio" &&
        resume.query && { returnStudioQuery: resume.query }),
    };
    const failedCallback = async (
      status: number,
      error: { code: string; message: string },
    ) => {
      // The canonical callback host has no tenant branding of its own. Use
      // only the verified transaction's public identity, on failure only.
      const branding = returnOrigin
        ? await readTenantBrandingForRequest(
            d1,
            new Request(returnOrigin),
            canonicalHost,
          ).catch(() => null)
        : null;
      return Response.json(
        { error, ...destination, ...(branding && { branding }) },
        { status, headers },
      );
    };
    // A recently expired transaction can only help restart sign-in.
    if (transaction.expired)
      return failedCallback(400, invalidState("expired"));
    const domain = cookieDomain(context.req.url);
    for (const cookie of clearReturnOriginCookies(context.req.url, domain)) {
      headers.append("set-cookie", cookie);
    }
    if ("authorizationFailed" in input) {
      return failedCallback(401, {
        code: "OAUTH_AUTHORIZATION_FAILED",
        message: "The authorization request did not complete",
      });
    }
    const exchange = await requestAuthJson(
      service!,
      "https://savia-auth.internal/api/auth/oauth2/token",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: transaction.clientId,
          code: input.code,
          code_verifier: transaction.codeVerifier,
          grant_type: "authorization_code",
          redirect_uri: transaction.redirectUri,
          resource: client.resource,
        }).toString(),
      },
    );
    if (!exchange || exchange.response.status >= 500) {
      console.error("Savia admin OAuth token service unavailable", {
        status: exchange?.response.status,
      });
      return failedCallback(503, {
        code: "AUTHENTICATION_UNAVAILABLE",
        message: "Authentication service is temporarily unavailable",
      });
    }
    const { response, payload } = exchange;
    const token = response.ok ? tokenResponse(payload) : undefined;
    const nextRefreshToken = token ? refreshToken(token) : undefined;
    if (!token || !nextRefreshToken) {
      const providerError = oauthErrorCode(payload);
      console.error("Savia admin OAuth token exchange failed", {
        providerError: providerError ?? "unknown",
        status: response.status,
      });
      return failedCallback(401, {
        code: "OAUTH_TOKEN_EXCHANGE_FAILED",
        message: providerError
          ? `Better Auth rejected the authorization code (${providerError})`
          : "Better Auth rejected the authorization code",
      });
    }
    let home: AdminSessionHome | undefined;
    try {
      home = await adminSessionHome(
        d1,
        authenticator,
        context.req.raw,
        token.access_token,
        client.redirectUri,
        canonicalHost,
      );
    } catch (cause) {
      return sessionFailure(cause, context.req.raw, headers);
    }
    const sessionOrigin = home?.origin ?? callback.origin;
    await rememberSessionOrigin(d1, nextRefreshToken, sessionOrigin);
    headers.append(
      "set-cookie",
      refreshCookie(nextRefreshToken, context.req.url, domain, sessionOrigin),
    );
    // Do not replay a Studio record or booking selected on a different
    // workspace. Only the verified destination receives the browser grant.
    const requestedTenant = new URLSearchParams(resume?.query).get("tenantId");
    const resumeAllowed =
      !home ||
      ((transaction.initiatedOrigin === home.origin || !returnOrigin) &&
        (requestedTenant === null ||
          home.tenantId === undefined ||
          requestedTenant === String(home.tenantId)));
    const crossOrigin = sessionOrigin !== callback.origin;
    return Response.json(
      {
        ...(crossOrigin ? {} : publicTokenResponse(token)),
        ...(resumeAllowed ? destination : undefined),
        returnOrigin: crossOrigin ? sessionOrigin : undefined,
      },
      { headers },
    );
  });

  app.post("/api/auth/admin/refresh", async (context) => {
    const currentRefreshToken = refreshTokenFromRequest(context.req.raw);
    const origin = context.req.header("origin") ?? null;
    // An absent browser session needs no provider lookup. Keep unfamiliar
    // cross-origin clients on the configured client's CORS validation path.
    if (
      service &&
      !currentRefreshToken &&
      (!origin ||
        origin === new URL(context.req.url).origin ||
        isAllowedPublicOrigin(origin, canonicalHost))
    ) {
      const headers = corsHeaders(origin, undefined, canonicalHost);
      const home = await otherSessionHome(d1, context.req.raw, canonicalHost);
      if (home) return tenantHostMismatch(home.hostname, home.domain, headers);
      for (const cookie of clearRefreshCookies(
        context.req.url,
        cookieDomain(context.req.url),
        sessionOriginFromRequest(context.req.raw),
      ))
        headers.append("set-cookie", cookie);
      return Response.json(
        {
          error: {
            code: "AUTHENTICATION_REQUIRED",
            message: "An administrator session is required",
          },
        },
        { status: 401, headers },
      );
    }
    const requestOrigin = origin ?? new URL(context.req.url).origin;
    const prevalidatedOrigin =
      origin === null ||
      origin === new URL(context.req.url).origin ||
      isAllowedPublicOrigin(origin, canonicalHost);
    const earlySessionLookup =
      currentRefreshToken && prevalidatedOrigin
        ? (async () => {
            const tokenHash = await codeChallenge(currentRefreshToken);
            const record = await d1
              .prepare(
                "SELECT origin, expires_at FROM admin_oauth_session_origins WHERE token_hash = ?",
              )
              .bind(tokenHash)
              .first<{ origin: string; expires_at: string }>();
            return { tokenHash, record };
          })()
        : null;
    const client = await getAdminClient();
    if (!client) {
      await earlySessionLookup?.catch(() => undefined);
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    }
    const headers = cors(origin, client);
    if (
      requestOrigin !== new URL(client.redirectUri).origin &&
      !isAllowedPublicOrigin(requestOrigin, canonicalHost)
    ) {
      await earlySessionLookup?.catch(() => undefined);
      return Response.json(
        {
          error: {
            code: "INVALID_ORIGIN",
            message: "The request origin is not allowed",
          },
        },
        { status: 403, headers },
      );
    }
    if (!currentRefreshToken) {
      for (const cookie of clearRefreshCookies(
        context.req.url,
        cookieDomain(context.req.url),
        sessionOriginFromRequest(context.req.raw),
      )) {
        headers.append("set-cookie", cookie);
      }
      return Response.json(
        {
          error: {
            code: "AUTHENTICATION_REQUIRED",
            message: "An administrator session is required",
          },
        },
        { status: 401, headers },
      );
    }
    const nowIso = new Date().toISOString();
    const { tokenHash, record } = earlySessionLookup
      ? await earlySessionLookup
      : await (async () => {
          const hash = await codeChallenge(currentRefreshToken);
          const row = await d1
            .prepare(
              "SELECT origin, expires_at FROM admin_oauth_session_origins WHERE token_hash = ?",
            )
            .bind(hash)
            .first<{ origin: string; expires_at: string }>();
          return { tokenHash: hash, record: row };
        })();
    const session =
      record && record.expires_at > nowIso
        ? { origin: record.origin }
        : undefined;
    if (!session || session.origin !== requestOrigin) {
      // An older host-only cookie may accompany a valid shared cookie. Keep
      // the other tab signed in and offer only its verified destination.
      const home = await otherSessionHome(d1, context.req.raw, canonicalHost);
      if (home) return tenantHostMismatch(home.hostname, home.domain, headers);
      if (!session)
        await signOutSession(context.req.raw, headers, {
          knownSessionRecord: record ?? null,
          tokenHash,
        });
      return Response.json(
        {
          error: {
            code: "AUTHENTICATION_REQUIRED",
            message: "Sign in again for this workspace URL",
          },
        },
        { status: 401, headers },
      );
    }
    const unavailable = () =>
      Response.json(
        {
          error: {
            code: "AUTHENTICATION_UNAVAILABLE",
            message: "Authentication service is temporarily unavailable",
          },
        },
        { status: 503, headers },
      );
    const exchange = await requestAuthJson(
      service!,
      "https://savia-auth.internal/api/auth/oauth2/token",
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: client.clientId,
          grant_type: "refresh_token",
          refresh_token: currentRefreshToken,
          resource: client.resource,
        }).toString(),
      },
    );
    if (!exchange) return unavailable();
    const { response, payload } = exchange;
    if (!response.ok) {
      const code = oauthErrorCode(payload);
      if (
        (response.status === 400 || response.status === 401) &&
        (code === "invalid_grant" || code === "invalid_token")
      ) {
        for (const cookie of clearRefreshCookies(
          context.req.url,
          cookieDomain(context.req.url),
          sessionOriginFromRequest(context.req.raw),
        )) {
          headers.append("set-cookie", cookie);
        }
        return Response.json(
          {
            error: {
              code: "AUTHENTICATION_REQUIRED",
              message: "The administrator session has expired",
            },
          },
          { status: 401, headers },
        );
      }
      return unavailable();
    }
    const token = tokenResponse(payload);
    const nextRefreshToken = token ? refreshToken(token) : undefined;
    if (!token || !nextRefreshToken) {
      return unavailable();
    }
    let home: AdminSessionHome | undefined;
    let failure: Response | undefined;
    try {
      home = await adminSessionHome(
        d1,
        authenticator,
        context.req.raw,
        token.access_token,
        client.redirectUri,
        canonicalHost,
      );
    } catch (cause) {
      // The provider has already rotated the token. Preserve the old binding
      // for retry, but never release an unverified access token.
      failure = sessionFailure(cause, context.req.raw, headers);
    }
    const nextOrigin = home?.origin ?? session.origin;
    await rememberSessionOrigin(d1, nextRefreshToken, nextOrigin, tokenHash);
    const responseHeaders = failure?.headers ?? headers;
    const domain = cookieDomain(context.req.url);
    if (session.origin !== nextOrigin) {
      for (const cookie of clearRefreshCookies(
        context.req.url,
        domain,
        session.origin,
      ))
        responseHeaders.append("set-cookie", cookie);
    }
    responseHeaders.append(
      "set-cookie",
      refreshCookie(nextRefreshToken, context.req.url, domain, nextOrigin),
    );
    if (failure) return failure;
    if (home && session.origin !== nextOrigin)
      return tenantHostMismatch(
        new URL(nextOrigin).hostname,
        home.domain,
        headers,
      );
    return Response.json(publicTokenResponse(token), { headers });
  });

  app.post("/api/auth/admin/logout", async (context) => {
    const client = await getAdminClient();
    if (!client)
      return error(
        "AUTHENTICATION_UNAVAILABLE",
        "Authentication service is unavailable",
        503,
      );
    const headers = cors(context.req.header("origin") ?? null, client);
    const origin = sessionOriginFromRequest(context.req.raw);
    if (
      origin !== new URL(client.redirectUri).origin &&
      !isAllowedPublicOrigin(origin, canonicalHost)
    ) {
      return Response.json(
        {
          error: {
            code: "INVALID_ORIGIN",
            message: "The request origin is not allowed",
          },
        },
        { status: 403, headers },
      );
    }
    if (impersonationTokenFromRequest(context.req.raw)) {
      await stopImpersonation(d1, context.req.raw).catch(() => undefined);
      for (const cookie of clearImpersonationCookies(
        context.req.url,
        cookieDomain(context.req.url),
      )) {
        headers.append("set-cookie", cookie);
      }
    }
    await signOutSession(context.req.raw, headers);
    return new Response(null, { status: 204, headers });
  });
}
