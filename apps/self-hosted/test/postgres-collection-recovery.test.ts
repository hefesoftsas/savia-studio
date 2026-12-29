import { resolve } from "node:path";
import { expect, it } from "vitest";
import { CollectionEventOutbox } from "@savia/studio-server/collection-event-outbox";
import {
  currentCollectionOperator,
  recoverCollectionEvent,
} from "../../api/src/savia-flows/collection-recovery";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

it.skipIf(!postgresTestUrl)(
  "claims one reviewed delivery on PostgreSQL and checks current membership at claim time",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: false,
      });
      const database = db as unknown as D1Database;
      const operator = {
        tenant: "tenant:101",
        principalId: "reviewer",
        platform: false,
      };
      const now = Date.now() - 2000;
      const when = new Date(now).toISOString();
      await db.batch([
        db
          .prepare(
            "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(101,'review','Review','commercial',1,?,?)",
          )
          .bind(when, when),
        db
          .prepare(
            "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES('reviewer','test','reviewer','user@example.test','Reviewer',1,?,?)",
          )
          .bind(when, when),
        db
          .prepare(
            "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('manager','reviewer',101,'agency_admin',1,?,?)",
          )
          .bind(when, when),
        ...["retry", "revoked"].map((id) =>
          db
            .prepare(
              `INSERT INTO savia_flows_collection_event_outbox
           (id,tenant_id,collection_name,operation,record_id,record_version,occurred_at,changed_fields,actor_kind,actor_id,status,attempt_count,created_at)
           VALUES(?,'tenant:101','requests','created',?,1,?,'[]','user','owner','failed',20,?)`,
            )
            .bind(id, id, when, now),
        ),
      ]);
      const outbox = new CollectionEventOutbox(database);
      const diagnostic = await outbox.diagnose(operator.tenant, {
        allowRecovery: true,
      });
      expect(diagnostic.failures.map((f) => f.reviewable)).toEqual([
        true,
        true,
      ]);
      let calls = 0;
      const bridge = {
        secret: crypto.randomUUID(),
        service: {
          fetch: async () => {
            calls++;
            return Response.json({ recovered: true, accepted: 1 });
          },
        },
      };
      const attempt = (id: string) =>
        recoverCollectionEvent(
          database,
          bridge,
          operator,
          id,
          "Verified the connection and delivery history",
        );
      expect(await currentCollectionOperator(database, operator)).toBe(true);
      expect(
        (await Promise.all([attempt("retry"), attempt("retry")])).sort(),
      ).toEqual(["blocked", "delivered"]);
      await db
        .prepare(
          "UPDATE identity_tenant_membership SET is_active=0 WHERE id='manager'",
        )
        .run();
      expect(await attempt("revoked")).toBe("blocked");
      expect(calls).toBe(1);
      expect(
        (
          await db
            .prepare(
              "SELECT event_id,operator_id,outcome FROM savia_flows_collection_recoveries",
            )
            .all()
        ).results,
      ).toEqual([
        { event_id: "retry", operator_id: "reviewer", outcome: "delivered" },
      ]);
      expect(await outbox.diagnose(operator.tenant)).toMatchObject({
        failed: 1,
        failures: [{ id: "revoked" }],
      });
    });
  },
);
