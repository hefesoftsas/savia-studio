import { registerPublicQuoteRoutes } from "./public-quotes/routes";
import { createWhatsappNangoClient } from "./whatsapp/nango";
import { registerWhatsappNativeRoutes } from "./whatsapp/native-routes";
import { AssistantThreadRepository } from "./assistant/threads";
import { PersonalApiKeys } from "./auth/personal-api-keys";
import { registerPagesSearchSettingsRoutes } from "./routes/pages-search-settings";
import { registerBookingRoutes } from "./bookings/routes";
import { registerPagesSearchRoutes } from "./routes/pages-search";
import { PersonalIntegrationOperations } from "./personal-integrations/operations";
import { createPersonalIntegrationRepository } from "./personal-integrations/repository";
import { createPersonalIntegrationProviderRegistry } from "./personal-integrations/providers";
import { registerPagesRoutes } from "./routes/pages";
import { registerOfficeDocumentRoutes } from "./routes/office-documents";
import { registerConnectedOfficeDocumentRoutes } from "./routes/connected-office-documents";
import {
  readAvailability,
  registerWorkspaceOptionRoutes,
} from "./routes/workspace-options";
import { registerOfficeSettingsRoutes } from "./routes/office-settings";
import {
  createRunnerTranscription,
  runnerTranscriptionOptions,
} from "./companion-runner/transcription";
import { studioDocumentRunnerOptions } from "./companion-runner/studio-document";
import { whatsappPdfRunnerOptions } from "./companion-runner/whatsapp-pdf";
import { executeCompanionInference } from "./companion-runner/inference";
import {
  registerCompanionRunnerRoutes,
  type CompanionRunnerOptions,
} from "./companion-runner/routes";
import { registerPublicPagesRoutes } from "./pages/public-routes";
import {
  createCompanionAssistantContextLoader,
  registerCompanionRoutes,
  type CompanionOptions,
} from "./companion/routes";
import { registerEmailRegistrationRoutes } from "./tenant-registration/provisioning";
import {
  registerTenantRegistrationSettingsRoutes,
  deleteTenantRegistrationSettings,
} from "./tenant-registration/settings-routes";
import { registerPublicTenantRegistrationRoutes } from "./tenant-registration/public-routes";
import {
  registerTenantSSORoutes,
  deleteTenantSSOSettings,
  setTenantSSOActivity,
} from "./tenant-sso/routes";
import {
  registerTenantSocialRoutes,
  deleteTenantSocialSettings,
} from "./tenant-social/routes";
import { registerSocialRegistrationRoutes } from "./tenant-social/registration";
import { registerTenantHomeRoutes } from "./tenant-home/routes";
import { registerMcpAccountRoute } from "./tenant-mcp/account";
import { createCollectionGateway } from "./studio/collection-gateway";
import { registerWorkflowWebhookRoutes } from "./workflow-webhooks";
import { registerSaviaCollectionHostRoutes } from "./savia-flows/collection-host";
import { registerSaviaFlowsInferenceHostRoutes } from "./savia-flows/inference-host";
import { registerSaviaNativeHostRoutes } from "./savia-flows/native-host";
import { installSaviaCollectionEventDelivery } from "./savia-flows/event-dispatch";
import { registerTenantBrandingRoutes } from "./tenant-branding/routes";
import {
  deleteTenantEmailSettings,
  registerTenantEmailRoutes,
} from "./tenant-email/routes";
import {
  canonicalHostForApi,
  RESOLVED_TENANT_HOST_ID,
  tenantHostGuard,
  tenantSlugFromApiRequest,
} from "./auth/tenant-host-guard";
import { resolveTenantSlug } from "./tenant-slugs";
import { solutionOptions } from "./solutions/catalog";
import { registerAccessControlRoutes } from "./routes/access-control";
import {
  installRequestResultEnvelope,
  registerRequestResultRoutes,
} from "./request-results/routes";

import {
  registerPublicFormRoutes,
  type PublicFormsOptions,
} from "./public-forms/routes";
import { createPublicQuoteAdapter } from "./public-forms/quote-adapter";
import { registerRequestPageRoutes } from "./request-pages/routes";
import { registerStudioRoutes } from "./routes/studio";
import { registerTenantWorkspaceRoutes } from "./routes/tenant-workspaces";
import { registerTenantUserCapacityRoutes } from "./routes/tenant-user-capacity";
import { registerPublicPluginEntryRoutes } from "./routes/public-plugin-entry";
import { registerTenantRoutes } from "./routes/tenants";

import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, Next } from "hono";
import type { ExtensionActionExecutor } from "@savia/studio-shared/extension-runtime";
import {
  betterAuthOAuthClientAdministrator,
  betterAuthUserAdministrator,
  type AuthService,
} from "./auth/better-auth";
import { type OAuthResourceAuthenticator } from "./auth/oauth-resource";
import { type Authenticator } from "./auth/types";
import type { R2SigningCredentials } from "./lib/r2-presign";
import { publicAuthUrls, type PublicAuthUrls } from "./public-origin";
import {
  registerSaviaRequestRoutes,
  type SaviaRequestService,
} from "./routes/savia-request";
import {
  registerSaviaFlowsRoutes,
  type SaviaFlowsOptions,
} from "./routes/savia-flows";
import { registerSaviaFlowsPublicRoutes } from "./routes/savia-flows-public";
import { registerLookupRoutes } from "./routes/lookups";

import { registerAccountAvatarRoutes } from "./routes/account-avatar";

import type {
  AssistantConfigurationRepository,
  AssistantModelCatalog,
} from "./assistant/configuration";
import { registerAssistantConfigurationRoutes } from "./assistant/configuration-routes";
import type { AssistantService } from "./assistant/contracts";
import { registerAssistantRoutes } from "./assistant/routes";
import { registerWhatsappChannelRoutes } from "./whatsapp/channel-routes";
import { registerWhatsappAssistantRoutes } from "./whatsapp/assistant-routes";
import {
  registerWhatsappWebhook,
  type WhatsappWebhookDependencies,
} from "./whatsapp/webhook";
import { registerCrmRoutes, type CrmRouteDependencies } from "./routes/crm";
import {
  registerWhatsappRoutes,
  type WhatsappRouteDependencies,
} from "./routes/whatsapp";
import type { SqlBridgeClient } from "./studio/sql-bridge";
import { registerIdentityRoutes } from "./routes/identity";
import { registerRealtimeRoutes } from "./realtime/routes";
import { registerRealtimeMutationHints } from "./realtime/mutation-hints";
import type { RealtimeHubClient } from "./realtime/hub-client";
import {
  registerPersonalIntegrationRoutes,
  type PersonalIntegrationRouteDependencies,
} from "./routes/personal-integrations";
import { registerUserPreferenceRoutes } from "./routes/user-preferences";
import { registerDashboardLayoutRoutes } from "./routes/dashboard-layout";
import { registerPersonalCalendarRoutes } from "./personal-calendars/routes";
import { tenantMcpRequests } from "./tenant-mcp/scope";
import { registerAgentToolRoutes } from "./tenant-mcp/agent-tools";
import { registerNotifications } from "@savia/studio-server/notifications/routes";
import { createNotificationPolicy } from "./notifications";
import { registerWebPush } from "./web-push/routes";
import { publishWorkflowInboxHint } from "./workflows";
import { actorFromContext, authenticationMiddleware } from "./auth/middleware";
import { AuthenticationError } from "./auth/types";
import { canAccessSharedCrm } from "./external-crm/hubspot-access";
import { betterAuthAuthenticator } from "./auth/better-auth";

import { createApiShell } from "./api-shell";
import { runtimeReleaseCatalog } from "@savia/release-catalog/runtime";
import {
  createPublicQuoteExecutor,
  publicQuoteContribution,
} from "@savia/release-catalog/public-forms";
export { openApiDocument } from "./api-shell";
const localPublicAuthUrls = publicAuthUrls("http://127.0.0.1:8787");
export function createApp(
  db: D1Database,
  documents?: R2Bucket,
  r2Credentials?: R2SigningCredentials,
  authenticator?: Authenticator,
  userAdministrator?: ReturnType<typeof betterAuthUserAdministrator>,
  authService?: AuthService,
  serviceBinding?: AuthService,
  oauthResource?: OAuthResourceAuthenticator,
  oauthClientAdministrator?: ReturnType<
    typeof betterAuthOAuthClientAdministrator
  >,
  oauthUrls: PublicAuthUrls = localPublicAuthUrls,
  assistantService?: AssistantService,
  crm?: CrmRouteDependencies,
  assistantConfiguration?: AssistantConfigurationRepository,
  assistantModelCatalog?: AssistantModelCatalog,
  saviaRequestService?: SaviaRequestService,
  personalIntegrations?: PersonalIntegrationRouteDependencies,
  studioIntegrationKey?: string,
  externalCollections?: { fetch(request: Request): Promise<Response> },
  sqlBridge?: SqlBridgeClient,
  extensionActionExecutor?: ExtensionActionExecutor,
  extensionConnectionsEncryptionKey?: string,
  realtime?: RealtimeHubClient,
  publicForms?: PublicFormsOptions,
  collectionGatewayFactory: typeof createCollectionGateway = createCollectionGateway,
  identityBridgeKey?: string,
  companion?: CompanionOptions,
  whatsapp?: WhatsappRouteDependencies,
  whatsappWebhook?: WhatsappWebhookDependencies,
  saviaFlows?: SaviaFlowsOptions,
  realtimeOutboxRecoveryEnabled = false,
  companionRunner?: CompanionRunnerOptions,
): OpenAPIHono {
  const resolvedAuthService = serviceBinding ?? authService;
  const canonicalHost = canonicalHostForApi(oauthUrls.authorizationUrl);
  const companionAvailable = Boolean(
    companion?.enabled && companion.configuration && companion.storage,
  );
  const quoteExecutor = createPublicQuoteExecutor(saviaRequestService);
  const app = createApiShell(
    db,
    authenticator,
    resolvedAuthService,
    oauthResource,
    oauthUrls,
    undefined,
    undefined,
    {
      tenantMcp: {
        companion: companionAvailable,
        releaseAction: quoteExecutor
          ? {
              extensionId: publicQuoteContribution.extensionId,
              actionId: publicQuoteContribution.actionId,
              connectionId: publicQuoteContribution.connectionId,
              executor: quoteExecutor,
            }
          : undefined,
      },
    },
    identityBridgeKey,
    publicForms,
  );
  installSaviaCollectionEventDelivery(app, db, saviaFlows);
  const documentRunnerOptions = documents
    ? whatsappPdfRunnerOptions(
        db,
        documents,
        studioDocumentRunnerOptions(db, documents, companionRunner),
      )
    : companionRunner;
  const audioStorage = companion?.storage ?? documents;
  // Allow plugin voice notes on hosted runners without enabling meeting recording routes.
  const runnerOptions =
    audioStorage && (companion?.enabled || companionRunner)
      ? runnerTranscriptionOptions(audioStorage, documentRunnerOptions)
      : documentRunnerOptions;
  const workspaceConfiguration =
    companion?.configuration ?? assistantConfiguration;
  registerCompanionRunnerRoutes(app, db, runnerOptions, {
    recordingsEnabled: Boolean(companion?.enabled && companion.configuration),
    activeTenantFor: (principalId) =>
      workspaceConfiguration?.activeTenantFor?.(principalId),
  });
  registerCompanionRoutes(
    app,
    companion
      ? {
          ...companion,
          recordingEnabled: async (actor, tenantId) =>
            (await readAvailability(db, actor, tenantId, true))[
              "companion-recordings"
            ],
          executeTranscription:
            companion.executeTranscription ??
            (audioStorage && createRunnerTranscription(db, audioStorage)),
          executeInference: (principal, input, signal) =>
            executeCompanionInference(db, principal, input, signal),
          deleteRecordingConversations: (ownerId, recordingId) =>
            new AssistantThreadRepository(db).deleteRecordingConversations(
              ownerId,
              recordingId,
            ),
          personalFiles:
            companion.personalFiles ??
            (personalIntegrations?.nango
              ? new PersonalIntegrationOperations(
                  createPersonalIntegrationRepository(db),
                  personalIntegrations.nango,
                )
              : undefined),
        }
      : undefined,
  );
  registerRealtimeMutationHints(app, realtime, db);
  registerTenantEmailRoutes(app, db, resolvedAuthService, identityBridgeKey);
  registerBookingRoutes(app, db, {
    captcha: publicForms,
    nango: personalIntegrations?.nango,
    calendarSecret: personalIntegrations?.calendarSecret,
    shortener: publicForms?.shortener,
  });
  registerTenantSSORoutes(app, db, resolvedAuthService, identityBridgeKey);
  registerTenantSocialRoutes(app, db, resolvedAuthService, identityBridgeKey);
  registerTenantRegistrationSettingsRoutes(
    app,
    db,
    resolvedAuthService,
    identityBridgeKey,
    publicForms,
  );
  registerPublicTenantRegistrationRoutes(
    app,
    db,
    resolvedAuthService,
    identityBridgeKey,
    publicForms,
  );
  registerEmailRegistrationRoutes(
    app,
    db,
    resolvedAuthService,
    identityBridgeKey,
  );
  registerSocialRegistrationRoutes(
    app,
    db,
    resolvedAuthService,
    identityBridgeKey,
  );
  registerTenantHomeRoutes(app, db, identityBridgeKey, canonicalHost);
  registerMcpAccountRoute(app, db, identityBridgeKey);
  installRequestResultEnvelope(app);
  registerPublicPluginEntryRoutes(app, db, studioIntegrationKey);
  registerAccessControlRoutes(app, db, realtime);
  registerAssistantRoutes(app, assistantService, {
    db,
    realtime,
    documents,
    configuration: assistantConfiguration,
    loadThreadContext: createCompanionAssistantContextLoader(companion),
  });
  registerAssistantConfigurationRoutes(
    app,
    db,
    assistantConfiguration,
    assistantModelCatalog,
  );
  registerIdentityRoutes(
    app,
    db,
    userAdministrator ?? betterAuthUserAdministrator(resolvedAuthService),
    oauthClientAdministrator ??
      betterAuthOAuthClientAdministrator(resolvedAuthService),
    realtime,
    canonicalHost,
    personalIntegrations?.nango,
  );
  registerRealtimeRoutes(app, db, realtime, realtimeOutboxRecoveryEnabled);
  registerSaviaRequestRoutes(app, db, saviaRequestService);
  registerSaviaFlowsRoutes(app, saviaFlows, canonicalHost);
  registerAgentToolRoutes(app, db, new URL(oauthUrls.authorizationUrl).origin, {
    assistantConfiguration: Boolean(assistantConfiguration),
    externalCollections: Boolean(externalCollections),
    companion: companionAvailable,
    flows: Boolean(
      saviaFlows?.service &&
      new TextEncoder().encode(saviaFlows.bridgeSecret?.trim() ?? "")
        .byteLength >= 32,
    ),
  });
  registerSaviaCollectionHostRoutes(app, db, saviaFlows);
  registerSaviaFlowsInferenceHostRoutes(app, {
    db,
    secret: saviaFlows?.bridgeSecret,
    configuration: assistantConfiguration,
  });
  registerSaviaNativeHostRoutes(app, {
    db,
    realtime,
    secret: saviaFlows?.bridgeSecret,
    files: documents,
    integrationKey: studioIntegrationKey,
    workflowBundles: solutionOptions.workflowBundles,
    extensionRegistry: solutionOptions.extensionRegistry,
  });
  registerSaviaFlowsPublicRoutes(app, saviaFlows);
  registerLookupRoutes(app, saviaRequestService);
  registerWorkflowWebhookRoutes(app, db, {
    rateLimiter: publicForms?.rateLimiter,
  });
  const quoteLinksAuth = authenticationMiddleware(
    db,
    authenticator ??
      betterAuthAuthenticator(
        resolvedAuthService,
        oauthResource,
        new PersonalApiKeys(db, oauthUrls.personalApiKeyDeploymentId ?? null),
        identityBridgeKey,
      ),
    canonicalHost,
  );
  app.use("/api/tenants/*/quote-links", quoteLinksAuth);
  app.use("/api/tenants/*/quote-links/*", quoteLinksAuth);
  const quoteLinksHostGuard = tenantHostGuard(db, canonicalHost);
  app.use("/api/tenants/*/quote-links", quoteLinksHostGuard);
  app.use("/api/tenants/*/quote-links/*", quoteLinksHostGuard);
  registerPublicQuoteRoutes(app, db, {
    rateLimiter: publicForms?.rateLimiter,
    publicOrigin:
      publicForms?.publicOrigin ?? new URL(oauthUrls.authorizationUrl).origin,
  });
  registerPublicFormRoutes(app, db, {
    ...publicForms,
    saviaRequest: publicForms?.saviaRequest ?? saviaRequestService,
    quote:
      publicForms?.quote ??
      createPublicQuoteAdapter({
        executor: quoteExecutor,
        encryptionKey: extensionConnectionsEncryptionKey,
      }),
  });
  registerRequestPageRoutes(app, db, saviaRequestService, realtime);
  registerRequestResultRoutes(app, db, saviaRequestService);
  registerCrmRoutes(app, db, crm);
  registerWhatsappRoutes(app, db, whatsapp);
  registerWhatsappChannelRoutes(app, db);
  registerWhatsappAssistantRoutes(
    app,
    db,
    Boolean(whatsappWebhook?.appSecret && whatsappWebhook?.verifyToken),
  );
  registerWhatsappNativeRoutes(
    app,
    db,
    whatsapp?.nango ?? createWhatsappNangoClient({}),
    whatsapp?.nativeContributions,
  );
  if (whatsappWebhook) registerWhatsappWebhook(app, whatsappWebhook);
  registerStudioRoutes(
    app,
    db,
    documents,
    studioIntegrationKey,
    crm,
    externalCollections,
    collectionGatewayFactory,
    sqlBridge,
    extensionActionExecutor,
    extensionConnectionsEncryptionKey,
    runtimeReleaseCatalog.beforeSolutionInstall(saviaRequestService),
    saviaRequestService,
    realtime,
    personalIntegrations,
    assistantConfiguration,
    documents ? runnerOptions : undefined,
  );
  registerTenantWorkspaceRoutes(app, db);
  registerTenantUserCapacityRoutes(app, db);
  registerPersonalIntegrationRoutes(app, db, personalIntegrations);
  registerPersonalCalendarRoutes(app, db, {
    secret: personalIntegrations?.calendarSecret,
  });
  registerPagesSearchSettingsRoutes(app, db);
  registerPagesSearchRoutes(app, db);
  registerPagesRoutes(app, db, documents);
  registerOfficeDocumentRoutes(app, db, documents);
  registerConnectedOfficeDocumentRoutes(
    app,
    db,
    personalIntegrations ?? {
      providers: createPersonalIntegrationProviderRegistry({}),
    },
  );
  registerOfficeSettingsRoutes(app, db);
  registerWorkspaceOptionRoutes(app, db, realtime);
  registerPublicPagesRoutes(app, db, documents, publicForms);
  registerUserPreferenceRoutes(app, db);
  registerDashboardLayoutRoutes(app, db);
  const notificationAuth = authenticationMiddleware(
    db,
    authenticator ??
      betterAuthAuthenticator(
        resolvedAuthService,
        oauthResource,
        new PersonalApiKeys(db, oauthUrls.personalApiKeyDeploymentId ?? null),
        identityBridgeKey,
      ),
    canonicalHost,
  );
  const notificationHostGuard = tenantHostGuard(db, canonicalHost);
  const notificationSession = async (context: Context, next: Next) => {
    const actor = actorFromContext(context);
    const path = context.req.path;
    const method = context.req.method.toUpperCase();
    const supportsTenantSelection =
      (method === "GET" && path === "/api/notifications/follows") ||
      (method === "POST" && path === "/api/notifications/follow") ||
      (method === "DELETE" &&
        /^\/api\/notifications\/follow\/[^/]+$/.test(path));
    // Only in-process tool dispatch can pin the inbox to its workspace.
    // Apply the same active-tenant and credential checks as explicit follows.
    const delegated = tenantMcpRequests.get(context.req.raw);
    const tenantIds =
      delegated !== undefined
        ? [String(delegated)]
        : supportsTenantSelection
          ? (context.req.queries("tenantId") ?? [])
          : [];
    let selectedTenantId: number | undefined;
    if (tenantIds.length > 0) {
      const rawTenantId = tenantIds[0];
      if (
        tenantIds.length !== 1 ||
        !/^(0|[1-9]\d*)$/.test(rawTenantId) ||
        !Number.isSafeInteger(Number(rawTenantId))
      ) {
        return context.json(
          {
            error: {
              code: "INVALID_TENANT_SELECTION",
              message: "Invalid tenantId.",
            },
          },
          400,
        );
      }
      selectedTenantId = Number(rawTenantId);
      const isPlatformAdmin = actor.globalRoles.includes("platform_admin");
      const credentialAllowsTenant =
        actor.credential?.kind !== "personal-api-key" ||
        actor.credential.tenantId === selectedTenantId;
      if (
        !canAccessSharedCrm(actor, `tenant:${selectedTenantId}`) ||
        !credentialAllowsTenant
      ) {
        throw new AuthenticationError(
          "AUTHORIZATION_FORBIDDEN",
          "You are not authorized to access this tenant.",
        );
      }
      const tenant = await db
        .prepare(
          "SELECT kind FROM tenants WHERE id = ? AND kind IN ('commercial', 'platform') AND is_active = 1",
        )
        .bind(selectedTenantId)
        .first<{ kind: string }>();
      if (!tenant) {
        return context.json(
          { error: { code: "TENANT_NOT_FOUND", message: "Tenant not found." } },
          404,
        );
      }
      if (
        tenant.kind === "platform" &&
        (selectedTenantId !== 0 || !isPlatformAdmin)
      ) {
        throw new AuthenticationError(
          "AUTHORIZATION_FORBIDDEN",
          "You are not authorized to access this tenant.",
        );
      }
    }
    if (selectedTenantId === undefined) {
      const hostSlug = tenantSlugFromApiRequest(context.req.raw, canonicalHost);
      if (hostSlug) {
        selectedTenantId =
          context.get(RESOLVED_TENANT_HOST_ID) ??
          (await resolveTenantSlug(db, hostSlug))?.id;
      } else {
        const membership = actor.memberships.find(
          (candidate) => candidate.isActive,
        );
        selectedTenantId = membership?.tenantId ?? membership?.agencyId;
      }
    }
    const session = context as unknown as {
      set(key: "principalId" | "tenant", value: string): void;
    };
    session.set("principalId", actor.principal.id);
    session.set(
      "tenant",
      selectedTenantId === undefined ? "" : `tenant:${selectedTenantId}`,
    );
    await next();
  };
  for (const path of ["/api/notifications", "/api/notifications/*"]) {
    app.use(path, notificationAuth);
    app.use(path, notificationHostGuard);
    app.use(path, notificationSession);
  }
  registerWebPush(
    app,
    db,
    new URL(oauthUrls.authorizationUrl).protocol === "https:"
      ? studioIntegrationKey
      : undefined,
  );
  registerNotifications(app as never, {
    policy: createNotificationPolicy(db),
    workspaceOnly: (request) => tenantMcpRequests.has(request),
    onWorkflowTaskResolved(workspace, principalId) {
      publishWorkflowInboxHint(realtime, workspace, principalId);
    },
  });
  registerTenantRoutes(
    app,
    db,
    userAdministrator ?? betterAuthUserAdministrator(resolvedAuthService),
    realtime,
    documents,
    saviaRequestService,
    resolvedAuthService && identityBridgeKey
      ? async (tenantId, renewLease) => {
          for (const removeSettings of [
            deleteTenantRegistrationSettings,
            deleteTenantSocialSettings,
            deleteTenantSSOSettings,
            deleteTenantEmailSettings,
          ]) {
            await renewLease();
            await removeSettings(
              resolvedAuthService,
              identityBridgeKey,
              tenantId,
            );
          }
        }
      : undefined,
    resolvedAuthService && identityBridgeKey
      ? (tenantId, active) =>
          setTenantSSOActivity(
            resolvedAuthService,
            identityBridgeKey,
            tenantId,
            active,
          )
      : undefined,
  );
  registerAccountAvatarRoutes(app, documents, resolvedAuthService);
  registerTenantBrandingRoutes(app, db, documents, canonicalHost);
  return app;
}
