export function collectionHref(
  ref: { domain: string; collection: string },
  record?: string,
) {
  const tenantId = /^\/v1\/studio\/(\d+)$/.exec(ref.domain)?.[1];
  if (!tenantId) return "#/studio";
  return `#/studio?${new URLSearchParams({ tenantId, object: ref.collection, ...(record ? { record } : {}) })}`;
}
