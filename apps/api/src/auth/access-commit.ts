import { dialectFor } from "@savia/db/dialect";
import { databaseConflict } from "@savia/db/errors";
import type { AccessScope } from "@savia/studio-shared/access-control";
import type { AppActor } from "./types";
import { AccessControlError } from "./access-registry";

export async function commitPolicy(
  db: D1Database,
  actor: AppActor,
  scope: AccessScope,
  expectedRevision: number,
  action: string,
  target: string,
  before: unknown,
  after: unknown,
  statements: D1PreparedStatement[],
) {
  const guard = crypto.randomUUID();
  const tenant = scope.startsWith("tenant:") ? Number(scope.slice(7)) : -1;
  const authorization = db
    .prepare(
      "INSERT INTO studio_write_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM identity_principal p WHERE p.id=? AND p.is_active=1 AND (EXISTS(SELECT 1 FROM identity_global_role g WHERE g.principal_id=p.id AND g.role='platform_admin') OR EXISTS(SELECT 1 FROM identity_tenant_membership m JOIN tenants t ON t.id=m.tenant_id WHERE m.principal_id=p.id AND m.tenant_id=? AND m.is_active=1 AND t.is_active=1 AND m.role IN ('tenant_admin','agency_admin')))) THEN 1 ELSE 0 END",
    )
    .bind(guard, actor.principal.id, tenant);
  const revisionGuard = crypto.randomUUID();
  try {
    await db.batch([
      authorization,
      db
        .prepare(
          dialectFor(db).name === "postgres"
            ? "INSERT INTO access_revisions(scope,revision) VALUES (?,0) ON CONFLICT (scope) DO NOTHING"
            : "INSERT OR IGNORE INTO access_revisions(scope,revision) VALUES (?,0)",
        )
        .bind(scope),
      db
        .prepare(
          "INSERT INTO studio_write_guards(id,valid) SELECT ?,CASE WHEN EXISTS(SELECT 1 FROM access_revisions WHERE scope=? AND revision=?) THEN 1 ELSE 0 END",
        )
        .bind(revisionGuard, scope, expectedRevision),
      db
        .prepare(
          "UPDATE access_revisions SET revision=revision+1 WHERE scope=? AND revision=?",
        )
        .bind(scope, expectedRevision),
      ...statements,
      db
        .prepare(
          "INSERT INTO access_audit(id,scope,actor_id,action,target_id,before_state,after_state) VALUES (?,?,?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          scope,
          actor.principal.id,
          action,
          target,
          JSON.stringify(before),
          JSON.stringify(after),
        ),
      db
        .prepare("DELETE FROM studio_write_guards WHERE id IN (?,?)")
        .bind(guard, revisionGuard),
    ]);
  } catch (error) {
    if (
      databaseConflict(error) ||
      /constraint|studio_write_guards/i.test(String(error))
    )
      throw new AccessControlError(
        409,
        "ACCESS_CHANGED",
        "The policy or membership changed. Reload before saving.",
      );
    throw error;
  }
  return { revision: expectedRevision + 1 };
}
