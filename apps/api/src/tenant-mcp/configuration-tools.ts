import { z } from "@hono/zod-openapi";
import type { SaviaAgentScreen } from "@savia/release-catalog/agent-tools";
import type { Tool } from "./catalog";
import { object } from "./tool-input";

const providers = z.object({
  data: z.array(
    z.object({
      id: z.string().max(64),
      kind: z.literal("personal-integration-provider"),
      attributes: z.object({
        displayName: z.string().max(200),
        capabilities: z.array(z.string().max(100)).max(50),
      }),
    }),
  ),
});
const geocoding = z.object({
  geoapifyConfigured: z.boolean(),
  geoapifyStored: z.boolean(),
});
const model = z.string().max(160).nullable();
const tenantSetting = z.object({
  scope: z.literal("tenant"),
  tenantId: z.number().int().positive(),
  keyState: z.enum([
    "configured",
    "inherited",
    "deployment_fallback",
    "not_configured",
  ]),
  model,
  allowedModels: z.array(z.string().max(160)).max(100).nullable().optional(),
  transcriptionModel: model.optional(),
  transcriptionEndpoint: z
    .enum(["audio/transcriptions", "chat/completions"])
    .nullable()
    .optional(),
  summaryModel: model.optional(),
  imageGenerationModel: model.optional(),
  speechModel: model.optional(),
});
const configuration = z.object({ tenants: z.array(z.unknown()) });

/** Readiness and directory metadata only. The handlers retain their normal
 * authorization, and projections discard credentials and unrelated scopes. */
export function configurationTools(
  prefix: string,
  tenantId: number,
  manager: boolean,
  assistantEnabled: boolean,
  screen?: SaviaAgentScreen,
): Tool[] {
  const tools: Tool[] = [];
  function add(
    name: string,
    description: string,
    path: string,
    project: (data: unknown) => unknown,
  ) {
    tools.push({
      id: `GET ${path}`,
      name: `savia_${name}`,
      description,
      group: "Configuration",
      method: "GET",
      path,
      write: false,
      inputSchema: object(),
      project,
    });
  }
  if (!screen || screen === "integrations")
    add(
      "list_integration_providers",
      "List integration provider names and supported capabilities. This directory does not include personal connections or data.",
      "/v1/personal-integrations/providers",
      (data) => ({
        data: providers.parse(data).data.map(({ id, attributes }) => ({
          id,
          name: attributes.displayName,
          capabilities: attributes.capabilities,
        })),
      }),
    );
  if (manager && (!screen || screen === "service-credentials"))
    add(
      "read_geocoding_status",
      "Read whether geocoding is configured and stored for this workspace. No key material is returned.",
      `${prefix}/settings/geocoding`,
      (data) => geocoding.parse(data),
    );
  if (
    manager &&
    assistantEnabled &&
    tenantId > 0 &&
    (!screen || screen === "assistant-configuration")
  )
    add(
      "read_assistant_configuration",
      "Read this workspace's assistant model settings and whether it has its own credential. Global settings and other workspaces are omitted.",
      "/v1/assistant/configuration",
      (data) => {
        const entries = configuration.parse(data).tenants;
        const setting = entries
          .map((entry) => tenantSetting.safeParse(entry))
          .find((entry) => entry.success && entry.data.tenantId === tenantId);
        if (!setting?.success)
          return {
            data: { tenantId, overrideConfigured: false, settings: null },
          };
        const { keyState, scope, tenantId: _id, ...settings } = setting.data;
        return {
          data: {
            tenantId,
            overrideConfigured: true,
            tenantCredentialConfigured: keyState === "configured",
            settings,
          },
        };
      },
    );
  return tools;
}
