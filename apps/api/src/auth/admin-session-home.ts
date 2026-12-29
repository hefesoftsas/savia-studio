import { tenantDomainForHost } from "@savia/tenant-host/tenant-host";
import { resolveImpersonatedActor } from "./impersonation";
import { AuthenticationError, type Authenticator } from "./types";
import { workspaceHome } from "./workspace-host";

export type AdminSessionHome = {
  origin: string;
  domain: string;
  tenantId?: number;
};

/** Validate the exact grant being exchanged. A shared provider cookie may
 * belong to another account or tab and cannot establish this grant's owner. */
export async function adminSessionHome(
  db: D1Database,
  authenticator: Authenticator,
  request: Request,
  accessToken: string,
  redirectUri: string,
  canonicalHost: string,
): Promise<AdminSessionHome | undefined> {
  const callback = new URL(redirectUri);
  const domain = tenantDomainForHost(callback.hostname, canonicalHost);
  if (!domain || callback.protocol !== "https:") return;
  const identityRequest = new Request(new URL("/v1/identity/me", callback), {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const owner = await authenticator.authenticate(identityRequest, db);
  if (!owner)
    throw new AuthenticationError(
      "AUTHENTICATION_REQUIRED",
      "An active session is required",
    );
  const resolved = await resolveImpersonatedActor(db, request, owner);
  if (resolved.expired)
    throw new AuthenticationError(
      "IMPERSONATION_EXPIRED",
      "The impersonation session has expired or ended.",
    );
  const home = await workspaceHome(db, resolved.actor, domain);
  if (!home)
    throw new AuthenticationError(
      "AUTHORIZATION_FORBIDDEN",
      "The workspace for this account is unavailable.",
    );
  callback.hostname = home.hostname;
  return { origin: callback.origin, domain, tenantId: home.tenantId };
}
