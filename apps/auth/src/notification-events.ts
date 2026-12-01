import { dialectFor } from "@savia/db/dialect";

export interface AuthNoticeEvent {
  id: string;
  subject: string;
  kind: "email-verified" | "two-factor-enabled";
  createdAt: number;
  expiresAt: number | null;
  requestId: string | null;
}

const noticeTriggers = [
  ["auth_notice_email_verified", "emailVerified", "email-verified"],
  ["auth_notice_two_factor", "twoFactorEnabled", "two-factor-enabled"],
] as const;

export async function ensureAuthNoticeSchema(db: D1Database): Promise<void> {
  const postgres = dialectFor(db).name === "postgres";
  const statements = [
    db.prepare(
      "CREATE TABLE IF NOT EXISTS auth_notice_events(id TEXT PRIMARY KEY, subject TEXT NOT NULL, kind TEXT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT, request_id TEXT, acked_at BIGINT NOT NULL DEFAULT 0)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS auth_notice_events_pending ON auth_notice_events(acked_at, id)",
    ),
  ];
  for (const [name, field, kind] of noticeTriggers) {
    if (postgres) {
      statements.push(
        db.prepare(`DROP TRIGGER IF EXISTS ${name} ON "user"`),
        db.prepare(`CREATE OR REPLACE FUNCTION ${name}_fn() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            INSERT INTO auth_notice_events(id,subject,kind,created_at,request_id)
            VALUES ('auth_'||gen_random_uuid()::text,NEW.id,'${kind}',
              (EXTRACT(EPOCH FROM clock_timestamp())*1000)::bigint,NULL);
            RETURN NEW;
          END $$`),
        db.prepare(`CREATE TRIGGER ${name} AFTER UPDATE ON "user"
          FOR EACH ROW WHEN (OLD."${field}" IS NOT TRUE AND NEW."${field}" IS TRUE)
          EXECUTE FUNCTION ${name}_fn()`),
      );
    } else {
      statements.push(
        db.prepare(`DROP TRIGGER IF EXISTS ${name}`),
        db.prepare(`CREATE TRIGGER ${name} AFTER UPDATE ON "user"
          WHEN OLD."${field}" IS NOT 1 AND NEW."${field}"=1
          BEGIN
            INSERT INTO auth_notice_events(id,subject,kind,created_at,request_id)
            VALUES ('auth_'||lower(hex(randomblob(16))),NEW.id,'${kind}',
              CAST(strftime('%s','now') AS INTEGER)*1000,NULL);
          END`),
      );
    }
  }
  await db.batch(statements);
}

export async function readAuthNoticeEvents(
  db: D1Database,
  after: string | null,
  limit: number,
): Promise<AuthNoticeEvent[]> {
  const bounded = Math.min(Math.max(limit, 1), 100);
  const rows = (
    await db
      .prepare(
        after
          ? `SELECT id,subject,kind,created_at,expires_at,request_id FROM auth_notice_events
             WHERE acked_at=0 AND id>? ORDER BY id LIMIT ?`
          : `SELECT id,subject,kind,created_at,expires_at,request_id FROM auth_notice_events
             WHERE acked_at=0 ORDER BY id LIMIT ?`,
      )
      .bind(...(after ? [after, bounded] : [bounded]))
      .all<{
        id: string;
        subject: string;
        kind: AuthNoticeEvent["kind"];
        created_at: number;
        expires_at: number | null;
        request_id: string | null;
      }>()
  ).results;
  return rows.map((row) => ({
    id: row.id,
    subject: row.subject,
    kind: row.kind,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    requestId: row.request_id,
  }));
}

export async function ackAuthNoticeEvents(
  db: D1Database,
  ids: string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const inputIds =
    dialectFor(db).name === "postgres"
      ? "jsonb_array_elements_text(?::jsonb) AS ids(value)"
      : "json_each(?)";
  const result = await db
    .prepare(
      `UPDATE auth_notice_events SET acked_at=?
       WHERE id IN (SELECT value FROM ${inputIds}) AND acked_at=0`,
    )
    .bind(Date.now(), JSON.stringify(ids.slice(0, 100)))
    .run();
  return result.meta.changes ?? 0;
}

export function authNoticeBridgeAuthorized(
  bridgeKey: string | undefined,
  request: Request,
): boolean {
  if (!bridgeKey) return false;
  return request.headers.get("x-savia-bridge-key") === bridgeKey;
}
