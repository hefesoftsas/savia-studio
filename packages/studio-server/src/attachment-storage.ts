import { databaseConflict } from "@savia/db/errors";
import { cleanDeletedAttachmentObjects } from "./attachment-deletions";
import { guard, transaction } from "./services";

export const temporaryAttachmentLifetimeMs = 24 * 60 * 60 * 1000;

export async function commitAttachment(
  db: D1Database,
  statements: D1PreparedStatement[],
) {
  // PostgreSQL rolls back these conflicts. Retry the batch without uploading the file again.
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      await transaction(db, statements);
      return;
    } catch (error) {
      if (attempt === maxAttempts || !databaseConflict(error)) throw error;
    }
  }
}

export async function uploadAttachment(
  db: D1Database,
  files: R2Bucket,
  upload: {
    tenant: string;
    fileId: string;
    storageKey: string;
    bytes: ArrayBuffer;
    mime: string;
  },
  statements: D1PreparedStatement[],
) {
  const { tenant, fileId, storageKey, bytes, mime } = upload;
  const cleanupAt = Date.now() + temporaryAttachmentLifetimeMs;
  await db
    .prepare(
      "INSERT INTO studio_file_deletions (storage_key,tenant_id,file_id,next_attempt_at) VALUES (?,?,?,?)",
    )
    .bind(storageKey, tenant, fileId, cleanupAt)
    .run();
  const gate = guard(
    db,
    "SELECT next_attempt_at=? FROM studio_file_deletions WHERE storage_key=?",
    [cleanupAt, storageKey],
  );
  try {
    await files.put(storageKey, bytes, { httpMetadata: { contentType: mime } });
    await commitAttachment(db, [
      gate.start,
      ...statements,
      db
        .prepare("DELETE FROM studio_file_deletions WHERE storage_key=?")
        .bind(storageKey),
      gate.end,
    ]);
  } catch (error) {
    try {
      const released = await db
        .prepare(
          "UPDATE studio_file_deletions SET next_attempt_at=0 WHERE storage_key=? AND next_attempt_at=?",
        )
        .bind(storageKey, cleanupAt)
        .run();
      if (!released.meta.changes) {
        // Losing the batch response can leave a committed draft, file, or revision.
        const identity = [tenant, fileId, storageKey];
        const saved = await db
          .prepare(
            `SELECT 1 FROM studio_file_drafts WHERE tenant_id=? AND id=? AND storage_key=?
             UNION ALL SELECT 1 FROM studio_files WHERE tenant_id=? AND id=? AND storage_key=?
             UNION ALL SELECT 1 FROM studio_file_revisions WHERE tenant_id=? AND file_id=? AND storage_key=?
             LIMIT 1`,
          )
          .bind(...identity, ...identity, ...identity)
          .first();
        if (saved) return;
        // A late upload needs another cleanup, even if a previous claim is still active.
        await db
          .prepare(
            `INSERT INTO studio_file_deletions (storage_key,tenant_id,file_id) VALUES (?,?,?)
             ON CONFLICT(storage_key) DO UPDATE SET next_attempt_at=studio_file_deletions.next_attempt_at+1`,
          )
          .bind(storageKey, tenant, fileId)
          .run();
      }
      await cleanDeletedAttachmentObjects(db, files, { tenant, fileId });
    } catch {
      console.warn("STUDIO_ATTACHMENT_UPLOAD_RECOVERY_DEFERRED");
    }
    throw error;
  }
}
