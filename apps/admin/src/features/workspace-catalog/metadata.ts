type CollectionSource = { kind?: unknown; sourceId?: unknown };
export type CollectionCountMetadata = {
  collection?: CollectionSource;
  business?: unknown;
  requestPage?: unknown;
};

export function isHubspotCollection(source?: CollectionSource): boolean {
  return source?.kind === "crm" && source.sourceId === "hubspot";
}

export function studioCollectionCount(
  studio: CollectionCountMetadata | undefined,
  count: unknown,
  hubspotTotal?: number,
): number | undefined {
  if (studio?.requestPage || studio?.business) return undefined;
  const source = studio?.collection;
  if (source?.kind && !isHubspotCollection(source)) return undefined;
  const total = isHubspotCollection(source) ? hubspotTotal : count;
  const numeric =
    typeof total === "string" && total.trim() ? Number(total) : total;
  return typeof numeric === "number" &&
    Number.isSafeInteger(numeric) &&
    numeric >= 0
    ? numeric
    : undefined;
}

const TENANT_API_ID_PATTERN = /^\/v1\/(?:studio|dynamic-crm)\/(\d+)$/;
const TENANT_API_PREFIX_PATTERN = /^\/v1\/(?:studio|dynamic-crm)\/.+$/;

/**
 * Numeric agency id from an agency workspace API base. Canonical is
 * `/v1/studio/:id`; `/v1/dynamic-crm/:id` stays as a legacy alias.
 */
export function matchTenantApiBasePath(
  apiBasePath: string | undefined,
): string | undefined {
  if (!apiBasePath) return undefined;
  return TENANT_API_ID_PATTERN.exec(apiBasePath)?.[1];
}

/** Agency workspace API base (any scope id), both prefixes. */
export function isTenantApiBasePath(apiBasePath: string | undefined): boolean {
  return (
    typeof apiBasePath === "string" &&
    TENANT_API_PREFIX_PATTERN.test(apiBasePath)
  );
}
