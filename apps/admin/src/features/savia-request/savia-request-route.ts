export function isSaviaRequestPath(pathname: string): boolean {
  return /^\/savia-request(?:\/docs)?\/?$/i.test(pathname);
}

export function readSaviaRequestTenantId(search: string): number | undefined {
  const values = new URLSearchParams(search).getAll("tenantId");
  if (values.length !== 1 || !/^[1-9]\d*$/.test(values[0])) return;
  const id = Number(values[0]);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function saviaRequestHref(tenantId?: number): string {
  return tenantId === undefined
    ? "/savia-request"
    : `/savia-request?tenantId=${tenantId}`;
}

export function keepSaviaRequestTenant(target: string, tenantId?: number) {
  if (tenantId === undefined) return target;
  const [path, search] = target.split("?", 2);
  const params = new URLSearchParams(search);
  params.set("tenantId", String(tenantId));
  return `${path}?${params}`;
}
