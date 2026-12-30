import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import {
  bundleStatus,
  catalogFingerprint,
  getFlow,
  listScopedFlows,
  resetSeedCache,
  seedOnce,
} from "./store";
import type { Env } from "./env";

vi.mock("./provider-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider-profile")>()),
  isBundleFlow: () => true,
}));

vi.mock("./catalog.json", async () => ({
  default: (await import("./bundle-test-fixture")).sampleBundleFlows,
}));

vi.mock("./seed.json", async () => ({
  default: {
    ...(await import("./bundle-test-fixture")).sampleBundleFlows[0],
    name: "Legacy standalone seed",
  },
}));

let platform: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;

async function applyMigrations() {
  for (const migration of readdirSync("migrations")
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    const statements = readFileSync("migrations/" + migration, "utf8")
      .split(";")
      .map((statement) =>
        statement.replace(/^.*--> statement-breakpoint.*$/gm, ""),
      )
      .filter((statement) => statement.trim());
    for (const statement of statements)
      await platform.env.DB.prepare(statement).run();
  }
}

function flowDefinition(id: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    id,
    name: id,
    description: "",
    steps: [
      {
        id: "s1",
        name: "paso",
        url: "https://provider.test/q",
        method: "GET",
        headers: {},
        body: "",
        pre: "",
        post: "",
      },
    ],
    input: {},
    variables: [],
    folderPath: "Base",
    ...extra,
  });
}

function countingEnv() {
  let prepares = 0;
  let writes = 0;
  const batches: number[] = [];
  const db = new Proxy(platform.env.DB, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (...args: [string]) => {
          prepares += 1;
          if (!/^(?:SELECT|WITH) /i.test(args[0])) writes += 1;
          return (
            Reflect.get(target, prop, receiver) as (...a: [string]) => unknown
          )(...args);
        };
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) => {
          batches.push(statements.length);
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    env: { ...platform.env, DB: db } as Env,
    count: () => prepares,
    writes: () => writes,
    batches,
  };
}

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  await applyMigrations();
  (platform.env as unknown as Record<string, unknown>).ENCRYPTION_KEY =
    Buffer.alloc(32, 7).toString("base64");
});

beforeEach(async () => {
  resetSeedCache();
  await platform.env.DB.exec(
    "DELETE FROM flow_variables; DELETE FROM flows; DELETE FROM tenant_flows; DELETE FROM tenant_flow_variables; DELETE FROM tenant_flow_versions; DELETE FROM flow_versions; DELETE FROM flow_runs; DELETE FROM tenant_flow_runs; DELETE FROM folders; DELETE FROM tenant_folders;",
  );
});

afterAll(async () => {
  await platform?.dispose();
});

describe("listScopedFlows batched", () => {
  it("resolves overlay precedence, deletions and stable order with few queries", async () => {
    const ids = ["flow-a", "flow-b", "flow-c", "flow-d", "flow-e", "flow-f"];
    for (const id of ids) {
      await platform.env.DB.prepare(
        "INSERT INTO flows(id,definition) VALUES(?,?)",
      )
        .bind(id, flowDefinition(id))
        .run();
    }
    // Overlay del tenant: personaliza flow-b y elimina flow-c.
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
    )
      .bind(
        "tenant:101",
        "flow-b",
        flowDefinition("flow-b", { name: "flow-b custom" }),
        new Date().toISOString(),
      )
      .run();
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
    )
      .bind(
        "tenant:101",
        "flow-c",
        flowDefinition("flow-c", { deleted: true }),
        new Date().toISOString(),
      )
      .run();
    // Flow solo del tenant.
    await platform.env.DB.prepare(
      "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
    )
      .bind(
        "tenant:101",
        "flow-tenant-only",
        flowDefinition("flow-tenant-only"),
        new Date().toISOString(),
      )
      .run();

    const { env, count } = countingEnv();
    const flows = await listScopedFlows(env, "tenant:101");
    const queries = count();

    // flow-c eliminado, orden estable, precedencia del overlay.
    expect(flows.map((flow) => flow.id)).toEqual([
      "flow-a",
      "flow-b",
      "flow-d",
      "flow-e",
      "flow-f",
      "flow-tenant-only",
    ]);
    expect(flows.find((flow) => flow.id === "flow-b")?.customized).toBe(true);
    expect(flows.find((flow) => flow.id === "flow-b")?.name).toBe(
      "flow-b custom",
    );
    expect(flows.find((flow) => flow.id === "flow-a")?.customized).toBe(false);
    // No expone variables ni secretos adicionales: misma forma que getFlow.
    for (const flow of flows) {
      const single = await getFlow(platform.env, flow.id, "tenant:101");
      expect(flow).toEqual(single);
    }
    // El listado no crece linealmente con cada flow: 2 consultas conjuntas
    // en lugar de 2 por flow (+ listado de IDs).
    expect(queries).toBeLessThanOrEqual(3);

    // Plataforma: una sola consulta conjunta.
    const platformCounted = countingEnv();
    const platformFlows = await listScopedFlows(platformCounted.env, "");
    expect(platformFlows.map((flow) => flow.id)).toEqual(ids);
    expect(platformCounted.count()).toBeLessThanOrEqual(2);
  });
});

describe("bundle status", () => {
  it("joins only the requested tenant's overrides and install history in bounded reads", async () => {
    await seedOnce(platform.env);
    const tenant = "tenant:101";
    const lookup = "sample-provider-lookup";
    const request = "sample-provider-request";
    for (const [id, extra] of [
      [lookup, { name: "Edited in the first tenant" }],
      [request, { deleted: true }],
    ] as const) {
      await platform.env.DB.prepare(
        "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
      )
        .bind(tenant, id, flowDefinition(id, extra), new Date().toISOString())
        .run();
    }
    for (const scope of [tenant, "tenant:202", ""]) {
      const measured = countingEnv();
      const status = await bundleStatus(measured.env, scope);
      expect(status.flows).toEqual([
        { flowId: lookup, state: scope === tenant ? "customized" : "current" },
        { flowId: request, state: scope === tenant ? "hidden" : "current" },
      ]);
      expect(measured.count()).toBeLessThanOrEqual(2);
      expect(measured.writes()).toBe(0);
    }
  });
});

describe("seedOnce", () => {
  it("checks an already installed catalog on a cold worker without issuing any writes", async () => {
    await seedOnce(platform.env);
    resetSeedCache();
    const cold = countingEnv();
    await seedOnce(cold.env);
    expect(cold.writes()).toBe(0);
    expect(cold.count()).toBe(1);
    expect(cold.batches).toEqual([]);
  });

  it("batches initial seeding and preserves edited definitions, removed defaults and tenant tombstones", async () => {
    const fresh = countingEnv();
    await seedOnce(fresh.env);
    expect((await getFlow(platform.env, "sample-provider-lookup"))?.name).toBe(
      "sample-provider-lookup",
    );
    expect(fresh.batches.reduce((total, size) => total + size, 0)).toBe(
      fresh.writes(),
    );
    expect(fresh.batches.length).toBe(2);
    const edited = "sample-provider-lookup";
    const missing = "sample-provider-request";
    const db = platform.env.DB;
    const custom = flowDefinition(edited, { name: "Edited catalog entry" });
    await db.batch([
      db
        .prepare("UPDATE flows SET definition=? WHERE id=?")
        .bind(custom, edited),
      db
        .prepare("DELETE FROM flow_variables WHERE flow_id IN (?,?)")
        .bind(edited, missing),
      db.prepare("DELETE FROM flows WHERE id=?").bind(missing),
      db
        .prepare(
          "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
        )
        .bind(
          "tenant:101",
          missing,
          JSON.stringify({ deleted: true }),
          new Date().toISOString(),
        ),
    ]);
    resetSeedCache();
    const partial = countingEnv();
    await seedOnce(partial.env);
    expect(partial.batches).toEqual([1, 1]);
    expect((await getFlow(platform.env, edited))?.name).toBe(
      "Edited catalog entry",
    );
    expect(await getFlow(platform.env, missing, "tenant:101")).toBeNull();
    expect((await getFlow(platform.env, missing, "tenant:102"))?.id).toBe(
      missing,
    );
    const variables = await db
      .prepare("SELECT flow_id, key FROM flow_variables WHERE flow_id IN (?,?)")
      .bind(edited, missing)
      .all();
    expect(variables.results).toEqual([{ flow_id: missing, key: "endpoint" }]);
  });

  it("seeds the catalog once and incorporates new definitions", async () => {
    const first = countingEnv();
    await seedOnce(first.env);
    const firstQueries = first.count();
    expect(firstQueries).toBeGreaterThan(1);
    const listed = await listScopedFlows(platform.env, "");
    expect(listed.length).toBeGreaterThan(1);
    expect(catalogFingerprint()).toContain("dane-city-lookup");

    // Segunda petición: evita el trabajo repetido (una sola lectura ligera).
    const second = countingEnv();
    await seedOnce(second.env);
    expect(second.count()).toBeLessThanOrEqual(2);
    expect(await listScopedFlows(platform.env, "")).toEqual(listed);

    // Un despliegue con una definición nueva la incorpora sin borrar nada.
    const missing = listed[0]!.id;
    await platform.env.DB.prepare("DELETE FROM flows WHERE id=?")
      .bind(missing)
      .run();
    expect(await getFlow(platform.env, missing, "")).toBeNull();
    resetSeedCache();
    await seedOnce(platform.env);
    expect(await getFlow(platform.env, missing, "")).not.toBeNull();
  }, 15000);
});
