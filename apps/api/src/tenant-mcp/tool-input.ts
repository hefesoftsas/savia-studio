import { agentRecordId } from "@savia/release-catalog/agent-tools";
import { z } from "@hono/zod-openapi";

export type Json = Record<string, unknown>;
export type Schema = {
  type: "object";
  properties: Json;
  required?: string[];
  additionalProperties: boolean;
};

export const object = (
  properties: Json = {},
  required: string[] = [],
): Schema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const pathId = {
  type: "string",
  minLength: 1,
  maxLength: 200,
  pattern: "^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$",
};

// Only host-built record paths use the broader single-segment identifier.
// Other path parameters (like a relation or view ID) keep their strict syntax.
const { $schema, ...recordId } = z.toJSONSchema(agentRecordId, {
  target: "draft-7",
});
export { recordId };
