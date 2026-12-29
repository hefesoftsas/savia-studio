import { tenantDomainForHost } from "@savia/tenant-host";

type WorkspaceHint = {
  expectedHost?: unknown;
  canonicalHost?: unknown;
};

/** Keep the deployment and port fixed. Never navigate to a URL supplied as a
 * hostname, another deployment, a reserved slug, or a deeper subdomain. */
function workspaceOrigin(
  current: URL,
  hostname: unknown,
  canonicalHost: unknown,
): string | undefined {
  if (current.protocol !== "https:" || typeof hostname !== "string") return;
  const domain =
    tenantDomainForHost(current.hostname) ??
    (typeof canonicalHost === "string"
      ? tenantDomainForHost(current.hostname, canonicalHost)
      : undefined);
  if (!domain || tenantDomainForHost(hostname, domain) !== domain) return;
  const target = new URL(current.origin);
  target.hostname = hostname;
  if (target.hostname !== hostname) return;
  return target.origin;
}

/** OAuth always lands on the configured canonical callback host. */
export function callbackWorkspaceOrigin(current: URL, value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return;
  const target = new URL(value);
  if (target.origin !== value) return;
  if (value === current.origin) return value;
  const origin = workspaceOrigin(current, target.hostname, current.hostname);
  if (origin === value) return origin;
}

export function workspaceRedirectUrl(current: URL, details: unknown) {
  const hint = details as WorkspaceHint | null;
  const origin = workspaceOrigin(
    current,
    hint?.expectedHost,
    hint?.canonicalHost,
  );
  if (!origin || origin === current.origin) return;
  // Do not carry arbitrary tenant IDs, OAuth parameters or records between hosts.
  const route = current.hash === "#/users" ? "#/users" : "#/my-day";
  return `${origin}/${route}`;
}
