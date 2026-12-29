import { env } from "cloudflare:workers";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

export async function applyPushMigrations() {
  for (const [, migration] of migrations) {
    const statements = migration
      .split("--> statement-breakpoint")
      .map((sql) => sql.replace(/^--.*$/gm, "").trim())
      .filter(Boolean);
    if (statements.length)
      await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
  }
}
