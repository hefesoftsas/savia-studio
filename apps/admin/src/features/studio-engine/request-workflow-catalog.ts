import { apiFetch } from "./api";
import { getStudioRuntime } from "./runtime";

export type RequestWorkflowAction = {
  flowId: string;
  name: string;
  versionId: string;
  inputs: string[];
  live?: { id: string; revision: string; name: string }[];
};

export async function loadRequestWorkflowCatalog(
  tenantId: number,
): Promise<RequestWorkflowAction[]> {
  const transport = getStudioRuntime().connectorTransport;
  if (!transport) throw new Error("Savia Request catalog is unavailable.");
  const query = new URLSearchParams({ tenant: `tenant:${tenantId}` });
  const result = await apiFetch<{ actions: RequestWorkflowAction[] }>(
    `/catalog?${query}`,
    { method: "GET" },
    transport,
  );
  return result.actions;
}
