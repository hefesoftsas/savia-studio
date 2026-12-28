import { z } from "@hono/zod-openapi";
import { SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";
import {
  MAX_DOCUMENT_PDF_BYTES,
  documentExtensionForFilename,
  documentMimeForFilename,
  type ExecuteStudioDocumentWithRunner,
} from "../studio/document-analysis";
import { executeCompanionInferenceJob } from "./inference";
import { companionAgentModelSchema } from "./model";
import {
  createCompanionRunnerService,
  type CompanionRunnerOptions,
  type RunnerKindDefinition,
} from "./routes";

export const studioDocumentRunnerKind = "savia.ai.document";
export const studioDocumentRunnerCapability = "savia-ai-documents";
export const studioOfficeRunnerKind = "savia.ai.office-document";
export const studioOfficeRunnerCapability = "savia-ai-office-documents";
const inputSchema = z
  .object({
    assetId: z.uuid(),
    filename: z
      .string()
      .min(5)
      .max(200)
      .regex(/\.(pdf|docx|xlsx)$/i),
    version: z.number().int().positive(),
    recordId: z.string().min(1).max(200),
    object: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
    system: z.string().min(1).max(4000),
    prompt: z.string().min(1).max(6000),
  })
  .strict();
const resultSchema = z
  .object({
    analysis: z.string().trim().min(1).max(20_000),
    model: companionAgentModelSchema.optional(),
  })
  .strict();

export function studioDocumentRunnerOptions(
  db: D1Database,
  files: R2Bucket,
  deployment?: CompanionRunnerOptions,
): CompanionRunnerOptions {
  const documentKind = (
    capability: string,
    isPdf: boolean,
  ): RunnerKindDefinition => ({
    capability,
    acceptsModel: true,
    scope: SAVIA_WRITE_SCOPE,
    inputSchema: inputSchema.refine(
      ({ filename }) =>
        (documentExtensionForFilename(filename) === ".pdf") === isPdf,
    ),
    resultSchema,
    serverOnly: true,
    cancelRunning: true,
    maxResultBytes: 128 * 1024,
    assets: {
      maxBytes: MAX_DOCUMENT_PDF_BYTES,
      async resolve({ scopeContext, assetId, input }) {
        const parsed = inputSchema.safeParse(input);
        if (
          !scopeContext ||
          !parsed.success ||
          assetId !== parsed.data.assetId ||
          assetId !== scopeContext.resourceId
        )
          return null;
        const { object, recordId, version, filename } = parsed.data;
        const row = await db
          .prepare(
            `SELECT storage_key, size FROM studio_files
           WHERE tenant_id=? AND record_id=? AND object_name=? AND id=?
             AND version=? AND name=? AND mime IN (?, 'application/octet-stream')
             AND size BETWEEN 4 AND ?`,
          )
          .bind(
            scopeContext.tenantId,
            recordId,
            object,
            assetId,
            version,
            filename,
            documentMimeForFilename(filename),
            MAX_DOCUMENT_PDF_BYTES,
          )
          .first<{ storage_key: string; size: number }>();
        if (!row) return null;
        const file = await files.get(row.storage_key);
        if (!file) return null;
        if (file.size !== row.size) {
          await file.body.cancel();
          return null;
        }
        return { body: file.body };
      },
    },
  });
  const prepareScopedEnqueue = deployment?.prepareScopedEnqueue;
  return {
    ...deployment,
    registry: {
      ...deployment?.registry,
      [studioDocumentRunnerKind]: documentKind(
        studioDocumentRunnerCapability,
        true,
      ),
      [studioOfficeRunnerKind]: documentKind(
        studioOfficeRunnerCapability,
        false,
      ),
    },
    async authorize(context) {
      if (
        context.kind !== studioDocumentRunnerKind &&
        context.kind !== studioOfficeRunnerKind
      )
        return deployment?.authorize
          ? deployment.authorize(context)
          : !context.scopeContext &&
              context.action !== "asset" &&
              context.action !== "artifact";

      const scope = context.scopeContext;
      const parsed = inputSchema.safeParse(context.input);
      if (
        !scope ||
        !parsed.success ||
        scope.resourceId !== parsed.data.assetId ||
        context.action === "artifact"
      )
        return false;
      if (context.action === "asset" && context.assetId !== parsed.data.assetId)
        return false;

      // The server enqueues only after Studio authorizes this exact document.
      // Revoking membership also revokes the short-lived Runner lease's asset access.
      const tenantId = Number(scope.tenantId.replace(/^tenant:/, ""));
      if (
        !Number.isSafeInteger(tenantId) ||
        tenantId < 0 ||
        scope.tenantId !== `tenant:${tenantId}`
      )
        return false;
      return Boolean(
        await db
          .prepare(
            `SELECT 1 FROM identity_principal p
         JOIN identity_tenant_membership m ON m.principal_id=p.id
         JOIN tenants t ON t.id=m.tenant_id
         WHERE p.id=? AND p.is_active=1 AND m.is_active=1 AND t.is_active=1 AND t.id=?
           AND (t.id<>0 OR EXISTS (SELECT 1 FROM identity_global_role g
             WHERE g.principal_id=p.id AND g.role='platform_admin'))`,
          )
          .bind(context.principalId, tenantId)
          .first(),
      );
    },
    prepareScopedEnqueue: prepareScopedEnqueue
      ? (request) =>
          request.kind === studioDocumentRunnerKind ||
          request.kind === studioOfficeRunnerKind
            ? undefined
            : prepareScopedEnqueue(request)
      : undefined,
  };
}

export function createStudioDocumentRunner(
  db: D1Database,
  options: CompanionRunnerOptions,
  context: {
    principalId: string;
    tenantId: string;
    extensionId: string;
    signal: AbortSignal;
  },
): ExecuteStudioDocumentWithRunner {
  const { principalId, tenantId, extensionId } = context;
  const service = createCompanionRunnerService(db, options);
  return async ({ object, recordId, file, system, prompt }) => {
    const isPdf = documentExtensionForFilename(file.name) === ".pdf";
    const result = await executeCompanionInferenceJob(
      db,
      service,
      {
        principalId,
        kind: isPdf ? studioDocumentRunnerKind : studioOfficeRunnerKind,
        scopeContext: { tenantId, extensionId, resourceId: file.id },
        input: {
          assetId: file.id,
          filename: file.name,
          version: file.version,
          object,
          recordId,
          system,
          prompt,
        },
      },
      isPdf ? studioDocumentRunnerCapability : studioOfficeRunnerCapability,
      AbortSignal.any([context.signal, AbortSignal.timeout(68_000)]),
    );
    const parsed = resultSchema.parse(result);
    return parsed.model ? parsed : parsed.analysis;
  };
}
