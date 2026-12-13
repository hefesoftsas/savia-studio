import { z } from "zod";
import type { RequestFlow } from "./types";

const text = z.string();
const fields = z.record(text, text);
// Private records can outlive the editor version that wrote them.
const draftSchema: z.ZodType<RequestFlow> = z.object({
  id: text,
  name: text,
  description: text,
  folderPath: text.optional(),
  provider: text.optional(),
  kind: text.optional(),
  resultPrefix: text.optional(),
  allowedOrigins: text.array().optional(),
  customized: z.boolean().optional(),
  hasPlatformDefault: z.boolean().optional(),
  input: fields,
  versions: z.array(z.object({ id: text, created_at: text })),
  variables: z.array(
    z.object({
      key: text,
      value: text,
      secret: z.boolean(),
      required: z.boolean().optional(),
      configured: z.boolean().optional(),
      overridden: z.boolean().optional(),
      hasPlatformDefault: z.boolean().optional(),
      draft: z
        .object({
          id: text,
          originalKey: text.optional(),
          originalSecretConfigured: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
  steps: z.array(
    z.object({
      id: text,
      name: text,
      method: text,
      url: text,
      headers: fields,
      body: text,
      pre: text,
      post: text,
      bodyType: text.optional(),
      connectionId: text.optional(),
      sourcePath: text.optional(),
      mock: z
        .object({
          status: z.number(),
          body: text,
          contentType: z.enum([
            "application/json",
            "text/plain",
            "application/xml",
          ]),
        })
        .optional(),
      outputs: z.array(z.object({ key: text, path: text })).optional(),
      checks: z
        .array(
          z.object({
            kind: z.enum(["exists", "equals", "status"]),
            path: text,
            expected: text,
          }),
        )
        .optional(),
      auth: z.object({ username: text, password: text }).optional(),
      cache: z
        .object({
          enabled: z.boolean(),
          ttlSeconds: z.number(),
          scope: z.enum(["public", "tenant", "connection"]),
        })
        .optional(),
      oauth: z
        .object({
          authorizationUrl: text.optional(),
          redirectUri: text.optional(),
          tokenUrl: text,
          clientIdKey: text,
          clientSecretKey: text,
          scope: text.optional(),
        })
        .optional(),
    }),
  ),
});

export function readPrivateDraft(value: unknown, flowId: string) {
  const parsed = draftSchema.safeParse(value);
  if (!parsed.success || parsed.data.id !== flowId) return;
  for (const variable of parsed.data.variables)
    if (variable.secret) variable.value = "";
  return parsed.data;
}
