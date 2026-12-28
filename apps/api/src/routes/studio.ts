import { createStudioDocumentRunner } from "../companion-runner/studio-document";
import type { CompanionRunnerOptions } from "../companion-runner/routes";
import { displaySummary, recordAssistant } from "../studio/record-assistant";
import { runnerDraft } from "../studio/runner-draft";
import { documentDeliveryBridge } from "../personal-integrations/document-delivery";
import type { PersonalIntegrationRouteDependencies } from "./personal-integrations";
import type { AssistantConfigurationRepository } from "../assistant/configuration";
import { dialectFor } from "@savia/db/dialect";
import { streamingRequest } from "../lib/streaming-request";
import { publishRecordBundleChanges } from "../studio/record-bundle-realtime";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { ExtensionActionExecutor } from "@savia/studio-shared/extension-runtime";
import { COLLECTION_CREATION_KEY_HEADER } from "@savia/studio-shared/metadata";
import type { SaviaRequestService } from "@savia/studio-shared/savia-request-quotes";
import { actorFromContext } from "../auth/middleware";
import { hasCustomAccess } from "../auth/access-context";
import { loadAccessPolicy } from "../auth/access-repository";
import { authorizePersonalApiKeyRequest } from "../auth/personal-api-key-policy";
import { apiKeyAccessPolicy } from "../studio/api-key-access";
import { AuthenticationError } from "../auth/types";
import {
  canAccessSharedCrm,
  canManageSharedCrm,
} from "../external-crm/hubspot-access";
import { createCollectionGateway } from "../studio/collection-gateway";
import type { SqlBridgeClient } from "../studio/sql-bridge";
import { dynamicOpenApi } from "../studio/dynamic-openapi";
import { dynamicScalar } from "../studio/dynamic-scalar";
import type { CrmRouteDependencies } from "./crm";
import type { SolutionOptions } from "@savia/studio-server/solutions";
import type { RealtimeHubClient } from "../realtime/hub-client";
import { publishRealtime } from "../realtime/hub-client";
import { tenantRoom } from "../realtime/protocol";
import { isExtensionAvailable } from "@savia/studio-server/extensions";
import {
  pluginAiProvider,
  storeConfigFor,
} from "@savia/studio-server/plugin-store";
import {
  filterPluginSidebarNavigation,
  type PluginSidebarNavigation,
} from "@savia/studio-shared/sidebar-preset";
import { solutionOptions } from "../solutions/catalog";
import {
  DocumentAnalysisError,
  documentExtensionForFilename,
  documentMimeForFilename,
  handleStudioDocumentAnalysis,
} from "../studio/document-analysis";
import {
  assertOfficeSuiteEnabled,
  OfficeSettingsError,
} from "../office-settings/service";

export async function resolveStudioTenantKey(
  tenantId: number,
): Promise<string> {
  if (!Number.isSafeInteger(tenantId) || tenantId < 0)
    throw new RangeError("Tenant id must be a non-negative safe integer");
  return `tenant:${tenantId}`;
}

export function registerStudioRoutes(
  app: OpenAPIHono,
  db: D1Database,
  files?: R2Bucket,
  integrationKey?: string,
  dependencies?: CrmRouteDependencies,
  externalService?: { fetch(request: Request): Promise<Response> },
  gatewayFactory = createCollectionGateway,
  sqlBridge?: SqlBridgeClient,
  actionExecutor?: ExtensionActionExecutor,
  extensionConnectionsEncryptionKey?: string,
  beforeInstall?: SolutionOptions["beforeInstall"],
  saviaRequestService?: SaviaRequestService,
  realtime?: RealtimeHubClient,
  personalIntegrations?: PersonalIntegrationRouteDependencies,
  assistantConfiguration?: AssistantConfigurationRepository,
  companionRunner?: CompanionRunnerOptions,
) {
  const handleStudioRequest = async (c: any) => {
    const actor = actorFromContext(c);
    const expectedPrincipal = c.req.header("X-Savia-Sync-Principal");
    if (
      expectedPrincipal !== undefined &&
      expectedPrincipal !== actor.principal.id
    )
      return c.json(
        {
          error: "The authenticated principal changed. Reopen this workspace.",
        },
        403,
      );
    const paramValue = c.req.param("tenantId") ?? c.req.param("agencyId");
    const tenantId = Number(paramValue);
    if (!Number.isSafeInteger(tenantId) || tenantId < 0)
      return c.json(
        {
          error: {
            code: "INVALID_TENANT",
            message: "Selecciona un tenant válido.",
          },
        },
        400,
      );
    const key =
      actor.credential?.kind === "personal-api-key"
        ? actor.credential
        : undefined;
    if (key)
      authorizePersonalApiKeyRequest(c.req.raw, key.scopes, key.tenantId);
    const url = new URL(c.req.url);
    const isTenantRoute = url.pathname.startsWith("/v1/tenants/");
    const tenantKey = await resolveStudioTenantKey(tenantId);
    const tenant = await db
      .prepare(
        "SELECT t.id,t.kind FROM tenants t WHERE t.id=? AND t.is_active=1",
      )
      .bind(tenantId)
      .first<{ id: number; kind: string }>();
    if (
      !tenant ||
      (tenant.kind === "platform" &&
        !actor.globalRoles.includes("platform_admin")) ||
      (tenant.kind !== "platform" && tenant.kind !== "commercial")
    )
      return c.json(
        {
          error: {
            code: "TENANT_NOT_FOUND",
            message: "El tenant no existe o está inactivo.",
          },
        },
        404,
      );
    if (tenant.kind === "platform" && tenantId !== 0)
      return c.json(
        {
          error: {
            code: "TENANT_NOT_FOUND",
            message: "El tenant no existe o está inactivo.",
          },
        },
        404,
      );
    const manager = canManageSharedCrm(actor, tenantKey);
    const accessPolicy = key
      ? await apiKeyAccessPolicy(
          db,
          await loadAccessPolicy(db, actor, `tenant:${tenantId}`),
          key.scopes,
        )
      : !manager &&
          (await hasCustomAccess(db, actor.principal.id, `tenant:${tenantId}`))
        ? await loadAccessPolicy(db, actor, `tenant:${tenantId}`)
        : undefined;
    let sharedNames: Set<string> | undefined;
    // Canonical prefix is /v1/studio; /v1/dynamic-crm stays as a legacy
    // alias and echoes back so old clients keep working.
    const routePrefix = isTenantRoute
      ? `/v1/tenants/${paramValue}/crm`
      : url.pathname.startsWith("/v1/studio/")
        ? `/v1/studio/${paramValue}`
        : `/v1/dynamic-crm/${paramValue}`;
    const requestedPath = url.pathname.slice(routePrefix.length);
    const officeEditorPath =
      /^\/api\/file\/[^/]+\/office$/.test(requestedPath) ||
      /^\/api\/file\/[^/]+\/revisions(?:\/\d+\/download)?$/.test(requestedPath);
    const readOnlyBootstrap =
      c.req.method === "POST" &&
      ["/api/bootstrap", "/api/business/setup"].includes(requestedPath);
    if (
      !manager &&
      c.req.method === "DELETE" &&
      /^\/api\/audit(?:\/[^/]+)?$/.test(requestedPath)
    )
      throw new AuthenticationError(
        "AUTHORIZATION_FORBIDDEN",
        "Solo los administradores pueden eliminar eventos de auditoría.",
      );
    // A deletion preview includes dependent schemas and counts across the tenant.
    if (
      !manager &&
      /^\/api\/objects\/[^/]+\/deletion-preview$/.test(requestedPath)
    )
      throw new AuthenticationError(
        "AUTHORIZATION_FORBIDDEN",
        "Screen deletion requires tenant administration access.",
      );
    if (!manager && !accessPolicy) {
      if (
        !canAccessSharedCrm(actor, tenantKey) ||
        (c.req.method !== "GET" && !readOnlyBootstrap)
      )
        throw new AuthenticationError(
          "AUTHORIZATION_FORBIDDEN",
          "No tienes permiso para esta operación en el tenant.",
        );
      const rows = await db
        .prepare(
          "SELECT object_name FROM crm_collection_bindings WHERE tenant_id=? AND " +
            dialectFor(db).jsonValue("config", "$.kind") +
            "='crm' AND " +
            dialectFor(db).jsonValue("config", "$.provider") +
            " IN ('hubspot','salesforce','zoho','pipedrive') AND " +
            dialectFor(db).jsonValue("config", "$.accessScope") +
            "='tenant'",
        )
        .bind(tenantKey)
        .all<{ object_name: string }>();
      sharedNames = new Set(rows.results.map((row) => row.object_name));
      const path = requestedPath;
      const match =
        /^\/api\/(?:objects|records|record-detail|record-activity|record-notes|record-links|views)\/([^/]+)(?:\/|$)/.exec(
          path,
        );
      if (
        !sharedNames.size ||
        (!readOnlyBootstrap &&
          path !== "/api/objects" &&
          (!match || !sharedNames.has(decodeURIComponent(match[1]))))
      )
        throw new AuthenticationError(
          "AUTHORIZATION_FORBIDDEN",
          "Esta colección no está compartida con el tenant.",
        );
    }
    if (!files)
      return c.json(
        {
          error: {
            code: "CRM_UNAVAILABLE",
            message: "El almacenamiento del CRM no está disponible.",
          },
        },
        503,
      );
    // Members use already-installed shared collections; bootstrapping must not mutate schema.
    if (!manager && readOnlyBootstrap) {
      if (requestedPath === "/api/bootstrap")
        c.header("X-Savia-Bootstrap-Replica", "unchanged");
      return c.json({ ok: true });
    }
    let path = requestedPath;
    if (
      c.req.method === "GET" &&
      ["/api/openapi.json", "/api/docs"].includes(path)
    ) {
      if (accessPolicy)
        throw new AuthenticationError(
          "AUTHORIZATION_FORBIDDEN",
          "Collection documentation requires administration access.",
        );
      const document = await dynamicOpenApi(db, {
        tenant: tenantKey,
        apiBasePath: routePrefix,
      });
      c.header("cache-control", "no-store");
      if (path === "/api/openapi.json") return c.json(document);
      return dynamicScalar(c, document, routePrefix);
    }
    if (path.startsWith("/api/published/")) {
      const match =
        /^\/api\/published\/([a-z][a-z0-9_]{0,47})(?:\/([0-9a-f-]{36}))?$/.exec(
          path,
        );
      if (!match)
        return c.json(
          { error: { code: "CRM_NOT_FOUND", message: "Ruta no encontrada." } },
          404,
        );
      const allowed = match[2] ? ["GET", "PATCH", "DELETE"] : ["GET", "POST"];
      if (!allowed.includes(c.req.method))
        return c.json(
          {
            error: {
              code: "CRM_METHOD_NOT_ALLOWED",
              message: "Método no permitido.",
            },
          },
          405,
        );
      path = `/api/records/${match[1]}${match[2] ? "/" + match[2] : ""}`;
    }
    if (officeEditorPath) {
      try {
        await assertOfficeSuiteEnabled(db, tenantId);
      } catch (error) {
        if (error instanceof OfficeSettingsError) {
          return c.json(
            { error: { code: error.code, message: error.message } },
            error.status,
          );
        }
        throw error;
      }
    }
    const headers = new Headers();
    for (const name of [
      "content-type",
      "idempotency-key",
      COLLECTION_CREATION_KEY_HEADER,
      "x-savia-sync-principal",
      "x-savia-policy-revision",
    ]) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    const request = streamingRequest(
      "https://crm.internal" + path + url.search,
      {
        method: c.req.method,
        headers,
        signal: c.req.method === "GET" ? c.req.raw.signal : undefined,
        body: ["GET", "HEAD"].includes(c.req.method)
          ? undefined
          : c.req.raw.body,
      },
    );
    const gateway = gatewayFactory({
      db,
      files,
      tenant: tenantKey,
      publicApiBasePath: routePrefix,
      publicOrigin: url.origin,
      documentDelivery: documentDeliveryBridge(
        db,
        actor.principal.id,
        personalIntegrations,
        actor.principal.displayName,
      ),
      actor,
      accessPolicy,
      crm: dependencies,
      integrationKey,
      extensionConnectionsEncryptionKey,
      seedObjects: [],
      sqlBridge,
      externalCollections: externalService
        ? {
            fetch: async (request: Request) => {
              const target = new URL(request.url);
              target.pathname = routePrefix + target.pathname;
              const forwarded = new Headers(request.headers);
              for (const name of ["authorization", "cookie"]) {
                const value = c.req.header(name);
                if (value) forwarded.set(name, value);
              }
              return externalService.fetch(
                streamingRequest(target, {
                  method: request.method,
                  headers: forwarded,
                  body: ["GET", "HEAD"].includes(request.method)
                    ? undefined
                    : request.body,
                }),
              );
            },
          }
        : undefined,
      actionExecutor,
      beforeInstall,
      saviaRequestService,
      readRequestCollection: async (pageName, actionId) => {
        const headers = new Headers({ "content-type": "application/json" });
        for (const name of ["authorization", "cookie", "origin"])
          if (c.req.header(name)) headers.set(name, c.req.header(name)!);
        const response = await app.fetch(
          new Request(new URL("/v1/request-pages/runs", url.origin), {
            method: "POST",
            headers,
            body: JSON.stringify({
              id: crypto.randomUUID(),
              tenantId,
              pageName,
              actionId,
              mode: "live",
              values: {},
            }),
          }),
        );
        if (!response.ok) {
          const error = new Error(
            "Request collection execution failed.",
          ) as Error & { status: number };
          error.status = response.status;
          throw error;
        }
        const run = (await response.json()) as { result?: { data?: unknown } };
        return run.result?.data;
      },
    });
    await gateway.prepare();
    const syncMatch = /^\/api\/local-sync\/push\/([^/]+)$/.exec(path);
    const syncMutation =
      syncMatch && c.req.method === "POST"
        ? ((await request
            .clone()
            .json()
            .catch(() => undefined)) as
            { action?: string; id?: string } | undefined)
        : undefined;
    // An installed read projection may also back a native assistant panel.
    const actionMatch =
      /^\/api\/extensions\/([a-z0-9.-]+)\/actions\/([a-z0-9.-]+)$/.exec(path);
    if (
      actionMatch &&
      request.method === "POST" &&
      actionMatch[1].startsWith("custom.")
    ) {
      const [, extensionId, actionId] = actionMatch;
      const config = await storeConfigFor(db, tenantKey, extensionId);
      const projection = config?.actions.find(
        (action) =>
          action.kind === "record-read" &&
          action.assistantActionId === actionId,
      );
      if (projection?.kind === "record-read") {
        if (
          key ||
          (actor.credential?.kind === "oauth" &&
            !actor.credential.scopes.includes("savia.api.write")) ||
          (c.req.header("origin") && c.req.header("origin") !== url.origin)
        ) {
          return c.json({ error: { code: "CHAT_ACCESS_DENIED" } }, 403);
        }
        return recordAssistant({
          requiredProvider: await pluginAiProvider(
            db,
            tenantKey,
            extensionId,
            config,
          ),
          db,
          tenantId,
          principalId: actor.principal.id,
          request,
          configuration: assistantConfiguration,
          extensionId,
          actionId,
          read: async (recordId) => {
            // Inference can outlive a role or plugin update. Never reuse a
            // previous projection if its declaration or grant has changed.
            if (accessPolicy) {
              const current = await loadAccessPolicy(
                db,
                actor,
                accessPolicy.scope,
              );
              if (current.revision !== accessPolicy.revision) return null;
            }
            const active = await storeConfigFor(db, tenantKey, extensionId);
            const action = active?.actions.find(
              (item) => item.id === projection.id,
            );
            if (JSON.stringify(action) !== JSON.stringify(projection))
              return null;
            const response = await gateway.fetch(
              new Request(
                "https://crm.internal/api/extensions/" +
                  encodeURIComponent(extensionId) +
                  "/actions/" +
                  encodeURIComponent(projection.id),
                {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ input: { recordId } }),
                },
              ),
            );
            if (!response.ok) return null;
            const result = (await response.json()) as {
              data?: { output?: Record<string, unknown> };
            };
            const output = result.data?.output;
            if (!output || typeof output !== "object" || Array.isArray(output))
              return null;
            return displaySummary(
              active?.collections ?? [],
              projection.object,
              Object.fromEntries(
                projection.fields
                  .filter((field) => Object.hasOwn(output, field))
                  .map((field) => [field, output[field]]),
              ),
            );
          },
        });
      }
    }
    const draftMatch = /^\/api\/extensions\/([a-z0-9._-]+)\/runner-draft$/.exec(
      path,
    );
    if (draftMatch) {
      const extensionId = draftMatch[1];
      if (
        key ||
        (actor.credential?.kind === "oauth" &&
          !actor.credential.scopes.includes("savia.api.write")) ||
        (c.req.header("origin") && c.req.header("origin") !== url.origin)
      )
        return c.json({ error: { code: "DRAFT_ACCESS_DENIED" } }, 403);
      return runnerDraft({
        db,
        principalId: actor.principal.id,
        request,
        authorize: async (object, id) => {
          if (
            !(await isExtensionAvailable(
              db,
              tenantKey,
              extensionId,
              solutionOptions.extensionRegistry,
            ))
          )
            return false;
          const config = await storeConfigFor(db, tenantKey, extensionId);
          if (!config?.screens.some((screen) => screen.object === object))
            return false;
          const response = await gateway.fetch(
            new Request(
              "https://crm.internal/api/records/" +
                encodeURIComponent(object) +
                "/" +
                encodeURIComponent(id),
            ),
          );
          return response.ok;
        },
      });
    }
    const documentAnalysisMatch =
      /^\/api\/extensions\/([^/]+)\/document-analysis$/.exec(path);
    if (documentAnalysisMatch) {
      const extensionId = decodeURIComponent(documentAnalysisMatch[1]);
      const analysis = await handleStudioDocumentAnalysis({
        request: c.req.raw,
        tenantId,
        actor,
        extensionId,
        assistantConfiguration,
        executeWithRunner: companionRunner
          ? createStudioDocumentRunner(db, companionRunner, {
              principalId: actor.principal.id,
              tenantId: tenantKey,
              extensionId,
              signal: c.req.raw.signal,
            })
          : undefined,
        isExtensionAvailable: (id) =>
          isExtensionAvailable(
            db,
            tenantKey,
            id,
            solutionOptions.extensionRegistry,
          ),
        isCollectionDeclared: async (id, object) => {
          const config = await storeConfigFor(db, tenantKey, id);
          return Boolean(
            config?.collections.some(
              (collection) =>
                collection.object &&
                typeof collection.object === "object" &&
                "name" in collection.object &&
                collection.object.name === object,
            ),
          );
        },
        allowedDownloadHosts:
          (await storeConfigFor(db, tenantKey, extensionId))?.documentDownloads
            ?.allowedHosts ?? [],
        authorizeTarget: async (object, recordId) => {
          // Reuse the authenticated gateway's row ACL and existence check
          // before making any outbound document request. Upload enforces write
          // access again before persistence or AI analysis.
          const target = await gateway.fetch(
            new Request(
              `https://crm.internal/api/files/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}`,
            ),
          );
          if (!target.ok)
            throw new DocumentAnalysisError(
              "The document record is not accessible.",
              target.status === 403 ? 403 : 404,
              "DOCUMENT_TARGET_UNAVAILABLE",
            );
        },
        persist: async (document) => {
          const form = new FormData();
          const bytes = new Uint8Array(document.content.byteLength);
          bytes.set(document.content);
          form.set(
            "file",
            new File([bytes.buffer], document.filename, {
              type:
                documentMimeForFilename(document.filename) ?? "application/pdf",
            }),
          );
          const uploaded = await gateway.fetch(
            new Request(
              `https://crm.internal/api/files/${encodeURIComponent(document.object)}/${encodeURIComponent(document.recordId)}`,
              { method: "POST", body: form },
            ),
          );
          const body = (await uploaded.json().catch(() => null)) as {
            data?: unknown;
          } | null;
          if (!uploaded.ok || !body?.data || typeof body.data !== "object")
            throw new DocumentAnalysisError(
              "The document could not be saved to this record.",
              uploaded.status === 403
                ? 403
                : uploaded.status === 404
                  ? 404
                  : 422,
              "DOCUMENT_UPLOAD_FAILED",
            );
          return body.data as {
            id: string;
            name: string;
            mime: string;
            size: number;
            version: number;
            created_at?: string;
          };
        },
        loadExisting: async ({ object, recordId, fileId }) => {
          const row = await db
            .prepare(
              "SELECT id,name,mime,size,version,created_at FROM studio_files WHERE tenant_id=? AND id=? AND object_name=? AND record_id=?",
            )
            .bind(tenantKey, fileId, object, recordId)
            .first<{
              id: string;
              name: string;
              mime: string;
              size: number;
              version: number;
              created_at?: string;
            }>();
          if (
            !row ||
            !documentExtensionForFilename(row.name) ||
            row.size > 5 * 1024 * 1024
          )
            throw new DocumentAnalysisError(
              "The saved document could not be found for this record.",
              404,
              "DOCUMENT_NOT_FOUND",
            );
          const downloaded = await gateway.fetch(
            new Request(
              `https://crm.internal/api/file/${encodeURIComponent(fileId)}/download`,
            ),
          );
          if (!downloaded.ok)
            throw new DocumentAnalysisError(
              "The saved document could not be loaded for this record.",
              downloaded.status === 403 ? 403 : 404,
              "DOCUMENT_NOT_FOUND",
            );
          const buffer = await downloaded.arrayBuffer();
          if (buffer.byteLength > 5 * 1024 * 1024)
            throw new DocumentAnalysisError(
              "Document files must be 5 MB or smaller.",
              413,
              "DOCUMENT_TOO_LARGE",
            );
          const content = new Uint8Array(buffer);
          if (documentExtensionForFilename(row.name) === ".pdf") {
            if (new TextDecoder().decode(content.subarray(0, 5)) !== "%PDF-")
              throw new DocumentAnalysisError(
                "The saved file does not contain a valid PDF.",
                415,
                "INVALID_PDF",
              );
          } else if (
            content.length < 4 ||
            content[0] !== 0x50 ||
            content[1] !== 0x4b ||
            content[2] !== 0x03 ||
            content[3] !== 0x04
          )
            throw new DocumentAnalysisError(
              "The saved file is not a valid Office document.",
              415,
              "INVALID_DOCUMENT",
            );
          let binary = "";
          for (let offset = 0; offset < content.length; offset += 0x7ffe)
            binary += String.fromCharCode(
              ...content.subarray(offset, offset + 0x7ffe),
            );
          return {
            file: row,
            input: {
              object,
              recordId,
              filename: row.name,
              content,
              base64: btoa(binary),
              locale: "es",
            },
          };
        },
      });
      return new Response(analysis.body, {
        status: analysis.status,
        headers: analysis.headers,
      });
    }
    const response = await gateway.fetch(request);
    const deliveryMatch = /^\/api\/file\/([^/]+)\/delivery\/confirm$/.exec(
      path,
    );
    if (
      deliveryMatch &&
      c.req.method === "POST" &&
      (response.ok || response.status === 502)
    ) {
      publishRealtime(realtime, tenantRoom(tenantId), {
        topic: "studio",
        type: "updated",
        collection: "document-delivery",
        id: decodeURIComponent(deliveryMatch[1]),
        actor: actor.principal.id,
      });
      publishRealtime(realtime, tenantRoom(tenantId), {
        topic: "studio",
        type: "updated",
        collection: "audit",
        actor: actor.principal.id,
      });
    }
    const bundleMatch = /^\/api\/record-bundles\/([^/]+)$/.exec(path);
    if (
      bundleMatch &&
      c.req.method === "POST" &&
      response.ok &&
      c.req.query("receipt") !== "only"
    ) {
      await publishRecordBundleChanges({
        db,
        tenant: tenantKey,
        room: tenantRoom(tenantId),
        actor: actor.principal.id,
        object: decodeURIComponent(bundleMatch[1]),
        response,
        hub: realtime,
      });
    }

    if (
      response.ok &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)
    ) {
      const segments = path.split("/").filter(Boolean);
      if (
        segments[0] === "api" &&
        ((segments[1] === "extensions" &&
          segments[2]?.startsWith("custom.personal-") &&
          (segments.length === 3 || segments[3] === "install")) ||
          (segments[1] === "plugin-store" &&
            (segments[2] === "bulk" ||
              segments[2]?.startsWith("custom.personal-"))))
      ) {
        const event = {
          topic: "settings" as const,
          type: "updated" as const,
          collection: "workspace-options",
        };
        publishRealtime(realtime, tenantRoom(tenantId), event);
        publishRealtime(realtime, tenantRoom(0), event);
      }
      if (
        segments[0] === "api" &&
        (((segments[1] === "records" || segments[1] === "views") &&
          segments[2]) ||
          syncMatch)
      ) {
        const collection = decodeURIComponent(syncMatch?.[1] ?? segments[2]);
        const recordId = syncMutation?.id ?? segments[3];
        const mutationType = syncMutation
          ? syncMutation.action === "create"
            ? "created"
            : syncMutation.action === "delete"
              ? "deleted"
              : "updated"
          : c.req.method === "POST"
            ? "created"
            : c.req.method === "DELETE"
              ? "deleted"
              : "updated";
        // Monotonic version for delta sync. Best-effort: a missing table
        // must never break the mutation it versions.
        let collectionVersion: number | undefined;
        try {
          const bumped = await db
            .prepare(
              `INSERT INTO studio_collection_versions(tenant_id, collection, version, updated_at)
               VALUES(?, ?, 1, ?)
               ON CONFLICT(tenant_id, collection) DO UPDATE SET version = studio_collection_versions.version + 1, updated_at = excluded.updated_at
               RETURNING version`,
            )
            .bind(tenantKey, collection, new Date().toISOString())
            .first<{ version: number }>();
          collectionVersion = bumped?.version;
        } catch {
          collectionVersion = undefined;
        }
        publishRealtime(realtime, tenantRoom(tenantId), {
          topic: "records",
          type: mutationType,
          collection,
          ...(recordId ? { id: recordId } : {}),
          ...(collectionVersion !== undefined
            ? { version: collectionVersion }
            : {}),
          actor: actor.principal.id,
        });
        publishRealtime(realtime, tenantRoom(tenantId), {
          topic: "studio",
          type: mutationType,
          collection: "audit",
          actor: actor.principal.id,
        });
      }
    }
    if (sharedNames && path === "/api/objects" && response.ok) {
      const body = (await response.json()) as {
        data: Array<{ name: string }>;
        pluginNavigation?: PluginSidebarNavigation;
      };
      const pluginNavigation = filterPluginSidebarNavigation(
        body.pluginNavigation,
        sharedNames,
      );
      return Response.json(
        {
          data: body.data
            .filter((object) => sharedNames!.has(object.name))
            .map((object) => ({ ...object, exportFields: [] })),
          menuLayout: null,
          ...(pluginNavigation ? { pluginNavigation } : {}),
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    const responseHeaders = new Headers(response.headers);
    const preservesNoTransform = /(?:^|,)\s*no-transform\s*(?:,|$)/i.test(
      responseHeaders.get("cache-control") ?? "",
    );
    responseHeaders.set(
      "cache-control",
      preservesNoTransform ? "no-store, no-transform" : "no-store",
    );
    if (
      !response.ok &&
      responseHeaders.get("content-type")?.includes("application/json")
    ) {
      const body = (await response.json()) as {
        error?: unknown;
        data?: unknown;
        master?: unknown;
      };
      return Response.json(
        {
          error: {
            code: "CRM_ERROR",
            message:
              typeof body.error === "string"
                ? body.error
                : body.error &&
                    typeof body.error === "object" &&
                    "message" in body.error &&
                    typeof body.error.message === "string"
                  ? body.error.message
                  : "No se pudo completar la operación.",
          },
          ...(path.startsWith("/api/local-sync/") && response.status === 409
            ? { data: body.data ?? null, master: body.master ?? null }
            : {}),
        },
        { status: response.status, headers: responseHeaders },
      );
    }
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  };

  app.all("/v1/studio/:tenantId/api/*", handleStudioRequest);
  // Compatibility aliases continue to use the canonical tenant storage key.
  app.all("/v1/dynamic-crm/:tenantId/api/*", handleStudioRequest);
  app.all("/v1/tenants/:tenantId/crm/api/*", handleStudioRequest);
}
