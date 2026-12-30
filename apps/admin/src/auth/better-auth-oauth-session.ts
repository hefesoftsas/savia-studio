import { initialOfficeRead, initialPagesRead } from "./initial-office";
import { parseTenantBranding } from "@savia/tenant-host/branding";
import {
  readAdminResume,
  type AdminResume,
} from "@savia/tenant-host/admin-resume";
import { adminAuthorizeUrl } from "./admin-authorize-url";
import {
  callbackWorkspaceOrigin,
  workspaceRedirectUrl,
} from "./workspace-navigation";
import {
  getSessionGeneration,
  PRINCIPAL_RELOAD_EVENT,
  rotateSessionScope,
} from "./session-generation";
import { isOfflineError } from "../offline/offline-error";
import { REQUEST_TIMEOUT_MS, withRequestTimeout } from "../api/request-timeout";
import { OAuthCallbackError, StaleIdentityError } from "./auth-session";
import type {
  AuthPermissions,
  AuthSession,
  CallbackResult,
  ImpersonationState,
  SaviaUserIdentity,
} from "./auth-session";

export type BrowserNavigation = {
  currentUrl(): string;
  redirect(url: string): void;
  replace?(url: string): void;
  reload?(): void;
  clearCallbackParameters?(): void;
};

export type BetterAuthOAuthSettings = {
  apiUrl: string;
  fetcher?: typeof fetch;
  navigation?: BrowserNavigation;
};

type OAuthTokenResponse = {
  access_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
};

type OAuthErrorPayload = {
  error?: { code?: unknown; message?: unknown };
  branding?: unknown;
};

type CallbackDestination = {
  returnOrigin?: unknown;
  returnRoute?: unknown;
  returnBookingQuery?: unknown;
  returnStudioQuery?: unknown;
};

function readCallbackResume(payload?: CallbackDestination) {
  return readAdminResume(
    payload?.returnRoute,
    payload?.returnRoute === "studio"
      ? payload.returnStudioQuery
      : payload?.returnBookingQuery,
  );
}

type IdentityResponse = {
  data?: {
    id?: unknown;
    attributes?: {
      displayName?: unknown;
      email?: unknown;
      globalRoles?: unknown;
      impersonation?: unknown;
    };
    relationships?: {
      memberships?: unknown;
    };
  };
};

type BetterAuthSessionResponse = {
  user?: {
    image?: unknown;
  } | null;
};

type SaviaIdentity = {
  id: string;
  attributes: {
    displayName: string;
    email?: unknown;
    globalRoles?: unknown;
    impersonation?: ImpersonationState;
  };
  relationships?: {
    memberships?: unknown;
  };
};

function readImpersonationState(raw: unknown): ImpersonationState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const candidate = raw as {
    sessionId?: unknown;
    tenantId?: unknown;
    expiresAt?: unknown;
    actor?: { id?: unknown; email?: unknown; displayName?: unknown };
  };
  if (
    typeof candidate.sessionId !== "string" ||
    typeof candidate.tenantId !== "number" ||
    !Number.isSafeInteger(candidate.tenantId) ||
    candidate.tenantId < 1 ||
    typeof candidate.expiresAt !== "string" ||
    !candidate.actor ||
    typeof candidate.actor.id !== "string" ||
    typeof candidate.actor.email !== "string" ||
    typeof candidate.actor.displayName !== "string"
  ) {
    return undefined;
  }
  return {
    sessionId: candidate.sessionId,
    tenantId: candidate.tenantId,
    expiresAt: candidate.expiresAt,
    actor: {
      id: candidate.actor.id,
      email: candidate.actor.email,
      displayName: candidate.actor.displayName,
    },
  };
}

function requestUrl(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl.replace(/\/$/, "")}/`).toString();
}

export function normalizeAvatarUrl(image: string, apiUrl: string): string {
  const trimmed = image.trim();
  if (!trimmed) return "";
  try {
    const api = new URL(apiUrl);
    const parsed = new URL(trimmed, apiUrl);
    if (
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.origin !== api.origin
    ) {
      return `${api.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function defaultNavigation(): BrowserNavigation {
  return {
    currentUrl: () => window.location.href,
    redirect: (url) => window.location.assign(url),
    replace: (url) => window.location.replace(url),
    reload: () => window.location.reload(),
    clearCallbackParameters: () => {
      const { pathname } = window.location;
      if (pathname === "/auth/callback")
        window.history.replaceState(window.history.state, "", pathname);
    },
  };
}

function oauthErrorMessage(
  response: Response,
  payload: OAuthErrorPayload | undefined,
): string {
  return typeof payload?.error?.message === "string"
    ? payload.error.message
    : response.statusText || "No fue posible completar el inicio de sesión.";
}

function readToken(payload: OAuthTokenResponse): {
  accessToken: string;
  expiresAt: number;
  scopes: Set<string>;
} {
  if (
    typeof payload.access_token !== "string" ||
    payload.access_token.length === 0 ||
    (payload.token_type !== undefined && payload.token_type !== "Bearer")
  ) {
    throw new Error("Better Auth no devolvió un token de acceso válido.");
  }
  return {
    accessToken: payload.access_token,
    expiresAt:
      typeof payload.expires_in === "number" &&
      Number.isFinite(payload.expires_in) &&
      payload.expires_in > 0
        ? Date.now() + payload.expires_in * 1_000
        : Number.POSITIVE_INFINITY,
    scopes:
      typeof payload.scope === "string"
        ? new Set(payload.scope.split(/\s+/).filter(Boolean))
        : new Set(),
  };
}

export class BetterAuthOAuthSession implements AuthSession {
  private accessToken: string | null = null;

  private accessTokenExpiresAt = 0;

  private scopes = new Set<string>();

  private callbackPromise: Promise<CallbackResult> | null = null;

  private refreshPromise: Promise<void> | null = null;
  private offlineRefresh?: { error: unknown; retryAt: number };

  private initialRefresh: Promise<void> | null = null;

  private initialPages?: ReturnType<typeof initialPagesRead>;
  private initialOffice?: ReturnType<typeof initialOfficeRead>;

  private startupProof?: {
    pages: ReturnType<typeof initialPagesRead>;
    office: ReturnType<typeof initialOfficeRead>;
    scope: string;
    generation: number;
    startedAt: number;
    response: Promise<Response>;
  };

  private authenticationRequests = new AbortController();

  private refreshAllowed = true;
  private navigationError?: Error;

  private identityPromise: Promise<SaviaIdentity> | null = null;

  private identitySettled = false;
  private identityVerificationScope?: string;

  private principalId: string | undefined;

  private avatarPromise: Promise<string | undefined> | null = null;

  private cachedAvatar: string | undefined;

  private avatarLoaded = false;

  /**
   * Last fully-resolved permissions, memory-only (never persisted: tokens
   * and credentials stay out of browser storage). Returned when the network
   * drops so cached reads and navigation keep working offline.
   */
  private lastKnownPermissions: AuthPermissions | undefined;

  private readonly fetcher: typeof fetch;

  private readonly refreshUrl: string;

  private readonly navigation: BrowserNavigation;

  constructor(private readonly settings: BetterAuthOAuthSettings) {
    this.refreshUrl = requestUrl(settings.apiUrl, "/api/auth/admin/refresh");
    const fetcher =
      settings.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.fetcher = async (input, init) => {
      const received: { response?: Response } = {};
      try {
        return await withRequestTimeout(
          async (signal) => {
            const send = async () => {
              const response = await fetcher(input, { ...init, signal });
              received.response = response;
              // Auth responses are small JSON payloads. Read a clone before
              // resolving so a stalled body is covered by the same deadline.
              if (response.body) await response.clone().arrayBuffer();
              return response;
            };
            // Impersonation reloads every tab on this origin. Let the first
            // response rotate or move the shared cookie before the next POST.
            const locks =
              input === this.refreshUrl
                ? globalThis.navigator?.locks
                : undefined;
            return locks?.request
              ? locks.request("savia:admin-refresh", { signal }, send)
              : send();
          },
          REQUEST_TIMEOUT_MS,
          init?.signal,
        );
      } catch (error) {
        const response = received.response;
        if (
          !init?.signal?.aborted &&
          response &&
          response.status >= 400 &&
          response.status < 500
        ) {
          // The server already answered. A stalled or broken error body must
          // never turn an access denial into an offline transport failure.
          return new Response(null, {
            status: response.status,
            statusText: response.statusText,
          });
        }
        throw error;
      }
    };
    this.navigation = settings.navigation ?? defaultNavigation();
    if (typeof window !== "undefined") {
      window.addEventListener(
        PRINCIPAL_RELOAD_EVENT,
        () => this.stopForNavigation(new StaleIdentityError()),
        { once: true },
      );
      window.addEventListener("savia:identity-changed", () => {
        this.startupProof = undefined;
        this.identityPromise = null;
        this.identitySettled = false;
        this.avatarPromise = null;
        this.cachedAvatar = undefined;
        this.avatarLoaded = false;
      });
    }
  }

  get workspaceNavigationPending() {
    return Boolean(this.navigationError);
  }

  getAuthorizeUrl(destination?: AdminResume): string {
    return adminAuthorizeUrl(
      this.settings.apiUrl,
      this.navigation.currentUrl(),
      destination,
    );
  }

  async login(destination?: AdminResume): Promise<void> {
    this.navigation.redirect(this.getAuthorizeUrl(destination));
  }

  async logout(): Promise<string> {
    await this.clearSession();
    try {
      await this.fetcher(
        requestUrl(this.settings.apiUrl, "/api/auth/admin/logout"),
        {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
        },
      );
    } catch {
      // Ignored to guarantee the user is redirected even if the network or endpoint fails
    }
    return this.getAuthorizeUrl();
  }

  async clearSession(): Promise<void> {
    this.navigationError = undefined;
    this.authenticationRequests.abort();
    this.authenticationRequests = new AbortController();
    this.principalId = undefined;
    this.accessToken = null;
    this.accessTokenExpiresAt = 0;
    this.scopes.clear();
    this.callbackPromise = null;
    this.refreshPromise = null;
    this.offlineRefresh = undefined;
    this.initialRefresh = null;
    this.startupProof = undefined;
    this.identityPromise = null;
    this.identitySettled = false;
    this.avatarPromise = null;
    this.cachedAvatar = undefined;
    this.avatarLoaded = false;
    this.lastKnownPermissions = undefined;
    this.refreshAllowed = false;
    rotateSessionScope("logout");
    if (typeof window !== "undefined")
      window.dispatchEvent(new Event("savia:session-cleared"));
  }

  handleCallback(): Promise<CallbackResult> {
    // The bridge consumes state before exchanging the code. A late reader
    // must see the original failure, even if the response was interrupted.
    // A fresh authorization navigates to a new document.
    return (this.callbackPromise ??= this.exchangeCallback(
      this.authenticationRequests.signal,
    ));
  }

  async prepareInitialRefresh(
    readScope?: () => Promise<string | undefined>,
    onIdentityResponse?: () => void,
  ): Promise<void> {
    if (!this.refreshAllowed || this.accessToken || this.isOAuthCallbackUrl())
      return;
    const generation = getSessionGeneration();
    const office = initialOfficeRead(this.settings.apiUrl);
    const pages = initialPagesRead(this.settings.apiUrl);
    this.initialRefresh ??= this.refreshAccessToken();
    const scopeRead = readScope?.().catch(() => undefined);
    await this.initialRefresh;
    const scope = await scopeRead;
    if (
      !scope ||
      !this.accessToken ||
      this.identityPromise ||
      this.startupProof ||
      generation !== getSessionGeneration() ||
      this.accessTokenExpiresAt <= Date.now() + 30_000
    )
      return;
    // Start the first online verification, never a lease write. The regular
    // renewal still checks the owner and commits through the IDB transaction.
    const startedAt = Date.now();
    const response = this.requestIdentity(this.accessToken);
    const proof = { scope, generation, startedAt, response, office, pages };
    this.startupProof = proof;
    // Preserve failures for the normal auth / offline recovery path.
    const signal = this.authenticationRequests.signal;
    void response
      .then((result) => {
        if (
          result.ok &&
          !signal.aborted &&
          generation === getSessionGeneration()
        ) {
          onIdentityResponse?.();
          if (this.startupProof === proof && this.accessToken) {
            void office?.start(this.fetcher, this.accessToken);
            if (pages) {
              // Inspect a copy only. The normal lease renewal must still verify
              // and consume the original identity before any summary is used.
              const member = result
                .clone()
                .json()
                .then(
                  ({ data }) =>
                    this.scopes.has("savia.api.read") &&
                    data?.attributes?.isActive === true &&
                    typeof data.id === "string" &&
                    typeof data.attributes.displayName === "string" &&
                    Array.isArray(data.attributes.globalRoles) &&
                    data.attributes.globalRoles.length === 0 &&
                    activeMemberships(data).length === 1,
                )
                .catch(() => false);
              void pages.start(this.fetcher, this.accessToken, member);
            }
          }
        }
      })
      .catch(() => undefined);
    void this.sessionAvatar();
  }

  async getAccessToken(): Promise<string | null> {
    if (this.navigationError) throw this.navigationError;
    const { signal } = this.authenticationRequests;
    const initial = this.initialRefresh;
    if (initial) {
      try {
        await initial;
      } finally {
        if (this.initialRefresh === initial) this.initialRefresh = null;
      }
      if (signal.aborted) return null;
    }
    if (!this.accessToken && this.refreshAllowed && this.isOAuthCallbackUrl()) {
      await this.handleCallback();
    } else if (
      (!this.accessToken || Date.now() >= this.accessTokenExpiresAt - 30_000) &&
      this.refreshAllowed
    ) {
      await this.refreshAccessToken();
    }
    return signal.aborted ? null : this.accessToken;
  }

  async getIdentity({ waitForAvatar = true } = {}): Promise<SaviaUserIdentity> {
    const accessToken = await this.requireAccessToken();
    const identityRequest = this.saviaIdentity(accessToken);
    const identity = await identityRequest;
    const identityGeneration = getSessionGeneration();
    const impersonation = identity.attributes.impersonation;
    // Never leak the administrator's avatar while impersonating another user.
    const avatar = impersonation
      ? undefined
      : waitForAvatar
        ? await this.sessionAvatar()
        : this.cachedAvatar;
    if (identityGeneration !== getSessionGeneration())
      throw new StaleIdentityError();
    return {
      id: identity.id,
      fullName: identity.attributes.displayName,
      ...(typeof identity.attributes.email === "string"
        ? { email: identity.attributes.email }
        : {}),
      ...(avatar ? { avatar } : {}),
      ...(impersonation ? { impersonation } : {}),
    };
  }

  async getPermissions(): Promise<AuthPermissions> {
    const { signal } = this.authenticationRequests;
    let accessToken: string | null = null;
    try {
      accessToken = await this.getAccessToken();
    } catch (exception) {
      if (!signal.aborted) {
        // Keep cached reads visible when an active session loses its network.
        if (isOfflineError(exception) && this.lastKnownPermissions)
          return this.lastKnownPermissions;
        throw exception;
      }
    }
    let identity: SaviaIdentity | undefined;
    if (accessToken && !signal.aborted) {
      try {
        identity = await this.saviaIdentity(accessToken);
      } catch (exception) {
        if (!signal.aborted) {
          if (!isOfflineError(exception)) throw exception;
          if (this.lastKnownPermissions) return this.lastKnownPermissions;
        }
      }
    }
    const signedIn = Boolean(accessToken) && !signal.aborted;
    const canWrite = signedIn && this.scopes.has("savia.api.write");
    if (!signedIn) identity = undefined;
    let canManageIdentity = false;
    if (canWrite && identity) {
      canManageIdentity = Array.isArray(identity.attributes?.globalRoles)
        ? identity.attributes.globalRoles.includes("platform_admin")
        : false;
    }
    const permissions = {
      canReadDocuments: signedIn && this.scopes.has("savia.api.read"),
      canExecuteCommands: canWrite,
      canManageIdentity,
      memberships: identity ? activeMemberships(identity) : [],
    };
    if (identity) this.lastKnownPermissions = permissions;
    return permissions;
  }

  async checkSession(): Promise<void> {
    this.offlineRefresh = undefined;
    await this.requireAccessToken();
  }

  takeInitialPagesAvailability() {
    const pages = this.initialPages;
    this.initialPages = undefined;
    return pages?.take();
  }

  takeInitialOfficeAvailability(): boolean | undefined {
    const office = this.initialOffice;
    this.initialOffice = undefined;
    return office?.take();
  }

  private get recentOfflineFailure() {
    return this.offlineRefresh &&
      globalThis.navigator?.onLine === false &&
      Date.now() < this.offlineRefresh.retryAt
      ? this.offlineRefresh
      : undefined;
  }

  get needsIdentityVerification() {
    // A deep link can request identity before checkSession with no early
    // refresh. Give that first request the same lease scope as the guard.
    return Boolean(
      this.initialRefresh ||
      this.startupProof ||
      (!this.recentOfflineFailure &&
        (!this.identityPromise ||
          Date.now() >= this.accessTokenExpiresAt - 30_000)),
    );
  }

  /** Only the first renewal can claim its own early server request. */
  async verifySession(scope?: string): Promise<void> {
    this.offlineRefresh = undefined;
    const token = await this.requireAccessToken();
    this.initialOffice = undefined;
    this.initialPages = undefined;
    const proof = this.startupProof;
    this.startupProof = undefined;
    if (
      proof &&
      !this.identityPromise &&
      proof.scope === scope &&
      proof.generation === getSessionGeneration()
    ) {
      const age = Date.now() - proof.startedAt;
      if (age >= 0 && age < 5_000) {
        await this.saviaIdentity(token, proof.response, scope);
        if (token === this.accessToken) {
          this.initialOffice = proof.office;
          this.initialPages = proof.pages;
        }
        return;
      }
    }
    // A response requested before a cross-tab revocation cannot serve the
    // new verification, even when the access token has not changed yet.
    if (this.identitySettled || this.identityVerificationScope !== scope) {
      this.identityPromise = null;
      this.identitySettled = false;
    }
    this.avatarPromise = null;
    this.cachedAvatar = undefined;
    this.avatarLoaded = false;
    const identity = this.saviaIdentity(token, undefined, scope);
    if (this.principalId === undefined) void this.sessionAvatar();
    await identity;
  }

  private async exchangeCallback(signal: AbortSignal): Promise<CallbackResult> {
    const callback = new URL(this.navigation.currentUrl());
    // Back, reload and restored browser tabs must not resubmit a one-use code.
    this.navigation.clearCallbackParameters?.();
    const code = callback.searchParams.get("code");
    const state = callback.searchParams.get("state");
    const authorizationFailed = Boolean(callback.searchParams.get("error"));
    if (!state || Boolean(code) === authorizationFailed) {
      throw new OAuthCallbackError(
        "Incomplete authorization response",
        adminAuthorizeUrl(this.settings.apiUrl, callback.origin),
        { code: "INVALID_OAUTH_STATE" },
      );
    }
    const response = await this.fetcher(
      requestUrl(this.settings.apiUrl, "/api/auth/admin/callback"),
      {
        method: "POST",
        signal,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          authorizationFailed
            ? { state, authorizationFailed }
            : { code, state },
        ),
      },
    );
    if (!response.ok) {
      const payload = (await response.json().catch(() => undefined)) as
        (OAuthErrorPayload & CallbackDestination) | undefined;
      const tenantOrigin = callbackWorkspaceOrigin(
        callback,
        payload?.returnOrigin,
      );
      throw new OAuthCallbackError(
        oauthErrorMessage(response, payload),
        adminAuthorizeUrl(
          this.settings.apiUrl,
          tenantOrigin ?? callback.origin,
          readCallbackResume(payload),
        ),
        {
          code:
            typeof payload?.error?.code === "string"
              ? payload.error.code
              : undefined,
          status: response.status,
          branding: tenantOrigin
            ? (parseTenantBranding(payload?.branding) ?? undefined)
            : undefined,
        },
      );
    }
    const payload = (await response.json()) as OAuthTokenResponse &
      CallbackDestination;
    signal.throwIfAborted();
    const returnOrigin = callbackWorkspaceOrigin(
      callback,
      payload.returnOrigin,
    );
    if (payload.returnOrigin !== undefined && !returnOrigin)
      throw new Error("Savia returned an invalid workspace destination.");
    if (returnOrigin && returnOrigin !== callback.origin) {
      // The destination has its own HttpOnly renewal cookie. Do not open an
      // identity, start private reads or persist a lease on the callback host.
      this.refreshAllowed = false;
    } else {
      this.applyToken(readToken(payload));
    }
    const resume = readCallbackResume(payload);
    return {
      returnOrigin,
      ...(resume && { returnRoute: resume.route }),
      ...(resume?.route === "bookings" &&
        resume.query && { returnBookingQuery: resume.query }),
      ...(resume?.route === "studio" &&
        resume.query && { returnStudioQuery: resume.query }),
    };
  }

  private isOAuthCallbackUrl(): boolean {
    try {
      // The exchange has already removed its parameters from history.
      return (
        new URL(this.navigation.currentUrl()).pathname === "/auth/callback"
      );
    } catch {
      return false;
    }
  }

  private async refreshAccessToken(): Promise<void> {
    if (!this.refreshPromise) {
      // A disconnected cold start mounts multiple consumers in quick succession.
      // Share a transport failure only within that burst. An online request or
      // explicit authentication check always gets a fresh attempt.
      const offline = this.recentOfflineFailure;
      if (offline) throw offline.error;
      this.offlineRefresh = undefined;
      const { signal } = this.authenticationRequests;
      const generation = getSessionGeneration();
      this.refreshPromise = (async () => {
        let response: Response;
        try {
          response = await this.fetcher(this.refreshUrl, {
            method: "POST",
            signal,
            credentials: "include",
            headers: { Accept: "application/json" },
          });
        } catch (exception) {
          if (signal.aborted) return;
          // The network dropped mid-refresh: keep the stale token instead
          // of wiping the session. Reads keep serving the persisted cache
          // and checkSession still resolves, so the app never "logs out"
          // just because the network did.
          if (isOfflineError(exception) && this.accessToken) return;
          if (
            globalThis.navigator?.onLine === false &&
            !(exception as { status?: number } | null)?.status &&
            isOfflineError(exception)
          )
            this.offlineRefresh = {
              error: exception,
              retryAt: Date.now() + 2_000,
            };
          throw exception;
        }
        if (signal.aborted) return;
        if (!response.ok) {
          if (response.status === 401) {
            this.accessToken = null;
            this.accessTokenExpiresAt = 0;
            this.scopes.clear();
            this.refreshAllowed = false;
          }
          throw await this.sessionError(
            response,
            () => !signal.aborted && generation === getSessionGeneration(),
          );
        }
        const payload = (await response.json()) as OAuthTokenResponse;
        if (!signal.aborted) this.applyToken(readToken(payload));
      })().finally(() => {
        if (!signal.aborted) this.refreshPromise = null;
      });
    }
    await this.refreshPromise;
  }

  private async sessionError(response: Response, isCurrent: () => boolean) {
    const payload = (await response.json().catch(() => undefined)) as
      OAuthErrorPayload | undefined;
    const code = payload?.error?.code;
    const error = Object.assign(
      new Error(oauthErrorMessage(response, payload)),
      {
        status: response.status,
        code,
      },
    );
    if (isCurrent()) {
      if (response.status === 403 && code === "TENANT_HOST_MISMATCH")
        this.redirectToWorkspace(payload);
      if (
        response.status === 401 &&
        code === "IMPERSONATION_EXPIRED" &&
        this.navigation.reload
      ) {
        // The server cleared the expired cookie. A new document must verify
        // the owner before doing anything with the administrator's privileges.
        this.stopForNavigation(error);
        this.navigation.reload();
      }
    }
    return this.navigationError ?? error;
  }

  /** A private read can detect a transfer while the renewal cookie is still
   * bound to this origin. Let renewal move it before opening the new host.
   * Clearing the bearer makes simultaneous reads join that same renewal.
   */
  async recheckWorkspace(details: unknown) {
    if (
      this.navigationError ||
      !this.accessToken ||
      !workspaceRedirectUrl(new URL(this.navigation.currentUrl()), details)
    )
      return;
    const { signal } = this.authenticationRequests;
    const generation = getSessionGeneration();
    this.accessToken = null;
    this.scopes.clear();
    this.lastKnownPermissions = undefined;
    try {
      await this.refreshAccessToken();
    } catch {
      // A verified mismatch or expired impersonation already navigated.
      // A transport failure can still use the validated, credential-free hint.
      if (!signal.aborted && generation === getSessionGeneration())
        this.redirectToWorkspace(details);
      return;
    }
    if (
      signal.aborted ||
      generation !== getSessionGeneration() ||
      this.navigationError
    )
      return;
    // The cookie still belongs here, e.g. another tab switched accounts.
    // Recheck the owner before mounting anything with the new grant.
    if (this.navigation.reload) {
      this.stopForNavigation(new Error("Recheck the workspace owner."));
      this.navigation.reload();
    }
  }

  private redirectToWorkspace(details: unknown) {
    if (this.navigationError) return;
    const target = workspaceRedirectUrl(
      new URL(this.navigation.currentUrl()),
      details,
    );
    if (!target) return;
    this.stopForNavigation(
      Object.assign(new Error("Open the assigned workspace."), {
        status: 403,
        code: "TENANT_HOST_MISMATCH",
      }),
    );
    (this.navigation.replace ?? this.navigation.redirect)(target);
  }

  private stopForNavigation(error: Error) {
    // Prevent later React Admin checks from racing the replacement with logout.
    this.navigationError = Object.assign(error, {
      redirectTo: false,
      logoutUser: false,
    });
    this.accessToken = null;
    this.refreshAllowed = false;
    this.scopes.clear();
    this.lastKnownPermissions = undefined;
  }

  private applyToken(token: {
    accessToken: string;
    expiresAt: number;
    scopes: Set<string>;
  }): void {
    if (this.accessToken !== token.accessToken) {
      this.initialOffice = undefined;
      this.initialPages = undefined;
      this.startupProof = undefined;
      this.identityPromise = null;
      this.identitySettled = false;
      this.avatarPromise = null;
      this.cachedAvatar = undefined;
      this.avatarLoaded = false;
    }
    this.accessToken = token.accessToken;
    this.offlineRefresh = undefined;
    this.accessTokenExpiresAt = token.expiresAt;
    this.scopes = token.scopes;
    this.refreshAllowed = true;
  }

  private async requireAccessToken(): Promise<string> {
    const token = await this.getAccessToken();
    if (!token)
      throw Object.assign(new Error("Authentication is required"), {
        status: 401,
      });
    return token;
  }

  private async sessionAvatar(): Promise<string | undefined> {
    if (this.avatarLoaded) {
      return this.cachedAvatar;
    }
    if (!this.avatarPromise) {
      const pending = Promise.resolve()
        .then(async () => {
          const response = await this.fetcher(
            requestUrl(this.settings.apiUrl, "/api/auth/get-session"),
            {
              method: "GET",
              credentials: "include",
              headers: { Accept: "application/json" },
            },
          );
          const payload = response.ok
            ? ((await response.json()) as BetterAuthSessionResponse)
            : undefined;
          if (this.avatarPromise !== pending) return undefined;
          const image = payload?.user?.image;
          this.cachedAvatar =
            typeof image === "string" && image.length > 0
              ? normalizeAvatarUrl(image, this.settings.apiUrl)
              : undefined;
          this.avatarLoaded = true;
          return this.cachedAvatar;
        })
        .catch(() => undefined)
        .finally(() => {
          if (this.avatarPromise === pending) this.avatarPromise = null;
        });
      this.avatarPromise = pending;
    }
    return this.avatarPromise;
  }

  private requestIdentity(accessToken: string) {
    return this.fetcher(requestUrl(this.settings.apiUrl, "/v1/identity/me"), {
      method: "GET",
      credentials: "include",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    });
  }

  private async saviaIdentity(
    accessToken: string,
    startupResponse?: Promise<Response>,
    scope?: string,
  ): Promise<SaviaIdentity> {
    if (!this.identityPromise) {
      this.identityVerificationScope = scope;
      const requestGeneration = getSessionGeneration();
      this.identitySettled = false;
      const pending = (startupResponse ?? this.requestIdentity(accessToken))
        .then(async (response): Promise<SaviaIdentity> => {
          if (!response.ok)
            throw await this.sessionError(
              response,
              () =>
                this.identityPromise === pending &&
                requestGeneration === getSessionGeneration(),
            );
          const identity = ((await response.json()) as IdentityResponse).data;
          if (
            this.identityPromise !== pending ||
            requestGeneration !== getSessionGeneration()
          )
            throw new StaleIdentityError();
          if (
            !identity ||
            typeof identity.id !== "string" ||
            typeof identity.attributes?.displayName !== "string"
          ) {
            throw new Error("Savia devolvió una identidad inválida.");
          }
          if (
            this.principalId !== undefined &&
            this.principalId !== identity.id
          ) {
            this.lastKnownPermissions = undefined;
            this.avatarPromise = null;
            this.cachedAvatar = undefined;
            this.avatarLoaded = false;
            rotateSessionScope("principal-change");
          }
          this.principalId = identity.id;
          this.identitySettled = true;
          const impersonation = readImpersonationState(
            identity.attributes.impersonation,
          );
          return {
            id: identity.id,
            attributes: {
              displayName: identity.attributes.displayName,
              email: identity.attributes.email,
              globalRoles: identity.attributes.globalRoles,
              ...(impersonation ? { impersonation } : {}),
            },
            relationships: identity.relationships,
          };
        })
        .catch((exception: unknown) => {
          if (this.identityPromise !== pending) throw new StaleIdentityError();
          this.identityPromise = null;
          this.identitySettled = false;
          if (requestGeneration !== getSessionGeneration())
            throw new StaleIdentityError();
          throw exception;
        });
      this.identityPromise = pending;
    }
    return this.identityPromise;
  }
}

function activeMemberships(identity: SaviaIdentity) {
  const memberships = identity.relationships?.memberships;
  if (!Array.isArray(memberships)) return [];
  return memberships.flatMap((membership) => {
    if (!membership || typeof membership !== "object") return [];
    const candidate = membership as {
      role?: unknown;
      attributes?: { isActive?: unknown };
      relationships?: { agency?: { id?: unknown }; tenant?: { id?: unknown } };
    };
    const agencyId = Number(
      candidate.relationships?.tenant?.id ??
        candidate.relationships?.agency?.id,
    );
    if (
      candidate.attributes?.isActive !== true ||
      typeof candidate.role !== "string" ||
      !Number.isSafeInteger(agencyId) ||
      agencyId < 1
    ) {
      return [];
    }
    return [{ agencyId, tenantId: agencyId, role: candidate.role }];
  });
}
