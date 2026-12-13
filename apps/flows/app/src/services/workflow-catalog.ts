import type {
  CreateWorkflowRequest,
  CreateWorkflowResponse,
  ListWorkflowsResponse,
  GetWorkflowResponse,
  UpdateWorkflowRequest,
  UpdateWorkflowResponse,
  DeleteWorkflowResponse,
  WorkflowWithMetadata,
} from "@savia/flows-types";
import useSWR from "swr";

import { useAuth } from "@/components/auth-context";
import { makeOrgRequest } from "./utils";

// Keep execution and WebSocket code out of the dashboard's startup graph.
export const WORKFLOWS_ENDPOINT = "/workflows";

/**
 * Hook to list all workflows for the current organization
 */
export const useWorkflows = (): {
  workflows: WorkflowWithMetadata[];
  workflowsError: Error | null;
  isWorkflowsLoading: boolean;
  mutateWorkflows: () => Promise<any>;
} => {
  const { organization } = useAuth();
  const orgId = organization?.id;

  // Create a unique SWR key that includes the organization ID
  const swrKey = orgId ? `/${orgId}${WORKFLOWS_ENDPOINT}` : null;

  const { data, error, isLoading, mutate } = useSWR(
    swrKey,
    swrKey && orgId
      ? async () => {
          const response = await makeOrgRequest<ListWorkflowsResponse>(
            orgId,
            WORKFLOWS_ENDPOINT,
            "",
          );
          return response.workflows;
        }
      : null,
  );

  return {
    workflows: data || [],
    workflowsError: error || null,
    isWorkflowsLoading: isLoading,
    mutateWorkflows: mutate,
  };
};

/**
 * Create a new workflow for the current organization
 */
export const createWorkflow = async (
  request: CreateWorkflowRequest,
  orgId: string,
): Promise<WorkflowWithMetadata> => {
  const response = await makeOrgRequest<CreateWorkflowResponse>(
    orgId,
    WORKFLOWS_ENDPOINT,
    "",
    {
      method: "POST",
      body: JSON.stringify(request),
    },
  );

  return response;
};

/**
 * Update an existing workflow
 */
export const updateWorkflow = async (
  id: string,
  request: UpdateWorkflowRequest,
  orgId: string,
): Promise<WorkflowWithMetadata> => {
  const response = await makeOrgRequest<UpdateWorkflowResponse>(
    orgId,
    WORKFLOWS_ENDPOINT,
    `/${id}`,
    {
      method: "PUT",
      body: JSON.stringify(request),
    },
  );

  return response;
};

/**
 * Get a workflow by ID
 */
export const getWorkflow = async (
  id: string,
  orgId: string,
): Promise<WorkflowWithMetadata> => {
  return await makeOrgRequest<GetWorkflowResponse>(
    orgId,
    WORKFLOWS_ENDPOINT,
    `/${id}`,
  );
};

/**
 * Delete a workflow by ID
 */
export const deleteWorkflow = async (
  id: string,
  orgId: string,
): Promise<DeleteWorkflowResponse> => {
  return await makeOrgRequest<DeleteWorkflowResponse>(
    orgId,
    WORKFLOWS_ENDPOINT,
    `/${id}`,
    {
      method: "DELETE",
    },
  );
};
