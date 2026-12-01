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
  const relationsTable = migrationStatements(
    readFileSync("../db/migrations/0001_initial.sql", "utf8"),
  ).find((statement) =>
    statement.startsWith('CREATE TABLE "studio_collection_relations"'),
  );
  if (!relationsTable)
    throw new Error(
      "Collection relationships are missing from the database baseline.",
    );
  await platform.env.DB.prepare(relationsTable).run();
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

  it("preserves shared plugin collections until the last declaring plugin is removed", async () => {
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

    const sharedRecord = await studioApp(tenant).request(
      "/api/records/shared_policies",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Shared record" }),
      },
      platform.env,
    );
    expect(sharedRecord.status, await sharedRecord.text()).toBe(201);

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

    const records = await studioApp(tenant).request(
      "/api/records/shared_policies",
      {},
      platform.env,
    );
    expect(records.status).toBe(200);
    expect(await records.json()).toMatchObject({
      data: [{ name: "Shared record" }],
    });

    const deletedLast = await studioApp(tenant).request(
      "/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delete", ids: ["custom.beta"] }),
      },
      platform.env,
    );
    expect(deletedLast.status).toBe(200);
    expect(await deletedLast.json()).toMatchObject({
      data: { deletedObjects: ["shared_policies"] },
    });
    expect((await getObjects(tenant)).data).toEqual([]);
    expect(
      await platform.env.DB.prepare(
        "SELECT COUNT(*) AS total FROM studio_records WHERE tenant_id=? AND object_name=?",
      )
        .bind(tenant, "shared_policies")
        .first(),
    ).toEqual({ total: 0 });
  });

  it("rechecks collection ownership after overlapping plugin deletions", async () => {
    const tenant = "delete-shared-collection-overlap";
    const collection = "overlapping_records";
    for (const id of ["custom.first", "custom.second"]) {
      await uploadAndInstall(
        tenant,
        {
          format: "savia.extension",
          formatVersion: 1,
          id,
          version: "1.0.0",
          label: id,
          description: "Shared collection fixture",
          requires: [],
          apiVersion: 1,
        },
        {
          format: "savia.store",
          formatVersion: 1,
          collections: [collectionRequirement(collection, "Shared records")],
        },
      );
    }
    const localApp = studioApp(tenant);
    const disabled = await localApp.request(
      "/api/extensions/custom.first",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    expect(disabled.status).toBe(200);

    const fetchMock = vi.fn(async (): Promise<Response> => {
      const removedSecond = await localApp.request(
        "/api/plugin-store/bulk",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "delete", ids: ["custom.second"] }),
        },
        platform.env,
      );
      expect(removedSecond.status).toBe(200);
      expect(await removedSecond.json()).toMatchObject({
        data: { deletedObjects: [] },
      });
      return Response.json({
        data: { id: "custom.first", version: "1.0.0", deleted: true },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const overlapping = await studioApp(tenant, {
        pluginRegistry: {
          url: "https://registry.example",
          token: "fixture-reader",
          publishToken: "fixture-writer",
        },
        canManageExtension: () => true,
      }).request(
        "/api/plugin-store/custom.first?registry=true",
        { method: "DELETE" },
        platform.env,
      );
      expect(overlapping.status, await overlapping.text()).toBe(409);
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }

    const retry = await localApp.request(
      "/api/plugin-store/custom.first",
      { method: "DELETE" },
      platform.env,
    );
    expect(retry.status, await retry.text()).toBe(200);
    expect((await getObjects(tenant)).data).toEqual([]);
  });

  it.each(["single", "bulk"])(
    "preserves a collection recreated during %s plugin deletion",
    async (mode) => {
      const tenant = `plugin-delete-recreation-${mode}`;
      const plugin = "custom.recreated";
      const collection = "recreated_records";
      const app = studioApp(tenant);
      const manifest = {
        format: "savia.extension",
        formatVersion: 1,
        id: plugin,
        version: "1.0.0",
        label: "Original",
        description: "Recreation fixture",
        requires: [],
        apiVersion: 1,
      };
      await uploadAndInstall(tenant, manifest, {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement(collection, "Original")],
      });
      if (mode === "single")
        await uploadAndInstall(
          tenant,
          { ...manifest, version: "2.0.0" },
          {
            format: "savia.store",
            formatVersion: 1,
            collections: [],
          },
        );

      const deletePlugin = (deleteFromRegistry = false) => {
        const host = deleteFromRegistry
          ? studioApp(tenant, {
              pluginRegistry: {
                url: "https://registry.example",
                token: "fixture-reader",
                publishToken: "fixture-writer",
              },
              canManageExtension: () => true,
            })
          : app;
        return mode === "single"
          ? host.request(
              `/api/plugin-store/${plugin}?version=1.0.0${deleteFromRegistry ? "&registry=true" : ""}`,
              { method: "DELETE" },
              platform.env,
            )
          : host.request(
              "/api/plugin-store/bulk",
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  action: "delete",
                  ids: [plugin],
                  deleteFromRegistry,
                }),
              },
              platform.env,
            );
      };
      const fetchMock = vi.fn(async () => {
        const removed = await app.request(
          `/api/objects/${collection}`,
          { method: "DELETE" },
          platform.env,
        );
        expect(removed.status, await removed.text()).toBe(200);
        const recreated = await app.request(
          "/api/objects",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(
              collectionRequirement(collection, "Replacement").object,
            ),
          },
          platform.env,
        );
        expect(recreated.status, await recreated.text()).toBe(201);
        const record = await app.request(
          `/api/records/${collection}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Keep the replacement" }),
          },
          platform.env,
        );
        expect(record.status, await record.text()).toBe(201);
        return Response.json({
          data: { id: plugin, version: "1.0.0", deleted: true },
        });
      });
      vi.stubGlobal("fetch", fetchMock);
      try {
        const stale = await deletePlugin(true);
        expect(fetchMock).toHaveBeenCalledOnce();
        await fetchMock.mock.results[0].value;
        expect(stale.status, await stale.text()).toBe(409);
      } finally {
        vi.unstubAllGlobals();
      }

      const retry = await deletePlugin();
      expect(retry.status, await retry.text()).toBe(200);
      const records = await app.request(
        `/api/records/${collection}`,
        {},
        platform.env,
      );
      expect(records.status).toBe(200);
      expect(await records.json()).toMatchObject({
        data: [{ name: "Keep the replacement" }],
      });
    },
  );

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

  it.each(["bulk", "single"])(
    "rolls back %s tenant plugin deletion when collection cleanup fails",
    async (mode) => {
      const tenant = `plugin-delete-rollback-${mode}`;
      const plugin = "custom.rollback";
      const collection = "rollback_records";
      const db = platform.env.DB;
      const app = studioApp(tenant);
      await uploadAndInstall(
        tenant,
        {
          format: "savia.extension",
          formatVersion: 1,
          id: plugin,
          version: "1.0.0",
          label: "Rollback fixture",
          description: "Verifies that collection cleanup is atomic",
          requires: [],
          apiVersion: 1,
        },
        {
          format: "savia.store",
          formatVersion: 1,
          collections: [collectionRequirement(collection, "Records")],
        },
      );
      const record = await app.request(
        `/api/records/${collection}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Keep on failure" }),
        },
        platform.env,
      );
      expect(record.status, await record.text()).toBe(201);
      if (mode === "single") {
        const disabled = await app.request(
          `/api/extensions/${plugin}`,
          {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: false }),
          },
          platform.env,
        );
        expect(disabled.status, await disabled.text()).toBe(200);
      }
      const deletePlugin = () =>
        mode === "bulk"
          ? app.request(
              "/api/plugin-store/bulk",
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "delete", ids: [plugin] }),
              },
              platform.env,
            )
          : app.request(
              `/api/plugin-store/${plugin}`,
              { method: "DELETE" },
              platform.env,
            );
      await db
        .prepare(
          `CREATE TRIGGER reject_plugin_collection_delete BEFORE DELETE ON studio_objects
           WHEN OLD.tenant_id='${tenant}' AND OLD.name='rollback_records'
           BEGIN SELECT RAISE(ABORT, 'fixture collection cleanup failure'); END`,
        )
        .run();
      try {
        const failed = await deletePlugin();
        expect(failed.status, await failed.text()).toBe(500);
        expect(
          await db
            .prepare(
              "SELECT version FROM plugin_store_artifacts WHERE tenant_id=? AND id=?",
            )
            .bind(tenant, plugin)
            .first(),
        ).toEqual({ version: "1.0.0" });
        expect(
          await db
            .prepare(
              "SELECT enabled FROM studio_extension_installations WHERE tenant_id=? AND id=?",
            )
            .bind(tenant, plugin)
            .first(),
        ).toEqual({ enabled: mode === "bulk" ? 1 : 0 });
        expect(
          await db
            .prepare(
              "SELECT count(*) AS total FROM studio_records WHERE tenant_id=? AND object_name=?",
            )
            .bind(tenant, collection)
            .first(),
        ).toEqual({ total: 1 });
        expect(
          await db
            .prepare(
              "SELECT count(*) AS total FROM studio_audit WHERE tenant_id=? AND action='plugin.deleted'",
            )
            .bind(tenant)
            .first(),
        ).toEqual({ total: 0 });
      } finally {
        await db.prepare("DROP TRIGGER reject_plugin_collection_delete").run();
      }
      const retried = await deletePlugin();
      expect(retried.status, await retried.text()).toBe(200);
      expect(
        await db
          .prepare(
            "SELECT name FROM studio_objects WHERE tenant_id=? AND name=?",
          )
          .bind(tenant, collection)
          .first(),
      ).toBeNull();
    },
  );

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

  it.each(["extension", "solution"])(
    "preserves a plugin when an active %s starts depending on it during deletion",
    async (dependentType) => {
      const tenant = `bulk-new-${dependentType}-dependency`;
      const plugin = "custom.provider";
      const dependent = "custom.consumer";
      const app = studioApp(tenant);
      const manifest = {
        format: "savia.extension",
        formatVersion: 1,
        id: plugin,
        version: "1.0.0",
        label: "Provider",
        description: "Dependency fixture",
        requires: [],
        apiVersion: 1,
      };
      const store = {
        format: "savia.store",
        formatVersion: 1,
        collections: [],
      };
      await uploadAndInstall(tenant, manifest, store);
      const requestDeletion = (
        host: ReturnType<typeof studioApp>,
        deleteFromRegistry: boolean,
      ) =>
        host.request(
          "/api/plugin-store/bulk",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "delete",
              ids: [plugin],
              deleteFromRegistry,
            }),
          },
          platform.env,
        );
      const fetchMock = vi.fn(async () => {
        if (dependentType === "extension") {
          await uploadAndInstall(
            tenant,
            {
              ...manifest,
              id: dependent,
              label: "Consumer",
              requires: [plugin],
            },
            store,
          );
        } else {
          const installed = await app.request(
            "/api/solutions/install",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                format: "savia.solution",
                formatVersion: 1,
                id: dependent,
                version: "1.0.0",
                label: "Consumer",
                description: "Solution dependency fixture",
                requires: [plugin],
                objects: [
                  collectionRequirement("solution_object", "Solution object")
                    .object,
                ],
              }),
            },
            platform.env,
          );
          expect(installed.status, await installed.text()).toBe(200);
        }
        return Response.json({
          data: { id: plugin, version: "1.0.0", deleted: true },
        });
      });
      vi.stubGlobal("fetch", fetchMock);
      try {
        const overlapping = await requestDeletion(
          studioApp(tenant, {
            pluginRegistry: {
              url: "https://registry.example",
              token: "fixture-reader",
              publishToken: "fixture-writer",
            },
            canManageExtension: () => true,
          }),
          true,
        );
        expect(fetchMock).toHaveBeenCalledOnce();
        await fetchMock.mock.results[0].value;
        expect(overlapping.status, await overlapping.text()).toBe(409);
      } finally {
        vi.unstubAllGlobals();
      }
      const installedProvider = await platform.env.DB.prepare(
        "SELECT enabled FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      )
        .bind(tenant, plugin)
        .first();
      expect(installedProvider).toEqual({ enabled: 1 });
      const retry = await requestDeletion(app, false);
      expect(retry.status).toBe(409);
      expect(await retry.text()).toContain(dependent);
    },
  );

  it("does not treat a compiled dependent as a Store plugin selected for deletion", async () => {
    const tenant = "bulk-delete-compiled-dependent";
    const provider = "custom.provider";
    const dependent = "compiled.consumer";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: provider,
        version: "1.0.0",
        label: "Provider",
        description: "Store plugin fixture",
        requires: [],
        apiVersion: 1,
      },
      { format: "savia.store", formatVersion: 1, collections: [] },
    );
    // Compiled extensions have an installation but no tenant Store artifact.
    await platform.env.DB.prepare(
      `INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest)
       VALUES(?,?,'1.0.0',1,?)`,
    )
      .bind(tenant, dependent, JSON.stringify({ requires: [provider] }))
      .run();
    const deletion = await studioApp(tenant).request(
      "/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delete", ids: [provider, dependent] }),
      },
      platform.env,
    );
    expect(deletion.status).toBe(409);
    expect(await deletion.text()).toContain(dependent);
  });

  it.each(["bulk", "single", "all-versions"])(
    "preserves versions uploaded while a %s deletion is pending",
    async (mode) => {
      const tenant = `plugin-delete-new-version-${mode}`;
      const id = "custom.version-race";
      const app = studioApp(tenant);
      const manifest = {
        format: "savia.extension",
        formatVersion: 1,
        id,
        version: "1.0.0",
        label: "Original",
        description: "Version race fixture",
        requires: [],
        apiVersion: 1,
      };
      const store = {
        format: "savia.store",
        formatVersion: 1,
        collections: [],
      };
      await uploadAndInstall(tenant, manifest, store, false);
      const currentVersions = () =>
        platform.env.DB.prepare(
          "SELECT version,sha256 FROM plugin_store_artifacts WHERE tenant_id=? AND id=? ORDER BY version",
        )
          .bind(tenant, id)
          .all<{ version: string; sha256: string }>();
      const original = (await currentVersions()).results[0];
      const newVersion = mode === "single" ? "1.0.0" : "2.0.0";
      let expected: (typeof original)[] = [];
      const fetchMock = vi.fn(async () => {
        if (mode === "single") {
          const removedOriginal = await app.request(
            `/api/plugin-store/${id}?version=1.0.0`,
            { method: "DELETE" },
            platform.env,
          );
          expect(removedOriginal.status, await removedOriginal.text()).toBe(
            200,
          );
        }
        await uploadAndInstall(
          tenant,
          { ...manifest, version: newVersion, label: "New upload" },
          store,
          false,
        );
        expected = (await currentVersions()).results;
        expect(
          expected.find(({ version }) => version === newVersion)?.sha256,
        ).not.toBe(original.sha256);
        return Response.json({ data: { id, version: "1.0.0", deleted: true } });
      });
      vi.stubGlobal("fetch", fetchMock);
      try {
        const host = studioApp(tenant, {
          pluginRegistry: {
            url: "https://registry.example",
            token: "fixture-reader",
            publishToken: "fixture-writer",
          },
          canManageExtension: () => true,
        });
        const stale =
          mode === "bulk"
            ? await host.request(
                "/api/plugin-store/bulk",
                {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    action: "delete",
                    ids: [id],
                    deleteFromRegistry: true,
                  }),
                },
                platform.env,
              )
            : await host.request(
                `/api/plugin-store/${id}?registry=true${mode === "single" ? "&version=1.0.0" : ""}`,
                { method: "DELETE" },
                platform.env,
              );
        expect(fetchMock).toHaveBeenCalledOnce();
        await fetchMock.mock.results[0].value;
        expect(stale.status, await stale.text()).toBe(409);
      } finally {
        vi.unstubAllGlobals();
      }
      expect((await currentVersions()).results).toEqual(expected);
    },
  );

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

  it("preserves pre-existing workspace collections and records when deleting an unused upload or plugin that reused them", async () => {
    const tenant = "bulk-preexisting-collection";
    const createManual = await studioApp(tenant).request(
      "http://localhost/api/objects",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "manual_records",
          label: "Manual Records",
          description: "Created by workspace admin",
          config: {
            version: 2,
            fields: {
              name: {
                type: "Textbox",
                label: "Nombre",
                required: true,
              },
            },
            fieldOrder: ["name"],
          },
        }),
      },
      platform.env,
    );
    expect(createManual.status).toBe(201);

    const createRecord = await studioApp(tenant).request(
      "http://localhost/api/records/manual_records",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Keep me" }),
      },
      platform.env,
    );
    expect(createRecord.status).toBe(201);

    // Uninstalled upload declaring manual_records
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.unused-upload",
        version: "1.0.0",
        label: "Unused",
        description: "Unused",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("manual_records", "Manual")],
      },
      false,
    );

    const delUnused = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.unused-upload",
      { method: "DELETE" },
      platform.env,
    );
    expect(delUnused.status).toBe(200);

    // Installed plugin reusing manual_records without provisioning it
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.reuser",
        version: "1.0.0",
        label: "Reuser",
        description: "Reuser",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("manual_records", "Manual"),
          collectionRequirement("reuser_owned", "Reuser Owned"),
        ],
      },
      true,
    );

    const bulkDel = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["custom.reuser"],
        }),
      },
      platform.env,
    );
    expect(bulkDel.status).toBe(200);
    const bulkBody = (await bulkDel.json()) as {
      data: { deletedObjects: string[] };
    };
    expect(bulkBody.data.deletedObjects).toEqual(["reuser_owned"]);

    expect((await getObjects(tenant)).data.map((o) => o.name)).toContain(
      "manual_records",
    );
    const recordsRes = await studioApp(tenant).request(
      "http://localhost/api/records/manual_records",
      {},
      platform.env,
    );
    const recordsJson = (await recordsRes.json()) as {
      data: Array<{ name: string }>;
    };
    expect(recordsJson.data.map((r) => r.name)).toEqual(["Keep me"]);
  });

  it.each(["field", "relationship"])(
    "preserves a collection when a %s starts referencing it during deletion",
    async (kind) => {
      const tenant = `plugin-delete-new-${kind}`;
      const target = "plugin_target";
      const source = "workspace_source";
      const id = "custom.target";
      const app = studioApp(tenant);
      await uploadAndInstall(
        tenant,
        {
          format: "savia.extension",
          formatVersion: 1,
          id,
          version: "1.0.0",
          label: "Target",
          description: "Collection relation fixture",
          requires: [],
          apiVersion: 1,
        },
        {
          format: "savia.store",
          formatVersion: 1,
          collections: [collectionRequirement(target, "Target")],
        },
      );
      const removePlugin = (
        host: ReturnType<typeof studioApp>,
        registry: boolean,
      ) =>
        host.request(
          "/api/plugin-store/bulk",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "delete",
              ids: [id],
              deleteFromRegistry: registry,
            }),
          },
          platform.env,
        );
      const fetchMock = vi.fn(async () => {
        const object = collectionRequirement(source, "User collection").object;
        const config =
          kind === "field"
            ? {
                ...object.config,
                fields: {
                  ...object.config.fields,
                  target: {
                    type: "Dropdown",
                    label: "Reference",
                    config: { relation: target },
                  },
                },
                fieldOrder: [...object.config.fieldOrder, "target"],
              }
            : object.config;
        const created = await app.request(
          "/api/objects",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...object, config }),
          },
          platform.env,
        );
        expect(created.status, await created.text()).toBe(201);
        if (kind === "relationship")
          await platform.env.DB.prepare(
            `INSERT INTO studio_collection_relations(tenant_id,id,source_object,target_object,source_label,target_label,cardinality)
             VALUES(?,'relation-created-during-deletion',?,?,'Source','Target','many-to-many')`,
          )
            .bind(tenant, source, target)
            .run();
        return Response.json({ data: { id, version: "1.0.0", deleted: true } });
      });
      vi.stubGlobal("fetch", fetchMock);
      try {
        const stale = await removePlugin(
          studioApp(tenant, {
            pluginRegistry: {
              url: "https://registry.example",
              token: "fixture-reader",
              publishToken: "fixture-writer",
            },
            canManageExtension: () => true,
          }),
          true,
        );
        expect(fetchMock).toHaveBeenCalledOnce();
        await fetchMock.mock.results[0].value;
        expect(stale.status, await stale.text()).toBe(409);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(
        (await getObjects(tenant)).data.map(({ name }) => name).sort(),
      ).toEqual([target, source].sort());
      const retried = await removePlugin(app, false);
      expect(retried.status).toBe(409);
      expect(await retried.text()).toContain(source);
    },
  );

  it("rejects deletion with 409 when a surviving collection references a provisioned target, while allowing co-deleted related plugins", async () => {
    const tenant = "bulk-surviving-relations";
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.target-plugin",
        version: "1.0.0",
        label: "Target",
        description: "Target",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("target_col", "Target")],
      },
      true,
    );

    // A second plugin provisions child_col with a relation field to target_col.
    await uploadAndInstall(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.child-plugin",
        version: "1.0.0",
        label: "Child",
        description: "Child",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          {
            object: {
              name: "child_col",
              label: "Child",
              description: "Child collection",
              config: {
                version: 2,
                fields: {
                  name: {
                    type: "Textbox",
                    label: "Nombre",
                    labels: {},
                    required: true,
                  },
                  parent: {
                    type: "Dropdown",
                    label: "Parent",
                    labels: {},
                    config: { relation: "target_col" },
                  },
                },
                fieldOrder: ["name", "parent"],
              },
            },
            requiredFields: {
              name: { types: ["Textbox"], required: true },
            },
          },
        ],
      },
      true,
    );

    const blockedBulk = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["custom.target-plugin"],
        }),
      },
      platform.env,
    );
    expect(blockedBulk.status).toBe(409);

    // Ensure custom.target-plugin and target_col remain completely intact after 409.
    expect((await getObjects(tenant)).data.map((o) => o.name)).toContain(
      "target_col",
    );

    // Disabling custom.target-plugin then trying single DELETE also rejects with 409.
    await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.target-plugin",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    const blockedSingle = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.target-plugin",
      { method: "DELETE" },
      platform.env,
    );
    expect(blockedSingle.status).toBe(409);

    // Deleting BOTH related plugins together succeeds because child_col is also deleted.
    const coDelete = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/bulk",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          ids: ["custom.target-plugin", "custom.child-plugin"],
        }),
      },
      platform.env,
    );
    expect(coDelete.status, await coDelete.text()).toBe(200);
    expect((await getObjects(tenant)).data).toEqual([]);
  });

  it("cleans up collections provisioned by an older version once remaining versions no longer claim them", async () => {
    const tenant = "version-split-cleanup";
    const manifestBase = {
      format: "savia.extension",
      formatVersion: 1,
      id: "custom.split-ver",
      label: "Split",
      description: "Split",
      requires: [],
      apiVersion: 1,
    };
    await uploadAndInstall(
      tenant,
      { ...manifestBase, version: "1.0.0" },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("ver_col_a", "Version A")],
      },
      true,
    );
    await uploadAndInstall(
      tenant,
      { ...manifestBase, version: "2.0.0" },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("ver_col_b", "Version B")],
      },
      true,
    );

    const deleteV1 = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.split-ver?version=1.0.0",
      { method: "DELETE" },
      platform.env,
    );
    expect(deleteV1.status, await deleteV1.text()).toBe(200);

    const afterV1 = (await getObjects(tenant)).data.map((o) => o.name);
    expect(afterV1).not.toContain("ver_col_a");
    expect(afterV1).toContain("ver_col_b");

    await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.split-ver",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    const deleteV2 = await studioApp(tenant).request(
      "http://localhost/api/plugin-store/custom.split-ver?version=2.0.0",
      { method: "DELETE" },
      platform.env,
    );
    expect(deleteV2.status).toBe(200);
    expect((await getObjects(tenant)).data).toEqual([]);
  });
});
