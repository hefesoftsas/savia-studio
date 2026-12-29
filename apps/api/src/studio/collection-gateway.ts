import { createMcpPluginActionExecutor } from "./mcp-plugin-actions";
import {
  createRemoteWorkspaceApp,
  handlesRemoteWorkspace,
} from "../external-crm/remote-workspace";
import type { DocumentDeliveryBridge } from "@savia/studio-server/document-delivery";
import { dialectFor } from "@savia/db/dialect";
import { historyDatabase } from "@savia/studio-server/record-history-storage";
import {
  scopedRecordLinks,
  scopedRelationDefinitions,
} from "./scoped-record-links";
import { HTTPException } from "hono/http-exception";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import { accessDatabase } from "@savia/studio-server/access-authorization";
import { createStudioApp } from "@savia/studio-server/index";
import { ExtensionConnectionRepository } from "@savia/studio-server/extension-connections";
import { ExtensionSettingsRepository } from "@savia/studio-server/extension-settings";
import { isExtensionAvailable } from "@savia/studio-server/extensions";
import {
  disabledSolutionObjects,
  type SolutionOptions,
} from "@savia/studio-server/solutions";
import { solutionOptions } from "../solutions/catalog";
import type { StudioObject } from "@savia/studio-shared/metadata";
import type { ExtensionActionExecutor } from "@savia/studio-shared/extension-runtime";
import type { SaviaRequestService } from "@savia/studio-shared/savia-request-quotes";
import type { AppActor } from "../auth/types";
import { requestPageSchema } from "@savia/studio-shared/request-page";
import { canReadCollectionPage } from "@savia/studio-server/access-authorization";
import { requestCollectionRows } from "./request-collection-records";
import type { CrmRouteDependencies } from "../routes/crm";
import {
  createHubspotWorkspaceApp,
  handlesHubspotWorkspace,
} from "../external-crm/hubspot-workspace";
import {
  createCollectionRelationsApp,
  handlesCollectionRelationsPath,
} from "./collection-relations";
import {
  createCollectionSourceApp,
  handlesCollectionSourceRequest,
} from "./collection-sources";
import { createRecordBundlesApp } from "./record-bundles";
import type { SqlBridgeClient } from "./sql-bridge";
import { canManageSharedCrm } from "../external-crm/hubspot-access";
import { createNotificationPolicy } from "../notifications";

export type CollectionGatewayContext = {
  db: D1Database;
  files: R2Bucket;
  tenant: string;
  publicApiBasePath?: string;
  publicOrigin?: string;
  pluginRegistry?: { url: string; token: string; publishToken?: string };
  documentDelivery?: DocumentDeliveryBridge;
  actor: AppActor;
  accessPolicy?: AccessPolicy;
  integrationKey?: string;
  extensionConnectionsEncryptionKey?: string;
  crm?: CrmRouteDependencies;
  seedObjects: StudioObject[];
  /** Optional authenticated connector; local collections never require this service. */
  externalCollections?: { fetch(request: Request): Promise<Response> };
  /** Puente SQL para colecciones Postgres externas; sin él responden 503. */
  sqlBridge?: SqlBridgeClient;
  collectionFetch?: typeof fetch;
  actionExecutor?: ExtensionActionExecutor;
  saviaRequestService?: SaviaRequestService;
  readRequestCollection?: (
    pageName: string,
    actionId: string,
  ) => Promise<unknown>;
  beforeInstall?: SolutionOptions["beforeInstall"];
};

export function canManageTenantExtensions(
  actor: AppActor,
  tenant: string,
): boolean {
  if (actor.globalRoles.includes("platform_admin")) return true;
  const tenantId = Number(tenant.replace(/^tenant:/, ""));
  if (!Number.isInteger(tenantId)) return false;
  return actor.memberships.some(
    (membership) =>
      membership.isActive &&
      (membership.tenantId ?? membership.agencyId) === tenantId &&
      ["agency_admin", "tenant_admin"].includes(membership.role),
  );
}

function canReadRequestCollection(actor: AppActor, tenant: string) {
  if (actor.globalRoles.includes("platform_admin")) return true;
  const tenantId = Number(tenant.replace(/^tenant:/, ""));
  return actor.memberships.some(
    (membership) =>
      membership.isActive &&
      (membership.tenantId ?? membership.agencyId) === tenantId &&
      ["agency_admin", "tenant_admin", "admin", "owner"].includes(
        membership.role,
      ),
  );
}

export function createCollectionGateway(context: CollectionGatewayContext) {
  const {
    db,
    files,
    tenant,
    actor,
    integrationKey,
    extensionConnectionsEncryptionKey,
    seedObjects,
  } = context;
  const isExtensionActive = (tenantId: string, extensionId: string) =>
    isExtensionAvailable(
      db,
      tenantId,
      extensionId,
      solutionOptions.extensionRegistry,
    );
  const connectionRepository = new ExtensionConnectionRepository(db, {
    encryptionKey: extensionConnectionsEncryptionKey,
    isExtensionActive,
  });
  const settingsRepository = new ExtensionSettingsRepository(db, {
    isExtensionActive,
  });
  const local = () =>
    createStudioApp(tenant, {
      principalId: actor.principal.id,
      documentDelivery: context.documentDelivery,
      apiBasePath: context.publicApiBasePath,
      entryGrantSecret: integrationKey,
      pluginRegistry: context.pluginRegistry,
      pluginDevelopmentAccess: {
        workspaceLabel: `Workspace ${tenant.replace(/^tenant:/, "")}`,
        read:
          canManageTenantExtensions(actor, tenant) &&
          (actor.credential?.kind !== "personal-api-key" ||
            actor.credential.scopes.includes("plugins:read")),
        publish:
          canManageTenantExtensions(actor, tenant) &&
          (actor.credential?.kind !== "personal-api-key" ||
            actor.credential.scopes.includes("plugins:publish")),
      },
      policy: createNotificationPolicy(db),
      integrationFetch: context.collectionFetch,
      authorizeWorkflow: async ({ workspace }) =>
        canManageSharedCrm(actor, workspace),
      accessPolicy: context.accessPolicy,
      seedObjects,
      ...solutionOptions,
      beforeInstall: context.beforeInstall,
      connectionRepository,
      settingsRepository,
      actionExecutor: context.actionExecutor,
      executeMcpAction: createMcpPluginActionExecutor({
        db,
        tenant,
        principalId: actor.principal.id,
        integrationKey,
        fetcher: context.collectionFetch,
      }),
      saviaRequestService: context.saviaRequestService,
      canManageExtension: ({ tenantId }) =>
        canManageTenantExtensions(actor, tenantId),
    });
  const gateway = {
    async prepare() {},
    async fetch(request: Request): Promise<Response> {
      const path = new URL(request.url).pathname;
      const requestObjectPath =
        /^\/api\/(records|import|export)\/([^/]+)(?:\/([^/]+))?$/.exec(path);
      if (requestObjectPath) {
        const objectName = decodeURIComponent(requestObjectPath[2]!);
        const stored = await db
          .prepare(
            "SELECT name,label,description,config FROM studio_objects WHERE tenant_id=? AND name=?",
          )
          .bind(tenant, objectName)
          .first<StudioObject>();
        if (stored) {
          const object = {
            ...stored,
            config:
              typeof stored.config === "string"
                ? JSON.parse(stored.config)
                : stored.config,
          } as StudioObject;
          const page = requestPageSchema.safeParse(
            object.config.studio?.requestPage,
          );
          if (page.success && page.data.crud) {
            if (!canReadRequestCollection(actor, tenant))
              return Response.json(
                { error: "Tenant administration access is required." },
                { status: 403 },
              );
            if (requestObjectPath[1] !== "records" || request.method !== "GET")
              return Response.json(
                {
                  error:
                    "Request-backed collections are read-only through this route.",
                },
                { status: 403 },
              );
            if (
              context.accessPolicy &&
              !canReadCollectionPage(context.accessPolicy, objectName)
            )
              return Response.json(
                {
                  error: "You do not have permission to read this collection.",
                },
                { status: 403 },
              );
            if (!context.readRequestCollection)
              return Response.json(
                { error: "The configured request service is unavailable." },
                { status: 503 },
              );
            try {
              const records = await requestCollectionRows(
                object,
                context.readRequestCollection,
                context.accessPolicy,
              );
              if (requestObjectPath[3]) {
                const id = decodeURIComponent(requestObjectPath[3]);
                const record = records.find((candidate) => candidate.id === id);
                return record
                  ? Response.json({ data: record })
                  : Response.json(
                      { error: "Record not found." },
                      { status: 404 },
                    );
              }
              const url = new URL(request.url);
              const pageNumber = Math.max(
                1,
                Number(url.searchParams.get("page")) || 1,
              );
              const perPage = Math.min(
                100,
                Math.max(1, Number(url.searchParams.get("perPage")) || 25),
              );
              const start = (pageNumber - 1) * perPage;
              return Response.json({
                data: records.slice(start, start + perPage),
                total: records.length,
                page: pageNumber,
                perPage,
              });
            } catch (error) {
              const status =
                error && typeof error === "object" && "status" in error
                  ? Number((error as { status: unknown }).status)
                  : 503;
              const safeStatus = [403, 404, 503].includes(status)
                ? status
                : 503;
              return Response.json(
                { error: "The configured request could not be completed." },
                { status: safeStatus },
              );
            }
          }
        }
      }
      if (/^\/api\/record-bundles\/[^/]+\/?$/.test(path))
        return createRecordBundlesApp({
          db: historyDatabase(
            context.accessPolicy
              ? accessDatabase(db, context.accessPolicy)
              : db,
            tenant,
            { kind: "user", id: actor.principal.id },
          ),
          tenant,
          principalId: actor.principal.id,
        }).fetch(request);
      if (
        context.accessPolicy &&
        /^\/api\/record-links\/[^/]+\/[^/]+$/.test(path) &&
        request.method === "GET"
      )
        return scopedRecordLinks(
          request,
          accessDatabase(db, context.accessPolicy),
          tenant,
          context.accessPolicy,
        );
      if (
        context.accessPolicy &&
        path === "/api/collection-relations" &&
        request.method === "GET"
      )
        return scopedRelationDefinitions(
          accessDatabase(db, context.accessPolicy),
          tenant,
          context.accessPolicy,
        );
      if (context.accessPolicy) {
        const match =
          /^\/api\/(?:objects|records|views|record-detail|record-links|record-notes|record-activity|collection-options|files|import|export)\/([^/]+)/.exec(
            path,
          );
        if (match) {
          const row = await db
            .prepare(
              "SELECT config FROM studio_objects WHERE tenant_id=? AND name=?",
            )
            .bind(tenant, decodeURIComponent(match[1]))
            .first<{ config: string }>();
          const studio = row ? JSON.parse(row.config).studio : undefined;
          const binding = await db
            .prepare(
              "SELECT 1 FROM crm_collection_bindings WHERE tenant_id=? AND object_name=?",
            )
            .bind(tenant, decodeURIComponent(match[1]))
            .first();
          if (
            binding &&
            context.actor.credential?.kind !== "personal-api-key" &&
            request.method === "GET" &&
            /^\/api\/(?:objects|records|views|record-detail|record-links|record-notes|record-activity)\//.test(
              path,
            )
          ) {
            const shared = await db
              .prepare(
                "SELECT 1 FROM crm_collection_bindings WHERE tenant_id=? AND object_name=? AND " +
                  dialectFor(db).jsonValue("config", "$.kind") +
                  "='crm' AND " +
                  dialectFor(db).jsonValue("config", "$.provider") +
                  " IN ('hubspot','salesforce','zoho','pipedrive') AND " +
                  dialectFor(db).jsonValue("config", "$.accessScope") +
                  "='tenant'",
              )
              .bind(tenant, decodeURIComponent(match[1]))
              .first();
            if (
              shared &&
              context.accessPolicy.grants.some(
                (g) =>
                  g.resource === `collection:${decodeURIComponent(match[1])}` &&
                  g.action === "read" &&
                  g.roleId.startsWith("builtin:"),
              )
            )
              return createCollectionGateway({
                ...context,
                accessPolicy: undefined,
              }).fetch(request);
          }
          if (binding || studio?.business || studio?.collection)
            return Response.json(
              { error: "This adapter does not support this access policy." },
              { status: 403 },
            );
        }
        return local().fetch(request, {
          DB: accessDatabase(db, context.accessPolicy),
          FILES: files,
          POC_LOCAL: "false",
          INTEGRATION_KEY: integrationKey,
        });
      }
      if (/^\/api\/record-bundles\/[^/]+\/?$/.test(path))
        return createRecordBundlesApp({
          db: historyDatabase(db, tenant, {
            kind: "user",
            id: actor.principal.id,
          }),
          tenant,
          principalId: actor.principal.id,
        }).fetch(request);
      if (path === "/api/collection-catalog" && context.externalCollections) {
        try {
          const response = await context.externalCollections.fetch(
            request.clone() as Request,
          );
          if (response.ok) return response;
        } catch {}
      }
      if (path === "/api/collection-bindings" && request.method === "POST") {
        const body: any = await request.clone().json();
        if (body.domain) {
          if (!context.externalCollections)
            return Response.json(
              { error: "Conecta el servicio de esta colección." },
              { status: 503 },
            );
          return context.externalCollections.fetch(request);
        }
      }
      const match =
        /^\/api\/(?:objects|records|views|record-detail|record-links|record-notes|record-activity|collection-options|collection-bindings|files|import|export)\/([^/]+)/.exec(
          path,
        );
      // Only object-specific routes need an adapter check. The catalog
      // reads its own live solution and plugin visibility in Studio.
      if (
        match &&
        (await disabledSolutionObjects(db, tenant)).has(
          decodeURIComponent(match[1]),
        )
      )
        return Response.json(
          { error: "El paquete está desactivado." },
          { status: 404 },
        );
      const row = match
        ? await db
            .prepare(
              "SELECT config FROM studio_objects WHERE tenant_id=? AND name=?",
            )
            .bind(tenant, decodeURIComponent(match[1]))
            .first<{ config: string }>()
        : null;
      const objectConfig = row ? JSON.parse(row.config) : undefined;
      const studio = objectConfig?.studio;
      const optionsPath = /^\/api\/collection-options\/[^/]+\/([^/]+)$/.exec(
        path,
      );
      const externalOptions =
        optionsPath &&
        objectConfig?.fields?.[decodeURIComponent(optionsPath[1])]?.config
          ?.collectionOptions;

      if (
        externalOptions ||
        studio?.collection?.kind === "domain" ||
        studio?.business ||
        path.startsWith("/api/business/")
      ) {
        if (!context.externalCollections)
          return Response.json(
            { error: "El servicio de esta colección no está disponible." },
            { status: 503 },
          );
        return context.externalCollections.fetch(request);
      }
      if (await handlesRemoteWorkspace(context, path))
        return createRemoteWorkspaceApp(context).fetch(request);
      if (await handlesHubspotWorkspace(context, path))
        return createHubspotWorkspaceApp(context).fetch(request);
      if (handlesCollectionRelationsPath(path)) {
        return createCollectionRelationsApp({
          db,
          tenant,
          readRecord: async (object, id) => {
            const response = await gateway.fetch(
              new Request(
                "https://crm.internal/api/records/" +
                  encodeURIComponent(object) +
                  "/" +
                  encodeURIComponent(id),
              ),
            );
            if (!response.ok)
              throw new HTTPException(404, {
                message: "Registro relacionado no disponible.",
              });
            return (
              (await response.json()) as { data: Record<string, unknown> }
            ).data;
          },
        }).fetch(request);
      }
      if (await handlesCollectionSourceRequest(db, tenant, path))
        return createCollectionSourceApp(
          db,
          files,
          tenant,
          actor.principal.id,
          integrationKey,
          context.collectionFetch,
          undefined,
          context.sqlBridge,
          context.sqlBridge?.database,
          context.publicOrigin
            ? {
                origin: context.publicOrigin,
                apiBasePath: context.publicApiBasePath ?? "",
              }
            : undefined,
        ).fetch(request);
      if (
        /^\/api\/objects(?:\/[^/]+(?:\/preview)?)?$/.test(path) &&
        ["POST", "PUT"].includes(request.method)
      ) {
        const body: any = await request.clone().json();
        const config = (path.endsWith("/preview") ? body.object : body)?.config
          ?.studio;
        if (
          (config?.business && !studio?.business) ||
          (config?.collection && !studio?.collection) ||
          (config?.capabilities && !studio?.collection)
        )
          return Response.json(
            { error: "Conecta las capacidades desde Fuentes y colecciones." },
            { status: 422 },
          );
        if (config?.capabilities) {
          delete config.capabilities;
          const headers = new Headers(request.headers);
          headers.delete("content-length");
          request = new Request(request.url, {
            method: request.method,
            headers,
            body: JSON.stringify(body),
          });
        }
      }
      return local().fetch(request, {
        DB: db,
        FILES: files,
        POC_LOCAL: "false",
        INTEGRATION_KEY: integrationKey,
      });
    },
  };
  return gateway;
}
