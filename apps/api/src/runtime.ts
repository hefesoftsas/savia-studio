import { PersonalIntegrationOperations } from "./personal-integrations/operations";
import { createPersonalIntegrationRepository } from "./personal-integrations/repository";
import type { ChannelOperationDependencies } from "./assistant/operation-adapter";
import { cleanupWhatsappMedia } from "./whatsapp/media-input";
import { CompanionSessions } from "./companion/sessions";
import { CompanionSessionJobs } from "./companion/session-jobs";
import {
  cleanupRunnerTranscription,
  createRunnerTranscription,
} from "./companion-runner/transcription";
import { executeCompanionInference } from "./companion-runner/inference";
import { CompanionService, CompanionError } from "./companion/service";
import { runJiraPrivacyMaintenance } from "./personal-integrations/jira-privacy-runtime";
import { runtimePluginRegistryForTenant } from "./studio/plugin-registry-config";
import { createCollectionGateway } from "./studio/collection-gateway";
import { remoteMcpResponse } from "./mcp-gateway";
import { maintainRecordHistory } from "@savia/studio-server/record-history-storage";
import {
  cleanDeletedAttachmentObjects,
  purgeExpiredTemporaryAttachments,
} from "@savia/studio-server/attachment-deletions";
import { purgeStudioAudit } from "@savia/studio-server/audit-retention";
import { purgeExpiredQuoteAuthorizations } from "./public-forms/agent-cleanup";
import { createApp } from "./app";
import { createRuntimeRouter } from "./runtime-router";
import { createRealtimeHubClient } from "./realtime/hub-client";
import { dispatchRealtimeOutbox, pruneRealtimeOutbox } from "./realtime/outbox";
import { runPluginMonitors } from "./studio/plugin-monitors";
import {
  mayCreateNotices,
  runScheduledInboxAndPush,
  wakeWebPush,
} from "./web-push/background";
import {
  nativeExecutionPolicyFromEnvironment,
  runScheduledWorkflows,
} from "./workflows";
import { dispatchSaviaCollectionEvents } from "./savia-flows/event-dispatch";
import { AssistantConfigurationRepository } from "./assistant/configuration";
import { PersonalActionPayloadCipher } from "./assistant/personal-action-payload";
import { SaviaAssistantService } from "./assistant/service";
import type { AuthService } from "./auth/better-auth";
import { oauthResourceAuthenticator } from "./auth/runtime";
import { importAuthNoticeEvents } from "./auth/notification-events";
import {
  crmRoutesFromEnvironment,
  nangoConfigurationFromEnvironment,
  type CrmSecrets,
} from "./external-crm/runtime";
import {
  whatsappNangoConfigurationFromEnvironment,
  whatsappRoutesFromEnvironment,
  whatsappInboundFromEnvironment,
  whatsappWebhookSettings,
  type WhatsappSecrets,
} from "./whatsapp/runtime";
import {
  runWhatsappEventLanes,
  runWhatsappScheduledLanes,
} from "./whatsapp/scheduler";
import {
  isWhatsappRecoveryTick,
  recoverWhatsappScopes,
  usesWhatsappEvents,
  wakeWhatsappInput,
  wakeWhatsappScope,
  type WhatsappQueueScope,
} from "./whatsapp/queue";
import { cleanupChannelState } from "./whatsapp/channel-cleanup";
import { WhatsappChannelRepository } from "./whatsapp/channel-repository";
import {
  createSqlBridgeClient,
  sqlBridgeFromEnvironment,
  type SqlBridgeClient,
  type SqlBridgeSecrets,
} from "./studio/sql-bridge";
import type { R2SigningCredentials } from "./lib/r2-presign";
import { createPersonalIntegrationNangoClient } from "./personal-integrations/nango";
import { createZoomMeetingService } from "./personal-integrations/zoom";
import { createBookingCalendarAdapter } from "./bookings/calendar";
import { runBookingJobs } from "./bookings/jobs";
import { createPersonalIntegrationProviderRegistry } from "./personal-integrations/providers";
import { publicAuthUrls } from "./public-origin";
import {
  connectorExecutorFromEnvironment,
  extensionConnectionsEncryptionKeyFromEnvironment,
  type ConnectorGatewayEnvironment,
} from "./studio/connector-executor";
import { createPublicQuoteAdapter } from "./public-forms/quote-adapter";
import { isLocalPublicOrigin } from "./public-forms/captcha";
import { createShlinkShortener } from "./public-forms/shortener";
import type { PersonalIntegrationRouteDependencies } from "./routes/personal-integrations";
import { publishRealtime } from "./realtime/hub-client";
import { tenantRoom } from "./realtime/protocol";
import { betterAuthUserAdministrator } from "./auth/better-auth";
export { oauthResourceAuthenticator } from "./auth/runtime";
export {
  crmClientFromEnvironment,
  crmRoutesFromEnvironment,
  nangoConfigurationFromEnvironment,
  type CrmSecrets,
} from "./external-crm/runtime";
export {
  whatsappNangoConfigurationFromEnvironment,
  whatsappRoutesFromEnvironment,
  type WhatsappSecrets,
} from "./whatsapp/runtime";

type AttachmentSecrets = {
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
};

type AuthServiceBinding = {
  AUTH?: AuthService;
  SAVIA_API_RESOURCE?: string;
  SAVIA_OAUTH_ISSUER?: string;
  SAVIA_PUBLIC_ORIGIN?: string;
};

type AssistantSecrets = {
  SAVIA_REQUEST?: import("./routes/savia-request").SaviaRequestService;
  STUDIO_INTEGRATION_KEY?: string;
  CRM_INTEGRATION_KEY?: string;
  ASSISTANT_SETTINGS_ENCRYPTION_KEY?: string;
  SAVIA_MCP_URL?: string;
  SAVIA_MCP_SHARED_SECRET?: string;
  SAVIA_INTERNAL_BRIDGE_KEY?: string;
  MCP?: { fetch: typeof fetch };
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
};

export type RuntimeEnvironment = {
  COMPANION_ENABLED?: string;
  COMPANION_STT_MODEL?: string;
  REALTIME_OUTBOX_RECOVERY_ENABLED?: string;
  SAVIA_WORKFLOW_ONLY_SCHEDULE?: string;
  PLUGIN_REGISTRY_TENANTS?: string;
  DB: D1Database;
  DOCUMENTS: R2Bucket;
  REALTIME_HUB?: DurableObjectNamespace;
  WHATSAPP_DISPATCHER?: DurableObjectNamespace;
  REALTIME_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  SHLINK_SERVER_URL?: string;
  SHLINK_API_KEY?: string;
  SAVIA_DISABLE_CAPTCHA?: string;
  SAVIA_MOCK_QUOTES?: string;
  PUBLIC_FORMS_RATE_LIMITER?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
  SAVIA_REQUEST?: import("./routes/savia-request").SaviaRequestService;
  SAVIA_FLOWS?: import("./routes/savia-flows").SaviaFlowsService;
  SAVIA_FLOWS_BRIDGE_SECRET?: string;
  CLOUDFLARE_ENV?: string;
  SAVIA_FLOWS_LOCAL_ONLY?: string;
  SAVIA_FLOWS_EXECUTION_ENABLED?: string;
  SAVIA_FLOWS_QUOTAS_ENABLED?: string;
  SAVIA_MAINTENANCE?: string;
  SAVIA_FLOWS_EXTERNAL_SERVICES_ENABLED?: string;
} & AttachmentSecrets &
  AuthServiceBinding &
  AssistantSecrets &
  CrmSecrets &
  WhatsappSecrets &
  SqlBridgeSecrets &
  ConnectorGatewayEnvironment;

export { sqlBridgeFromEnvironment } from "./studio/sql-bridge";

export function personalIntegrationRoutesFromEnvironment(
  environment: CrmSecrets & Pick<AssistantSecrets, "SAVIA_MCP_SHARED_SECRET">,
): PersonalIntegrationRouteDependencies {
  const mcpSharedSecret = environment.SAVIA_MCP_SHARED_SECRET?.trim();
  return {
    calendarSecret: mcpSharedSecret,
    providers: createPersonalIntegrationProviderRegistry(
      nangoConfigurationFromEnvironment(environment),
    ),
    nango: createPersonalIntegrationNangoClient(
      nangoConfigurationFromEnvironment(environment),
    ),
    ...(mcpSharedSecret
      ? {
          personalActionPayloadCipher: new PersonalActionPayloadCipher(
            mcpSharedSecret,
          ),
        }
      : {}),
  };
}

function whatsappChannelOptions(
  environment: RuntimeEnvironment,
  configuration: AssistantConfigurationRepository,
): Omit<ChannelOperationDependencies, "repository"> {
  const personal = personalIntegrationRoutesFromEnvironment(environment);
  return {
    secret: environment.SAVIA_MCP_SHARED_SECRET,
    ...(personal.nango
      ? {
          personal: new PersonalIntegrationOperations(
            createPersonalIntegrationRepository(environment.DB),
            personal.nango,
          ),
        }
      : {}),
    backendForActor: async (actor) => {
      const backend = createApp(
        environment.DB,
        environment.DOCUMENTS,
        signingCredentials(environment),
        { authenticate: async () => actor },
        undefined,
        undefined,
        environment.AUTH,
        undefined,
        undefined,
        publicAuthUrls(
          "https://channel.savia.invalid",
          environment.SAVIA_PUBLIC_ORIGIN,
        ),
        undefined,
        crmRoutesFromEnvironment(environment),
        configuration,
        undefined,
        environment.SAVIA_REQUEST,
        personal,
        studioIntegrationKeyFromEnvironment(environment),
        undefined,
        sqlBridgeFromEnvironment(environment),
        connectorExecutorFromEnvironment(environment),
        extensionConnectionsEncryptionKeyFromEnvironment(environment),
        undefined,
        undefined,
        (context) =>
          createCollectionGateway({
            ...context,
            pluginRegistry: runtimePluginRegistryForTenant(
              environment.PLUGIN_REGISTRY_TENANTS,
              context.tenant,
            ),
          }),
        undefined,
        undefined,
        undefined,
        undefined,
        {
          service: environment.SAVIA_FLOWS,
          bridgeSecret: environment.SAVIA_FLOWS_BRIDGE_SECRET,
        },
      );
      return async (input, init) =>
        backend.fetch(
          input instanceof Request ? input : new Request(input, init),
          environment,
        );
    },
  };
}

async function identityAdministrationBridgeKey(
  configuredKey: string | undefined,
  secret: string | undefined,
): Promise<string | undefined> {
  if (configuredKey?.trim()) return configuredKey.trim();
  if (!secret?.trim()) return undefined;
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret.trim()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      material,
      new TextEncoder().encode("savia:auth-tenant-user-administration:v1"),
    ),
  );
  return Array.from(signature, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function signingCredentials(
  environment: AttachmentSecrets,
): R2SigningCredentials | undefined {
  const {
    R2_ACCOUNT_ID: accountId,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = environment;
  if (!accountId || !accessKeyId || !secretAccessKey) return undefined;
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket: "savia-documents",
  };
}

/**
 * Canonical secret is STUDIO_INTEGRATION_KEY; CRM_INTEGRATION_KEY stays as
 * a legacy alias so existing deployments keep working without rotation.
 */
export function studioIntegrationKeyFromEnvironment(
  environment: Pick<
    AssistantSecrets,
    "STUDIO_INTEGRATION_KEY" | "CRM_INTEGRATION_KEY"
  >,
): string | undefined {
  return (
    environment.STUDIO_INTEGRATION_KEY?.trim() ||
    environment.CRM_INTEGRATION_KEY?.trim() ||
    undefined
  );
}

function assistantConfigurationFromEnvironment(
  environment: Pick<
    RuntimeEnvironment,
    "DB" | "DOCUMENTS" | "COMPANION_STT_MODEL"
  > &
    AssistantSecrets,
): AssistantConfigurationRepository {
  const encryptionKey =
    environment.ASSISTANT_SETTINGS_ENCRYPTION_KEY?.trim() ||
    studioIntegrationKeyFromEnvironment(environment) ||
    environment.SAVIA_MCP_SHARED_SECRET?.trim();
  return new AssistantConfigurationRepository(environment.DB, {
    encryptionKey,
    deploymentApiKey: environment.OPENROUTER_API_KEY?.trim(),
    deploymentModel: environment.OPENROUTER_MODEL?.trim(),
    deploymentTranscriptionModel: environment.COMPANION_STT_MODEL?.trim(),
  });
}

import { VirtualEmployeesRepository } from "./assistant/virtual-employees";

function assistantServiceFromEnvironment(
  environment: Pick<RuntimeEnvironment, "DB" | "DOCUMENTS"> & AssistantSecrets,
  configuration: AssistantConfigurationRepository,
): SaviaAssistantService | undefined {
  const mcpUrl =
    environment.SAVIA_MCP_URL?.trim() ??
    (environment.MCP ? "https://savia-mcp.internal/mcp" : undefined);
  const mcpSharedSecret = environment.SAVIA_MCP_SHARED_SECRET?.trim();
  if (!mcpUrl || !mcpSharedSecret) return undefined;
  return new SaviaAssistantService(
    {
      database: environment.DB,
      requestService: environment.SAVIA_REQUEST,
      mcpUrl,
      mcpFetch: environment.MCP?.fetch.bind(environment.MCP) as
        typeof fetch | undefined,
      mcpSharedSecret,
      openRouterApiKey: environment.OPENROUTER_API_KEY?.trim(),
      openRouterModel: environment.OPENROUTER_MODEL?.trim(),
    },
    {
      configurationResolver: configuration,
      virtualEmployeesRepo: new VirtualEmployeesRepository(environment.DB),
    },
  );
}

export function assistantRuntimeFromEnvironment(
  environment: Pick<
    RuntimeEnvironment,
    "DB" | "DOCUMENTS" | "COMPANION_STT_MODEL"
  > &
    AssistantSecrets,
): {
  configuration: AssistantConfigurationRepository;
  service: SaviaAssistantService | undefined;
} {
  const configuration = assistantConfigurationFromEnvironment(environment);
  return {
    configuration,
    service: assistantServiceFromEnvironment(environment, configuration),
  };
}

async function runScheduledAuditRetention(db: D1Database): Promise<void> {
  const report = await purgeStudioAudit(db);
  if (report.deleted > 0)
    console.info(JSON.stringify({ event: "studio_audit_cleanup", ...report }));
}

async function repairRealtimeOutbox(
  db: D1Database,
  realtime: import("./realtime/hub-client").RealtimeHubClient,
): Promise<void> {
  // Reserve room for other scheduled work under the Worker subrequest cap:
  // each row can require one DO publish and one D1 acknowledgement update.
  const report = await dispatchRealtimeOutbox(db, realtime, {
    limit: 200,
    inspectBacklog: true,
  });
  const expired =
    new Date().getUTCMinutes() % 15 === 0
      ? await pruneRealtimeOutbox(db, Date.now(), 5000)
      : 0;
  if (report.pending || report.delivered || report.failed || expired)
    console.info(
      JSON.stringify({
        event: "realtime_outbox_repair",
        ...report,
        expired,
      }),
    );
}

export async function runCompanionSessionJobs(
  environment: RuntimeEnvironment,
): Promise<void> {
  if (
    environment.SAVIA_MAINTENANCE === "true" ||
    environment.COMPANION_ENABLED !== "true" ||
    !environment.DOCUMENTS
  )
    return;
  const configuration = assistantConfigurationFromEnvironment(environment);
  const jobs = new CompanionSessionJobs(
    new CompanionSessions(environment.DOCUMENTS),
    new CompanionService({
      sttModel: environment.COMPANION_STT_MODEL,
      executeTranscription: createRunnerTranscription(
        environment.DB,
        environment.DOCUMENTS,
      ),
      executeInference: (principal, input, signal) =>
        executeCompanionInference(environment.DB, principal, input, signal),
    }),
    async (ownerId, tenantId) => {
      if (tenantId === undefined)
        throw new CompanionError(
          "WORKSPACE_REQUIRED",
          "A workspace is required for recording processing.",
          403,
        );
      return configuration.effectiveConfigurationForTenant(ownerId, tenantId);
    },
  );
  // The durable scan rotates sessions; R2 leases fence overlapping invocations.
  const [report] = await Promise.all([
    jobs.processBatch(),
    cleanupRunnerTranscription(environment.DOCUMENTS).catch(() =>
      console.warn(JSON.stringify({ event: "companion_audio_cleanup_failed" })),
    ),
  ]);
  if (report.scanned)
    console.info(
      JSON.stringify({ event: "companion_session_batch", ...report }),
    );
}

export type RuntimeOverrides = {
  workflowFetch?: typeof fetch;
  monitorFetch?: typeof fetch;
  pushFetch?: typeof fetch;
  jiraPrivacyFetch?: typeof fetch;
  realtime?: import("./realtime/hub-client").RealtimeHubClient;
  publicForms?: import("./public-forms/routes").PublicFormsOptions;
  signing?: R2SigningCredentials;
  collectionGatewayFactory?: typeof import("./studio/collection-gateway").createCollectionGateway;
};
export function createApiRuntime(
  environment: RuntimeEnvironment,
  overrides: RuntimeOverrides = {},
) {
  return {
    fetch(request: Request, context?: ExecutionContext) {
      return runtime.fetch(request, environment, overrides, context);
    },
    scheduled() {
      return runtime.scheduled(
        undefined as unknown as ScheduledController,
        environment,
        overrides,
      );
    },
  };
}
/** A bounded alarm batch processes one input or action for a single conversation. */
export async function processWhatsappEventBatch(
  environment: RuntimeEnvironment,
  scope: WhatsappQueueScope,
): Promise<boolean> {
  if (environment.SAVIA_MAINTENANCE === "true") return false;
  const configuration = assistantConfigurationFromEnvironment(environment);
  const inbound = whatsappInboundFromEnvironment(
    environment,
    configuration,
    whatsappChannelOptions(environment, configuration),
  );
  return runWhatsappEventLanes(
    async () => (await inbound.processActions(scope, false)).delivered,
    () => inbound.process({ scope }),
    () => inbound.processActions(scope),
  );
}

const resolveRuntimeRouter = createRuntimeRouter(
  async (environment, overrides, urls) => {
    const assistant = assistantRuntimeFromEnvironment(environment);
    const identityBridgeKey = await identityAdministrationBridgeKey(
      environment.SAVIA_INTERNAL_BRIDGE_KEY,
      environment.SAVIA_MCP_SHARED_SECRET,
    );
    return createApp(
      environment.DB,
      environment.DOCUMENTS,
      overrides.signing ?? signingCredentials(environment),
      undefined,
      betterAuthUserAdministrator(environment.AUTH, identityBridgeKey),
      undefined,
      environment.AUTH,
      oauthResourceAuthenticator(environment),
      undefined,
      urls,
      assistant.service,
      crmRoutesFromEnvironment(environment),
      assistant.configuration,
      undefined,
      environment.SAVIA_REQUEST,
      personalIntegrationRoutesFromEnvironment(environment),
      studioIntegrationKeyFromEnvironment(environment),
      undefined,
      sqlBridgeFromEnvironment(environment),
      connectorExecutorFromEnvironment(environment),
      extensionConnectionsEncryptionKeyFromEnvironment(environment),
      overrides.realtime ?? createRealtimeHubClient(environment.REALTIME_HUB),
      {
        siteKey: environment.TURNSTILE_SITE_KEY,
        secretKey: environment.TURNSTILE_SECRET_KEY,
        publicOrigin: environment.SAVIA_PUBLIC_ORIGIN,
        disableCaptcha: environment.SAVIA_DISABLE_CAPTCHA === "1",
        rateLimiter: environment.PUBLIC_FORMS_RATE_LIMITER,
        ...(environment.SAVIA_PUBLIC_ORIGIN &&
        !isLocalPublicOrigin(environment.SAVIA_PUBLIC_ORIGIN) &&
        environment.SHLINK_SERVER_URL &&
        environment.SHLINK_API_KEY
          ? {
              shortener: createShlinkShortener({
                serverUrl: environment.SHLINK_SERVER_URL,
                apiKey: environment.SHLINK_API_KEY,
              }),
            }
          : {}),
        // Local-only provider simulation (fixture data, no provider calls).
        // The localhost gate keeps preview and production untouched even if
        // the flag ever leaks into another environment.
        ...(environment.SAVIA_MOCK_QUOTES === "1" &&
        isLocalPublicOrigin(environment.SAVIA_PUBLIC_ORIGIN)
          ? {
              quote: createPublicQuoteAdapter({
                executor: connectorExecutorFromEnvironment(environment),
                encryptionKey:
                  extensionConnectionsEncryptionKeyFromEnvironment(environment),
                mockProviders: true,
              }),
            }
          : {}),
        ...overrides.publicForms,
      },
      (context) =>
        (overrides.collectionGatewayFactory ?? createCollectionGateway)({
          ...context,
          pluginRegistry: runtimePluginRegistryForTenant(
            environment.PLUGIN_REGISTRY_TENANTS,
            context.tenant,
          ),
        }),
      identityBridgeKey,
      {
        enabled: environment.COMPANION_ENABLED === "true",
        storage: environment.DOCUMENTS,
        sttModel: environment.COMPANION_STT_MODEL,
        configuration: assistant.configuration,
      },
      whatsappRoutesFromEnvironment(environment),
      {
        ...whatsappWebhookSettings(environment),
        // Per-delivery queues and progress pumps belong to the triggering request.
        process: () =>
          whatsappInboundFromEnvironment(
            environment,
            assistant.configuration,
            whatsappChannelOptions(environment, assistant.configuration),
          ).process(),
        ...(usesWhatsappEvents(environment)
          ? {
              deferProcessing: true,
              wake: async (
                input: import("./whatsapp/inbound-contracts").WhatsappInboundInput,
              ) => {
                if (!environment.WHATSAPP_DISPATCHER)
                  throw new Error("WHATSAPP_DISPATCHER_MISSING");
                await wakeWhatsappInput(
                  environment.DB,
                  environment.WHATSAPP_DISPATCHER,
                  input,
                );
              },
            }
          : {}),
      },
      {
        service: environment.SAVIA_FLOWS,
        bridgeSecret: environment.SAVIA_FLOWS_BRIDGE_SECRET,
      },
      environment.REALTIME_OUTBOX_RECOVERY_ENABLED === "true" &&
        Boolean(environment.REALTIME_HUB),
    );
  },
);

const runtime = {
  async fetch(
    request: Request,
    environment: RuntimeEnvironment,
    overrides: RuntimeOverrides = {},
    context?: ExecutionContext,
  ): Promise<Response> {
    if (environment.SAVIA_MAINTENANCE === "true") {
      const path = new URL(request.url).pathname;
      if (path === "/health") return Response.json({ status: "maintenance" });
      if (path !== "/api/public/savia-flows/maintenance")
        return Response.json(
          {
            error: {
              code: "MAINTENANCE",
              message: "Savia is paused for a persistence backup.",
            },
          },
          { status: 503, headers: { "retry-after": "60" } },
        );
    }
    return (
      (await remoteMcpResponse(request, environment, (delegated) =>
        runtime.application(delegated, environment, overrides, context),
      )) ?? runtime.application(request, environment, overrides, context)
    );
  },
  async application(
    request: Request,
    environment: RuntimeEnvironment,
    overrides: RuntimeOverrides,
    context?: ExecutionContext,
  ): Promise<Response> {
    const app = await resolveRuntimeRouter(request.url, environment, overrides);
    const response = await app.fetch(request, environment, context);
    if (
      response.ok &&
      context?.waitUntil &&
      environment.REALTIME_HUB &&
      environment.SAVIA_PUBLIC_ORIGIN?.startsWith("https://") &&
      mayCreateNotices(request)
    ) {
      context.waitUntil(
        wakeWebPush(environment.DB, environment.REALTIME_HUB).catch(() => {
          console.warn("Unable to wake device notifications");
        }),
      );
    }
    return response;
  },
  async scheduled(
    _event: ScheduledController,
    environment: RuntimeEnvironment,
    overrides: RuntimeOverrides = {},
  ): Promise<void> {
    if (environment.SAVIA_MAINTENANCE === "true") return;
    const workflowFetch =
      overrides.workflowFetch ??
      (environment.SAVIA_FLOWS_LOCAL_ONLY === "true" ||
      environment.SAVIA_FLOWS_EXTERNAL_SERVICES_ENABLED === "false"
        ? ((async () =>
            Response.json(
              {
                error: {
                  code: "EXTERNAL_SERVICES_DISABLED",
                  message:
                    "Savia Flows runs locally. External delivery requires explicit authorization.",
                },
              },
              { status: 503 },
            )) as typeof fetch)
        : undefined);
    const runCollectionEvents = () =>
      dispatchSaviaCollectionEvents(environment.DB, {
        service: environment.SAVIA_FLOWS,
        bridgeSecret: environment.SAVIA_FLOWS_BRIDGE_SECRET,
      });
    const realtime = createRealtimeHubClient(environment.REALTIME_HUB);
    const runInbox = () =>
      runScheduledInboxAndPush(environment.DB, realtime, {
        secret: studioIntegrationKeyFromEnvironment(environment),
        publicOrigin: environment.SAVIA_PUBLIC_ORIGIN,
        fetcher: overrides.pushFetch,
      });
    const runAuthNotices = async () => {
      if (!environment.AUTH) return;
      const bridgeKey = await identityAdministrationBridgeKey(
        environment.SAVIA_INTERNAL_BRIDGE_KEY,
        environment.SAVIA_MCP_SHARED_SECRET,
      );
      if (!bridgeKey) return;
      const report = await importAuthNoticeEvents(
        environment.AUTH,
        environment.DB,
        { bridgeKey },
      );
      console.info(JSON.stringify({ event: "auth_notice_import", ...report }));
    };
    const runAttachmentCleanup = () =>
      environment.DOCUMENTS &&
      Promise.all([
        cleanDeletedAttachmentObjects(environment.DB, environment.DOCUMENTS),
        purgeExpiredTemporaryAttachments(environment.DB, environment.DOCUMENTS),
      ]);
    const runWhatsapp = async () => {
      if (
        usesWhatsappEvents(environment) &&
        !isWhatsappRecoveryTick(_event?.scheduledTime ?? Date.now())
      )
        return;
      if (environment.DOCUMENTS) {
        try {
          await cleanupWhatsappMedia(environment.DOCUMENTS);
        } catch {
          console.error("WHATSAPP_MEDIA_CLEANUP_FAILED");
        }
      }
      if (
        !environment.WHATSAPP_META_APP_SECRET?.trim() ||
        !environment.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()
      )
        return;
      if (usesWhatsappEvents(environment)) {
        if (!environment.WHATSAPP_DISPATCHER)
          throw new Error("WHATSAPP_DISPATCHER_MISSING");
        await cleanupChannelState(
          new WhatsappChannelRepository(environment.DB),
        );
        const scopes = await recoverWhatsappScopes(environment.DB);
        // Bound recovery wake concurrency; all conversations retain independent alarms.
        const wakeFailures: unknown[] = [];
        for (let index = 0; index < scopes.length; index += 16) {
          const results = await Promise.allSettled(
            scopes
              .slice(index, index + 16)
              .map((scope) =>
                wakeWhatsappScope(environment.WHATSAPP_DISPATCHER!, scope),
              ),
          );
          const failures = results.filter(
            (result) => result.status === "rejected",
          );
          wakeFailures.push(
            ...failures.map(
              (result) => (result as PromiseRejectedResult).reason,
            ),
          );
        }
        if (wakeFailures.length)
          throw new AggregateError(
            wakeFailures,
            "WhatsApp recovery wakes failed",
          );
        if (scopes.length)
          console.info(
            JSON.stringify({
              event: "whatsapp_dispatch_recovery",
              conversations: scopes.length,
            }),
          );
        return;
      }
      const configuration = assistantConfigurationFromEnvironment(environment);
      const inbound = whatsappInboundFromEnvironment(
        environment,
        configuration,
        whatsappChannelOptions(environment, configuration),
      );
      await runWhatsappScheduledLanes(
        async () => {
          const report = await inbound.process({ scheduled: true });
          if (report.processed || report.failed)
            console.info(
              JSON.stringify({ event: "whatsapp_inbound_batch", ...report }),
            );
        },
        () => inbound.processActions(),
      );
    };
    const runCompanion = () => runCompanionSessionJobs(environment);
    const runBookings = async () => {
      const bridgeKey = await identityAdministrationBridgeKey(
        environment.SAVIA_INTERNAL_BRIDGE_KEY,
        environment.SAVIA_MCP_SHARED_SECRET,
      );
      const timedFetch: typeof fetch = (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(15000) });
      const availability =
        environment.AUTH && bridgeKey
          ? async (tenantId: number) => {
              const response = await environment.AUTH!.fetch(
                new Request(
                  `https://savia-auth.internal/_internal/tenant-email/${tenantId}/availability`,
                  {
                    method: "GET",
                    headers: { "x-savia-bridge-key": bridgeKey },
                    signal: AbortSignal.timeout(15000),
                  },
                ),
              );
              if (!response.ok)
                throw new Error("Booking email availability unavailable");
              const result = (await response.json()) as {
                available?: unknown;
              };
              if (typeof result.available !== "boolean")
                throw new Error("Invalid booking email availability response");
              return result.available;
            }
          : undefined;
      const bookingNango = createPersonalIntegrationNangoClient(
        nangoConfigurationFromEnvironment(environment),
        timedFetch,
      );
      return runBookingJobs(environment.DB, {
        publicOrigin:
          environment.SAVIA_PUBLIC_ORIGIN ?? "http://localhost:5173",
        calendar: createBookingCalendarAdapter(environment.DB, bookingNango),
        zoom: createZoomMeetingService(environment.DB, bookingNango),
        ...(environment.AUTH && bridgeKey
          ? {
              ...(availability ? { mailAvailability: availability } : {}),
              sendMail: async (mail: {
                tenantId: number;
                to: string;
                subject: string;
                text: string;
              }) => {
                const response = await environment.AUTH!.fetch(
                  new Request(
                    `https://savia-auth.internal/_internal/tenant-email/${mail.tenantId}/send`,
                    {
                      method: "POST",
                      headers: {
                        "x-savia-bridge-key": bridgeKey,
                        "content-type": "application/json",
                      },
                      body: JSON.stringify({
                        to: mail.to,
                        subject: mail.subject,
                        text: mail.text,
                      }),
                      signal: AbortSignal.timeout(15000),
                    },
                  ),
                );
                if (!response.ok) throw new Error("Booking email unavailable");
              },
            }
          : {}),
      });
    };
    if (environment.SAVIA_WORKFLOW_ONLY_SCHEDULE === "true") {
      const results = await Promise.allSettled([
        runCollectionEvents(),
        repairRealtimeOutbox(environment.DB, realtime),
        runBookings(),
        runCompanion(),
        runWhatsapp(),
        runScheduledWorkflows(
          environment.DB,
          studioIntegrationKeyFromEnvironment(environment),
          workflowFetch,
          realtime,
          nativeExecutionPolicyFromEnvironment(environment),
          environment.SAVIA_REQUEST,
        ),
        runPluginMonitors(environment.DB, {
          integrationKey: studioIntegrationKeyFromEnvironment(environment),
          fetcher: overrides.monitorFetch,
        }).then((report) => {
          console.info(
            JSON.stringify({ event: "plugin_monitor_batch", ...report }),
          );
        }),
        runAuthNotices(),
        runInbox(),
        runScheduledAuditRetention(environment.DB),
        purgeExpiredQuoteAuthorizations(environment.DB),
        runAttachmentCleanup(),
        runJiraPrivacyMaintenance(
          environment.DB,
          nangoConfigurationFromEnvironment(environment),
          createPersonalIntegrationNangoClient(
            nangoConfigurationFromEnvironment(environment),
            overrides.jiraPrivacyFetch,
          ),
        ),
      ]);
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length)
        throw new AggregateError(
          failures.map((result) => result.reason),
          "Scheduled jobs failed",
        );
      return;
    }
    const results = await Promise.allSettled([
      runCollectionEvents(),
      repairRealtimeOutbox(environment.DB, realtime),
      runBookings(),
      runCompanion(),
      runWhatsapp(),
      runScheduledWorkflows(
        environment.DB,
        studioIntegrationKeyFromEnvironment(environment),
        workflowFetch,
        realtime,
        nativeExecutionPolicyFromEnvironment(environment),
        environment.SAVIA_REQUEST,
      ),
      runPluginMonitors(environment.DB, {
        integrationKey: studioIntegrationKeyFromEnvironment(environment),
        fetcher: overrides.monitorFetch,
      }).then((report) => {
        console.info(
          JSON.stringify({ event: "plugin_monitor_batch", ...report }),
        );
      }),
      runAuthNotices(),
      runInbox(),
      runScheduledAuditRetention(environment.DB),
      purgeExpiredQuoteAuthorizations(environment.DB),
      runAttachmentCleanup(),
      runJiraPrivacyMaintenance(
        environment.DB,
        nangoConfigurationFromEnvironment(environment),
        createPersonalIntegrationNangoClient(
          nangoConfigurationFromEnvironment(environment),
          overrides.jiraPrivacyFetch,
        ),
      ),
      maintainRecordHistory(environment.DB).then((report) => {
        console.info(
          JSON.stringify({ event: "record_history_cleanup", ...report }),
        );
        return report;
      }),
    ]);
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length)
      throw new AggregateError(
        failures.map((result) => result.reason),
        "Scheduled jobs failed",
      );
  },
};

export default runtime;
