export function workflowHref(tenant: string, id?: string) {
  const number = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
  if (!number) return undefined;
  const query = new URLSearchParams({ tenantId: number });
  if (id) query.set("workflowId", id);
  return "#/savia-flows?" + query;
}
export function saviaFlowsFramePath(tenantId: number, params: URLSearchParams) {
  const id = params.get("workflowId");
  return params.get("tenantId") === String(tenantId) &&
    id &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(id)
    ? `/flows-ui/org/tenant:${tenantId}/native-flows/${id}`
    : "/flows-ui/";
}
