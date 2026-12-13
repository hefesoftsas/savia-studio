import { disabledSolutionObjects } from "../src/solution-state";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { makeConfig } from "@savia/studio-shared/metadata";
import type { AccessGrant } from "@savia/studio-shared/access-control";
import { createStudioApp } from "../src/index";
import type { Env } from "../src/context";
import { migrationStatements } from "./migration-statements";

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env["Bindings"]>>>;
const tenant = "tenant:101";
const collections = Array.from({ length: 102 }, (_, i) => "items_" + i);
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  const db = platform.env.DB;
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    for (const sql of migrationStatements(
      readFileSync("migrations/" + file, "utf8"),
    ))
      await db.prepare(sql).run();
  await db.exec(
    "CREATE TABLE access_revisions(scope TEXT PRIMARY KEY,revision INTEGER); INSERT INTO access_revisions VALUES ('tenant:101',1)",
  );
  const config = JSON.stringify(
    makeConfig({ region: { type: "Textbox", label: "Region" } }),
  );
  await db.batch(
    [...collections, "limited", "hidden", "unreadable"].map((name) =>
      db
        .prepare(
          "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES(?,?,?,?)",
        )
        .bind(tenant, name, name, config),
    ),
  );
  await db
    .prepare(
      `INSERT INTO studio_records(tenant_id, id, object_name, data, deleted_at) VALUES
    (?, 'north', 'limited', '{"region":"north"}', NULL),
    (?, 'south', 'limited', '{"region":"south"}', NULL),
    (?, 'trash', 'limited', '{"region":"north"}', '2025-01-01'),
    (?, 'one', 'items_0', '{}', NULL),
    (?, 'gone', 'items_0', '{}', '2025-01-01'),
    (?, 'last', 'items_101', '{}', NULL)`,
    )
    .bind(...Array(6).fill(tenant))
    .run();
  await db
    .prepare(
      "INSERT INTO studio_record_counts(tenant_id,object_name,active_count) VALUES ('tenant:102','items_0',700)",
    )
    .run();
}, 30000);
afterAll(async () => platform?.dispose());

it("groups only permitted whole-collection counts and keeps row-filtered totals private", async () => {
  const grants: AccessGrant[] = [];
  for (const name of [...collections, "limited", "hidden", "unreadable"]) {
    for (const kind of ["page", "collection"] as const) {
      if (
        (kind === "page" && name === "hidden") ||
        (kind === "collection" && name === "unreadable")
      )
        continue;
      grants.push({
        id: kind + name,
        roleId: "reader",
        action: "read",
        resource: `${kind}:${name}`,
        predicate:
          kind === "collection" && name === "limited"
            ? { field: "region", op: "eq", value: { literal: "north" } }
            : { all: true },
        fields: ["region"],
      });
    }
  }
  const principalId = "operator";
  const app = createStudioApp(tenant, {
    principalId,
    accessPolicy: { principalId, scope: tenant, revision: 1, grants },
  });
  const counts: string[][] = [];
  const DB = new Proxy(platform.env.DB, {
    get(target, key) {
      if (key === "prepare")
        return (sql: string) => {
          if (/SELECT (?:object_name, )?active_count\b/i.test(sql)) {
            const statement = target.prepare(sql);
            return {
              bind: (...bindings: string[]) => {
                counts.push(bindings);
                return statement.bind(...bindings);
              },
            };
          }
          return target.prepare(sql);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const res = await app.request("/api/objects", {}, { ...platform.env, DB });
  expect(res.status).toBe(200);
  const { data } = (await res.json()) as {
    data: { name: string; count: number }[];
  };
  expect(data.map((r) => r.name)).toEqual([...collections, "limited"].sort());
  for (const row of data)
    expect(row.count).toBe(
      ["limited", "items_0", "items_101"].includes(row.name) ? 1 : 0,
    );
  expect(counts.map((group) => group.length)).toEqual([100, 4]);
  expect(counts.every(([owner]) => owner === tenant)).toBe(true);
  expect(counts.flatMap((group) => group.slice(1)).sort()).toEqual(
    [...collections].sort(),
  );
});

it("bounds filtered catalog trips and recomputes only changed collections", async () => {
  const names = [...collections.slice(1, 18), "limited"];
  const grants: AccessGrant[] = names.flatMap((name) =>
    (["page", "collection"] as const).map((kind): AccessGrant => ({
      id: kind + name,
      roleId: "reader",
      action: "read",
      resource: `${kind}:${name}`,
      predicate:
        kind === "collection"
          ? { field: "region", op: "eq", value: { literal: "north" } }
          : { all: true },
      fields: ["region"],
    })),
  );
  // Each guarded batch includes the policy revision check and its cleanup.
  let snapshots = 0;
  const batches: number[] = [];
  const DB = new Proxy(platform.env.DB, {
    get(target, key) {
      if (key === "prepare")
        return (sql: string) => {
          if (/LEFT JOIN studio_record_read_cache/i.test(sql)) snapshots++;
          return target.prepare(sql);
        };
      if (key === "batch")
        return (statements: D1PreparedStatement[]) => {
          batches.push(statements.length);
          return target.batch(statements);
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  async function catalog(principalId = "regional") {
    batches.length = 0;
    snapshots = 0;
    const app = createStudioApp(tenant, {
      principalId,
      accessPolicy: { principalId, scope: tenant, revision: 1, grants },
    });
    const res = await app.request("/api/objects", {}, { ...platform.env, DB });
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as {
      data: { name: string; count: number }[];
    };
    expect(snapshots).toBe(2);
    expect(data.map((r) => r.name)).toEqual([...names].sort());
    return data.filter((r) => r.count !== 0).map((r) => [r.name, r.count]);
  }
  expect(await catalog()).toEqual([["limited", 1]]);
  expect(batches).toEqual([18, 50, 4, 8]);
  expect(await catalog()).toEqual([["limited", 1]]);
  expect(batches).toEqual([]);
  await DB.prepare(
    `INSERT INTO studio_objects(tenant_id,name,label,config)
     SELECT 'tenant:102',name,label,config FROM studio_objects WHERE tenant_id=? AND name='items_2'`,
  )
    .bind(tenant)
    .run();
  await DB.prepare(
    `INSERT INTO studio_records(tenant_id,id,object_name,data)
     VALUES ('tenant:102', 'other', 'items_2', '{"region":"north"}')`,
  ).run();
  await DB.prepare(
    `WITH RECURSIVE rows(n) AS (
       VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n<100000
     )
     INSERT INTO studio_records(tenant_id,id,object_name,data)
     SELECT ?, 'bench-'||n, 'items_17',
       json_object('region', CASE WHEN n%2=0 THEN 'north' ELSE 'south' END)
     FROM rows`,
  )
    .bind(tenant)
    .run();
  expect(await catalog()).toEqual([
    ["items_17", 50000],
    ["limited", 1],
  ]);
  expect(batches).toEqual([3, 5]);
  expect(await catalog()).toEqual([
    ["items_17", 50000],
    ["limited", 1],
  ]);
  expect(batches).toEqual([]);
  expect(await catalog("second")).toEqual([
    ["items_17", 50000],
    ["limited", 1],
  ]);
  expect(batches).toEqual([18, 50, 4, 8]);
}, 60000);

it("reads installed store versions only, with numeric fallback for missing versions", async () => {
  const owner = "tenant:store";
  const db = platform.env.DB;
  const install = db.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest) VALUES(?,?,?,?,'{}')",
  );
  const artifact = db.prepare(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,store_json,manifest,entry_js,sha256,size_bytes) VALUES(?,?,?,?,'{}','x','x',1)",
  );
  const config = (...names: string[]) =>
    JSON.stringify({
      collections: names.map((name) => ({ object: { name } })),
      padding: "x".repeat(4096),
    });
  await db.batch([
    install.bind(owner, "pinned", "1.0.0", 0),
    install.bind(owner, "empty", "1.0.0", 0),
    install.bind(owner, "missing", "3.0.0", 0),
    install.bind(owner, "active", "1.0.0", 1),
    artifact.bind(owner, "pinned", "1.0.0", config("disabled", "shared")),
    artifact.bind(owner, "active", "1.0.0", config("shared")),
    artifact.bind(owner, "empty", "1.0.0", null),
    artifact.bind(owner, "empty", "2.0.0", config("old")),
    artifact.bind(owner, "missing", "2.0.0", config("older")),
    artifact.bind(owner, "missing", "10.0.0", config("fallback")),
    artifact.bind("tenant:other", "missing", "3.0.0", config("private")),
    artifact.bind(owner, "uninstalled", "1.0.0", config("unused")),
    ...Array.from({ length: 80 }, (_, i) =>
      artifact.bind(owner, "pinned", `2.0.${i}`, config("unused")),
    ),
  ]);
  const reads: number[] = [];
  let rowsRead = 0;
  const tracked = {
    prepare(sql: string) {
      return {
        bind(...args: string[]) {
          return {
            async all() {
              const result = await db
                .prepare(sql)
                .bind(...args)
                .all();
              if (
                /plugin_store_artifacts|studio_extension_installations/.test(
                  sql,
                )
              ) {
                reads.push(result.results.length);
                rowsRead += result.meta.rows_read;
              }
              return result;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  expect(await disabledSolutionObjects(tracked, owner)).toEqual(
    new Set(["disabled", "fallback"]),
  );
  expect(reads).toEqual([5]);
  // Even one scan of the 80 historical versions would exceed this budget.
  expect(rowsRead).toBeLessThan(40);
});
