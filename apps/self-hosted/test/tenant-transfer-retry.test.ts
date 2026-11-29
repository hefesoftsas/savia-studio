import { resolve } from "node:path";
import { expect, it } from "vitest";
import { createApp } from "../../api/src/app";
import {
  grantMembership,
  upsertPrincipal,
} from "../../api/src/auth/identity-repository";
import { platformAdministratorAuthenticator } from "../../api/test/auth-fixtures";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

it.skipIf(!postgresTestUrl)(
  "replays a committed tenant transfer using native PostgreSQL",
  async () => {
    await withPostgresFixture(async (postgres, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: resolve("../../packages/db/postgres"),
        seed: false,
      });
      const db = postgres as unknown as D1Database;
      const source = 901;
      await db
        .prepare(
          "INSERT INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(?,'origin','Origin','commercial',1,'now','now')",
        )
        .bind(source)
        .run();
      const principals = await Promise.all(
        ["staying", "moving"].map((name) =>
          upsertPrincipal(db, {
            issuer: "test",
            subject: name,
            email: `${name}@example.test`,
            displayName: name,
          }),
        ),
      );
      for (const principal of principals)
        await grantMembership(db, principal.id, source, "tenant_admin");
      const moving = principals[1];
      const app = createApp(
        db,
        undefined,
        undefined,
        platformAdministratorAuthenticator(),
      );
      const key = crypto.randomUUID();
      const request = () =>
        app.request("/v1/tenants", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          },
          body: JSON.stringify({
            name: "Transfer destination",
            existingMember: { principalId: moving.id, role: "tenant_admin" },
          }),
        });

      const original = await request();
      expect(original.status, await original.clone().text()).toBe(201);
      const created = (await original.json()) as { data: { id: number } };
      const replay = await request();
      expect(replay.status, await replay.clone().text()).toBe(201);
      expect(await replay.json()).toEqual(created);
      expect(
        await db
          .prepare(
            "SELECT tenant_id FROM identity_tenant_membership WHERE principal_id=?",
          )
          .bind(moving.id)
          .first("tenant_id"),
      ).toBe(created.data.id);
      expect(
        await db
          .prepare("SELECT count(*) AS n FROM tenants WHERE name=?")
          .bind("Transfer destination")
          .first("n"),
      ).toBe(1);
    });
  },
  120_000,
);
