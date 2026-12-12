import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { createStudioApp } from "@savia/studio-server";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([left], [right]) => left.localeCompare(right));

beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const statement of sql.split("--> statement-breakpoint")) {
      const normalized = statement.replace(/^--.*$/gm, "").trim();
      if (normalized) await env.DB.exec(normalized.replace(/\s+/g, " "));
    }
});

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ -1) >>> 0;
}

function zip(files: Array<{ name: string; contents: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.contents);
    const crc = crc32(data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, name.length, true);
    local.push(new Uint8Array(header.buffer), name, data);

    const directory = new DataView(new ArrayBuffer(46));
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    directory.setUint16(6, 20, true);
    directory.setUint32(16, crc, true);
    directory.setUint32(20, data.length, true);
    directory.setUint32(24, data.length, true);
    directory.setUint16(28, name.length, true);
    directory.setUint32(42, offset, true);
    central.push(new Uint8Array(directory.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const directorySize = central.reduce((size, part) => size + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  const output = new Uint8Array(offset + directorySize + 22);
  let cursor = 0;
  for (const part of [...local, ...central, new Uint8Array(end.buffer)]) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output;
}

const screens = [
  "bookings",
  "companion-recordings",
  "my-day",
  "pages",
] as const;
const tenantId = 9491;
const tenant = `tenant:${tenantId}`;
const principal = "personal-plugin-lifecycle";
const app = createStudioApp(tenant, {
  principalId: principal,
  canManageExtension: () => true,
});

async function request(path: string, init?: RequestInit) {
  return app.request(`http://localhost/api${path}`, init, env);
}

async function seedWorkspace() {
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,kind,created_at,updated_at) VALUES (?,?,'Lifecycle fixture',1,'commercial','2026-12-12','2026-12-12')",
  )
    .bind(tenantId, `personal-plugin-lifecycle-${tenantId}`)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:test',?,?,?,1,'2026-12-12','2026-12-12')",
  )
    .bind(principal, principal, `${principal}@example.test`, principal)
    .run();
  await env.DB.prepare(
    "INSERT INTO user_my_day_widgets(principal_id,layout,updated_at) VALUES (?,?,'2026-12-12')",
  )
    .bind(principal, JSON.stringify({ widgets: ["agenda"], synthetic: true }))
    .run();
  await env.DB.prepare(
    `INSERT INTO pages(id,tenant_id,owner_id,parent_id,root_id,title,content_json,search_text,version,share_version,created_at,updated_at)
     VALUES ('lifecycle-page',?,?,NULL,'lifecycle-page','Lifecycle page','[{"type":"paragraph","children":[{"text":"persist me"}]}]','persist me',1,1,'2026-12-12','2026-12-12')`,
  )
    .bind(tenantId, principal)
    .run();
  await env.DB.prepare(
    `INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,created_at,customer_locale)
     VALUES ('lifecycle-booking',?,'lifecycle-professional',?,'consult','Consultation','Alex','2027-01-05T10:00:00Z','2027-01-05T10:30:00Z',0,'Synthetic Customer','synthetic@example.test','lifecycle-manage-token','lifecycle-request-key','synthetic-hash','confirmed','2026-12-12','en')`,
  )
    .bind(tenantId, principal)
    .run();
  await env.DOCUMENTS.put(
    "companion/samples/personal-plugin-lifecycle/synthetic.ogg",
    new Uint8Array([79, 103, 103, 83, 1, 2, 3]),
  );
}

async function persistedData() {
  const [page, widgets, booking, audio] = await Promise.all([
    env.DB.prepare(
      "SELECT content_json FROM pages WHERE id='lifecycle-page'",
    ).first<{ content_json: string }>(),
    env.DB.prepare(
      "SELECT layout FROM user_my_day_widgets WHERE principal_id=?",
    )
      .bind(principal)
      .first<{ layout: string }>(),
    env.DB.prepare(
      "SELECT customer_name,status FROM tenant_bookings WHERE id='lifecycle-booking'",
    ).first<{ customer_name: string; status: string }>(),
    env.DOCUMENTS.get(
      "companion/samples/personal-plugin-lifecycle/synthetic.ogg",
    ),
  ]);
  return {
    page: page?.content_json,
    widgets: widgets?.layout,
    booking: booking ? [booking.customer_name, booking.status] : null,
    audio: audio ? Array.from(new Uint8Array(await audio.arrayBuffer())) : null,
  };
}

it("upgrades, disables, reinstalls and preserves personal data for each first-party screen", async () => {
  await seedWorkspace();
  const expectedData = await persistedData();
  expect(expectedData.page).toContain("persist me");
  expect(expectedData.widgets).toContain("agenda");
  expect(expectedData.booking).toEqual(["Synthetic Customer", "confirmed"]);
  expect(expectedData.audio).toEqual([79, 103, 103, 83, 1, 2, 3]);

  for (const screen of screens) {
    const id = `custom.personal-${screen}`;
    const current = await env.DB.prepare(
      "SELECT version,manifest,store_json,entry_js,sha256,size_bytes FROM plugin_store_artifacts WHERE tenant_id=? AND id=? AND version='2.0.0'",
    )
      .bind(tenant, id)
      .first<{
        version: string;
        manifest: string;
        store_json: string;
        entry_js: string;
        sha256: string;
        size_bytes: number;
      }>();
    expect(
      current,
      `${id} is provisioned from the current catalog`,
    ).not.toBeNull();

    const oldManifest = JSON.stringify({
      ...JSON.parse(current!.manifest),
      version: "1.0.0",
    });
    const oldEntry = `export function render(root){root.textContent=${JSON.stringify(screen)};}`;
    await env.DB.prepare(
      `INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes)
       VALUES (?,?, '1.0.0',?,?,?,?,?)`,
    )
      .bind(
        tenant,
        id,
        oldManifest,
        current!.store_json,
        oldEntry,
        "a".repeat(64),
        oldEntry.length,
      )
      .run();
    await env.DB.prepare(
      "UPDATE studio_extension_installations SET version='1.0.0',manifest=? WHERE tenant_id=? AND id=?",
    )
      .bind(oldManifest, tenant, id)
      .run();

    const upgraded = await request(`/extensions/${id}/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: "2.0.0" }),
    });
    expect(upgraded.status, await upgraded.text()).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT version,enabled FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      )
        .bind(tenant, id)
        .first(),
    ).toEqual({ version: "2.0.0", enabled: 1 });

    const disabled = await request(`/extensions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disabled.status, await disabled.text()).toBe(200);
    expect((await request(`/plugin-store/${id}/entry`)).status).toBe(404);

    const deleted = await request(`/plugin-store/${id}`, { method: "DELETE" });
    expect(deleted.status, await deleted.text()).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT count(*) AS count FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      )
        .bind(tenant, id)
        .first(),
    ).toEqual({ count: 0 });

    const manifest = JSON.stringify({
      format: "savia.extension",
      formatVersion: 1,
      id,
      version: "2.0.0",
      label: screen,
      description: `Personal ${screen} screen`,
      labels: { en: screen },
      descriptions: { en: `Personal ${screen} screen` },
      requires: [],
      apiVersion: 1,
    });
    const archive = zip([
      { name: "savia-extension.json", contents: manifest },
      {
        name: "store.json",
        contents: JSON.stringify({
          format: "savia.store",
          formatVersion: 1,
          personalScreen: screen,
        }),
      },
      {
        name: "dist/plugin.js",
        contents:
          "export function render(root){root.textContent='reinstalled';}",
      },
    ]);
    const form = new FormData();
    form.set(
      "file",
      new File([archive], `${id}-2.0.0.zip`, { type: "application/zip" }),
    );
    const upload = await request("/plugin-store/upload", {
      method: "POST",
      body: form,
    });
    expect(upload.status, await upload.text()).toBe(200);
    const reinstalled = await request(`/extensions/${id}/install`, {
      method: "POST",
    });
    expect(reinstalled.status, await reinstalled.text()).toBe(200);
    expect(
      await env.DB.prepare(
        "SELECT version,enabled FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      )
        .bind(tenant, id)
        .first(),
    ).toEqual({ version: "2.0.0", enabled: 1 });
    expect(await persistedData()).toEqual(expectedData);
  }
});
