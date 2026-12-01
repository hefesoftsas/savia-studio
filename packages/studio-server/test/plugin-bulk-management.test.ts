import { readFileSync, readdirSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { createStudioApp } from "../src/index";
import type { PluginStoreOptions } from "../src/plugin-store";
import { migrationStatements } from "./migration-statements";

let platform: Awaited<
  ReturnType<typeof getPlatformProxy<{ DB: D1Database; POC_LOCAL: string }>>
>;

function crc32(bytes: Uint8Array): number {
  let table = (crc32 as { table?: Int32Array }).table;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    (crc32 as { table?: Int32Array }).table = table;
  }
  let crc = -1;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

function makeZip(
  files: ReadonlyArray<{ name: string; data: Uint8Array; deflate?: boolean }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = file.data;
    const payload = file.deflate ? deflateRawSync(raw) : raw;
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(8, file.deflate ? 8 : 0, true);
    header.setUint32(14, crc32(raw), true);
    header.setUint32(18, payload.length, true);
    header.setUint32(22, raw.length, true);
    header.setUint16(26, name.length, true);
    chunks.push(
      new Uint8Array(header.buffer),
      name,
      payload instanceof Uint8Array ? payload : new Uint8Array(payload),
    );
    const centralHeader = new DataView(new ArrayBuffer(46));
    centralHeader.setUint32(0, 0x02014b50, true);
    centralHeader.setUint16(6, 20, true);
    centralHeader.setUint16(10, file.deflate ? 8 : 0, true);
    centralHeader.setUint32(16, crc32(raw), true);
    centralHeader.setUint32(20, payload.length, true);
    centralHeader.setUint32(24, raw.length, true);
    centralHeader.setUint16(28, name.length, true);
    centralHeader.setUint32(42, offset, true);
    central.push(new Uint8Array(centralHeader.buffer), name);
    offset += 30 + name.length + payload.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let cursor = 0;
  for (const part of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

function collectionRequirement(name: string, label: string) {
  return {
    object: {
      name,
      label,
      description: `${label} collection`,
      config: {
        version: 2,
        fields: {
          name: {
            type: "Textbox",
            label: "Nombre",
            labels: {},
            required: true,
          },
        },
        fieldOrder: ["name"],
      },
    },
    requiredFields: {
      name: { types: ["Textbox"], required: true },
    },
  };
}

function pluginZip(
  manifest: Record<string, unknown>,
  store: Record<string, unknown>,
): Uint8Array {
  return makeZip([
    { name: "savia-extension.json", data: text(JSON.stringify(manifest)) },
    {
      name: "dist/plugin.js",
      data: text(`export function render(el) { el.textContent = "ok"; }`),
    },
    { name: "store.json", data: text(JSON.stringify(store)) },
  ]);
}

function studioApp(tenant: string, pluginStore?: PluginStoreOptions) {
  return createStudioApp(tenant, {
    seedObjects: [],
    ...(pluginStore ?? {}),
  });
}

async function uploadAndInstall(
  tenant: string,
  manifest: Record<string, unknown>,
  store: Record<string, unknown>,
  install = true,
) {
  const form = new FormData();
  form.set(
    "file",
    new File([pluginZip(manifest, store) as BlobPart], `${manifest.id}.zip`, {
      type: "application/zip",
    }),
  );
  const upload = await studioApp(tenant).request(
    "http://localhost/api/plugin-store/upload",
    { method: "POST", body: form },
    platform.env,
  );
  expect(upload.status, await upload.text()).toBe(200);

  if (install) {
    const res = await studioApp(tenant).request(
      `http://localhost/api/extensions/${manifest.id}/install`,
      { method: "POST", headers: { "content-type": "application/json" } },
      platform.env,
    );
    expect(res.status, await res.text()).toBe(200);
  }
}

async function getObjects(tenant: string) {
  const res = await studioApp(tenant).request(
    "http://localhost/api/objects",
    {},
    platform.env,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    data: Array<{ name: string }>;
    pluginNavigation?: unknown;
  };
}

beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc",
    persist: false,
  });
  for (const file of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync(`migrations/${file}`, "utf8"),
    )) {
      await platform.env.DB.prepare(sql).run();
    }
  }
});

afterAll(async () => {
  await platform?.dispose();
});

describe("plugin bulk deactivation and tenant removal", () => {
  it("hides disabled Store plugin collections from GET /api/objects and restores them with records intact when re-enabled", async () => {
    const tenant = "bulk-disable-restore";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.finances",
        version: "1.0.0",
        label: "Finanzas",
        description: "Finanzas",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("finances_invoices", "Facturas"),
          collectionRequirement("finances_payments", "Pagos"),
        ],
        navigation: {
          sections: [
            {
              id: "finances",
              label: "Finanzas",
              screens: ["finances_invoices", "finances_payments"],
            },
          ],
        },
      },
    );

    const createRecord = await studioApp(tenant).request(
      "http://localhost/api/records/finances_invoices",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "FAC-001" }),
      },
      platform.env,
    );
    expect(createRecord.status).toBe(201);

    const disableRes = await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.finances",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    expect(disableRes.status).toBe(200);

    const hidden = await getObjects(tenant);
    expect(hidden.data.map((o) => o.name)).not.toContain("finances_invoices");
    expect(hidden.data.map((o) => o.name)).not.toContain("finances_payments");
    expect(hidden.pluginNavigation).toBeUndefined();

    const enableRes = await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.finances/install",
      { method: "POST", headers: { "content-type": "application/json" } },
      platform.env,
    );
    expect(enableRes.status).toBe(200);

    const restored = await getObjects(tenant);
    expect(restored.data.map((o) => o.name)).toContain("finances_invoices");
    expect(restored.pluginNavigation).toBeDefined();

    const listRecords = await studioApp(tenant).request(
      "http://localhost/api/records/finances_invoices",
      {},
      platform.env,
    );
    expect(listRecords.status).toBe(200);
    const recordsBody = (await listRecords.json()) as {
      data: Array<{ name: string }>;
    };
    expect(recordsBody.data.map((r) => r.name)).toEqual(["FAC-001"]);
  });

  it("keeps collections visible when another enabled plugin owns the same collection", async () => {
    const tenant = "bulk-shared-collection";
    const sharedCollection = collectionRequirement(
      "shared_policies",
      "Pólizas compartidas",
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.alpha",
        version: "1.0.0",
        label: "Alpha",
        description: "Alpha",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          sharedCollection,
          collectionRequirement("alpha_only", "Solo Alpha"),
        ],
      },
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.beta",
        version: "1.0.0",
        label: "Beta",
        description: "Beta",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [sharedCollection],
      },
    );

    const disabled = await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.alpha",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    expect(disabled.status).toBe(200);

    const objectsAfterDisable = await getObjects(tenant);
    expect(objectsAfterDisable.data.map((o) => o.name)).toContain(
      "shared_policies",
    );
    expect(objectsAfterDisable.data.map((o) => o.name)).not.toContain(
      "alpha_only",
    );

    const deleted = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.alpha",
      { method: "DELETE" },
      platform.env,
    );
    expect(deleted.status).toBe(200);

    const objectsAfterDelete = await getObjects(tenant);
    expect(objectsAfterDelete.data.map((o) => o.name)).toContain(
      "shared_policies",
    );
    expect(objectsAfterDelete.data.map((o) => o.name)).not.toContain(
      "alpha_only",
    );
  });

  it("removes owned studio_objects only when the last version is deleted via single DELETE", async () => {
    const tenant = "single-delete-versions";
    const manifestBase = {
      format: "savia.extension",
      formatVersion: 1,
      id: "custom.versioned",
      label: "Versioned",
      description: "Versioned",
      requires: [],
      apiVersion: 1,
    };
    const store = {
      format: "savia.store",
      formatVersion: 1,
      collections: [
        collectionRequirement("versioned_items", "Versioned Items"),
      ],
    };
    await uploadAndInstall(
      tenant,
      { ...manifestBase, version: "1.0.0" },
      store,
      false,
    );
    await uploadAndInstall(
      tenant,
      { ...manifestBase, version: "2.0.0" },
      store,
      true,
    );

    const deleteOld = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.versioned?version=1.0.0",
      { method: "DELETE" },
      platform.env,
    );
    expect(deleteOld.status).toBe(200);
    expect((await getObjects(tenant)).data.map((o) => o.name)).toContain(
      "versioned_items",
    );

    await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.versioned",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    const deleteLast = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.versioned?version=2.0.0",
      { method: "DELETE" },
      platform.env,
    );
    expect(deleteLast.status).toBe(200);

    const row = await platform.env.DB.prepare(
      "SELECT name FROM studio_objects WHERE tenant_id=? AND name=?",
    )
      .bind(tenant, "versioned_items")
      .first();
    expect(row).toBeNull();
  });

  it("bulk disables dependents before dependencies in topological order and hides their collections", async () => {
    const tenant = "bulk-disable-topo";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.opportunities",
        version: "1.0.0",
        label: "Oportunidades",
        description: "Oportunidades",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("custom_opportunities", "Oportunidades"),
        ],
      },
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.activities",
        version: "1.0.0",
        label: "Actividades",
        description: "Actividades",
        requires: ["custom.opportunities"],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("custom_activities", "Actividades"),
        ],
      },
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.staged",
        version: "1.0.0",
        label: "Staged",
        description: "Staged",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("custom_staged", "Staged")],
      },
      false,
    );

    const bulkDisable = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Dependency intentionally listed before dependent to verify topological ordering.
        body: JSON.stringify({
          action: "disable",
          ids: ["custom.opportunities", "custom.activities", "custom.staged"],
        }),
      },
      platform.env,
    );
    const bulkDisableRaw = await bulkDisable.text();
    expect(bulkDisable.status, bulkDisableRaw).toBe(200);
    const body = JSON.parse(bulkDisableRaw) as {
      data: { action: string; disabled: string[]; skipped: string[] };
    };
    expect(body.data.action).toBe("disable");
    expect(body.data.disabled).toEqual([
      "custom.activities",
      "custom.opportunities",
    ]);
    expect(body.data.skipped).toEqual(["custom.staged"]);

    const objects = await getObjects(tenant);
    expect(objects.data.map((o) => o.name)).not.toContain(
      "custom_opportunities",
    );
    expect(objects.data.map((o) => o.name)).not.toContain("custom_activities");
  });

  it("bulk deletes active, inactive, and uploaded plugins and all owned collections without deleting shared R2 registry by default", async () => {
    const tenant = "bulk-delete-all";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.base",
        version: "1.0.0",
        label: "Base",
        description: "Base",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("bulk_base", "Base")],
        navigation: {
          sections: [{ id: "base", label: "Base", screens: ["bulk_base"] }],
        },
      },
      true,
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.dep",
        version: "1.0.0",
        label: "Dependent",
        description: "Dependent",
        requires: ["custom.base"],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("bulk_dep", "Dependent")],
      },
      true,
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.inactive",
        version: "1.0.0",
        label: "Inactive",
        description: "Inactive",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("bulk_inactive", "Inactive")],
      },
      true,
    );
    await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.inactive",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.uploaded",
        version: "1.0.0",
        label: "Uploaded",
        description: "Uploaded",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [],
      },
      false,
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const res = await studioApp(tenant, {
        pluginRegistry: {
          url: "https://registry.example",
          token: "reader-secret",
          publishToken: "writer-secret",
        },
        canManageExtension: () => true,
      }).request(
        "http://localhost/api/plugin-store/bulk",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "delete",
            ids: [
              "custom.base",
              "custom.dep",
              "custom.inactive",
              "custom.uploaded",
            ],
          }),
        },
        platform.env,
      );
      const rawRes = await res.text();
      expect(res.status, rawRes).toBe(200);
      const body = JSON.parse(rawRes) as {
        data: { deleted: string[]; deletedObjects: string[] };
      };
      expect(body.data.deleted.indexOf("custom.dep")).toBeLessThan(
        body.data.deleted.indexOf("custom.base"),
      );
      expect(new Set(body.data.deleted)).toEqual(
        new Set([
          "custom.dep",
          "custom.base",
          "custom.inactive",
          "custom.uploaded",
        ]),
      );
      expect(body.data.deletedObjects.sort()).toEqual([
        "bulk_base",
        "bulk_dep",
        "bulk_inactive",
      ]);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }

    const storeRes = await studioApp(tenant).request(
      "http://localhost/api/plugin-store",
      {},
      platform.env,
    );
    expect(await storeRes.json()).toMatchObject({ data: [] });

    const objects = await getObjects(tenant);
    expect(objects.data).toEqual([]);
    expect(objects.pluginNavigation).toBeUndefined();
  });

  it("blocks bulk action with 409 when an unselected active plugin or solution depends on a selection", async () => {
    const tenant = "bulk-dependency-conflict";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.core-dep",
        version: "1.0.0",
        label: "Core Dep",
        description: "Core Dep",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("core_dep_col", "Core Dep")],
      },
    );
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.consumer",
        version: "1.0.0",
        label: "Consumer",
        description: "Consumer",
        requires: ["custom.core-dep"],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [],
      },
    );

    const conflictExt = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["custom.core-dep"],
        }),
      },
      platform.env,
    );
    expect(conflictExt.status).toBe(409);

    const solPkg = {
      format: "savia.solution" as const,
      formatVersion: 1 as const,
      id: "test.consumer-solution",
      version: "1.0.0",
      label: "Consumer Solution",
      description: "Solution requiring custom.core-dep",
      requires: ["custom.core-dep"],
      objects: [
        collectionRequirement("solution_owned", "Solution Owned").object,
      ],
    };
    const solRes = await studioApp(tenant).request(
      "http://localhost/api/solutions/install",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(solPkg),
      },
      platform.env,
    );
    expect(solRes.status, await solRes.text()).toBe(200);

    const conflictSol = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["custom.core-dep", "custom.consumer"],
        }),
      },
      platform.env,
    );
    expect(conflictSol.status).toBe(409);
  });

  it("rejects unauthorized bulk mutations with 403", async () => {
    const tenant = "bulk-auth";
    const res = await studioApp(tenant, {
      canManageExtension: () => false,
    }).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "disable", ids: ["custom.any"] }),
      },
      platform.env,
    );
    expect(res.status).toBe(403);
  });
});
