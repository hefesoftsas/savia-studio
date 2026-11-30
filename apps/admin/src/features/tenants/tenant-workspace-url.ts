import {
  buildTenantOrigin,
  KNOWN_CANONICAL_HOSTS,
  normalizeTenantSlug,
  parseTenantSlugFromHostname,
} from "@savia/tenant-host";

export function hostedPlatformHostname(hostname: string): string | undefined {
  return KNOWN_CANONICAL_HOSTS.find(
    (host) =>
      hostname === host ||
      (hostname.endsWith(`.${host}`) &&
        parseTenantSlugFromHostname(hostname, host) !== null),
  );
}

export function tenantWorkspaceUrl(slug: unknown, hostname: string) {
  const tenantSlug = normalizeTenantSlug(slug);
  const platform = hostedPlatformHostname(hostname);
  if (tenantSlug && platform) return buildTenantOrigin(tenantSlug, platform);
}
