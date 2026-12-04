import { saviaAgentNodeId } from "@savia/flows-runtime/nodes/agent/savia-agent-node";
import type { Node } from "@savia/flows-types";
import type { Bindings } from "../context";
import { authorizeEditorCommand } from "../editor-authorizer";

export function hasSaviaAgent(nodes: readonly Pick<Node, "type">[]): boolean {
  return nodes.some((node) => node.type === saviaAgentNodeId);
}

export async function fingerprintWorkflowData(data: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function resolveScheduledInferencePrincipal(
  env: Bindings,
  workflowId: string,
  organizationId: string,
  workflowFingerprint: string,
): Promise<string | undefined> {
  const authorization = await env.DB.prepare(
    `SELECT principal_id FROM savia_scheduled_inference_authorities
     WHERE workflow_id = ? AND organization_id = ? AND workflow_fingerprint = ?`,
  ).bind(workflowId, organizationId, workflowFingerprint)
    .first<{ principal_id: string }>();
  if (!authorization) return;
  const userId = authorization.principal_id;
  if (await authorizeEditorCommand(env, { userId, organizationId, workflowId }))
    return userId;
}
