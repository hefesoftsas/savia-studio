import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import { makeConfig } from "@savia/studio-shared/metadata";
import { createStudioApp } from "../src/index";
import { migrationStatements } from "./migration-statements";

const tenant = "tenant:901";
const principalId = "reader";
const name = "delivery_items";
const accessPolicy: AccessPolicy = {
  principalId,
  scope: tenant,
  revision: 1,
  grants: [
    {
      id: "page",
      roleId: "reader",
      resource: `page:${name}`,
      action: "read",
      predicate: { all: true },
      fields: [],
    },
    {
      id: "collection",
      roleId: "reader",
      resource: `collection:${name}`,
      action: "read",
      predicate: { field: "visible", op: "eq", value: { literal: true } },
      fields: ["name"],
    },
  ],
};
const app = createStudioApp(tenant, { principalId, accessPolicy });
let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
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
  await db
    .prepare(
      "CREATE TABLE access_revisions(scope TEXT PRIMARY KEY, revision INTEGER NOT NULL)",
    )
    .run();
  await db
    .prepare("INSERT INTO access_revisions VALUES (?,1)")
    .bind(tenant)
    .run();
  const admin = createStudioApp(tenant, { principalId: "admin" });
  const response = await admin.request(
    "http://localhost/api/objects",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        label: "Delivery items",
        config: makeConfig({
          name: { type: "Textbox", label: "Name" },
          visible: { type: "Toggle", label: "Visible" },
          secret: { type: "Textbox", label: "Secret" },
        }),
      }),
    },
    platform.env,
  );
  expect(response.status).toBe(201);
});
afterAll(async () => platform?.dispose());

async function insertRows(
  start: number,
  count: number,
  visible: (i: number) => boolean,
) {
  const db = platform.env.DB;
  for (let n = start; n < start + count; n += 50) {
    await db.batch(
      Array.from({ length: Math.min(50, start + count - n) }, (_, k) =>
        db
          .prepare(
            "INSERT INTO studio_records(id,tenant_id,object_name,data) VALUES (?,?,?,?)",
          )
          .bind(
            "item-" + (n + k),
            tenant,
            name,
            JSON.stringify({
              name: "Item " + (n + k),
              visible: visible(n + k),
              secret: "private",
            }),
          ),
      ),
    );
  }
}

async function pull(
  query = "",
  revokeBeforeBatch = false,
  failAfterWrite = false,
) {
  const db = platform.env.DB;
  const counts = { lookups: 0, inserts: 0, batches: 0, statements: 0 };
  let revoke = revokeBeforeBatch;
  const measured = {
    prepare(sql: string) {
      if (/FROM studio_access_deliveries/i.test(sql)) counts.lookups++;
      if (/INTO studio_access_deliveries/i.test(sql)) counts.inserts++;
      return db.prepare(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      counts.batches++;
      counts.statements += statements.length;
      if (revoke) {
        revoke = false;
        await db
          .prepare("UPDATE access_revisions SET revision=2 WHERE scope=?")
          .bind(tenant)
          .run();
      }
      return db.batch(
        failAfterWrite
          ? [
              ...statements,
              db.prepare(
                "INSERT INTO studio_write_guards(id,valid) VALUES ('injected-failure',0)",
              ),
            ]
          : statements,
      );
    },
  } as D1Database;
  const response = await app.request(
    "http://localhost/api/local-sync/pull/" + name + query,
    {},
    { ...platform.env, DB: measured },
  );
  return { response, counts };
}

async function endCursor() {
  let cursor = "";
  let hasMore = true;
  while (hasMore) {
    const { response } = await pull(
      "?limit=1000" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
    expect(response.status).toBe(200);
    const page = (await response.json()) as {
      cursor: string;
      hasMore: boolean;
    };
    cursor = page.cursor;
    hasMore = page.hasMore;
  }
  return cursor;
}

it.each(["page", "collection"])(
  "keeps metadata and data permissions separate without the %s grant",
  async (missing) => {
    const client = createStudioApp(tenant, {
      principalId,
      accessPolicy: {
        ...accessPolicy,
        grants: accessPolicy.grants.filter((g) => g.id !== missing),
      },
    });
    const request = (path: string) =>
      client.request(
        "http://localhost/api/local-sync/" + path,
        {},
        platform.env,
      );
    const manifest = await request("manifest");
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toMatchObject({ collections: [] });
    expect((await request("pull/" + name)).status).toBe(
      missing === "collection" ? 403 : 200,
    );
  },
);

it("checks the policy revision before the first pull and after a change to an unscoped policy", async () => {
  const request = (client: typeof app, revision: string, path = "pull") =>
    client.request(
      "http://localhost/api/local-sync/" + path + "/" + name,
      {
        method: path === "push" ? "POST" : "GET",
        headers: { "X-Savia-Policy-Revision": revision },
      },
      platform.env,
    );
  const unscoped = createStudioApp(tenant, { principalId });
  expect((await request(app, "1")).status).toBe(200);
  expect((await request(app, "0")).status).toBe(409);
  expect((await request(unscoped, "1")).status).toBe(409);
  expect((await request(unscoped, "1", "push")).status).toBe(403);
});

it("tracks a full page in one guarded batch with bounded statements, including replay", async () => {
  await insertRows(0, 1000, () => true);
  for (const limit of [250, 250, 1000]) {
    const { response, counts } = await pull("?limit=" + limit);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      documents: Record<string, unknown>[];
      hasMore: boolean;
    };
    expect(body.documents).toHaveLength(limit);
    expect(body.hasMore).toBe(limit < 1000);
    expect(
      body.documents.every(
        (r) => r.name && !("secret" in r) && !("visible" in r),
      ),
    ).toBe(true);
    expect(counts.batches).toBe(1);
    expect(counts.lookups).toBeLessThanOrEqual(1);
    expect(counts.inserts).toBe(1);
    expect(counts.statements).toBeLessThanOrEqual(4);
  }
  const tracked = await platform.env.DB.prepare(
    "SELECT count(*) AS n FROM studio_access_deliveries WHERE principal_id=? AND scope=? AND revision=1 AND object_name=?",
  )
    .bind(principalId, tenant, name)
    .first<{ n: number }>();
  expect(tracked?.n).toBe(1000);
});

it("removes only previously offered records and preserves page order on replay", async () => {
  const start = await endCursor();
  await insertRows(2000, 2, () => true);
  const { response: initial } = await pull(
    "?cursor=" + encodeURIComponent(start),
  );
  expect(initial.status).toBe(200);
  const first = (await initial.json()) as {
    cursor: string;
    documents: unknown[];
  };
  expect(first.documents).toHaveLength(2);
  const db = platform.env.DB;
  await db
    .prepare(
      "UPDATE studio_records SET data=json_set(data,'$.visible',json('false')),version=version+1 WHERE tenant_id=? AND id='item-2000'",
    )
    .bind(tenant)
    .run();
  await db
    .prepare("DELETE FROM studio_records WHERE tenant_id=? AND id='item-2001'")
    .bind(tenant)
    .run();
  await insertRows(2002, 2, () => false);
  await insertRows(2004, 1, () => true);
  // Another principal's delivery must not reveal a hidden ID to this reader.
  await db
    .prepare("INSERT INTO studio_access_deliveries VALUES (?,?,?,?,?)")
    .bind("other-reader", tenant, 1, name, "item-2002")
    .run();
  const query = "?cursor=" + encodeURIComponent(first.cursor);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { response, counts } = await pull(query);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      documents: Record<string, unknown>[];
      removedIds: string[];
    };
    expect(body.removedIds).toEqual(["item-2000", "item-2001"]);
    expect(body.documents.map((r) => r.id)).toEqual([
      ...body.removedIds,
      "item-2004",
    ]);
    expect(
      body.documents
        .slice(0, 2)
        .every((r) => !("name" in r) && !("secret" in r) && r.deleted_at),
    ).toBe(true);
    expect(body.documents[2]).toMatchObject({ name: "Item 2004" });
    expect(body.documents[2]).not.toHaveProperty("secret");
    expect(counts.batches).toBe(1);
    expect(counts.lookups).toBeLessThanOrEqual(1);
  }
});

it("advances past a hidden page without publishing IDs or writing deliveries", async () => {
  const start = await endCursor();
  await insertRows(2500, 3, () => false);
  const { response, counts } = await pull(
    "?cursor=" + encodeURIComponent(start),
  );
  expect(response.status).toBe(200);
  const page = (await response.json()) as { cursor: string };
  expect(page).toMatchObject({ documents: [], removedIds: [], hasMore: false });
  expect(page.cursor).not.toBe(start);
  expect(counts).toMatchObject({ batches: 1, lookups: 1, inserts: 0 });
  const empty = await pull("?cursor=" + encodeURIComponent(page.cursor));
  expect(empty.response.status).toBe(200);
  expect(empty.counts.batches).toBe(0);
});

it.each([true, false])(
  "rejects a page if the policy is revoked before tracking commits (visible=%s)",
  async (visible) => {
    const db = platform.env.DB;
    const cursor = await endCursor();
    await insertRows(visible ? 3000 : 3001, 1, () => visible);
    const before = await db
      .prepare("SELECT count(*) AS n FROM studio_access_deliveries")
      .first<{ n: number }>();
    const { response } = await pull(
      "?cursor=" + encodeURIComponent(cursor),
      true,
    );
    try {
      expect(response.status).toBe(409);
      expect(await response.json()).not.toHaveProperty("documents");
      const after = await db
        .prepare("SELECT count(*) AS n FROM studio_access_deliveries")
        .first<{ n: number }>();
      expect(after?.n).toBe(before?.n);
    } finally {
      await db
        .prepare("UPDATE access_revisions SET revision=1 WHERE scope=?")
        .bind(tenant)
        .run();
    }
  },
);

it("rolls back all delivery tracking if the transaction fails", async () => {
  const cursor = await endCursor();
  await insertRows(4000, 2, () => true);
  const query = "?cursor=" + encodeURIComponent(cursor);
  const { response: failed } = await pull(query, false, true);
  expect(failed.status).not.toBe(200);
  const db = platform.env.DB;
  const tracked = await db
    .prepare(
      "SELECT count(*) AS n FROM studio_access_deliveries WHERE principal_id=? AND scope=? AND revision=1 AND object_name=? AND record_id IN ('item-4000','item-4001')",
    )
    .bind(principalId, tenant, name)
    .first<{ n: number }>();
  expect(tracked?.n).toBe(0);
  const { response: retried } = await pull(query);
  expect(retried.status).toBe(200);
  expect(
    ((await retried.json()) as { documents: unknown[] }).documents,
  ).toHaveLength(2);
});
