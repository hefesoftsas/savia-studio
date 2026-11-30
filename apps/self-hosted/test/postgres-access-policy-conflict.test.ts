import { fileURLToPath } from "node:url";
import {
  saveAccessRole,
  listAccessRoles,
} from "../../api/src/auth/access-repository";
import type { AppActor } from "../../api/src/auth/types";
import { migratePostgres } from "../src/postgres/migrations";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";
import { expect, it } from "vitest";

it.skipIf(!postgresTestUrl)(
  "maps a serializable access policy conflict to ACCESS_CHANGED and preserves the winner",
  async () => {
    await withPostgresFixture(async (db, connectionString) => {
      await migratePostgres({
        connectionString,
        schema: "savia_core",
        directory: fileURLToPath(
          new URL("../../../packages/db/postgres", import.meta.url),
        ),
        seed: false,
      });

      const principalId = "native-policy-conflict-admin";
      const now = new Date().toISOString();
      await db.batch([
        db
          .prepare(
            "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
          )
          .bind(
            principalId,
            "test",
            principalId,
            "native-policy-conflict@example.test",
            "Policy Conflict Admin",
            1,
            now,
            now,
          ),
        db
          .prepare(
            "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES (?,?,?)",
          )
          .bind(principalId, "platform_admin", now),
      ]);
      await db
        .prepare("INSERT INTO access_revisions(scope,revision) VALUES (?,0)")
        .bind("platform")
        .run();
      const actor: AppActor = {
        principal: {
          id: principalId,
          issuer: "test",
          subject: principalId,
          email: "native-policy-conflict@example.test",
          displayName: "Policy Conflict Admin",
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        globalRoles: ["platform_admin"],
        memberships: [],
      };

      const scope = "platform" as const;
      const initial = await listAccessRoles(db, actor, scope);
      const loserDraft = {
        scope,
        name: "losing_policy_edit",
        label: "Losing edit",
        description: "Should not persist",
        enabled: true,
        expectedRevision: initial.revision,
        grants: [],
      };
      const winnerDraft = {
        ...loserDraft,
        name: "winning_policy_edit",
        label: "Winning edit",
        description: "Concurrent edit",
      };

      const originalExecute = db.execute.bind(db);
      let interposed = false;
      let sqlState: string | undefined;
      db.execute = async function (statement, client) {
        if (
          !interposed &&
          statement.sql.includes(
            "UPDATE access_revisions SET revision=revision+1 WHERE scope=? AND revision=?",
          )
        ) {
          interposed = true;
          await saveAccessRole(db, actor, winnerDraft);
        }
        try {
          return await originalExecute(statement, client);
        } catch (error) {
          sqlState = (error as { code?: string }).code;
          throw error;
        }
      } as typeof db.execute;

      try {
        await expect(
          saveAccessRole(db, actor, loserDraft),
        ).rejects.toMatchObject({
          status: 409,
          code: "ACCESS_CHANGED",
        });
      } finally {
        db.execute = originalExecute as typeof db.execute;
      }

      expect(interposed).toBe(true);
      expect(sqlState).toBe("40001");
      const stored = await listAccessRoles(db, actor, scope);
      expect(stored.revision).toBe(initial.revision + 1);
      expect(stored.roles.filter((role) => !role.protected)).toEqual([
        expect.objectContaining({
          name: winnerDraft.name,
          label: winnerDraft.label,
        }),
      ]);
    });
  },
);
