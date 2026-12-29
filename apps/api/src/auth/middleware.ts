import type { Context, MiddlewareHandler } from "hono";
import {
  cookieDomainForHost,
  DEFAULT_CANONICAL_HOST,
} from "@savia/tenant-host/tenant-host";
import {
  clearImpersonationCookies,
  isBlockedWhileImpersonating,
  resolveImpersonatedActor,
} from "./impersonation";
import type { Authenticator } from "./types";
import { AuthenticationError, type AppActor } from "./types";

export function authenticationErrorResponse(
  error: AuthenticationError,
  headers?: Headers,
): Response {
  const status =
    error.code === "IDENTITY_EMAIL_CONFLICT"
      ? 409
      : error.code === "AUTHENTICATION_UNAVAILABLE" ||
          error.code === "VERIFICATION_EMAIL_UNAVAILABLE" ||
          error.code === "PASSWORD_RESET_EMAIL_UNAVAILABLE"
        ? 503
        : error.code === "AUTHORIZATION_FORBIDDEN" ||
            error.code === "INSUFFICIENT_SCOPE" ||
            error.code === "MFA_ENROLLMENT_REQUIRED"
          ? 403
          : 401;
  return Response.json(
    { error: { code: error.code, message: error.message } },
    { status, headers },
  );
}

export function authenticationMiddleware(
  d1: D1Database,
  authenticator: Authenticator,
  canonicalHost: string = DEFAULT_CANONICAL_HOST,
): MiddlewareHandler {
  return async (context, next) => {
    try {
      const realActor = await authenticator.authenticate(context.req.raw, d1);
      if (!realActor)
        throw new AuthenticationError(
          "AUTHENTICATION_REQUIRED",
          "An active session is required",
        );
      const isStoppingImpersonation =
        context.req.method.toUpperCase() === "DELETE" &&
        context.req.path === "/v1/identity/impersonation";
      const resolved = await resolveImpersonatedActor(
        d1,
        context.req.raw,
        realActor,
      );
      if (resolved.expired && !isStoppingImpersonation) {
        const headers = new Headers({ "cache-control": "no-store" });
        const domain = cookieDomainForHost(
          new URL(context.req.url).hostname,
          canonicalHost,
        );
        for (const cookie of clearImpersonationCookies(
          context.req.url,
          domain,
        )) {
          headers.append("set-cookie", cookie);
        }
        return Response.json(
          {
            error: {
              code: "IMPERSONATION_EXPIRED",
              message: "The impersonation session has expired or ended.",
            },
          },
          { status: 401, headers },
        );
      }
      const actor = resolved.actor;
      // The host guard must still see the target during exit. Only the
      // stop handler needs the authenticated owner to end the session.
      if (isStoppingImpersonation) context.set("impersonationOwner", realActor);
      if (
        actor?.impersonation &&
        isBlockedWhileImpersonating(context.req.method, context.req.path)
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
      (context as Context & { set(key: "actor", value: AppActor): void }).set(
        "actor",
        actor,
      );
      await next();
      if (context.res.status >= 200 && context.res.status < 300)
        await authenticator.recordSuccessfulUse?.(realActor).catch(() => {});
    } catch (exception) {
      if (exception instanceof AuthenticationError)
        return authenticationErrorResponse(exception);
      throw exception;
    }
  };
}

export function actorFromContext(context: Context): AppActor {
  const actor = (context as Context & { get(key: "actor"): AppActor }).get(
    "actor",
  );
  if (!actor) throw new Error("Authentication middleware did not set an actor");
  return actor;
}

export function impersonationOwnerFromContext(context: Context): AppActor {
  return context.get("impersonationOwner") ?? actorFromContext(context);
}

export function requirePlatformAdministrator(actor: AppActor): void {
  if (actor.globalRoles.includes("platform_admin")) return;
  throw new AuthenticationError(
    "AUTHORIZATION_FORBIDDEN",
    "A platform administrator role is required",
  );
}
