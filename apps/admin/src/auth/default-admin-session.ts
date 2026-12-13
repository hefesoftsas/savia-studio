import { readVerificationScope } from "../local-data/session";
import { BetterAuthOAuthSession } from "./better-auth-oauth-session";

export const adminApiUrl =
  import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin;

let remoteSession: BetterAuthOAuthSession | undefined;

export function getDefaultAdminRemoteSession(): BetterAuthOAuthSession {
  return (remoteSession ??= new BetterAuthOAuthSession({
    apiUrl: adminApiUrl,
  }));
}

export async function prepareDefaultAdminSession(): Promise<void> {
  if (
    new URL(adminApiUrl, window.location.origin).origin !==
    window.location.origin
  )
    return;
  await getDefaultAdminRemoteSession().prepareInitialRefresh(
    () => readVerificationScope(adminApiUrl),
    () => window.dispatchEvent(new Event("savia:startup-identity-response")),
  );
}
