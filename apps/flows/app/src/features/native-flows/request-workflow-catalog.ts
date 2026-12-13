import { nativeWorkflowRequest } from "@/services/native-workflow-service";

export type RequestWorkflowAction = {
  flowId: string;
  name: string;
  versionId: string;
  inputs: string[];
  live?: { id: string; revision: string; name: string }[];
};

export function loadRequestWorkflowCatalog(
  organizationId: string,
): Promise<{ actions: RequestWorkflowAction[] }> {
  return nativeWorkflowRequest(organizationId, "/request-catalog");
}
