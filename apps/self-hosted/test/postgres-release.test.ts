import requestApp from "../../savia-request/src/server/index";
import {
  openPostgresDatabase,
  type PostgresDatabase,
} from "../src/postgres/database";
import { describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { registerDialect } from "@savia/db/dialect";
import { postgresDialect } from "@savia/db/postgres-dialect";
import { makeConfig } from "../../../packages/studio-shared/src/metadata";
import { createStudioApp } from "@savia/studio-server";
import { persistParsedStoreArtifact } from "@savia/studio-server/plugin-store";
import { CollectionEventOutbox } from "@savia/studio-server/collection-event-outbox";
import { historyDatabase } from "@savia/studio-server/record-history-storage";
import { createObject } from "@savia/studio-server/schema";
import { NotificationRepository } from "@savia/studio-server/notifications/repository";
import {
  createRecord,
  deleteRecord,
  getRecord,
} from "@savia/studio-server/services";
import { WorkflowRepository } from "@savia/studio-server/workflows/repository";
import { processWorkflows } from "@savia/studio-server/workflows/runtime";
import {
  acceptWorkflowWebhook,
  WebhookEndpointRepository,
} from "@savia/studio-server/workflows/webhook-endpoints";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

async function nativeFixture(run: (db: PostgresDatabase) => Promise<void>) {
  await withPostgresFixture(async (db, connectionString) => {
    registerDialect(db, postgresDialect);
    await migratePostgres({
      connectionString,
      schema: "savia_core",
      directory: resolve("../../packages/db/postgres"),
      seed: false,
    });
    await run(db);
  });
}

(postgresTestUrl ? describe : describe.skip)(
  "native PostgreSQL workflow and relation release contracts",
  () => {
    it("replays concurrent native PostgreSQL collection creation by request key", async () => {
      await nativeFixture(async (db) => {
        const tenant = "native-collection-create";
        const request = {
          requestKey: crypto.randomUUID(),
          principalId: "owner-native",
        };
        const definition = {
          name: "items",
          label: "Items",
          config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
        };
        const [first, replay] = await Promise.all([
          createObject(db, tenant, definition, request),
          createObject(db, tenant, definition, request),
        ]);
        expect(replay).toMatchObject({
          name: first.name,
          version: 1,
          created_at: first.created_at,
        });
        expect(replay).not.toHaveProperty("creation_id");
        const receipts = await db
          .prepare(
            "SELECT COUNT(*) AS count FROM studio_object_creation_receipts WHERE tenant_id=?",
          )
          .bind(tenant)
          .first<number>("count");
        expect(receipts).toBe(1);
      });
    });

    it("persists native PostgreSQL plugin artifacts and their matching sources", async () => {
      await nativeFixture(async (db) => {
        const tenant = "native-plugin-artifacts";
        const artifact = (version: string, source = false) => {
          const manifest = {
            format: "savia.extension" as const,
            formatVersion: 1 as const,
            id: "custom.native-postgres",
            version,
            label: "Native Postgres",
            description: "Native Postgres artifact persistence.",
            requires: [] as string[],
            apiVersion: 1 as const,
          };
          return {
            manifest,
            entryJs: "export function render() {}",
            store: null,
            ...(source
              ? {
                  sourceFiles: {
                    "entry.tsx": "export function render() {}",
                    "savia-extension.json": JSON.stringify(manifest),
                    "store.json": "{}",
                    "preview.json": JSON.stringify({
                      collections: {},
                      settings: {},
                    }),
                  },
                }
              : {}),
            sha256:
              version === "9007199254740992.0.0"
                ? "a".repeat(64)
                : "b".repeat(64),
            sizeBytes: 100,
          };
        };

        await persistParsedStoreArtifact(
          db,
          tenant,
          "owner-native",
          artifact("9007199254740992.0.0"),
        );
        await persistParsedStoreArtifact(
          db,
          tenant,
          "owner-native",
          artifact("9007199254740993.0.0", true),
        );

        const artifacts = await db
          .prepare(
            "SELECT version FROM plugin_store_artifacts WHERE tenant_id=? AND id=? ORDER BY version",
          )
          .bind(tenant, "custom.native-postgres")
          .all<{ version: string }>();
        const sources = await db
          .prepare(
            "SELECT version,files FROM plugin_store_sources WHERE tenant_id=? AND id=?",
          )
          .bind(tenant, "custom.native-postgres")
          .all<{ version: string; files: string }>();

        expect(artifacts.results.map(({ version }) => version)).toEqual([
          "9007199254740992.0.0",
          "9007199254740993.0.0",
        ]);
        expect(sources.results.map(({ version }) => version)).toEqual([
          "9007199254740993.0.0",
        ]);
        expect(JSON.parse(sources.results[0]!.files)).toMatchObject({
          "savia-extension.json": expect.stringContaining(
            "custom.native-postgres",
          ),
        });
      });
    });

    it("reads and claims captured collection events with native JSON and timestamps", async () => {
      await nativeFixture(async (db) => {
        const workspace = "domain:postgres-collection-events";
        await createObject(db, workspace, {
          name: "requests",
          label: "Requests",
          config: makeConfig({ title: { type: "Textbox", label: "Title" } }),
        });
        const actor = historyDatabase(db, workspace, {
          kind: "user",
          id: "owner-native",
        });
        const record = await createRecord(actor, workspace, "requests", {
          title: "Captured",
        });
        const eventId = await db
          .prepare(
            "SELECT id FROM savia_flows_collection_event_outbox WHERE record_id=?",
          )
          .bind(record.id)
          .first<string>("id");
        expect(eventId).toBeTruthy();

        const outbox = new CollectionEventOutbox(db);
        const event = await outbox.get(eventId!);
        expect(event).toMatchObject({
          id: eventId,
          tenant: workspace,
          operation: "created",
          before: null,
          after: { title: "Captured" },
          changedFields: ["title"],
          timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
        });
        expect(await outbox.claim(1, Date.now())).toEqual([
          { event, lease: expect.any(String) },
        ]);
      });
    });

    it("skips locked collection events and claims each ready event once", async () => {
      await nativeFixture(async (db) => {
        await db
          .prepare(
            `INSERT INTO savia_flows_collection_event_outbox(
             id,tenant_id,collection_name,operation,record_id,record_version,occurred_at,
             changed_fields,actor_kind,actor_id,created_at)
           VALUES ('locked','domain:collection-claims','requests','created','older',1,now(),'[]','user','owner',1),
                  ('available','domain:collection-claims','requests','created','newer',1,now(),'[]','user','owner',2)`,
          )
          .run();
        const outbox = new CollectionEventOutbox(db);
        const lock = await db.pool.connect();
        try {
          await lock.query("BEGIN");
          await lock.query(
            "SELECT id FROM savia_flows_collection_event_outbox WHERE id='locked' FOR UPDATE",
          );
          let settled = false;
          const now = Date.now();
          const requests = Promise.allSettled([
            outbox.claim(1, now),
            outbox.claim(1, now),
          ]).then((results) => {
            settled = true;
            return results;
          });
          try {
            await vi.waitFor(
              async () => {
                if (settled) return;
                const blocked = await db
                  .prepare(
                    "SELECT count(*) AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE savia_flows_collection_event_outbox%'",
                  )
                  .first<number>("count");
                expect(blocked).toBe(2);
              },
              { timeout: 5000 },
            );
          } finally {
            await lock.query("COMMIT");
          }
          const result = await requests;
          expect(
            (
              await db
                .prepare(
                  "SELECT id,attempt_count FROM savia_flows_collection_event_outbox ORDER BY id",
                )
                .all()
            ).results,
          ).toEqual([
            { id: "available", attempt_count: 1 },
            { id: "locked", attempt_count: 0 },
          ]);
          const claimed = result.flatMap((request) => {
            if (request.status === "rejected") throw request.reason;
            return request.value.map(({ event }) => event.id);
          });
          expect(claimed).toEqual(["available"]);
          expect(
            (await outbox.claim(1, now)).map(({ event }) => event.id),
          ).toEqual(["locked"]);
        } finally {
          lock.release();
        }
      });
    });

    it("paginates native workflows with the same creation time", async () => {
      await nativeFixture(async (db) => {
        const workspace = "workflow-catalog";
        const definition = JSON.stringify({
          trigger: { type: "manual" },
          nodes: [{ id: "finish", type: "transform", values: {} }],
        });
        await db
          .prepare(
            `INSERT INTO workflows(workspace_id,id,name,definition,created_by,created_at)
             SELECT ?, 'flow-'||lpad(n::text,3,'0'), 'Catalog flow', ?, ?, ?
             FROM generate_series(1,201) n`,
          )
          .bind(workspace, definition, "owner-native", "2025-01-01 00:00:00")
          .run();
        const repo = new WorkflowRepository(db, workspace);
        const first = await repo.list();
        expect(first.data).toHaveLength(200);
        expect(first.nextCursor).toEqual(expect.any(String));
        expect(await repo.list(first.nextCursor!)).toMatchObject({
          data: [{ id: "flow-201" }],
          nextCursor: null,
        });
      });
    });

    it("prioritizes older open workflow inbox items within the assignee's 200-row limit", async () => {
      await nativeFixture(async (db) => {
        const workspace = "workflow-inbox-priority";
        const assignee = "inbox-owner";
        const otherAssignee = "other-inbox-owner";
        const repo = new WorkflowRepository(db, workspace);
        const draft = await repo.create(
          {
            name: "Inbox fixture",
            definition: {
              trigger: { type: "manual" },
              nodes: [{ id: "finish", type: "transform", values: {} }],
            },
          },
          assignee,
        );
        const published = await repo.publish(
          draft.id,
          draft.revision,
          assignee,
        );
        const execution = await repo.start(
          draft.id,
          {},
          assignee,
          "inbox-fixture-run",
          published.published_version!,
        );

        await db
          .prepare(
            `INSERT INTO workflow_tasks(workspace_id,id,execution_id,node_id,kind,title,assignee,status,created_at)
             SELECT ?, 'resolved-'||lpad(n::text,3,'0'), ?, 'resolved-'||n, 'task', 'Resolved item '||n, ?, 'done',
                    to_char(timestamp '2025-01-01 00:00:00' + n * interval '1 minute', 'YYYY-MM-DD HH24:MI:SS')
             FROM generate_series(1,200) n`,
          )
          .bind(workspace, execution.id, assignee)
          .run();
        await db
          .prepare(
            `INSERT INTO workflow_tasks(workspace_id,id,execution_id,node_id,kind,title,assignee,status,created_at)
             VALUES (?, 'older-open', ?, 'older-open', 'task', 'Older open item', ?, 'open', '2000-01-01 00:00:00'),
                    (?, 'foreign-open', ?, 'foreign-open', 'task', 'Other assignee item', ?, 'open', '2030-01-01 00:00:00')`,
          )
          .bind(
            workspace,
            execution.id,
            assignee,
            workspace,
            execution.id,
            otherAssignee,
          )
          .run();

        const inbox = await repo.inbox(assignee);
        expect(inbox).toHaveLength(200);
        expect(inbox[0]).toMatchObject({ id: "older-open", status: "open" });
        expect(inbox[1]).toMatchObject({ id: "resolved-200", status: "done" });
        expect(inbox.some((item) => item.id === "foreign-open")).toBe(false);
        expect(await repo.inbox(otherAssignee)).toMatchObject([
          { id: "foreign-open", status: "open" },
        ]);

        const notices = new NotificationRepository(db);
        const scope = { kind: "workspace" as const, id: workspace };
        const taskEvent = await notices.accept({
          scope,
          key: "older-open-task-notice",
          actor: { kind: "system", id: null },
          source: { kind: "workflow-task", id: "older-open" },
          title: "Older open item",
          body: "",
          audience: { kind: "explicit", principals: [assignee] },
          createdAt: 1_000,
          expiresAt: null,
        });
        const deliveryId = `task-notice-${taskEvent.id}`;
        await db
          .prepare(
            `INSERT INTO notification_deliveries(id,event_id,scope_kind,scope_id,recipient_id,created_at)
             VALUES(?,?,'workspace',?,?,?)`,
          )
          .bind(deliveryId, taskEvent.id, workspace, assignee, 1_000)
          .run();
        await notices.markRead(assignee, [scope], deliveryId, true);

        const pending = await notices.list(assignee, [scope], {
          filter: "pending",
          limit: 10,
        });
        expect(pending.items).toMatchObject([
          {
            id: deliveryId,
            readAt: expect.any(Number),
            actionState: "pending",
          },
        ]);
        const countPending = () =>
          notices.count(assignee, [scope], { filter: "pending" });
        expect(await countPending()).toBe(1);
        expect(
          await notices.count(assignee, [scope], { filter: "unread" }),
        ).toBe(0);

        await repo.resolveTask("older-open", assignee);
        expect(await countPending()).toBe(0);
      });
    });

    it("pages pending acknowledgement notices including archived unresolved deliveries", async () => {
      await nativeFixture(async (db) => {
        const workspace = "notification-pending-pages";
        const principal = "pending-reader";
        const scope = { kind: "workspace" as const, id: workspace };
        const repo = new NotificationRepository(db);
        const seedNotice = async (options: {
          key: string;
          title: string;
          createdAt: number;
          requireAcknowledgement?: boolean;
          archivedAt?: number | null;
        }) => {
          const event = await repo.accept({
            scope,
            key: options.key,
            actor: { kind: "user", id: "notice-admin" },
            source: { kind: "admin-message", id: options.key },
            title: options.title,
            body: "",
            audience: { kind: "explicit", principals: [principal] },
            createdAt: options.createdAt,
            expiresAt: null,
            ...(options.requireAcknowledgement
              ? { requireAcknowledgement: true }
              : {}),
          });
          const deliveryId = `delivery-${event.id}`;
          await db
            .prepare(
              `INSERT INTO notification_deliveries(id,event_id,scope_kind,scope_id,recipient_id,created_at,archived_at)
               VALUES(?,?,'workspace',?,?,?,?)`,
            )
            .bind(
              deliveryId,
              event.id,
              workspace,
              principal,
              options.createdAt,
              options.archivedAt ?? null,
            )
            .run();
          return deliveryId;
        };

        const olderArchived = await seedNotice({
          key: "acknowledgement-older-archived",
          title: "Older archived confirmation",
          createdAt: 2_000,
          requireAcknowledgement: true,
          archivedAt: 2_500,
        });
        const newerAcknowledgement = await seedNotice({
          key: "acknowledgement-newer",
          title: "Newer confirmation",
          createdAt: 3_000,
          requireAcknowledgement: true,
        });
        await seedNotice({
          key: "ordinary-newest",
          title: "Ordinary message",
          createdAt: 4_000,
        });
        const damaged = await seedNotice({
          key: "missing-title",
          title: "Incomplete confirmation",
          createdAt: 5_000,
          requireAcknowledgement: true,
        });
        await db
          .prepare(
            `UPDATE notification_events SET payload=(payload::jsonb - 'title')::text
             WHERE id=(SELECT event_id FROM notification_deliveries WHERE id=?)`,
          )
          .bind(damaged)
          .run();

        const first = await repo.list(principal, [scope], {
          filter: "pending",
          limit: 1,
        });
        expect(first.items).toMatchObject([
          { id: newerAcknowledgement, title: "Newer confirmation" },
        ]);
        expect(first.nextCursor).toEqual(expect.any(String));

        const second = await repo.list(principal, [scope], {
          filter: "pending",
          limit: 1,
          cursor: first.nextCursor!,
        });
        expect(second.items).toMatchObject([
          {
            id: olderArchived,
            title: "Older archived confirmation",
            archivedAt: 2_500,
            actionState: "pending",
          },
        ]);
        expect(second.nextCursor).toBeNull();
        expect(
          await repo.count(principal, [scope], { filter: "pending" }),
        ).toBe(2);
      });
    });

    it("continues other schedules when a concurrent transaction disables a due workflow", async () => {
      await nativeFixture(async (db) => {
        const workspace = "schedule-concurrency";
        const owner = "owner-native";
        const now = Date.now();
        const repo = new WorkflowRepository(db, workspace);
        const publish = async (startAt: number) => {
          const draft = await repo.create(
            {
              name: "Scheduled flow",
              definition: {
                trigger: {
                  type: "schedule",
                  intervalMinutes: 1,
                  startAt: new Date(startAt).toISOString(),
                },
                nodes: [{ id: "finish", type: "transform", values: {} }],
              },
            },
            owner,
          );
          return repo.publish(draft.id, draft.revision, owner);
        };
        const oldestDueAt = now - 1;
        const disabled = await publish(oldestDueAt);
        const healthy = await publish(now);

        const editor = await db.pool.connect();
        try {
          await editor.query("BEGIN");
          await editor.query(
            "UPDATE workflows SET enabled=0 WHERE workspace_id=$1 AND id=$2",
            [workspace, disabled.id],
          );
          const tick = processWorkflows(db, async () => true, {
            now,
            maxSteps: 0,
          });
          try {
            await vi.waitFor(
              async () => {
                const waiting = await db
                  .prepare(
                    "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND (query LIKE '%UPDATE workflows SET next_run_at%' OR query LIKE '%INSERT INTO studio_write_guards%')",
                  )
                  .first();
                expect(waiting).not.toBeNull();
              },
              { timeout: 5000 },
            );
          } finally {
            await editor.query("COMMIT");
            await tick;
          }
          expect(await repo.executions(disabled.id)).toHaveLength(0);
          expect(await repo.get(disabled.id)).toMatchObject({
            enabled: 0,
            next_run_at: oldestDueAt,
          });
          expect(await repo.executions(healthy.id)).toHaveLength(1);
        } finally {
          editor.release(true);
        }
      });
    });

    it("claims a different queued execution when another worker holds the first row", async () => {
      await nativeFixture(async (db) => {
        const workspace = "execution-claim";
        const owner = "owner-native";
        const now = Date.now();
        const repo = new WorkflowRepository(db, workspace);
        const draft = await repo.create(
          {
            name: "Queued flow",
            definition: {
              trigger: { type: "manual" },
              nodes: [{ id: "finish", type: "transform", values: {} }],
            },
          },
          owner,
        );
        await repo.publish(draft.id, draft.revision, owner);
        const first = await repo.start(draft.id, {}, owner, "first");
        const second = await repo.start(draft.id, {}, owner, "second");
        await db
          .prepare(
            "UPDATE workflow_executions SET created_at=? WHERE workspace_id=? AND id=?",
          )
          .bind("2000-01-01 00:00:00", workspace, first.id)
          .run();

        const worker = await db.pool.connect();
        try {
          await worker.query("BEGIN");
          await worker.query(
            "UPDATE workflow_executions SET status='running',lease_token='first-worker',lease_until=$1,attempts=1 WHERE workspace_id=$2 AND id=$3",
            [now + 60_000, workspace, first.id],
          );
          let done = false;
          const tick = processWorkflows(db, async () => true, {
            now,
            maxSteps: 1,
          }).then(() => {
            done = true;
          });
          let completedWhileLocked = false;
          try {
            await vi.waitFor(
              async () => {
                if (done) return;
                const waiting = await db
                  .prepare(
                    "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE workflow_executions SET status=%'",
                  )
                  .first();
                expect(waiting).not.toBeNull();
              },
              { timeout: 5000 },
            );
            completedWhileLocked = done;
          } finally {
            await worker.query("COMMIT");
            await tick;
          }

          expect(await repo.execution(first.id)).toMatchObject({
            status: "running",
            lease_token: "first-worker",
            attempts: 1,
          });
          expect(await repo.execution(second.id)).toMatchObject({
            status: "completed",
          });
          expect(completedWhileLocked).toBe(true);
          expect(await repo.cancel(first.id)).toMatchObject({
            status: "cancelled",
            lease_token: null,
          });
        } finally {
          worker.release(true);
        }
      });
    });

    it("recovers an execution after its original worker loses the lease", async () => {
      await nativeFixture(async (db) => {
        const workspace = "expired-transition-lease";
        const owner = "owner-native";
        const repo = new WorkflowRepository(db, workspace);
        const draft = await repo.create(
          {
            name: "Lease recovery",
            definition: {
              trigger: { type: "manual" },
              nodes: [{ id: "finish", type: "transform", values: {} }],
            },
          },
          owner,
        );
        await repo.publish(draft.id, draft.revision, owner);
        const run = await repo.start(draft.id, {}, owner, "recover");

        await processWorkflows(
          db,
          async () => {
            await db
              .prepare(
                "UPDATE workflow_executions SET lease_until=0 WHERE workspace_id=? AND id=?",
              )
              .bind(workspace, run.id)
              .run();
            return false;
          },
          { maxSteps: 1 },
        );
        expect(await repo.execution(run.id)).toMatchObject({
          status: "running",
          error: null,
          jobs: [],
        });

        await processWorkflows(db, async () => true, { maxSteps: 1 });
        expect(await repo.execution(run.id)).toMatchObject({
          status: "completed",
          jobs: [expect.objectContaining({ node_id: "finish" })],
        });
      });
    });

    it("publishes the same scheduled revision concurrently without resetting its cadence", async () => {
      await nativeFixture(async (db) => {
        const workspace = "concurrent-workflow-publish";
        const owner = "owner-native";
        const repo = new WorkflowRepository(db, workspace);
        const startsAt = Date.now();
        const draft = await repo.create(
          {
            name: "Scheduled flow",
            definition: {
              trigger: {
                type: "schedule",
                intervalMinutes: 1,
                startAt: new Date(startsAt).toISOString(),
              },
              nodes: [{ id: "finish", type: "transform", values: {} }],
            },
          },
          owner,
        );
        const publish = () => repo.publish(draft.id, draft.revision, owner);
        const lock = await db.pool.connect();
        try {
          await lock.query("BEGIN");
          await lock.query("LOCK TABLE workflow_versions IN SHARE MODE");
          const requests = Promise.allSettled([publish(), publish()]);
          try {
            await vi.waitFor(
              async () => {
                const blocked = await db
                  .prepare(
                    "SELECT count(*) AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND (query LIKE 'INSERT INTO workflow_versions%' OR query LIKE 'INSERT INTO studio_write_guards%')",
                  )
                  .first<{ count: number }>();
                expect(blocked?.count).toBe(2);
              },
              { timeout: 5000 },
            );
          } finally {
            await lock.query("COMMIT");
          }
          const version = `${draft.id}:${draft.revision}`;
          for (const result of await requests) {
            if (result.status === "rejected") throw result.reason;
            expect(result.value).toMatchObject({
              published_version: version,
              enabled: 1,
              next_run_at: startsAt,
            });
          }
          expect(
            await db
              .prepare(
                "SELECT id FROM workflow_versions WHERE workspace_id=? AND workflow_id=?",
              )
              .bind(workspace, draft.id)
              .all(),
          ).toMatchObject({ results: [{ id: version }] });

          await processWorkflows(db, async () => true, {
            now: startsAt,
            maxSteps: 0,
          });
          expect(await publish()).toMatchObject({
            published_version: version,
            next_run_at: startsAt + 60_000,
          });
          const updated = await repo.save(draft.id, draft.revision, {
            name: draft.name,
            definition: {
              ...draft.definition,
              nodes: [
                { id: "finish", type: "transform", values: { new: true } },
              ],
            },
          });
          const updatedVersion = `${draft.id}:${updated.revision}`;
          expect(
            await repo.publish(draft.id, updated.revision, owner),
          ).toMatchObject({
            published_version: updatedVersion,
            next_run_at: startsAt + 60_000,
          });
          await processWorkflows(db, async () => true, {
            now: startsAt + 1,
            maxSteps: 0,
          });
          expect(await repo.executions(draft.id)).toHaveLength(1);
          await processWorkflows(db, async () => true, {
            now: startsAt + 60_000,
            maxSteps: 0,
          });
          expect(await repo.executions(draft.id)).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                version_id: updatedVersion,
                event_key: `schedule:${updatedVersion}:${startsAt + 60_000}`,
              }),
            ]),
          );
        } finally {
          lock.release(true);
        }
      });
    });

    it.each([
      {
        trigger: "manual",
        table: "workflow_executions",
        keys: ["same", "same"],
        runCount: 1,
      },
      {
        trigger: "webhook",
        table: "workflow_webhook_admissions",
        keys: ["same", "same"],
        runCount: 1,
      },
      {
        trigger: "webhook",
        table: "workflow_webhook_admissions",
        keys: ["first", "second"],
        runCount: 2,
      },
    ] as const)(
      "accepts concurrent $trigger requests with keys $keys",
      async ({ trigger, table, keys, runCount }) => {
        await nativeFixture(async (db) => {
          const workspace = "concurrent-workflow-admission";
          const owner = "owner-native";
          const repo = new WorkflowRepository(db, workspace);
          const draft = await repo.create(
            {
              name: "Concurrent start",
              definition: {
                trigger: { type: trigger },
                nodes: [{ id: "finish", type: "transform", values: {} }],
              },
            },
            owner,
          );
          await repo.publish(draft.id, draft.revision, owner);
          const endpoint =
            trigger === "webhook"
              ? await new WebhookEndpointRepository(db, workspace).ensure(
                  draft.id,
                )
              : null;
          const submit = async (key: string) => {
            const data = { name: "Ada" };
            if (endpoint) {
              const result = await acceptWorkflowWebhook(
                db,
                {
                  endpointId: endpoint.id,
                  secret: endpoint.secret!,
                  key,
                  data,
                },
                async () => true,
              );
              return result.executionId;
            }
            return (await repo.start(draft.id, data, owner, key)).id;
          };

          const lock = await db.pool.connect();
          const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
          try {
            await lock.query("BEGIN");
            await lock.query(`LOCK TABLE ${table} IN SHARE MODE`);
            const requests = Promise.allSettled(keys.map(submit));
            try {
              await vi.waitFor(
                async () => {
                  const blocked = await db
                    .prepare(
                      "SELECT count(*) AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE ?",
                    )
                    .bind(`INSERT INTO ${table}%`)
                    .first<{ count: number }>();
                  expect(blocked?.count).toBe(2);
                },
                { timeout: 5000 },
              );
            } finally {
              await lock.query("COMMIT");
            }
            const results = await requests;
            expect(results).toEqual([
              { status: "fulfilled", value: expect.any(String) },
              { status: "fulfilled", value: expect.any(String) },
            ]);
            const executionIds = results.flatMap((result) =>
              result.status === "fulfilled" ? [result.value] : [],
            );
            expect(new Set(executionIds).size).toBe(runCount);
            expect(await repo.executions(draft.id)).toHaveLength(runCount);
            if (endpoint) {
              expect(
                await db
                  .prepare(
                    "SELECT count FROM workflow_webhook_admissions WHERE endpoint_id=?",
                  )
                  .bind(endpoint.id)
                  .first(),
              ).toEqual({ count: runCount });
              await db
                .prepare(
                  "UPDATE workflow_webhook_admissions SET count=60 WHERE endpoint_id=?",
                )
                .bind(endpoint.id)
                .run();
              expect(executionIds).toContain(await submit(keys[0]));
              await expect(submit("over-quota")).rejects.toMatchObject({
                status: 429,
              });
            } else {
              await expect(
                repo.start(draft.id, { name: "Bob" }, owner, keys[0]),
              ).rejects.toMatchObject({
                status: 409,
                message: "Execution key was used with different input",
              });
            }
          } finally {
            clock.mockRestore();
            lock.release(true);
          }
        });
      },
    );

    it.each([
      { checkpointStatus: "waiting", expectedStatus: "cancelled" },
      { checkpointStatus: "completed", expectedStatus: "completed" },
    ])(
      "returns $expectedStatus when cancellation races with a $checkpointStatus checkpoint",
      async ({ checkpointStatus, expectedStatus }) => {
        await nativeFixture(async (db) => {
          const workspace = "concurrent-workflow-cancellation";
          const owner = "owner-native";
          const repo = new WorkflowRepository(db, workspace);
          const draft = await repo.create(
            {
              name: "Flow with a durable checkpoint",
              definition: {
                trigger: { type: "manual" },
                nodes: [{ id: "wait", type: "delay", seconds: 60 }],
              },
            },
            owner,
          );
          await repo.publish(draft.id, draft.revision, owner);
          const run = await repo.start(draft.id, {}, owner, "cancel");
          const app = createStudioApp(workspace, {
            principalId: owner,
            authorizeWorkflow: async () => true,
          });

          const worker = await db.pool.connect();
          try {
            await worker.query("BEGIN");
            await worker.query(
              "UPDATE workflow_executions SET status=$1 WHERE workspace_id=$2 AND id=$3",
              [checkpointStatus, workspace, run.id],
            );
            const cancel = app.request(
              `http://localhost/api/workflow-executions/${run.id}/cancel`,
              { method: "POST" },
              { DB: db },
            );
            try {
              await vi.waitFor(
                async () => {
                  const blocked = await db
                    .prepare(
                      "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE workflow_executions SET status=%'",
                    )
                    .first();
                  expect(blocked).not.toBeNull();
                },
                { timeout: 5000 },
              );
            } finally {
              await worker.query("COMMIT");
            }
            const response = await cancel;
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
              data: { id: run.id, status: expectedStatus },
            });
          } finally {
            worker.release(true);
          }
        });
      },
    );

    it("keeps ordinary collection creation available before the receipt migration", async () => {
      await nativeFixture(async (db) => {
        await db.batch([
          db.prepare("DROP TABLE studio_object_creation_receipts"),
          db.prepare("ALTER TABLE studio_objects DROP COLUMN creation_id"),
        ]);
        const tenant = "legacy-collection-creation";
        const collection = {
          name: "requests",
          label: "Requests",
          config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
        };

        await expect(
          createObject(db, tenant, collection, {
            requestKey: crypto.randomUUID(),
            principalId: "owner",
          }),
        ).rejects.toMatchObject({ status: 428 });
        await expect(
          createObject(db, tenant, collection),
        ).resolves.toMatchObject({
          name: "requests",
        });
      });
    });

    it.each([
      [
        "the Store artifact table",
        "ALTER TABLE plugin_store_artifacts RENAME TO legacy_store_artifacts",
      ],
      [
        "the plugin installation table",
        "ALTER TABLE studio_extension_installations RENAME TO legacy_extension_installations",
      ],
      [
        "the Store configuration column",
        "ALTER TABLE plugin_store_artifacts RENAME COLUMN store_json TO legacy_config",
      ],
    ])(
      "lists collections when an older schema lacks %s",
      async (_missing, sql) => {
        await nativeFixture(async (db) => {
          const tenant = "legacy-plugin-navigation";
          await createObject(db, tenant, {
            name: "requests",
            label: "Requests",
            config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
          });
          await db.prepare(sql).run();

          const response = await createStudioApp(tenant).request(
            "http://localhost/api/objects",
            {},
            { DB: db },
          );
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({
            data: [{ name: "requests" }],
          });
        });
      },
    );

    it("persists published workflow versions, typed queries, jobs and idempotent executions", async () => {
      await nativeFixture(async (db) => {
        const tenant = "workflow-native",
          owner = "owner-native";
        await createObject(db, tenant, {
          name: "requests",
          label: "Requests",
          config: makeConfig({
            name: { type: "Textbox", label: "Name" },
            amount: { type: "Number", label: "Amount" },
            active: { type: "Toggle", label: "Active" },
          }),
        });
        const numeric = await createRecord(db, tenant, "requests", {
          name: "Numeric",
          amount: 1,
          active: true,
        });
        const older = await createRecord(db, tenant, "requests", {
          name: "Other",
          amount: 1,
          active: false,
        });
        await db
          .prepare(
            "UPDATE studio_records SET updated_at=? WHERE tenant_id=? AND object_name=? AND id=?",
          )
          .bind("2000-01-01T00:00:00.000Z", tenant, "requests", older.id)
          .run();
        // Imported legacy payloads can contain mixed scalar types: SQL query matching
        // must retain JSON numeric-vs-text semantics instead of comparing text casts.
        await db
          .prepare(
            "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
          )
          .bind(
            "legacy-text",
            tenant,
            "requests",
            JSON.stringify({ name: "Text", amount: "1", active: "1" }),
          )
          .run();
        await db
          .prepare(
            "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
          )
          .bind(
            "legacy-mixed",
            tenant,
            "requests",
            JSON.stringify({ name: "Mixed", amount: true, active: 1 }),
          )
          .run();
        const repo = new WorkflowRepository(db, tenant);
        const draft = await repo.create(
          {
            name: "Typed query",
            definition: {
              trigger: { type: "manual", collection: "requests" },
              nodes: [
                {
                  id: "numbers",
                  type: "query",
                  collection: "requests",
                  field: "amount",
                  value: 1,
                  limit: 20,
                  next: "flags",
                },
                {
                  id: "flags",
                  type: "query",
                  collection: "requests",
                  field: "active",
                  value: true,
                  limit: 20,
                  next: "create",
                },
                {
                  id: "create",
                  type: "create",
                  collection: "requests",
                  values: { name: "Workflow output", amount: 3, active: false },
                },
              ],
            },
          },
          owner,
        );
        const active = await repo.publish(draft.id, draft.revision, owner);
        expect(await repo.list()).toMatchObject({
          data: [
            {
              id: draft.id,
              published_version: active.published_version,
              published_trigger: { type: "manual", collection: "requests" },
            },
          ],
          nextCursor: null,
        });
        const execution = await repo.start(
          draft.id,
          {},
          owner,
          "same-request",
          active.published_version!,
        );
        expect((await repo.start(draft.id, {}, owner, "same-request")).id).toBe(
          execution.id,
        );
        await processWorkflows(db, async () => true);
        // Read from a new repository instance to verify durable storage boundaries.
        const persisted = await new WorkflowRepository(db, tenant).execution(
          execution.id,
        );
        expect(persisted.status, JSON.stringify(persisted)).toBe("completed");
        expect(persisted.jobs.map((job) => job.node_id)).toEqual([
          "numbers",
          "flags",
          "create",
        ]);
        expect(persisted.jobs[0].output).toMatchObject({
          count: 2,
          records: [{ id: numeric.id }, { id: older.id }],
        });
        expect(persisted.jobs[1].output).toMatchObject({
          count: 1,
          records: [{ id: numeric.id }],
        });
        const output = persisted.jobs[2].output as { id: string };
        expect(
          await getRecord(db, tenant, "requests", output.id),
        ).toMatchObject({ name: "Workflow output", created_by: owner });
        await processWorkflows(db, async () => true);
        expect((await repo.execution(execution.id)).jobs).toHaveLength(3);
        expect(
          await db
            .prepare(
              "SELECT count(*) AS n FROM studio_records WHERE tenant_id=? AND object_name=?",
            )
            .bind(tenant, "requests")
            .first("n"),
        ).toBe(5);
      });
    }, 180_000);

    it("clears scalar and array relations once, rebuilding unique values and preserving surviving links", async () => {
      await nativeFixture(async (db) => {
        const tenant = "relations-native";
        await createObject(db, tenant, {
          name: "targets",
          label: "Targets",
          config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
        });
        await createObject(db, tenant, {
          name: "sources",
          label: "Sources",
          config: makeConfig({
            name: { type: "Textbox", label: "Name", config: { unique: true } },
            primary: {
              type: "Dropdown",
              label: "Primary",
              config: { relation: "targets", onDelete: "clear", unique: true },
            },
            many: {
              type: "Dropdown",
              label: "Many",
              config: {
                relation: "targets",
                onDelete: "clear",
                multiple: true,
              },
            },
          }),
        });
        const removed = await createRecord(db, tenant, "targets", {
          name: "Removed",
        });
        const kept = await createRecord(db, tenant, "targets", {
          name: "Kept",
        });
        const source = await createRecord(db, tenant, "sources", {
          name: "Source",
          primary: removed.id,
          many: [removed.id, kept.id],
        });
        await deleteRecord(db, tenant, "targets", removed.id, { version: 1 });
        expect(await getRecord(db, tenant, "sources", source.id)).toMatchObject(
          { primary: null, many: [kept.id], _version: 2 },
        );
        expect(
          (
            await db
              .prepare(
                "SELECT field_name,value FROM studio_unique_values WHERE record_id=?",
              )
              .bind(source.id)
              .all()
          ).results,
        ).toEqual([{ field_name: "name", value: "source" }]);
        expect(
          await db
            .prepare(
              "SELECT count(*) AS n FROM studio_audit WHERE record_id=? AND action='relation.cleared'",
            )
            .bind(source.id)
            .first("n"),
        ).toBe(1);
        expect(
          await db
            .prepare("SELECT count(*) AS n FROM studio_write_guards")
            .first("n"),
        ).toBe(0);
        expect(await getRecord(db, tenant, "targets", kept.id)).toMatchObject({
          name: "Kept",
          _version: 1,
        });
      });
    }, 180_000);
  },
);

(postgresTestUrl ? describe : describe.skip)(
  "native PostgreSQL request HTTP contracts",
  () => {
    it("commits flow changes atomically and restores guarded tenant settings", async () => {
      await withPostgresFixture(async (_core, connectionString) => {
        await migratePostgres({
          connectionString,
          schema: "savia_request",
          directory: resolve("../savia-request/postgres"),
          seed: false,
        });
        const db = openPostgresDatabase({
          connectionString,
          schema: "savia_request",
          maxConnections: 2,
        });
        registerDialect(db, postgresDialect);
        try {
          const request = (
            path: string,
            method: string,
            body?: unknown,
            tenant?: string,
          ) =>
            requestApp.request(
              "http://savia-request.internal/api" + path,
              {
                method,
                headers: {
                  "content-type": "application/json",
                  ...(tenant ? { "x-savia-tenant": tenant } : {}),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
              },
              {
                DB: db as unknown as D1Database,
                ENCRYPTION_KEY: "native-contract-key",
              },
            );
          const id = "native-guarded-restore";
          const path = `/flows/${id}`;
          const tenant = "tenant:101";
          const definition = {
            id,
            name: "Shared request",
            input: {},
            description: "",
            steps: [
              {
                id: "s1",
                name: "Read",
                url: "https://example.test",
                method: "GET",
                headers: {},
                body: "",
                pre: "",
                post: "",
              },
            ],
          };
          const defaults = [
            { key: "endpoint", value: "https://example.test", secret: false },
          ];
          const override = [{ ...defaults[0], value: "https://tenant.test" }];
          expect((await request(path, "PUT", definition)).status).toBe(200);
          expect(
            (await request(`${path}/variables`, "PUT", defaults)).status,
          ).toBe(200);
          const saved = await request(
            `${path}/variables`,
            "PUT",
            {
              flow: { ...definition, name: "Tenant request" },
              variables: override,
            },
            tenant,
          );
          expect(saved.status).toBe(200);
          await db
            .prepare(
              "ALTER TABLE tenant_flow_variables ADD CHECK (key <> 'fail-on-write')",
            )
            .run();
          const rejected = await request(
            `${path}/variables`,
            "PUT",
            {
              flow: { ...definition, name: "Rejected definition" },
              variables: [
                { key: "fail-on-write", value: "fixture", secret: false },
              ],
            },
            tenant,
          );
          expect(rejected.status).toBe(500);
          expect(
            await (await request(path, "GET", undefined, tenant)).json(),
          ).toMatchObject({
            name: "Tenant request",
            variables: override,
          });

          const variableReset = await request(
            `${path}/variables/endpoint?requirePlatformDefault=true`,
            "DELETE",
            undefined,
            tenant,
          );
          expect(variableReset.status).toBe(200);
          expect(await variableReset.json()).toEqual({
            ok: true,
            reverted: true,
          });
          expect(
            (await request(`${path}/variables`, "PUT", override, tenant))
              .status,
          ).toBe(200);

          const flowReset = await request(
            `${path}/reset?requirePlatformDefault=true`,
            "POST",
            {},
            tenant,
          );
          expect(flowReset.status).toBe(200);
          expect(await flowReset.json()).toEqual({ ok: true, reverted: true });
          const detail = await request(path, "GET", undefined, tenant);
          expect(await detail.json()).toMatchObject({
            name: "Shared request",
            customized: false,
            variables: defaults,
          });
        } finally {
          await db.close();
        }
      });
    }, 180_000);

    it("lists and soft-deletes requests without resurrection on later seeding", async () => {
      await withPostgresFixture(async (_core, connectionString) => {
        await migratePostgres({
          connectionString,
          schema: "savia_request",
          directory: resolve("../savia-request/postgres"),
          seed: false,
        });
        const db = openPostgresDatabase({
          connectionString,
          schema: "savia_request",
          maxConnections: 2,
        });
        registerDialect(db, postgresDialect);
        try {
          const request = (path: string, method = "GET") =>
            requestApp.request(
              "http://savia-request.internal/api" + path,
              { method, headers: { "content-type": "application/json" } },
              {
                DB: db as unknown as D1Database,
                ENCRYPTION_KEY: "native-contract-key",
              },
            );
          const first = await request("/flows");
          expect(first.status).toBe(200);
          const before = (await first.json()) as { id: string; name: string }[];
          expect(before.length).toBeGreaterThan(0);
          const target = before[0];
          expect((await request(`/flows/${target.id}`)).status).toBe(200);
          expect((await request(`/flows/${target.id}`, "DELETE")).status).toBe(
            200,
          );
          const afterResponse = await request("/flows");
          expect(afterResponse.status).toBe(200);
          const after = (await afterResponse.json()) as { id: string }[];
          expect(after).toHaveLength(before.length - 1);
          expect(after.some((row) => row.id === target.id)).toBe(false);
          const definition = await db
            .prepare("SELECT definition FROM flows WHERE id=?")
            .bind(target.id)
            .first<string>("definition");
          expect(JSON.parse(definition!)).toMatchObject({
            id: target.id,
            name: target.name,
            deleted: true,
          });
          expect((await request(`/flows/${target.id}`)).status).toBe(404);
          expect((await request(`/flows/${target.id}`, "DELETE")).status).toBe(
            404,
          );
        } finally {
          await db.close();
        }
      });
    }, 180_000);
  },
);
