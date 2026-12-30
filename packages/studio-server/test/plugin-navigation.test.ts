import { readFileSync, readdirSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStudioPlatform, type StudioTestPlatform } from "./platform";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import { createStudioApp } from "../src/index";
import { migrationStatements } from "./migration-statements";

let platform: StudioTestPlatform;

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
  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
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

function studioApp(tenant: string, accessPolicy?: AccessPolicy) {
  return createStudioApp(tenant, {
    seedObjects: [],
    ...(accessPolicy ? { accessPolicy } : {}),
  });
}

async function installPlugin(
  tenant: string,
  manifest: Record<string, unknown>,
  store: Record<string, unknown>,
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

  const install = await studioApp(tenant).request(
    `http://localhost/api/extensions/${manifest.id}/install`,
    { method: "POST", headers: { "content-type": "application/json" } },
    platform.env,
  );
  expect(install.status, await install.text()).toBe(200);
}

beforeAll(async () => {
  platform = await createStudioPlatform();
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

describe("plugin sidebar navigation resolution on GET /api/objects", () => {
  it("returns explicit navigation sections when enabled and omits them when disabled", async () => {
    const tenant = "plugin-nav-explicit";
    await installPlugin(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.portfolio",
        version: "1.0.0",
        label: "Cartera",
        description: "Cartera",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("custom_receivables", "Por cobrar"),
          collectionRequirement("custom_payments", "Pagos"),
        ],
        screens: [
          { object: "custom_receivables", view: "records" },
          { object: "custom_payments", view: "records" },
        ],
        navigation: {
          sections: [
            {
              id: "portfolio",
              label: "Cartera",
              labels: { en: "Portfolio" },
              order: 10,
              submenus: [
                {
                  id: "payments",
                  label: "Pagos",
                  labels: { en: "Payments" },
                  screens: ["custom_payments", "custom_receivables"],
                },
              ],
            },
          ],
        },
      },
    );

    const enabledRes = await studioApp(tenant).request(
      "http://localhost/api/objects",
      {},
      platform.env,
    );
    expect(enabledRes.status).toBe(200);
    const enabledJson = (await enabledRes.json()) as {
      pluginNavigation?: unknown;
    };
    expect(enabledJson.pluginNavigation).toEqual({
      recordScreens: ["custom_receivables", "custom_payments"],
      sections: [
        {
          id: "portfolio",
          label: "Cartera",
          labels: { en: "Portfolio" },
          order: 10,
          submenus: [
            {
              id: "payments",
              label: "Pagos",
              labels: { en: "Payments" },
              screens: ["custom_payments", "custom_receivables"],
            },
          ],
        },
      ],
      pluginGroups: [],
    });

    const disableRes = await studioApp(tenant).request(
      "http://localhost/api/extensions/custom.portfolio",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      platform.env,
    );
    expect(disableRes.status).toBe(200);

    const disabledRes = await studioApp(tenant).request(
      "http://localhost/api/objects",
      {},
      platform.env,
    );
    const disabledJson = (await disabledRes.json()) as {
      pluginNavigation?: unknown;
    };
    expect(disabledJson.pluginNavigation).toBeUndefined();
  });

  it("merges shared sections across plugins and auto-groups multi-collection plugins without navigation", async () => {
    const tenant = "plugin-nav-merge-auto";
    await installPlugin(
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
        collections: [collectionRequirement("alpha_cases", "Expedientes")],
        screens: [{ object: "alpha_cases", view: "records" }],
        navigation: {
          sections: [
            {
              id: "ops",
              label: "Operaciones",
              order: 30,
              submenus: [
                {
                  id: "cases",
                  label: "Casos",
                  screens: ["alpha_cases"],
                },
              ],
            },
          ],
        },
      },
    );

    await installPlugin(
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
        collections: [collectionRequirement("beta_reports", "Reportes")],
        screens: [{ object: "beta_reports", view: "records" }],
        navigation: {
          sections: [
            {
              id: "ops",
              label: "Operaciones",
              order: 15,
              submenus: [
                {
                  id: "reports",
                  label: "Informes",
                  screens: ["beta_reports", "alpha_cases"],
                },
              ],
            },
          ],
        },
      },
    );

    await installPlugin(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.multi",
        version: "1.0.0",
        label: "Suite Multi",
        labels: { en: "Multi Suite" },
        description: "Multi",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("multi_one", "Uno"),
          collectionRequirement("multi_two", "Dos"),
        ],
        screens: [
          { object: "multi_one", view: "records" },
          { object: "multi_two", view: "records" },
        ],
      },
    );

    await installPlugin(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.single",
        version: "1.0.0",
        label: "Único",
        description: "Single",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [collectionRequirement("single_one", "Único")],
        screens: [{ object: "single_one", view: "records" }],
      },
    );

    const res = await studioApp(tenant).request(
      "http://localhost/api/objects",
      {},
      platform.env,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { pluginNavigation?: unknown };
    expect(json.pluginNavigation).toEqual({
      recordScreens: [
        "alpha_cases",
        "beta_reports",
        "multi_one",
        "multi_two",
        "single_one",
      ],
      sections: [
        {
          id: "ops",
          label: "Operaciones",
          order: 15,
          submenus: [
            { id: "cases", label: "Casos", screens: ["alpha_cases"] },
            { id: "reports", label: "Informes", screens: ["beta_reports"] },
          ],
        },
      ],
      pluginGroups: [
        {
          id: "plugin-custom.multi",
          label: "Suite Multi",
          labels: { en: "Multi Suite" },
          screens: ["multi_one", "multi_two"],
        },
      ],
    });
  });

  it("keeps automatic submenus separate for plugins with similar IDs", async () => {
    const tenant = "plugin-nav-similar-ids";
    const plugins = [
      { id: "custom-a", label: "Alpha", collection: "alpha" },
      { id: "custom-a-2", label: "Beta", collection: "beta" },
      { id: "custom.a", label: "Gamma", collection: "gamma" },
    ];

    for (const { id, label, collection } of plugins) {
      const names = [`${collection}_first`, `${collection}_second`];
      await installPlugin(
        tenant,
        {
          format: "savia.extension",
          formatVersion: 1,
          id,
          version: "1.0.0",
          label,
          description: label,
          apiVersion: 1,
        },
        {
          format: "savia.store",
          formatVersion: 1,
          collections: names.map((name) => collectionRequirement(name, name)),
          screens: names.map((object) => ({ object, view: "records" })),
        },
      );
    }

    const response = await studioApp(tenant).request(
      "http://localhost/api/objects",
      {},
      platform.env,
    );
    expect(response.status).toBe(200);
    const { pluginNavigation } = (await response.json()) as {
      pluginNavigation: {
        pluginGroups: Array<{ id: string; label: string; screens: string[] }>;
      };
    };

    expect(pluginNavigation.pluginGroups).toMatchObject([
      { label: "Alpha", screens: ["alpha_first", "alpha_second"] },
      { label: "Beta", screens: ["beta_first", "beta_second"] },
      { label: "Gamma", screens: ["gamma_first", "gamma_second"] },
    ]);
    expect(
      new Set(pluginNavigation.pluginGroups.map(({ id }) => id)).size,
    ).toBe(3);
  });

  it("filters pluginNavigation strictly by the user's authorized screens", async () => {
    const tenant = "plugin-nav-rbac";
    await installPlugin(
      tenant,
      {
        format: "savia.extension",
        formatVersion: 1,
        id: "custom.secured",
        version: "1.0.0",
        label: "Asegurado",
        description: "Secured",
        requires: [],
        apiVersion: 1,
      },
      {
        format: "savia.store",
        formatVersion: 1,
        collections: [
          collectionRequirement("sec_public", "Público"),
          collectionRequirement("sec_private", "Privado"),
          collectionRequirement("sec_auto_a", "Auto A"),
          collectionRequirement("sec_auto_b", "Auto B"),
        ],
        screens: [
          { object: "sec_public", view: "records" },
          { object: "sec_private", view: "records" },
        ],
        navigation: {
          sections: [
            {
              id: "secured",
              label: "Seguridad",
              submenus: [
                { id: "public", label: "Visible", screens: ["sec_public"] },
                { id: "private", label: "Oculto", screens: ["sec_private"] },
              ],
            },
          ],
        },
      },
    );

    const limitedPolicy: AccessPolicy = {
      principalId: "limited-user",
      scope: `tenant:${tenant}`,
      revision: 1,
      grants: [
        {
          id: "g1",
          roleId: "reader",
          action: "read",
          resource: "page:sec_public",
          predicate: { all: true },
          fields: [],
        },
        {
          id: "g2",
          roleId: "reader",
          action: "read",
          resource: "collection:sec_public",
          predicate: { all: true },
          fields: ["name"],
        },
        {
          id: "g3",
          roleId: "reader",
          action: "read",
          resource: "page:sec_auto_a",
          predicate: { all: true },
          fields: [],
        },
        {
          id: "g4",
          roleId: "reader",
          action: "read",
          resource: "collection:sec_auto_a",
          predicate: { all: true },
          fields: ["name"],
        },
      ],
    };

    const res = await studioApp(tenant, limitedPolicy).request(
      "http://localhost/api/objects",
      {},
      platform.env,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: Array<{ name: string }>;
      pluginNavigation?: unknown;
    };
    expect(json.data.map((item) => item.name)).toEqual([
      "sec_auto_a",
      "sec_public",
    ]);
    expect(json.pluginNavigation).toEqual({
      recordScreens: ["sec_public"],
      sections: [
        {
          id: "secured",
          label: "Seguridad",
          submenus: [
            { id: "public", label: "Visible", screens: ["sec_public"] },
          ],
        },
      ],
      pluginGroups: [],
    });
  });
});
