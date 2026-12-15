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
  "office-suite",
  "pages",
] as const;
const tenantId = 9491;
const tenant = `tenant:${tenantId}`;
const principal = "personal-plugin-lifecycle";
const recordingKey =
  "companion/samples/personal-plugin-lifecycle/synthetic.ogg";
const attachmentKey = "pages/lifecycle-page/synthetic-attachment.txt";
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
     VALUES ('lifecycle-page',?,?,NULL,'lifecycle-page','Lifecycle page','[{"type":"attachment","fileId":"lifecycle-attachment","children":[{"text":""}]},{"type":"paragraph","children":[{"text":"persist me"}]}]','persist me',1,1,'2026-12-12','2026-12-12')`,
  )
    .bind(tenantId, principal)
    .run();
  await env.DB.prepare(
    `INSERT INTO page_files(id,page_id,root_id,tenant_id,storage_key,file_name,mime_type,size,created_at)
     VALUES ('lifecycle-attachment','lifecycle-page','lifecycle-page',? ,?,'brief.txt','text/plain',20,'2026-12-12')`,
  )
    .bind(tenantId, attachmentKey)
    .run();
  await env.DOCUMENTS.put(attachmentKey, "synthetic attachment", {
    httpMetadata: { contentType: "text/plain" },
  });
  await env.DB.prepare(
    `INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,created_at,customer_locale)
     VALUES ('lifecycle-booking',?,'lifecycle-professional',?,'consult','Consultation','Alex','2027-01-05T10:00:00Z','2027-01-05T10:30:00Z',0,'Synthetic Customer','synthetic@example.test','lifecycle-manage-token','lifecycle-request-key','synthetic-hash','confirmed','2026-12-12','en')`,
  )
    .bind(tenantId, principal)
    .run();
  await env.DB.prepare(
    `INSERT INTO tenant_bookings(id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,request_key,request_hash,status,version,created_at,customer_locale)
     VALUES ('lifecycle-cancelled-booking',?,'lifecycle-professional',?,'consult','Consultation','Alex','2027-01-06T10:00:00Z','2027-01-06T10:30:00Z',0,'Synthetic Cancelled Customer','cancelled@example.test','lifecycle-cancelled-token','lifecycle-cancelled-key','synthetic-cancelled-hash','cancelled',3,'2026-12-12','en')`,
  )
    .bind(tenantId, principal)
    .run();
  await env.DOCUMENTS.put(
    recordingKey,
    new Uint8Array([79, 103, 103, 83, 1, 2, 3]),
    {
      httpMetadata: { contentType: "audio/ogg" },
      customMetadata: {
        name: "Synthetic recording",
        origin: "local",
        format: "ogg",
        tenantId: String(tenantId),
      },
    },
  );
}

async function seedMutatedWidgetConfiguration() {
  await env.DB.prepare(
    "UPDATE user_my_day_widgets SET layout=?,updated_at='2026-12-13' WHERE principal_id=?",
  )
    .bind(
      JSON.stringify({
        widgets: ["agenda", "tasks"],
        synthetic: true,
        config: { agenda: { weekStartsOn: 1 }, tasks: { compact: true } },
      }),
      principal,
    )
    .run();
}

async function persistedData() {
  const [page, pageFiles, widgets, bookings, audio, attachment] =
    await Promise.all([
      env.DB.prepare(
        "SELECT content_json,title,version FROM pages WHERE id='lifecycle-page'",
      ).first<{ content_json: string; title: string; version: number }>(),
      env.DB.prepare(
        "SELECT id,storage_key,file_name,mime_type,size FROM page_files WHERE page_id='lifecycle-page' ORDER BY id",
      ).all<{
        id: string;
        storage_key: string;
        file_name: string;
        mime_type: string;
        size: number;
      }>(),
      env.DB.prepare(
        "SELECT layout FROM user_my_day_widgets WHERE principal_id=?",
      )
        .bind(principal)
        .first<{ layout: string }>(),
      env.DB.prepare(
        "SELECT id,customer_name,status,version FROM tenant_bookings WHERE tenant_id=? ORDER BY id",
      )
        .bind(tenantId)
        .all<{
          id: string;
          customer_name: string;
          status: string;
          version: number;
        }>(),
      env.DOCUMENTS.get(recordingKey),
      env.DOCUMENTS.get(attachmentKey),
    ]);
  return {
    page: page ? [page.title, page.version, page.content_json] : null,
    pageFiles: pageFiles.results,
    widgets: widgets?.layout,
    bookings: bookings.results,
    recording: audio
      ? {
          bytes: Array.from(new Uint8Array(await audio.arrayBuffer())),
          contentType: audio.httpMetadata?.contentType,
          metadata: audio.customMetadata,
        }
      : null,
    attachment: attachment
      ? {
          bytes: Array.from(new Uint8Array(await attachment.arrayBuffer())),
          contentType: attachment.httpMetadata?.contentType,
        }
      : null,
  };
}

type FixtureBackup = {
  page: Record<string, unknown>;
  pageFiles: Record<string, unknown>[];
  widgets: Record<string, unknown>;
  bookings: Record<string, unknown>[];
  attachment: { bytes: Uint8Array; contentType?: string };
  recording: {
    bytes: Uint8Array;
    contentType?: string;
    customMetadata?: Record<string, string>;
  };
};

async function captureSyntheticBackup(): Promise<FixtureBackup> {
  const [page, pageFiles, widgets, bookings, attachment, recording] =
    await Promise.all([
      env.DB.prepare("SELECT * FROM pages WHERE id='lifecycle-page'").first(),
      env.DB.prepare(
        "SELECT * FROM page_files WHERE page_id='lifecycle-page'",
      ).all(),
      env.DB.prepare("SELECT * FROM user_my_day_widgets WHERE principal_id=?")
        .bind(principal)
        .first(),
      env.DB.prepare(
        "SELECT * FROM tenant_bookings WHERE tenant_id=? ORDER BY id",
      )
        .bind(tenantId)
        .all(),
      env.DOCUMENTS.get(attachmentKey),
      env.DOCUMENTS.get(recordingKey),
    ]);
  if (!page || !widgets || !attachment || !recording)
    throw new Error("Synthetic backup fixture is incomplete");
  return {
    page,
    pageFiles: pageFiles.results,
    widgets,
    bookings: bookings.results,
    attachment: {
      bytes: new Uint8Array(await attachment.arrayBuffer()),
      contentType: attachment.httpMetadata?.contentType,
    },
    recording: {
      bytes: new Uint8Array(await recording.arrayBuffer()),
      contentType: recording.httpMetadata?.contentType,
      customMetadata: recording.customMetadata,
    },
  };
}

async function restoreTableRows(
  table: string,
  rows: Record<string, unknown>[],
) {
  for (const row of rows) {
    const columns = Object.keys(row);
    await env.DB.prepare(
      `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
    )
      .bind(...columns.map((column) => row[column]))
      .run();
  }
}

async function restoreSyntheticBackup(backup: FixtureBackup) {
  await restoreTableRows("pages", [backup.page]);
  await restoreTableRows("page_files", backup.pageFiles);
  await restoreTableRows("user_my_day_widgets", [backup.widgets]);
  await restoreTableRows("tenant_bookings", backup.bookings);
  await env.DOCUMENTS.put(attachmentKey, backup.attachment.bytes, {
    httpMetadata: { contentType: backup.attachment.contentType },
  });
  await env.DOCUMENTS.put(recordingKey, backup.recording.bytes, {
    httpMetadata: { contentType: backup.recording.contentType },
    customMetadata: backup.recording.customMetadata,
  });
}

it("upgrades, disables, reinstalls and preserves personal data for each first-party screen", async () => {
  await seedWorkspace();
  await seedMutatedWidgetConfiguration();
  const expectedData = await persistedData();
  expect(expectedData.page?.[2]).toContain("persist me");
  expect(expectedData.pageFiles).toMatchObject([
    {
      id: "lifecycle-attachment",
      file_name: "brief.txt",
      mime_type: "text/plain",
      size: 20,
    },
  ]);
  expect(expectedData.widgets).toContain('"tasks"');
  expect(expectedData.bookings).toEqual([
    {
      id: "lifecycle-booking",
      customer_name: "Synthetic Customer",
      status: "confirmed",
      version: 1,
    },
    {
      id: "lifecycle-cancelled-booking",
      customer_name: "Synthetic Cancelled Customer",
      status: "cancelled",
      version: 3,
    },
  ]);
  expect(expectedData.recording?.bytes).toEqual([79, 103, 103, 83, 1, 2, 3]);
  expect(expectedData.recording?.metadata).toMatchObject({
    name: "Synthetic recording",
    origin: "local",
    format: "ogg",
    tenantId: String(tenantId),
  });
  expect(expectedData.attachment?.bytes).toEqual(
    Array.from(new TextEncoder().encode("synthetic attachment")),
  );
  const backup = await captureSyntheticBackup();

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
    const oldEntry = "export function render(root){root.textContent='legacy';}";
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
      "UPDATE studio_extension_installations SET version='1.0.0',enabled=1,manifest=? WHERE tenant_id=? AND id=?",
    )
      .bind(oldManifest, tenant, id)
      .run();

    // Force the final installation write to fail after any extension object
    // provisioning writes have run. The D1 batch must restore the old install.
    await env.DB.prepare(
      `CREATE TRIGGER fail_personal_plugin_upgrade BEFORE UPDATE ON studio_extension_installations
       WHEN OLD.version='1.0.0' AND NEW.version='2.0.0'
       BEGIN SELECT RAISE(ABORT,'synthetic upgrade failure'); END`,
    ).run();
    const failedUpgrade = await request(`/extensions/${id}/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: "2.0.0" }),
    });
    expect(failedUpgrade.status).toBeGreaterThanOrEqual(400);
    expect(
      await env.DB.prepare(
        "SELECT version,enabled,manifest FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      )
        .bind(tenant, id)
        .first(),
    ).toEqual({ version: "1.0.0", enabled: 1, manifest: oldManifest });
    expect(await persistedData()).toEqual(expectedData);
    await env.DB.prepare("DROP TRIGGER fail_personal_plugin_upgrade").run();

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

  // A separate snapshot restore proves recovery after actual loss, rather than
  // only observing that the lifecycle operations left data untouched.
  await env.DB.prepare(
    "DELETE FROM page_files WHERE page_id='lifecycle-page'",
  ).run();
  await env.DB.prepare("DELETE FROM pages WHERE id='lifecycle-page'").run();
  await env.DB.prepare("DELETE FROM user_my_day_widgets WHERE principal_id=?")
    .bind(principal)
    .run();
  await env.DB.prepare("DELETE FROM tenant_bookings WHERE tenant_id=?")
    .bind(tenantId)
    .run();
  await env.DOCUMENTS.delete(attachmentKey);
  await env.DOCUMENTS.delete(recordingKey);
  expect(await persistedData()).toEqual({
    page: null,
    pageFiles: [],
    widgets: undefined,
    bookings: [],
    recording: null,
    attachment: null,
  });

  await restoreSyntheticBackup(backup);
  expect(await persistedData()).toEqual(expectedData);
});
