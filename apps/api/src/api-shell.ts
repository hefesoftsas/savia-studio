import { scopeMcpActor } from "./tenant-mcp/scope";
import { registerTenantMcpRoutes } from "./tenant-mcp/routes";
import type { TenantMcpFeatures } from "./tenant-mcp/plugin-tools";
import { registerPersonalApiKeyRoutes } from "./auth/personal-api-key-routes";
import { PersonalApiKeys } from "./auth/personal-api-keys";
import {
  authenticateRunnerCredential,
  isRunnerExecutionRequest,
} from "./companion-runner/credentials";
import {
  registrationBridge,
  registrationReadiness,
} from "./tenant-registration/settings-routes";
import type { CaptchaOptions } from "./public-forms/captcha";
import { databaseConflict, databaseInputFailure } from "@savia/db/errors";
import { returnOriginFromRequest } from "./auth/admin-oauth";
import {
  TenantBrandingUploadInProgressError,
  tenantBrandingContextForRequest,
} from "./tenant-branding/service";
import { resolveTenantSlug } from "./tenant-slugs";
import { parseTenantSlugFromHostname } from "@savia/tenant-host/tenant-host";
import { RealtimeHubError } from "./realtime/hub-client";
import { installRequestResultEnvelope } from "./request-results/routes";

import { HTTPException } from "hono/http-exception";
import { TenantFileCleanupError } from "./routes/tenant-purge";

import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { registerAdminOAuthRoutes } from "./auth/admin-oauth";
import {
  impersonationTokenFromRequest,
  isBlockedBetterAuthPathWhileImpersonating,
} from "./auth/impersonation";
import { betterAuthAuthenticator, type AuthService } from "./auth/better-auth";
import {
  authenticationErrorResponse,
  authenticationMiddleware,
} from "./auth/middleware";
import {
  protectedResourceMetadata,
  type OAuthResourceAuthenticator,
} from "./auth/oauth-resource";
import { AuthenticationError, type Authenticator } from "./auth/types";
import {
  isTenantUserCapacityError,
  TenantUserCapacityError,
} from "./auth/tenant-user-capacity";
import { AccessControlError } from "./auth/access-registry";
import { publicAuthUrls, type PublicAuthUrls } from "./public-origin";

import { registerHealthRoute } from "./routes/health";
import { canonicalHostForApi, tenantHostGuard } from "./auth/tenant-host-guard";

export const openApiDocument = {
  openapi: "3.1.0" as const,
  info: {
    title: "Savia Core API",
    version: "2.0.0",
  },
  security: [{ oauth2: [] }],
};

const oauthScopes = {
  openid: "OpenID Connect identity",
  profile: "Basic Savia profile",
  email: "Verified Savia email",
  "savia.api.read": "Read Savia tenant data",
  "savia.api.write": "Execute Savia commands and administrative writes",
  "recordings:read": "Read private Companion recordings and session workspaces",
  "recordings:upload": "Upload private Companion recordings",
  "recordings:process": "Generate notes and answers from private recordings",
  "recordings:delete": "Delete private Companion recordings and sessions",
};

type ScalarOAuthClient = {
  clientId: string;
  redirectUri: string;
  resource: string;
  scopes: string[];
};

const localPublicAuthUrls = publicAuthUrls("http://127.0.0.1:8787");

function publicAuthHeaders(request: Request): Headers {
  const headers = new Headers(request.headers);
  headers.delete("x-savia-registration-ready");
  headers.delete("x-savia-tenant-branding");
  headers.delete("x-savia-tenant-email-id");
  headers.delete("x-savia-social-tenant-id");
  headers.delete("x-savia-bridge-key");
  return headers;
}

type OpenApiDocument = ReturnType<OpenAPIHono["getOpenAPI31Document"]>;

const betterAuthSignInRoute = createRoute({
  method: "post",
  path: "/api/auth/sign-in/email",
  tags: ["Identity & access"],
  summary: "Start a Better Auth session",
  description:
    "Signs in with email and password. The first-party savia.session_token cookie returned by this operation authorizes the rest of the Scalar session.",
  security: [],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            email: z.string().email(),
            password: z.string().min(1),
            oauth_query: z.string().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      headers: {
        "set-cookie": {
          schema: { type: "string" },
          description: "First-party Better Auth session cookie",
        },
      },
      description: "Authenticated session",
    },
    401: { description: "Invalid email or password" },
    503: { description: "Authentication service is unavailable" },
  },
});

const betterAuthPasswordResetRequestRoute = createRoute({
  method: "post",
  path: "/api/auth/request-password-reset",
  tags: ["Identity & access"],
  summary: "Request a password-reset email",
  description:
    "Requests a short-lived password-reset link. The response is intentionally the same whether or not the email belongs to a Savia user.",
  security: [],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            email: z.string().email(),
            redirectTo: z.string().url().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: { description: "Password-reset request accepted" },
    400: { description: "Invalid request" },
    503: { description: "Authentication service is unavailable" },
  },
});

const betterAuthPasswordResetRoute = createRoute({
  method: "post",
  path: "/api/auth/reset-password",
  tags: ["Identity & access"],
  summary: "Set a password from a reset token",
  description:
    "Consumes the one-time token from a password-reset link and revokes the user's existing sessions.",
  security: [],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            token: z.string().min(1),
            newPassword: z.string().min(12),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: { description: "Password reset" },
    400: { description: "Invalid or expired token, or invalid password" },
    503: { description: "Authentication service is unavailable" },
  },
});

const betterAuthTotpEnrollmentRoute = createRoute({
  method: "post",
  path: "/api/auth/two-factor/enable",
  tags: ["Identity & access"],
  summary: "Enroll TOTP multi-factor authentication",
  description:
    "Starts TOTP enrollment for the active session. Scan the returned URI with an authenticator app, keep the recovery codes offline, then complete enrollment with the verification operation.",
  security: [{ sessionAuth: [] }],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            password: z.string().min(1),
            method: z.literal("totp"),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      content: {
        "application/json": {
          schema: z.object({
            method: z.literal("totp"),
            totpURI: z.string().url(),
            backupCodes: z.array(z.string()).min(1),
          }),
        },
      },
      description: "TOTP URI and one-time recovery codes",
    },
    401: { description: "An active session and current password are required" },
    503: { description: "Authentication service is unavailable" },
  },
});

const betterAuthTotpVerificationRoute = createRoute({
  method: "post",
  path: "/api/auth/two-factor/verify-totp",
  tags: ["Identity & access"],
  summary: "Complete a TOTP challenge",
  description:
    "Completes either enrollment or an interrupted sign-in. The browser must retain the short-lived Better Auth challenge cookie set by the previous operation.",
  security: [],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            code: z.string().regex(/^\d{6}$/),
            oauth_query: z.string().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      headers: {
        "set-cookie": {
          schema: { type: "string" },
          description: "Authenticated Better Auth session cookie",
        },
      },
      description: "MFA challenge accepted and session created",
    },
    400: { description: "The challenge or TOTP code is invalid" },
    503: { description: "Authentication service is unavailable" },
  },
});

const betterAuthRecoveryCodeRoute = createRoute({
  method: "post",
  path: "/api/auth/two-factor/verify-backup-code",
  tags: ["Identity & access"],
  summary: "Complete a recovery-code challenge",
  description:
    "Completes an interrupted sign-in with one unused recovery code. The browser must retain the short-lived Better Auth challenge cookie set by the previous operation.",
  security: [],
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({
            code: z.string().min(1),
            oauth_query: z.string().optional(),
          }),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      headers: {
        "set-cookie": {
          schema: { type: "string" },
          description: "Authenticated Better Auth session cookie",
        },
      },
      description: "Recovery code accepted and session created",
    },
    400: { description: "The challenge or recovery code is invalid" },
    503: { description: "Authentication service is unavailable" },
  },
});

function authenticationUnavailableResponse(): Response {
  return Response.json(
    {
      error: {
        code: "AUTHENTICATION_UNAVAILABLE",
        message: "Authentication service is unavailable",
      },
    },
    { status: 503 },
  );
}

function registerOpenApiAuthentication(
  app: OpenAPIHono,
  oauthUrls: PublicAuthUrls,
): void {
  app.openAPIRegistry.registerComponent("securitySchemes", "personalApiKey", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "savia_pat",
    description:
      "Personal key restricted to its recording scopes, owner, tenant and deployment",
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "sessionAuth", {
    type: "apiKey",
    in: "cookie",
    name: "savia.session_token",
    description: "First-party Better Auth session cookie",
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "oauth2", {
    type: "oauth2",
    flows: {
      authorizationCode: {
        authorizationUrl: oauthUrls.authorizationUrl,
        tokenUrl: oauthUrls.tokenUrl,
        scopes: oauthScopes,
        "x-usePkce": "SHA-256",
      },
    },
  });
}

function scalarConfiguration(
  client: ScalarOAuthClient,
  document: OpenApiDocument,
  oauthUrls: PublicAuthUrls,
) {
  return {
    content: {
      ...document,
      components: {
        ...document.components,
        securitySchemes: {
          ...document.components?.securitySchemes,
          oauth2: {
            flows: {
              authorizationCode: {
                authorizationUrl: oauthUrls.authorizationUrl,
                tokenUrl: oauthUrls.tokenUrl,
                scopes: oauthScopes,
                "x-scalar-client-id": client.clientId,
                "x-scalar-redirect-uri": client.redirectUri,
                "x-scalar-security-query": [
                  { name: "resource", value: client.resource },
                ],
                "x-usePkce": "SHA-256",
              },
            },
            type: "oauth2",
          },
        },
      },
    },
    authentication: {
      preferredSecurityScheme: "oauth2",
    },
  };
}

async function scalarOAuthClient(
  service?: AuthService,
): Promise<ScalarOAuthClient | undefined> {
  if (!service) return undefined;
  const response = await service.fetch(
    new Request("https://savia-auth.internal/_internal/oauth/scalar-client"),
  );
  if (!response.ok) return undefined;
  const candidate = (await response.json()) as Partial<ScalarOAuthClient>;
  if (
    typeof candidate.clientId !== "string" ||
    typeof candidate.redirectUri !== "string" ||
    typeof candidate.resource !== "string" ||
    !Array.isArray(candidate.scopes)
  ) {
    return undefined;
  }
  return candidate as ScalarOAuthClient;
}

export function createApiShell(
  db: D1Database,
  authenticator?: Authenticator,
  authService?: AuthService,
  oauthResource?: OAuthResourceAuthenticator,
  oauthUrls: PublicAuthUrls = localPublicAuthUrls,
  document = openApiDocument,
  configureMiddleware?: (app: OpenAPIHono) => void,
  options?: { canonicalHost?: string; tenantMcp?: TenantMcpFeatures },
  identityBridgeKey?: string,
  registrationCaptcha?: CaptchaOptions,
): OpenAPIHono {
  const app = new OpenAPIHono({
    defaultHook: (result, context) => {
      if (!result.success) {
        return context.json(
          { error: { code: "VALIDATION_ERROR", message: "Invalid request" } },
          400,
        );
      }
    },
  });

  app.onError((exception, context) => {
    if (isTenantUserCapacityError(exception)) {
      const error = new TenantUserCapacityError();
      return context.json(
        { error: { code: error.code, message: error.message } },
        409,
      );
    }
    if (databaseConflict(exception))
      return context.json(
        {
          error: {
            code: "WRITE_CONFLICT",
            message: "The data changed. Reload and retry.",
          },
        },
        409,
      );
    if (databaseInputFailure(exception))
      return context.json(
        {
          error: {
            code: "INVALID_UNICODE",
            message: "The database cannot store this Unicode value.",
          },
        },
        422,
      );
    if (exception instanceof AccessControlError)
      return context.json(
        { error: { code: exception.code, message: exception.message } },
        exception.status,
      );
    if (exception instanceof RealtimeHubError) return exception.getResponse();
    if (exception instanceof TenantBrandingUploadInProgressError)
      return context.json(
        {
          error: {
            code: "TENANT_BRANDING_UPLOAD_IN_PROGRESS",
            message: exception.message,
          },
        },
        409,
      );
    if (exception instanceof HTTPException)
      return context.json(
        { error: { code: "CRM_SYNC_ERROR", message: exception.message } },
        exception.status,
      );
    if (exception instanceof TenantFileCleanupError)
      return context.json(
        {
          error: {
            code: "TENANT_FILE_CLEANUP_UNAVAILABLE",
            message: exception.message,
          },
        },
        503,
      );
    if (exception instanceof AuthenticationError)
      return authenticationErrorResponse(exception);
    return context.json(
      { error: { code: "INTERNAL_ERROR", message: "Internal server error" } },
      500,
    );
  });
  app.notFound((context) =>
    context.json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404),
  );
  app.use("*", async (context, next) => {
    const bearer = context.req
      .header("authorization")
      ?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (
      bearer?.startsWith("savia_runner_") &&
      !isRunnerExecutionRequest(context.req.raw)
    ) {
      return authenticationErrorResponse(
        new AuthenticationError(
          "AUTHENTICATION_REQUIRED",
          "A Companion Runner credential is limited to Runner execution routes",
        ),
      );
    }
    await next();
  });
  installRequestResultEnvelope(app);
  configureMiddleware?.(app);
  const resolvedAuthService = authService;
  registerOpenApiAuthentication(app, oauthUrls);
  app.openapi(betterAuthPasswordResetRequestRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  app.openapi(betterAuthPasswordResetRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  app.openapi(betterAuthSignInRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  app.openapi(betterAuthTotpEnrollmentRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  app.openapi(betterAuthTotpVerificationRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  app.openapi(betterAuthRecoveryCodeRoute, (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    return resolvedAuthService.fetch(
      new Request(context.req.url, {
        method: "POST",
        headers: publicAuthHeaders(context.req.raw),
        body: JSON.stringify(context.req.valid("json")),
      }),
    );
  });
  const canonicalHost =
    options?.canonicalHost ?? canonicalHostForApi(oauthUrls?.authorizationUrl);
  const baseAuthenticator =
    authenticator ??
    betterAuthAuthenticator(
      resolvedAuthService,
      oauthResource,
      new PersonalApiKeys(db, oauthUrls.personalApiKeyDeploymentId ?? null),
      identityBridgeKey,
    );
  registerAdminOAuthRoutes(
    app,
    db,
    baseAuthenticator,
    resolvedAuthService,
    canonicalHost,
  );
  app.all("/api/auth/*", async (context) => {
    if (!resolvedAuthService) return authenticationUnavailableResponse();
    if (
      impersonationTokenFromRequest(context.req.raw) &&
      isBlockedBetterAuthPathWhileImpersonating(
        context.req.method,
        context.req.path,
      )
    ) {
      return Response.json(
        {
          error: {
            code: "AUTHORIZATION_FORBIDDEN",
            message:
              "This action is disabled while impersonating another user.",
          },
        },
        { status: 403, headers: { "cache-control": "no-store" } },
      );
    }
    // Never forward a caller-supplied identity payload to the authentication UI.
    const headers = publicAuthHeaders(context.req.raw);
    let tenantDuration = 0;
    let registrationDuration = 0;
    if (
      identityBridgeKey?.trim() &&
      ((context.req.method === "POST" &&
        context.req.path === "/api/auth/sign-in/social") ||
        (context.req.method === "GET" &&
          context.req.path === "/api/auth/savia-social/providers"))
    ) {
      const slug = parseTenantSlugFromHostname(
        new URL(context.req.url).hostname,
        canonicalHost,
      );
      const tenant = slug ? await resolveTenantSlug(db, slug) : null;
      if (tenant?.isActive) {
        headers.set("x-savia-social-tenant-id", String(tenant.id));
        headers.set("x-savia-bridge-key", identityBridgeKey);
      }
    }
    // This envelope is created below from the request hostname and is honored
    // by auth only when accompanied by the API's internal bridge key.
    if (
      (context.req.method === "GET" &&
        [
          "/api/auth/login",
          "/api/auth/sso-complete",
          "/api/auth/email-verified",
          "/api/auth/forgot-password",
          "/api/auth/microsoft-email-verification",
          "/api/auth/microsoft-email-verification/verify",
          "/api/auth/chatgpt-email-verification",
          "/api/auth/chatgpt-email-verification/verify",
          "/api/auth/mfa-enroll",
          "/api/auth/consent",
          "/api/auth/oauth-ui.css",
        ].includes(context.req.path)) ||
      (context.req.method === "POST" &&
        [
          "/api/auth/microsoft-email-verification/send",
          "/api/auth/chatgpt-email-verification/send",
        ].includes(context.req.path))
    ) {
      const tenantStartedAt = performance.now();
      let tenantContext: Awaited<
        ReturnType<typeof tenantBrandingContextForRequest>
      > = null;
      try {
        const returnOrigin =
          new URL(context.req.url).hostname === canonicalHost
            ? returnOriginFromRequest(context.req.raw, canonicalHost)
            : undefined;
        const brandingRequest = returnOrigin
          ? new Request(new URL(context.req.path, returnOrigin), {
              headers: { accept: "application/json" },
            })
          : context.req.raw;
        tenantContext = await tenantBrandingContextForRequest(
          db,
          brandingRequest,
          canonicalHost,
        );
        if (tenantContext?.branding)
          headers.set(
            "x-savia-tenant-branding",
            encodeURIComponent(JSON.stringify(tenantContext.branding)),
          );
      } catch {
        // Branding is cosmetic: a failed lookup must not prevent authentication.
      } finally {
        tenantDuration = performance.now() - tenantStartedAt;
      }
      if (
        identityBridgeKey?.trim() &&
        context.req.method === "GET" &&
        ["/api/auth/login", "/api/auth/forgot-password"].includes(
          context.req.path,
        )
      ) {
        const tenant = tenantContext?.tenant;
        if (tenant) {
          headers.set("x-savia-tenant-email-id", String(tenant.id));
          headers.set("x-savia-bridge-key", identityBridgeKey);
          if (
            context.req.path === "/api/auth/login" &&
            registrationCaptcha &&
            new URL(context.req.url).hostname !== canonicalHost
          ) {
            const registrationStartedAt = performance.now();
            try {
              const effective = (await registrationBridge(
                resolvedAuthService,
                identityBridgeKey,
                tenant.id,
                "GET",
                undefined,
                true,
              )) as Parameters<typeof registrationReadiness>[1] & {
                passwordAllowed?: boolean;
              };
              const ready = registrationReadiness(
                registrationCaptcha,
                effective,
              );
              if (
                ready.registrationReady &&
                effective.passwordAllowed === true &&
                registrationCaptcha.rateLimiter
              )
                headers.set("x-savia-registration-ready", "true");
            } catch {
              // Registration preflight is fail-closed: omit its trusted header.
            } finally {
              registrationDuration = performance.now() - registrationStartedAt;
            }
          }
        }
      }
    }
    const authStartedAt = performance.now();
    const upstream = await resolvedAuthService.fetch(
      new Request(context.req.raw, { headers }),
    );
    const authDuration = performance.now() - authStartedAt;
    const responseHeaders = new Headers(upstream.headers);
    const timing = [
      `tenant_context;dur=${tenantDuration.toFixed(1)}`,
      `registration_preflight;dur=${registrationDuration.toFixed(1)}`,
      `auth_roundtrip;dur=${authDuration.toFixed(1)}`,
    ].join(", ");
    const existingTiming = responseHeaders.get("server-timing");
    responseHeaders.set(
      "server-timing",
      existingTiming ? `${existingTiming}, ${timing}` : timing,
    );
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  });
  if (oauthResource) {
    app.get("/.well-known/oauth-protected-resource", async (context) =>
      context.json(
        await protectedResourceMetadata(oauthResource.configuration),
      ),
    );
  }
  const anonymousRegistration = (path: string) =>
    ["/v1/public/registration", "/v1/public/registration/challenge"].includes(
      path,
    );
  const runnerAwareAuthenticator: Authenticator = {
    async recordSuccessfulUse(actor) {
      if (actor.credential?.kind !== "companion-runner")
        await baseAuthenticator.recordSuccessfulUse?.(actor);
    },
    async authenticate(request, database) {
      const runnerActor = await authenticateRunnerCredential(request, database);
      if (runnerActor) return runnerActor;
      return scopeMcpActor(
        request,
        await baseAuthenticator.authenticate(request, database),
      );
    },
  };
  const authenticate = authenticationMiddleware(
    db,
    runnerAwareAuthenticator,
    canonicalHost,
  );
  app.use("/v1/*", (context, next) =>
    anonymousRegistration(context.req.path)
      ? next()
      : authenticate(context, next),
  );
  app.use("/api/assistant/*", authenticate);
  app.use("/api/lookups/*", authenticate);
  if (canonicalHost) {
    const guard = tenantHostGuard(db, canonicalHost);
    app.use("/v1/*", (context, next) =>
      anonymousRegistration(context.req.path) ? next() : guard(context, next),
    );
    app.use("/api/assistant/*", guard);
    app.use("/api/lookups/*", guard);
  }
  registerTenantMcpRoutes(
    app,
    db,
    runnerAwareAuthenticator,
    resolvedAuthService,
    new URL(oauthUrls.authorizationUrl).origin,
    oauthResource?.configuration.resource,
    options?.tenantMcp,
  );
  registerPersonalApiKeyRoutes(
    app,
    new PersonalApiKeys(db, oauthUrls.personalApiKeyDeploymentId ?? null),
    new URL(oauthUrls.authorizationUrl).origin,
  );
  registerHealthRoute(app, db);
  // Generate only after the rest of the app has registered its routes. Keep
  // the static contract as text, never a Response, stream or OAuth client.
  let contract: { count: number; json: string } | undefined;
  function openApiJson() {
    const count = app.openAPIRegistry.definitions.length;
    if (contract?.count !== count) {
      const json = JSON.stringify(app.getOpenAPI31Document(document));
      contract = { count, json };
    }
    return contract.json;
  }
  app.get("/openapi.json", (context) => {
    try {
      return context.body(openApiJson(), 200, {
        "content-type": "application/json",
      });
    } catch (error) {
      return context.json(error, 500);
    }
  });
  app.get("/docs", async (context) => {
    const client = await scalarOAuthClient(resolvedAuthService);
    if (!client) return authenticationUnavailableResponse();
    return Scalar(() =>
      scalarConfiguration(
        client,
        JSON.parse(openApiJson()) as OpenApiDocument,
        oauthUrls,
      ),
    )(context, async () => {});
  });

  return app;
}
