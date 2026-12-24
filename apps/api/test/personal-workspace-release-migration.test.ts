import { canonicalJson } from "@savia/studio-shared/canonical-json";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

async function apply(sql: string) {
  for (const statement of sql.split("--> statement-breakpoint")) {
    const normalized = statement.replace(/^--.*$/gm, "").trim();
    if (normalized) await env.DB.exec(normalized.replace(/\s+/g, " "));
  }
}

async function run(sql: string, ...values: (string | number)[]) {
  return env.DB.prepare(sql)
    .bind(...values)
    .run();
}

beforeAll(async () => {
  const release = migrations.find(([name]) =>
    name.endsWith("/0133_personal_workspace_mobile_releases.sql"),
  );
  if (!release) throw new Error("Missing personal workspace release migration");
  for (const [name, sql] of migrations) {
    if (name === release[0]) break;
    await apply(sql);
  }

  for (const id of [9801, 9802, 9803, 9804, 9805]) {
    await run(
      "INSERT INTO tenants(id,id_slug,name,is_active,kind,created_at,updated_at) VALUES (?,?,?,1,'commercial','2026-12-01','2026-12-01')",
      id,
      `release-test-${id}`,
      `Release test ${id}`,
    );
  }
  // Installing from the catalog serializes object keys in canonical order.
  const booking = await env.DB.prepare(
    "SELECT manifest FROM plugin_store_artifacts WHERE tenant_id='tenant:9801' AND id='custom.personal-bookings'",
  ).first<{ manifest: string }>();
  const installedManifest = canonicalJson(JSON.parse(booking!.manifest));
  expect(installedManifest).not.toBe(booking!.manifest);
  await run(
    "UPDATE studio_extension_installations SET enabled=1,manifest=? WHERE tenant_id='tenant:9801' AND id='custom.personal-bookings'",
    installedManifest,
  );
  await run(
    "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9801' AND id='custom.personal-my-day'",
  );
  await run(
    "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9801' AND id='custom.personal-my-day'",
  );
  await run(
    "UPDATE plugin_store_artifacts SET sha256=? WHERE tenant_id='tenant:9801' AND id='custom.personal-pages'",
    "a".repeat(64),
  );
  await run(
    "UPDATE studio_extension_installations SET manifest=json_set(manifest,'$.label','Custom') WHERE tenant_id='tenant:9801' AND id='custom.personal-office-suite'",
  );

  // An exact historical v1 release is also safe to upgrade.
  const legacySql = migrations
    .find(([name]) => name.endsWith("/0123_personal_screen_plugins.sql"))![1]
    .split("--> statement-breakpoint")[0];
  await apply(
    legacySql.replace(
      "CREATE VIEW personal_screen_defaults",
      "CREATE VIEW fixture_personal_v1",
    ),
  );
  await run(`
    INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
    SELECT 'tenant:9802',id,version,manifest,store_json,entry_js,sha256,size_bytes
    FROM fixture_personal_v1 WHERE id='custom.personal-pages'
  `);
  await run(`
    UPDATE studio_extension_installations
    SET version='1.0.0',manifest=(SELECT manifest FROM fixture_personal_v1 WHERE id='custom.personal-pages'),enabled=1
    WHERE tenant_id='tenant:9802' AND id='custom.personal-pages'
  `);
  await run("DROP VIEW fixture_personal_v1");

  // Authored sources and a conflicting target version must remain untouched.
  await run(
    "INSERT INTO plugin_store_sources(tenant_id,id,version,files) VALUES ('tenant:9803','custom.personal-pages','2.0.0','{}')",
  );
  await run(
    `
    INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
    SELECT tenant_id,id,'2.1.0',json_set(manifest,'$.version','2.1.0'),store_json,entry_js,?,size_bytes
    FROM plugin_store_artifacts WHERE tenant_id='tenant:9804' AND id='custom.personal-pages' AND version='2.0.0'
  `,
    "b".repeat(64),
  );
  await run(
    "UPDATE tenants SET is_active=0,purge_token='test-purge' WHERE id=9805",
  );
  await apply(release[1]);
});

it("upgrades only official installed releases and preserves user choices and custom data", async () => {
  const installation = (tenant: number, screen: string) =>
    env.DB.prepare(
      "SELECT version,enabled,manifest FROM studio_extension_installations WHERE tenant_id=? AND id=?",
    )
      .bind(`tenant:${tenant}`, `custom.personal-${screen}`)
      .first<{ version: string; enabled: number; manifest: string }>();
  expect(await installation(9801, "bookings")).toMatchObject({
    version: "2.1.0",
    enabled: 1,
  });
  expect(await installation(9801, "companion-recordings")).toMatchObject({
    version: "2.1.0",
    enabled: 0,
  });
  expect(await installation(9801, "my-day")).toBeNull();
  expect(await installation(9801, "pages")).toMatchObject({ version: "2.0.0" });
  expect(await installation(9801, "office-suite")).toMatchObject({
    version: "2.0.0",
  });
  expect(await installation(9802, "pages")).toMatchObject({
    version: "2.1.0",
    enabled: 1,
  });
  expect(await installation(9803, "pages")).toMatchObject({ version: "2.0.0" });
  expect(await installation(9804, "pages")).toMatchObject({ version: "2.0.0" });
  expect(await installation(9805, "pages")).toMatchObject({ version: "2.0.0" });

  const authored = await env.DB.prepare(
    "SELECT files FROM plugin_store_sources WHERE tenant_id='tenant:9803' AND id='custom.personal-pages' AND version='2.0.0'",
  ).first();
  expect(authored).toEqual({ files: "{}" });
  const deleted = await env.DB.prepare(
    "SELECT version FROM plugin_store_artifacts WHERE tenant_id='tenant:9801' AND id='custom.personal-my-day'",
  ).all();
  expect(deleted.results).toEqual([]);
});

it("provisions the current releases disabled for new commercial workspaces", async () => {
  await run(
    "INSERT INTO tenants(id,id_slug,name,is_active,kind,created_at,updated_at) VALUES (9806,'release-test-9806','Release test',1,'commercial','2026-12-01','2026-12-01')",
  );
  const rows = await env.DB.prepare(
    "SELECT version,enabled FROM studio_extension_installations WHERE tenant_id='tenant:9806' AND id LIKE 'custom.personal-%'",
  ).all<{ version: string; enabled: number }>();
  expect(rows.results).toHaveLength(5);
  expect(
    rows.results.every((row) => row.version === "2.1.0" && row.enabled === 0),
  ).toBe(true);
});
