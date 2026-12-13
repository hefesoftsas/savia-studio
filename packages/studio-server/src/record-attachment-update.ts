import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { databaseConflict } from "@savia/db/errors";
import {
  identifier,
  r2AttachmentPolicy,
  R2_ATTACHMENT_TYPE,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import { audit, getObject, guard, updateRecord } from "./services";
import { requireWriteAccess } from "./access-authorization";

export async function updateRecordWithAttachment(
  db: D1Database,
  files: R2Bucket | undefined,
  tenant: string,
  object: string,
  before: StudioRecord,
  form: FormData,
) {
  if (!files)
    throw new HTTPException(503, {
      message: "El almacenamiento de archivos no está configurado.",
    });
  const field = identifier.safeParse(form.get("field"));
  const file = form.get("file");
  const patch = form.get("record");
  if (
    !field.success ||
    !file ||
    typeof file === "string" ||
    typeof patch !== "string"
  )
    throw new HTTPException(422, {
      message: "Se necesitan el campo, el archivo y los cambios del registro.",
    });
  let raw: unknown;
  try {
    raw = JSON.parse(patch);
  } catch {
    throw new HTTPException(422, {
      message: "Los cambios del registro no son válidos.",
    });
  }
  const { _version, ...input } = z.record(z.string(), z.unknown()).parse(raw);
  const version = Number(_version);
  if (!Number.isSafeInteger(version) || version < 1)
    throw new HTTPException(428, {
      message: "Se necesita la versión del registro para editarlo.",
    });
  if (before._version !== version)
    throw new HTTPException(409, {
      message: "Otra edición modificó este registro. Recarga antes de guardar.",
    });
  requireWriteAccess(db, object, "update", before, before, [field.data]);
  const definition = await getObject(db, tenant, object);
  const slot = definition.config.fields[field.data];
  const policy = r2AttachmentPolicy(slot?.config);
  if (
    slot?.type !== R2_ATTACHMENT_TYPE ||
    slot.readOnly ||
    policy.maxFiles !== 1
  )
    throw new HTTPException(422, {
      message: "El campo debe admitir un único archivo editable.",
    });
  if (!file.size || file.size > policy.maxSize)
    throw new HTTPException(413, {
      message: "El tamaño del archivo no está permitido.",
    });
  const mime = file.type || "application/octet-stream";
  if (
    policy.accept.length &&
    !policy.accept.some(
      (accepted) =>
        accepted === mime ||
        (accepted.endsWith("/*") && mime.startsWith(accepted.slice(0, -1))),
    )
  )
    throw new HTTPException(422, {
      message: "El tipo de archivo no está permitido para este campo.",
    });

  const slotWhere =
    "tenant_id=? AND object_name=? AND record_id=? AND field_name=?";
  const keys = [tenant, object, before.id, field.data];
  const existing = await db
    .prepare(
      `SELECT id,version,storage_key FROM studio_files WHERE ${slotWhere} LIMIT 2`,
    )
    .bind(...keys)
    .all<{ id: string; version: number; storage_key: string }>();
  if (existing.results.length > 1)
    throw new HTTPException(409, {
      message: "El campo contiene más de un archivo. Recarga el registro.",
    });
  const previous = existing.results[0];
  const revisions = previous
    ? await db
        .prepare(
          "SELECT storage_key FROM studio_file_revisions WHERE tenant_id=? AND file_id=?",
        )
        .bind(tenant, previous.id)
        .all<{ storage_key: string }>()
    : null;
  const gate = guard(
    db,
    `SELECT
       (SELECT count(*) FROM studio_files WHERE tenant_id=? AND record_id=?) - ? < 50
       AND (SELECT version FROM studio_objects WHERE tenant_id=? AND name=?)=?
       AND (SELECT count(*) FROM studio_files WHERE ${slotWhere})=?
       ${previous ? "AND EXISTS(SELECT 1 FROM studio_files WHERE id=? AND tenant_id=? AND version=?)" : ""}`,
    [
      tenant,
      before.id,
      existing.results.length,
      tenant,
      object,
      definition.version ?? 1,
      ...keys,
      existing.results.length,
      ...(previous ? [previous.id, tenant, previous.version] : []),
    ],
  );
  const id = crypto.randomUUID();
  const storageKey = `${tenant}/${before.id}/${id}`;
  const name =
    file.name.replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 200) || "adjunto";
  const statements = [
    ...(previous
      ? [
          db
            .prepare(
              "DELETE FROM studio_files WHERE tenant_id=? AND id=? AND version=?",
            )
            .bind(tenant, previous.id, previous.version),
        ]
      : []),
    db
      .prepare(
        "INSERT INTO studio_files(id,tenant_id,object_name,record_id,field_name,name,mime,size,storage_key) VALUES(?,?,?,?,?,?,?,?,?)",
      )
      .bind(id, ...keys, name, mime, file.size, storageKey),
    audit(db, tenant, "file.uploaded", object, before.id, {
      field: field.data,
      name,
      size: file.size,
    }),
    gate.end,
  ];
  await files.put(storageKey, await file.arrayBuffer(), {
    httpMetadata: { contentType: mime },
  });
  let saved: StudioRecord;
  try {
    saved = await updateRecord(db, tenant, object, before.id, input, {
      version,
      attachmentField: field.data,
      checkpoint: { before: [gate.start], after: () => statements },
    });
  } catch (cause) {
    if (
      (cause instanceof HTTPException && cause.status < 500) ||
      databaseConflict(cause)
    )
      await files.delete(storageKey).catch(() => undefined);
    throw cause;
  }
  if (previous) {
    const retired = [
      previous.storage_key,
      ...(revisions?.results.map((row) => row.storage_key) ?? []),
    ];
    await Promise.allSettled(retired.map((key) => files.delete(key)));
  }
  return saved;
}
