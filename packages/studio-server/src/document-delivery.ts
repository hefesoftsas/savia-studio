import { dialectFor } from "@savia/db/dialect";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Env } from "./context";
import { fail } from "./context";
import { getObject, getRecord, audit } from "./services";
import {
  policyFor,
  requireRecordAccess,
  accessRecord,
  accessDenied,
} from "./access-authorization";
import { decideRecord } from "@savia/studio-shared/access-evaluator";
import type { StudioRecord } from "@savia/studio-shared/metadata";

export type DocumentProvider =
  "outlook" | "onedrive_personal" | "onedrive_business";
export type DocumentDeliveryConnection = {
  id: string;
  provider: DocumentProvider;
  status: string;
  externalAccountLabel: string | null;
};
/** Callbacks are bound to the authenticated principal by the host API. */
export type DocumentDeliveryBridge = {
  actorName?: string;
  connections(): Promise<DocumentDeliveryConnection[]>;
  folders(
    provider: Exclude<DocumentProvider, "outlook">,
    parentId?: string,
  ): Promise<{ id: string; name: string }[]>;
  saveCopy(input: {
    provider: Exclude<DocumentProvider, "outlook">;
    connectionKey: string;
    folderId?: string;
    name: string;
    mimeType: string;
    content: Uint8Array<ArrayBuffer>;
  }): Promise<{ id: string; name: string; webUrl: string | null }>;
  sendEmail(input: {
    connectionKey: string;
    to: string[];
    subject: string;
    body: string;
    file: { name: string; mimeType: string; content: Uint8Array<ArrayBuffer> };
    additionalFiles?: Array<{
      name: string;
      mimeType: string;
      content: Uint8Array<ArrayBuffer>;
    }>;
  }): Promise<void>;
  seal(id: string, payload: Record<string, unknown>): Promise<string>;
  unseal(id: string, token: string): Promise<Record<string, unknown>>;
};
const provider = z.enum(["onedrive_personal", "onedrive_business"]);
const identifier = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (v) =>
      Boolean(v.trim()) &&
      !/[\\/\u0000-\u001f\u007f]/.test(v) &&
      ![".", ".."].includes(v),
    "Invalid folder identifier",
  );
const name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (v) => !/[\\/\u0000-\u001f<>:"|?*]/.test(v) && ![".", ".."].includes(v),
    "Invalid file name",
  );
export const documentDeliveryRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("onedrive"),
    connectionKey: z.string().min(1).max(300),
    version: z.number().int().positive(),
    provider,
    folderId: identifier.optional(),
    name,
  }),
  z.object({
    action: z.literal("outlook"),
    connectionKey: z.string().min(1).max(300),
    version: z.number().int().positive(),
    to: z.array(z.string().trim().email()).min(1).max(20),
    subject: z.string().trim().min(1).max(2000),
    body: z.string().trim().min(1).max(10000),
    additionalFiles: z
      .array(z.object({ id: identifier, version: z.number().int().positive() }))
      .max(2)
      .optional(),
    recordVersion: z.number().int().positive().optional(),
  }),
]);
export const documentDeliveryConfirmationSchema = z.object({
  confirmationId: z.uuid(),
  token: z.string().min(1).max(50000),
});
type FileRow = {
  id: string;
  name: string;
  mime: string;
  size: number;
  version: number;
  object_name: string;
  record_id: string;
  field_name: string;
  storage_key: string;
};
type History = {
  id: string;
  action: "onedrive" | "outlook";
  provider: DocumentProvider;
  version: number;
  status: "succeeded" | "unknown";
  createdAt: string;
  actorId: string;
  actorName?: string;
};
type RecordHistory = {
  id: string;
  createdAt: string;
  status: "succeeded" | "unknown";
  recordVersion?: number;
  fieldNames: string[];
};
function recordHistoryPrefix(objectName: string, recordId: string) {
  return `document-delivery-record:${encodeURIComponent(objectName)}:${encodeURIComponent(recordId)}`;
}

function readDeliveryHistory(
  db: D1Database,
  tenant: string,
  prefix: string,
  limit: number,
) {
  // The ":" to ";" prefix range requires byte ordering. PostgreSQL's
  // database locale can sort these delimiters differently. Keep the range
  // on D1 because its LIKE patterns are limited to 50 bytes.
  const key =
    dialectFor(db).name === "postgres"
      ? 'request_key COLLATE "C"'
      : "request_key";
  return db
    .prepare(
      `SELECT response FROM studio_requests WHERE tenant_id=? AND ${key} >= ? AND ${key} < ? ORDER BY ${key} DESC LIMIT ?`,
    )
    .bind(tenant, `${prefix}:`, `${prefix};`, limit)
    .all<{ response: string }>();
}

function historyFieldAllowed(
  db: D1Database,
  objectName: string,
  record: StudioRecord,
  fieldName: string,
) {
  if (!fieldName) return true;
  const policy = policyFor(db);
  if (!policy) return true;
  const value = accessRecord(record);
  return (["read", "export"] as const).every((action) =>
    decideRecord(
      policy,
      `collection:${objectName}`,
      action,
      value,
    ).fields.includes(fieldName),
  );
}
function requireHistoryFields(
  db: D1Database,
  objectName: string,
  record: StudioRecord,
  fieldNames: string[],
) {
  if (
    fieldNames.some(
      (fieldName) => !historyFieldAllowed(db, objectName, record, fieldName),
    )
  )
    accessDenied();
}
async function fileContext(c: Context<Env>, fileId = c.req.param("id")) {
  const db = c.env.DB,
    tenant = c.get("tenant");
  const file = await db
    .prepare("SELECT * FROM studio_files WHERE tenant_id=? AND id=?")
    .bind(tenant, fileId)
    .first<FileRow>();
  if (!file) return fail("El adjunto no existe.", 404);
  await getObject(db, tenant, file.object_name);
  const record = await getRecord(db, tenant, file.object_name, file.record_id);
  requireRecordAccess(db, file.object_name, "export", record);
  const policy = policyFor(db);
  if (!historyFieldAllowed(db, file.object_name, record, file.field_name))
    accessDenied();
  return { db, tenant, file, record };
}
function ready(bridge?: DocumentDeliveryBridge) {
  if (!bridge)
    return fail(
      "Las integraciones de documentos no están disponibles. Configura Outlook o OneDrive en Conexiones.",
      422,
    );
  return bridge;
}
async function connected(
  bridge: DocumentDeliveryBridge,
  provider: DocumentProvider,
  expectedId?: string,
) {
  const connection = (await bridge.connections()).find(
    (c) => c.provider === provider && c.status === "connected",
  );
  if (!connection || (expectedId && connection.id !== expectedId))
    return fail(
      "La conexión cambió o necesita reconectarse. Revisa Conexiones y prepara de nuevo la acción.",
      409,
    );
  return connection;
}
function limit(action: string) {
  return action === "outlook" ? 2 * 1024 * 1024 : 5 * 1024 * 1024;
}
function sameVersion(file: FileRow, version: number) {
  if (file.version !== version)
    fail(
      "El documento cambió. Actualiza y revisa la nueva versión antes de continuar.",
      409,
    );
}
async function fileBytes(
  c: Context<Env>,
  file: FileRow,
): Promise<Uint8Array<ArrayBuffer>> {
  const object = await c.env.FILES.get(file.storage_key);
  if (!object) return fail("No se encontró el contenido del documento.", 404);
  if (object.size !== file.size)
    return fail(
      "El contenido del adjunto cambió. Actualiza y revisa el documento de nuevo.",
      409,
    );
  const content = new Uint8Array(await object.arrayBuffer());
  if (content.byteLength !== file.size)
    return fail("El contenido leído del adjunto es incompleto.", 409);
  return content;
}
async function sha256(content: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest("SHA-256", content);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
function sameRecord(primary: FileRow, additional: FileRow) {
  if (
    primary.object_name !== additional.object_name ||
    primary.record_id !== additional.record_id
  )
    fail(
      "Todos los adjuntos deben pertenecer al mismo registro del documento principal.",
      422,
    );
}
function sameRecordVersion(record: { _version?: number }, version?: number) {
  if (version !== undefined && record._version !== version)
    fail(
      "El registro cambió. Actualiza y revisa de nuevo antes de continuar.",
      409,
    );
}
async function outlookFiles(
  c: Context<Env>,
  primary: FileRow,
  references: Array<{ id: string; version: number }> = [],
) {
  if (references.length > 2)
    return fail("Outlook admite hasta dos adjuntos adicionales.", 422);
  const ids = new Set([primary.id]);
  const files: FileRow[] = [];
  for (const reference of references) {
    if (ids.has(reference.id))
      return fail("No repitas el documento principal ni un adjunto.", 422);
    ids.add(reference.id);
    const context = await fileContext(c, reference.id);
    sameRecord(primary, context.file);
    sameVersion(context.file, reference.version);
    files.push(context.file);
  }
  return files;
}
export function registerDocumentDelivery(
  app: Hono<Env>,
  supplied?: DocumentDeliveryBridge,
) {
  app.use("/api/file/:id/delivery*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });
  app.use(
    "/api/records/:object/:recordId/document-delivery/connections",
    async (c, next) => {
      c.header("cache-control", "no-store");
      await next();
    },
  );
  app.get(
    "/api/records/:object/:recordId/document-delivery/connections",
    async (c) => {
      const db = c.env.DB;
      const tenant = c.get("tenant");
      const objectName = identifier.parse(c.req.param("object"));
      const recordId = identifier.parse(c.req.param("recordId"));
      const record = await getRecord(db, tenant, objectName, recordId, "read");
      requireRecordAccess(db, objectName, "export", record);
      let connections: DocumentDeliveryConnection[] = [];
      try {
        connections = supplied ? await supplied.connections() : [];
      } catch {
        return fail("No se pudieron cargar las conexiones de Outlook.", 502);
      }
      return c.json({
        data: connections
          .filter(
            (connection) =>
              connection.provider === "outlook" &&
              connection.status === "connected",
          )
          .map(({ id, provider, status, externalAccountLabel }) => ({
            key: id,
            provider,
            status,
            externalAccountLabel,
          })),
      });
    },
  );
  app.use(
    "/api/records/:object/:recordId/document-delivery/history",
    async (c, next) => {
      c.header("cache-control", "no-store");
      await next();
    },
  );
  app.get(
    "/api/records/:object/:recordId/document-delivery/history",
    async (c) => {
      const db = c.env.DB;
      const tenant = c.get("tenant");
      const objectName = identifier.parse(c.req.param("object"));
      const recordId = identifier.parse(c.req.param("recordId"));
      const record = await getRecord(db, tenant, objectName, recordId, "read");
      requireRecordAccess(db, objectName, "export", record);
      const durablePrefix = recordHistoryPrefix(objectName, recordId);
      const durableRows = await readDeliveryHistory(
        db,
        tenant,
        durablePrefix,
        200,
      );
      const history: Array<{
        id: string;
        createdAt: string;
        status: "succeeded" | "unknown";
        recordVersion?: number;
      }> = [];
      const seen = new Set<string>();
      for (const row of durableRows.results) {
        let entry: RecordHistory;
        try {
          entry = JSON.parse(row.response) as RecordHistory;
        } catch {
          continue;
        }
        if (
          typeof entry.id !== "string" ||
          typeof entry.createdAt !== "string" ||
          !["succeeded", "unknown"].includes(entry.status)
        )
          continue;
        requireHistoryFields(
          db,
          objectName,
          record,
          Array.isArray(entry.fieldNames)
            ? entry.fieldNames.filter(
                (fieldName): fieldName is string =>
                  typeof fieldName === "string",
              )
            : [],
        );
        seen.add(entry.id);
        history.push({
          id: entry.id,
          createdAt: entry.createdAt,
          status: entry.status,
          ...(typeof entry.recordVersion === "number"
            ? { recordVersion: entry.recordVersion }
            : {}),
        });
      }

      // Read v1.0.2 file-scoped rows while their files still exist. These rows
      // contain private fields, so authorize each file and return only the
      // durable history projection. Deleted legacy files cannot be enumerated.
      const fileRows = await db
        .prepare(
          "SELECT id,field_name FROM studio_files WHERE tenant_id=? AND object_name=? AND record_id=?",
        )
        .bind(tenant, objectName, recordId)
        .all<{ id: string; field_name: string }>();
      for (const file of fileRows.results) {
        if (!historyFieldAllowed(db, objectName, record, file.field_name))
          continue;
        const filePrefix = `document-delivery:${file.id}`;
        const legacyRows = await readDeliveryHistory(
          db,
          tenant,
          filePrefix,
          50,
        );
        for (const row of legacyRows.results) {
          let entry: History;
          try {
            entry = JSON.parse(row.response) as History;
          } catch {
            continue;
          }
          if (
            entry.action !== "outlook" ||
            !["succeeded", "unknown"].includes(entry.status) ||
            typeof entry.id !== "string" ||
            typeof entry.createdAt !== "string" ||
            seen.has(entry.id)
          )
            continue;
          seen.add(entry.id);
          history.push({
            id: entry.id,
            createdAt: entry.createdAt,
            status: entry.status,
          });
        }
      }
      history.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return c.json({ data: history.slice(0, 200) });
    },
  );
  app.get("/api/file/:id/delivery", async (c) => {
    const { db, tenant, file } = await fileContext(c);
    const historyPrefix = `document-delivery:${file.id}`;
    const rows = await readDeliveryHistory(db, tenant, historyPrefix, 50);
    const history = rows.results
      .map((row) => JSON.parse(row.response) as History)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return c.json({
      data: {
        file: {
          id: file.id,
          name: file.name,
          mime: file.mime,
          size: file.size,
          version: file.version,
        },
        connections: supplied
          ? (await supplied.connections()).map(
              ({ id, ...publicConnection }) => ({
                ...publicConnection,
                key: id,
              }),
            )
          : [],
        history,
      },
    });
  });
  app.get("/api/file/:id/delivery/folders", async (c) => {
    await fileContext(c);
    const parsed = z
      .object({ provider, parentId: identifier.optional() })
      .parse(c.req.query());
    const bridge = ready(supplied);
    await connected(bridge, parsed.provider);
    try {
      return c.json({
        data: await bridge.folders(parsed.provider, parsed.parentId),
      });
    } catch {
      return fail(
        "No se pudieron cargar las carpetas de OneDrive. Comprueba la conexión.",
        502,
      );
    }
  });
  app.post("/api/file/:id/delivery/prepare", async (c) => {
    const { tenant, file, record } = await fileContext(c),
      bridge = ready(supplied);
    const input = documentDeliveryRequestSchema.parse(await c.req.json());
    sameVersion(file, input.version);
    if (input.action === "outlook")
      sameRecordVersion(record, input.recordVersion);
    if (file.size > limit(input.action))
      return fail(
        input.action === "outlook"
          ? "Outlook admite adjuntos de hasta 2 MB en este flujo."
          : "La copia en OneDrive admite hasta 5 MB.",
        413,
      );
    const connection = await connected(
      bridge,
      input.action === "outlook" ? "outlook" : input.provider,
      input.connectionKey,
    );
    let review:
      | {
          to: string[];
          subject: string;
          body: string;
          attachments: Array<{
            id: string;
            name: string;
            mimeType: string;
            version: number;
            size: number;
            digest: string;
          }>;
        }
      | undefined;
    if (input.action === "outlook") {
      const additionalRows = await outlookFiles(c, file, input.additionalFiles);
      const allRows = [file, ...additionalRows];
      if (
        allRows.reduce((total, entry) => total + entry.size, 0) >
        limit("outlook")
      )
        return fail("Outlook admite adjuntos combinados de hasta 2 MB.", 413);
      const contents = await Promise.all(
        allRows.map((entry) => fileBytes(c, entry)),
      );
      review = {
        to: input.to,
        subject: input.subject,
        body: input.body,
        attachments: await Promise.all(
          allRows.map(async (entry, index) => ({
            id: entry.id,
            name: entry.name,
            mimeType: entry.mime,
            version: entry.version,
            size: contents[index].byteLength,
            digest: await sha256(contents[index]),
          })),
        ),
      };
    }
    const confirmationId = crypto.randomUUID(),
      expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const token = await bridge.seal(confirmationId, {
      ...input,
      ...(review ? { contentDigests: review.attachments } : {}),
      tenant,
      fileId: file.id,
      principalId: c.get("principalId"),
      connectionId: connection.id,
      expiresAt,
    });
    return c.json({
      data: {
        confirmationId,
        token,
        expiresAt,
        ...(review ? { review } : {}),
      },
    });
  });
  app.post("/api/file/:id/delivery/confirm", async (c) => {
    const { db, tenant, file, record } = await fileContext(c),
      bridge = ready(supplied);
    const confirmation = documentDeliveryConfirmationSchema.parse(
      await c.req.json(),
    );
    let payload: Record<string, unknown>;
    try {
      payload = await bridge.unseal(
        confirmation.confirmationId,
        confirmation.token,
      );
    } catch {
      return fail(
        "La confirmación no es válida. Revisa la acción de nuevo.",
        409,
      );
    }
    if (
      payload.tenant !== tenant ||
      payload.fileId !== file.id ||
      payload.principalId !== c.get("principalId") ||
      typeof payload.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(payload.expiresAt)) ||
      Date.parse(payload.expiresAt) <= Date.now()
    )
      return fail(
        "La confirmación expiró o pertenece a otra sesión. Revisa la acción de nuevo.",
        409,
      );
    const input = documentDeliveryRequestSchema.parse(payload);
    sameVersion(file, input.version);
    if (input.action === "outlook")
      sameRecordVersion(record, input.recordVersion);
    const destination = input.action === "outlook" ? "outlook" : input.provider;
    await connected(bridge, destination, String(payload.connectionId));
    const additionalRows =
      input.action === "outlook"
        ? await outlookFiles(c, file, input.additionalFiles)
        : [];
    const allRows = [file, ...additionalRows];
    if (
      allRows.reduce((total, entry) => total + entry.size, 0) >
      limit(input.action)
    )
      return fail("El archivo supera el límite de esta acción.", 413);
    const contents = await Promise.all(
      allRows.map((entry) => fileBytes(c, entry)),
    );
    if (input.action === "outlook") {
      const sealed = payload.contentDigests;
      if (!Array.isArray(sealed) || sealed.length !== allRows.length)
        return fail(
          "La revisión de los adjuntos no es válida. Prepara la acción de nuevo.",
          409,
        );
      for (let index = 0; index < allRows.length; index++) {
        const candidate: unknown = sealed[index];
        if (
          !candidate ||
          typeof candidate !== "object" ||
          Array.isArray(candidate)
        )
          return fail(
            "La revisión de los adjuntos no es válida. Prepara la acción de nuevo.",
            409,
          );
        const expected = candidate as Record<string, unknown>;
        if (
          expected.id !== allRows[index].id ||
          expected.version !== allRows[index].version ||
          expected.name !== allRows[index].name ||
          expected.mimeType !== allRows[index].mime ||
          expected.size !== contents[index].byteLength ||
          typeof expected.digest !== "string" ||
          !/^[a-f0-9]{64}$/.test(expected.digest) ||
          (await sha256(contents[index])) !== expected.digest
        )
          return fail(
            "El contenido de un adjunto cambió después de la revisión. Prepara y revisa la acción de nuevo.",
            409,
          );
      }
    }
    const content = contents[0];
    const entry: History = {
      id: confirmation.confirmationId,
      action: input.action,
      provider: destination,
      version: file.version,
      status: "unknown",
      createdAt: new Date().toISOString(),
      actorId: c.get("principalId"),
      actorName: bridge.actorName,
    };
    const key = `document-delivery:${file.id}:${entry.createdAt}:${confirmation.confirmationId}`;
    const recordHistory: RecordHistory | undefined =
      input.action === "outlook"
        ? {
            id: entry.id,
            createdAt: entry.createdAt,
            status: "unknown",
            ...(record._version === undefined
              ? {}
              : { recordVersion: record._version }),
            fieldNames: [
              ...new Set(
                allRows
                  .map((row) => row.field_name)
                  .filter((fieldName) => Boolean(fieldName)),
              ),
            ],
          }
        : undefined;
    const recordHistoryKey = recordHistory
      ? `${recordHistoryPrefix(file.object_name, file.record_id)}:${entry.createdAt}:${entry.id}`
      : undefined;
    // A deterministic claim key prevents concurrent or repeated submissions.
    const claimKey = `document-confirmation:${confirmation.confirmationId}`;
    const claim = await db
      .prepare(
        "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES (?,?,?,?) ON CONFLICT(tenant_id,request_key) DO NOTHING RETURNING request_key",
      )
      .bind(tenant, claimKey, c.get("principalId"), "{}")
      .first();
    if (!claim)
      return fail(
        "Esta confirmación ya fue utilizada. Revisa el historial antes de volver a enviar.",
        409,
      );
    const historyStatements = [
      db
        .prepare(
          "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES (?,?,?,?)",
        )
        .bind(tenant, key, c.get("principalId"), JSON.stringify(entry)),
    ];
    if (recordHistory && recordHistoryKey)
      historyStatements.push(
        db
          .prepare(
            "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES (?,?,?,?)",
          )
          .bind(
            tenant,
            recordHistoryKey,
            c.get("principalId"),
            JSON.stringify(recordHistory),
          ),
      );
    await db.batch(historyStatements);
    let webUrl: string | null = null;
    try {
      if (input.action === "onedrive")
        webUrl = (
          await bridge.saveCopy({
            provider: input.provider,
            connectionKey: String(payload.connectionId),
            folderId: input.folderId,
            name: input.name,
            mimeType: file.mime,
            content,
          })
        ).webUrl;
      else
        await bridge.sendEmail({
          connectionKey: String(payload.connectionId),
          to: input.to,
          subject: input.subject,
          body: input.body,
          file: { name: file.name, mimeType: file.mime, content },
          ...(additionalRows.length
            ? {
                additionalFiles: additionalRows.map((entry, index) => ({
                  name: entry.name,
                  mimeType: entry.mime,
                  content: contents[index + 1],
                })),
              }
            : {}),
        });
    } catch {
      return fail(
        "No se pudo confirmar el resultado. Revisa Outlook o OneDrive antes de volver a intentarlo para evitar duplicados.",
        502,
      );
    }
    entry.status = "succeeded";
    try {
      const statusStatements = [
        db
          .prepare(
            "UPDATE studio_requests SET response=? WHERE tenant_id=? AND request_key=?",
          )
          .bind(JSON.stringify(entry), tenant, key),
        audit(
          db,
          tenant,
          "document." + (input.action === "outlook" ? "submitted" : "copied"),
          file.object_name,
          file.record_id,
          {
            fileId: file.id,
            version: file.version,
            provider: destination,
            actorId: entry.actorId,
          },
        ),
      ];
      if (recordHistory && recordHistoryKey) {
        recordHistory.status = "succeeded";
        statusStatements.splice(
          1,
          0,
          db
            .prepare(
              "UPDATE studio_requests SET response=? WHERE tenant_id=? AND request_key=?",
            )
            .bind(JSON.stringify(recordHistory), tenant, recordHistoryKey),
        );
      }
      await db.batch(statusStatements);
    } catch {
      return fail(
        "Microsoft aceptó la operación, pero no se pudo actualizar el historial. Comprueba el destino antes de repetirla.",
        502,
      );
    }
    return c.json({
      data: { action: input.action, status: "succeeded" as const, webUrl },
    });
  });
}
