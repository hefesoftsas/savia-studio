import type { AuthService } from "./better-auth";
import { findPrincipalBySubject } from "./identity-repository";
import { NotificationRepository } from "@savia/studio-server/notifications/repository";

export interface AuthNoticeEvent {
  id: string;
  subject: string;
  kind: "email-verified" | "two-factor-enabled";
  createdAt: number;
  expiresAt: number | null;
  requestId: string | null;
}

const ISSUER = "savia:better-auth";
const PAGE_SIZE = 100;
const BRIDGE_TIMEOUT_MS = 15_000;

export interface AuthBridgeOptions {
  bridgeKey?: string;
}

export async function importAuthNoticeEvents(
  authService: Pick<AuthService, "fetch">,
  db: D1Database,
  options: AuthBridgeOptions = {},
): Promise<{ accepted: number; acknowledged: number }> {
  const headers: Record<string, string> = {};
  if (options.bridgeKey) headers["x-savia-bridge-key"] = options.bridgeKey;
  const after =
    (await db
      .prepare(
        "SELECT cursor FROM notification_maintenance_checkpoints WHERE name='auth-import'",
      )
      .first<string>("cursor")) ?? "";
  const readUrl = new URL(
    "https://savia-auth.internal/_internal/notification-events/read",
  );
  readUrl.searchParams.set("limit", String(PAGE_SIZE));
  if (after) readUrl.searchParams.set("after", after);
  const read = await authService.fetch(
    new Request(readUrl, {
      headers,
      signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
    }),
  );
  if (read.status === 403)
    throw Object.assign(new Error("Forbidden bridge access."), { status: 403 });
  if (!read.ok)
    throw new Error(`Auth notice bridge failed with status ${read.status}.`);
  const { events } = (await read.json()) as { events: AuthNoticeEvent[] };
  const page = events.slice(0, PAGE_SIZE);
  const repository = new NotificationRepository(db);
  let accepted = 0;
  const done: string[] = [];
  for (const event of page) {
    const principal = await findPrincipalBySubject(db, ISSUER, event.subject);
    if (!principal || !principal.isActive) continue;
    const result = await repository.accept({
      scope: { kind: "account", id: principal.id },
      key: `auth:${event.id}`,
      actor: { kind: "system", id: null },
      source: { kind: "security-request", id: event.id },
      title:
        event.kind === "email-verified"
          ? "Email verified"
          : "Two-factor authentication enabled",
      body: "",
      audience: { kind: "explicit", principals: [principal.id] },
      createdAt: event.createdAt,
      expiresAt: event.expiresAt,
    });
    if (!result.duplicate) accepted += 1;
    done.push(event.id);
  }
  let acknowledged = 0;
  if (done.length) {
    const ack = await authService.fetch(
      new Request(
        "https://savia-auth.internal/_internal/notification-events/ack",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ ids: done }),
          signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
        },
      ),
    );
    if (!ack.ok)
      throw new Error(
        `Auth notice acknowledgement failed with status ${ack.status}.`,
      );
    ({ acknowledged } = (await ack.json()) as { acknowledged: number });
  }
  // Wrap after the last page to revisit events awaiting an account mapping.
  const next = page.length === PAGE_SIZE ? page[PAGE_SIZE - 1]!.id : "";
  if (next !== after) {
    await db
      .prepare(
        `INSERT INTO notification_maintenance_checkpoints(name,cursor) VALUES ('auth-import',?)
         ON CONFLICT(name) DO UPDATE SET cursor=excluded.cursor
         WHERE notification_maintenance_checkpoints.cursor=?`,
      )
      .bind(next, after)
      .run();
  }
  return { accepted, acknowledged };
}
