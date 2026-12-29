import {
  inboxQuerySchema,
  noticeEventSchema,
  type InboxPage,
  type InboxQuery,
  type NoticeActionState,
  type NoticeEventInput,
  type NoticeScope,
  type NoticeView,
} from "@savia/studio-shared/notifications";
import { fail } from "../context";
import { dialectFor } from "@savia/db/dialect";
import {
  boundTextArrayRows,
  canonicalPayload,
  decodeCursor,
  encodeCursor,
  noticeActionSql,
  parseStoredNotice,
  stableEventId,
  type DeliveryRow,
} from "./types";

function pendingNoticeSql(db: D1Database) {
  const { sourceKind, sourceId, pendingAcknowledgement } = noticeActionSql(db);
  return {
    join: `LEFT JOIN workflow_tasks t ON d.scope_kind='workspace' AND t.workspace_id=d.scope_id
      AND (${sourceKind})='workflow-task' AND t.id=(${sourceId})
      AND t.assignee=d.recipient_id`,
    condition: `((d.archived_at IS NULL AND t.status='open')
      OR ${pendingAcknowledgement})`,
  };
}

type InboxRow = DeliveryRow & { payload: string };

export class NotificationRepository {
  constructor(private readonly db: D1Database) {}

  eventStatements(input: NoticeEventInput): D1PreparedStatement[] {
    const event = noticeEventSchema.parse(input);
    return [
      this.db
        .prepare(
          `INSERT INTO notification_events(id,scope_kind,scope_id,event_key,payload,created_at,expires_at)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .bind(
          stableEventId(event),
          event.scope.kind,
          event.scope.id,
          event.key,
          canonicalPayload(event),
          event.createdAt,
          event.expiresAt,
        ),
    ];
  }

  async find(
    input: NoticeEventInput,
  ): Promise<{ id: string; payload: string } | null> {
    const event = noticeEventSchema.parse(input);
    const row = await this.db
      .prepare("SELECT id,payload FROM notification_events WHERE id=?")
      .bind(stableEventId(event))
      .first<{ id: string; payload: string }>();
    return row ?? null;
  }

  async accept(
    input: NoticeEventInput,
  ): Promise<{ id: string; duplicate: boolean }> {
    const event = noticeEventSchema.parse(input);
    const id = stableEventId(event);
    const payload = canonicalPayload(event);
    try {
      await this.db
        .prepare(
          `INSERT INTO notification_events(id,scope_kind,scope_id,event_key,payload,created_at,expires_at)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          event.scope.kind,
          event.scope.id,
          event.key,
          payload,
          event.createdAt,
          event.expiresAt,
        )
        .run();
      return { id, duplicate: false };
    } catch (e) {
      if (!String(e).includes("UNIQUE")) throw e;
      const existing = await this.db
        .prepare("SELECT payload FROM notification_events WHERE id=?")
        .bind(id)
        .first<string>("payload");
      if (existing === payload) return { id, duplicate: true };
      return fail("The event key already exists with different content.", 409);
    }
  }

  async list(
    principal: string,
    scopes: NoticeScope[],
    rawQuery: InboxQuery,
  ): Promise<InboxPage> {
    const query = inboxQuerySchema.parse(rawQuery ?? {});
    if (scopes.length === 0) return { items: [], nextCursor: null, cutoff: "" };
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && !cursor) return fail("Invalid inbox cursor.", 400);
    const items: NoticeView[] = [];
    for await (const rows of this.inboxRowPages(
      principal,
      scopes,
      query.filter,
      query.limit + 1,
      cursor,
      query.eventId,
    )) {
      for (const item of await this.inboxItems(principal, rows)) {
        // Validate stored content and task state after the database filter.
        if (query.filter === "pending" && item.actionState !== "pending")
          continue;
        items.push(item);
        if (items.length > query.limit) break;
      }
      if (items.length > query.limit) break;
    }
    const hasMore = items.length > query.limit;
    if (hasMore) items.pop();
    const last = items[items.length - 1];
    const cutoff = last ? encodeCursor(last.createdAt, last.id) : "";
    return { items, nextCursor: hasMore ? cutoff : null, cutoff };
  }

  private async *inboxRowPages(
    principal: string,
    scopes: NoticeScope[],
    filter: "all" | "unread" | "pending",
    batchSize: number,
    cursor: ReturnType<typeof decodeCursor> = null,
    eventId?: string,
  ) {
    const scopeWhere = scopes
      .map(() => "(d.scope_kind=? AND d.scope_id=?)")
      .join(" OR ");
    const scopeArgs = scopes.flatMap(({ kind, id }) => [kind, id]);
    const pending = filter === "pending" ? pendingNoticeSql(this.db) : null;
    const filterWhere =
      pending?.condition ??
      (filter === "unread"
        ? "d.archived_at IS NULL AND d.read_at IS NULL"
        : "d.archived_at IS NULL");
    while (true) {
      const eventWhere = eventId ? "AND d.event_id=?" : "";
      const cursorWhere = cursor ? "AND (d.created_at, d.id) < (?, ?)" : "";
      const { results: rows } = await this.db
        .prepare(
          `SELECT d.id,d.event_id,d.scope_kind,d.scope_id,d.recipient_id,d.created_at,
                  d.read_at,d.archived_at,d.resolved_at,e.payload
           FROM notification_deliveries d
           JOIN notification_events e ON e.id=d.event_id
           ${pending?.join ?? ""}
           WHERE d.recipient_id=? AND (${scopeWhere}) AND ${filterWhere} ${eventWhere} ${cursorWhere}
           ORDER BY d.created_at DESC, d.id DESC LIMIT ?`,
        )
        .bind(
          principal,
          ...scopeArgs,
          ...(eventId ? [eventId] : []),
          ...(cursor ?? []),
          batchSize,
        )
        .all<InboxRow>();
      if (rows.length) yield rows;
      if (rows.length < batchSize) break;
      const last = rows[rows.length - 1]!;
      cursor = [last.created_at, last.id];
    }
  }

  private async inboxItems(
    principal: string,
    rows: InboxRow[],
  ): Promise<NoticeView[]> {
    const parsed = rows.map((row) => ({ row, event: parseStoredNotice(row) }));
    const taskIds = new Map<string, Set<string>>();
    for (const { row, event } of parsed) {
      if (
        row.scope_kind !== "workspace" ||
        event?.source.kind !== "workflow-task"
      )
        continue;
      const ids = taskIds.get(row.scope_id) ?? new Set<string>();
      ids.add(event.source.id);
      taskIds.set(row.scope_id, ids);
    }
    const taskStatuses = new Map(
      await Promise.all(
        [...taskIds].map(
          async ([workspaceId, ids]) =>
            [
              workspaceId,
              await this.readTaskStatuses(workspaceId, principal, [...ids]),
            ] as const,
        ),
      ),
    );
    return parsed.map(({ row, event }) => ({
      id: row.id,
      scope: { kind: row.scope_kind, id: row.scope_id } as NoticeScope,
      title: event?.title ?? "Notification unavailable",
      body: event?.body ?? "",
      createdAt: row.created_at,
      readAt: row.read_at,
      archivedAt: row.archived_at,
      source: event?.source ?? { kind: "unavailable" },
      actionState: event
        ? this.resolveActionState(
            event,
            row.resolved_at,
            row.scope_kind === "workspace"
              ? taskStatuses.get(row.scope_id)
              : undefined,
          )
        : "unavailable",
    }));
  }

  async markRead(
    principal: string,
    scopes: NoticeScope[],
    id: string,
    read: boolean,
  ): Promise<void> {
    await this.updateDeliveryTimestamp(
      principal,
      scopes,
      id,
      "read_at",
      read ? Date.now() : null,
    );
  }

  async count(
    principal: string,
    scopes: NoticeScope[],
    rawQuery: { filter?: "all" | "unread" | "pending" },
  ): Promise<number> {
    const filter = rawQuery?.filter ?? "all";
    if (scopes.length === 0) return 0;
    if (filter === "pending") {
      let count = 0;
      for await (const rows of this.inboxRowPages(
        principal,
        scopes,
        filter,
        100,
      )) {
        for (const row of rows) {
          if (parseStoredNotice(row)) count += 1;
        }
      }
      return count;
    }
    const scopeWhere = scopes
      .map(() => "(d.scope_kind=? AND d.scope_id=?)")
      .join(" OR ");
    const scopeArgs = scopes.flatMap((s) => [s.kind, s.id]);
    const unread = filter === "unread" ? "AND d.read_at IS NULL" : "";
    return (
      (await this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM notification_deliveries d
           WHERE d.recipient_id=? AND (${scopeWhere}) AND d.archived_at IS NULL ${unread}`,
        )
        .bind(principal, ...scopeArgs)
        .first<number>("n")) ?? 0
    );
  }

  async markAllRead(
    principal: string,
    scopes: NoticeScope[],
    cutoff?: string,
  ): Promise<{ updated: number; nextCursor: string | null }> {
    const bound = cutoff ? decodeCursor(cutoff) : null;
    if (cutoff && !bound) return fail("Invalid inbox cursor.", 400);
    if (!scopes.length) return { updated: 0, nextCursor: null };
    const scopeWhere = scopes
      .map(() => "(d.scope_kind=? AND d.scope_id=?)")
      .join(" OR ");
    const params: (string | number)[] = [
      principal,
      ...scopes.flatMap((scope) => [scope.kind, scope.id]),
    ];
    let andCutoff = "";
    if (bound) {
      andCutoff = "AND (d.created_at<? OR (d.created_at=? AND d.id<?))";
      params.push(bound[0], bound[0], bound[1]);
    }
    const ids = (
      await this.db
        .prepare(
          `SELECT d.id,d.created_at FROM notification_deliveries d
           WHERE d.recipient_id=? AND (${scopeWhere}) AND d.read_at IS NULL
             AND d.archived_at IS NULL ${andCutoff}
           ORDER BY d.created_at DESC,d.id DESC LIMIT 101`,
        )
        .bind(...params)
        .all<{ id: string; created_at: number }>()
    ).results;
    const page = ids.slice(0, 100);
    if (page.length === 0) return { updated: 0, nextCursor: null };
    const pageIds = boundTextArrayRows(this.db);
    const result = await this.db
      .prepare(
        `UPDATE notification_deliveries SET read_at=?
                WHERE read_at IS NULL AND archived_at IS NULL
                  AND id IN (SELECT value FROM ${pageIds})`,
      )
      .bind(Date.now(), JSON.stringify(page.map(({ id }) => id)))
      .run();
    const last = page[page.length - 1];
    return {
      updated: result.meta.changes ?? 0,
      nextCursor:
        ids.length > 100 && last
          ? encodeCursor(last.created_at, last.id)
          : null,
    };
  }

  async follow(
    principal: string,
    workspaceId: string,
    collection: string,
  ): Promise<void> {
    if (!collection || collection.length > 200)
      return fail("Invalid collection.", 400);
    // Keep a concurrent collection deletion behind the subscription write.
    const lock = dialectFor(this.db).name === "postgres" ? "FOR KEY SHARE" : "";
    const result = await this.db
      .prepare(
        `INSERT INTO notification_subscriptions(workspace_id,principal_id,collection,created_at)
         SELECT tenant_id,?,name,? FROM studio_objects WHERE tenant_id=? AND name=?
         ${lock}
         ON CONFLICT(workspace_id,principal_id,collection)
         DO UPDATE SET created_at=notification_subscriptions.created_at`,
      )
      .bind(principal, Date.now(), workspaceId, collection)
      .run();
    if (!result.meta.changes) return fail("Collection not found.", 404);
  }

  async unfollow(
    principal: string,
    workspaceId: string,
    collection: string,
  ): Promise<void> {
    await this.db
      .prepare(
        `DELETE FROM notification_subscriptions WHERE workspace_id=? AND principal_id=? AND collection=?`,
      )
      .bind(workspaceId, principal, collection)
      .run();
  }

  async follows(principal: string, workspaceId: string): Promise<string[]> {
    return (
      await this.db
        .prepare(
          `SELECT s.collection FROM notification_subscriptions s
           JOIN studio_objects o ON o.tenant_id=s.workspace_id AND o.name=s.collection
           WHERE s.workspace_id=? AND s.principal_id=? ORDER BY s.collection`,
        )
        .bind(workspaceId, principal)
        .all<{ collection: string }>()
    ).results.map((row) => row.collection);
  }

  async archive(
    principal: string,
    scopes: NoticeScope[],
    id: string,
  ): Promise<void> {
    await this.updateDeliveryTimestamp(
      principal,
      scopes,
      id,
      "archived_at",
      Date.now(),
    );
  }

  private async updateDeliveryTimestamp(
    principal: string,
    scopes: NoticeScope[],
    id: string,
    column: "read_at" | "archived_at",
    stamp: number | null,
  ): Promise<void> {
    if (scopes.length === 0) return fail("Notification not found.", 404);
    const scopeWhere = scopes
      .map(() => "(scope_kind=? AND scope_id=?)")
      .join(" OR ");
    const result = await this.db
      .prepare(
        `UPDATE notification_deliveries SET ${column}=?
         WHERE id=? AND recipient_id=? AND (${scopeWhere})`,
      )
      .bind(
        stamp,
        id,
        principal,
        ...scopes.flatMap((scope) => [scope.kind, scope.id]),
      )
      .run();
    if (!result.meta.changes) return fail("Notification not found.", 404);
  }

  private async readTaskStatuses(
    workspaceId: string,
    principal: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const rows = (
      await this.db
        .prepare(
          `SELECT id,status FROM workflow_tasks
           WHERE workspace_id=? AND assignee=? AND id IN (SELECT value FROM ${boundTextArrayRows(this.db)})`,
        )
        .bind(workspaceId, principal, JSON.stringify(ids))
        .all<{ id: string; status: string }>()
    ).results;
    return new Map(rows.map(({ id, status }) => [id, status]));
  }

  private resolveActionState(
    event: NoticeEventInput,
    resolvedAt: number | null,
    taskStatus: Map<string, string> | undefined,
  ): NoticeActionState {
    const { source } = event;
    if (source?.kind === "workflow-task") {
      const status = taskStatus?.get(source.id);
      if (status === undefined) return "unavailable";
      return status === "done" ? "done" : "pending";
    }
    if (
      source?.kind === "admin-message" &&
      event.requireAcknowledgement === true
    )
      return resolvedAt === null ? "pending" : "done";
    return "none";
  }
}
