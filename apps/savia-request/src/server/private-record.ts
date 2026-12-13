import type { Env } from "./env";
import { seal, unseal } from "./store";
import { tenantPurgeKey } from "./request-cache";
import { TenantPurgedError } from "./tenant";

export function privateRecord(
  env: Env,
  scope: string,
  actor: string,
  key: string,
  startedAt: number,
) {
  if (!actor || actor.length > 200) throw new Error("Se requiere una sesión.");
  const where = "tenant_id=? AND actor_id=? AND record_key=?";
  return {
    async read<T>(): Promise<T | null> {
      const row = await env.DB.prepare(
        "SELECT payload FROM savia_request_private WHERE " + where,
      )
        .bind(scope, actor, key)
        .first<{ payload: string }>();
      return row ? JSON.parse(await unseal(env, row.payload)) : null;
    },
    // Match the ciphertext read before editing so two workers cannot commit the same revision.
    async compareAndWrite(value: Record<string, unknown>, expected: number) {
      const previous = await env.DB.prepare(
        "SELECT payload FROM savia_request_private WHERE " + where,
      )
        .bind(scope, actor, key)
        .first<{ payload: string }>();
      if (previous) {
        const stored = JSON.parse(await unseal(env, previous.payload));
        if (stored.revision !== expected) return false;
      } else if (expected !== 0) return false;
      const payload = await seal(
        env,
        JSON.stringify({ ...value, revision: expected + 1 }),
      );
      const guard =
        "NOT EXISTS (SELECT 1 FROM savia_request_cache WHERE cache_key=? AND created_at>=?)";
      const args = [tenantPurgeKey(scope), new Date(startedAt).toISOString()];
      const statement = previous
        ? env.DB.prepare(
            "UPDATE savia_request_private SET payload=? WHERE " +
              where +
              " AND payload=? AND " +
              guard,
          ).bind(payload, scope, actor, key, previous.payload, ...args)
        : env.DB.prepare(
            "INSERT INTO savia_request_private(tenant_id,actor_id,record_key,payload) SELECT ?,?,?,? WHERE " +
              guard +
              " ON CONFLICT(tenant_id,actor_id,record_key) DO NOTHING",
          ).bind(scope, actor, key, payload, ...args);
      return Boolean((await statement.run()).meta.changes);
    },
    async write(value: unknown) {
      const result = await env.DB.prepare(
        `INSERT INTO savia_request_private(tenant_id,actor_id,record_key,payload)
SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM savia_request_cache WHERE cache_key=? AND created_at>=?)
ON CONFLICT(tenant_id,actor_id,record_key) DO UPDATE SET payload=excluded.payload`,
      )
        .bind(
          scope,
          actor,
          key,
          await seal(env, JSON.stringify(value)),
          tenantPurgeKey(scope),
          new Date(startedAt).toISOString(),
        )
        .run();
      if (!result.meta.changes) throw new TenantPurgedError();
    },
    async remove() {
      return (
        await env.DB.prepare("DELETE FROM savia_request_private WHERE " + where)
          .bind(scope, actor, key)
          .run()
      ).meta.changes;
    },
  };
}
