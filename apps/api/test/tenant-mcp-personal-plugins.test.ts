import { env } from "cloudflare:workers";
import { beforeEach, expect, it, vi } from "vitest";
import { CompanionRecordings } from "../src/companion/recordings";
import { CompanionSessions } from "../src/companion/sessions";
import {
  fixture,
  base,
  catalog,
  installPersonal,
  mcpResult as result,
} from "./tenant-mcp-fixture";

const myDay = "custom.personal-my-day";
const recordings = "custom.personal-companion-recordings";
const dayNames = ["ver_mi_dia", "guardar_mi_dia"];
const recordingNames = [
  "listar_mis_reuniones_grabadas",
  "consultar_reunion_grabada",
  "renombrar_reunion_grabada",
  "listar_mis_grabaciones",
  "consultar_notas_de_grabacion",
];
const companion = {
  enabled: true,
  storage: env.DOCUMENTS,
  configuration: { effectiveConfigurationFor: vi.fn() },
} as unknown as NonNullable<Parameters<typeof fixture>[3]>;

beforeEach(async () => {
  await installPersonal(myDay);
  await installPersonal(recordings);
  await env.DB.exec(
    "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id IN ('companion-recordings')",
  );
  await env.DB.exec(
    "DELETE FROM user_my_day_widgets WHERE principal_id IN ('admin','viewer')",
  );
});

it("advertises a single readable name for each grant on a mixed tenant server", async () => {
  const client = fixture("admin", true, undefined, companion);
  const names = new Map([
    ["savia_get_public_forms_556e69a55b55", "consultar_formularios_publicos"],
    ["savia_post_public_forms_72a4c0a3f4ac", "publicar_formulario"],
    ["savia_list_my_day_bookings", "ver_mis_citas"],
    ["savia_list_companion_sessions", "listar_mis_reuniones_grabadas"],
    ["savia_read_companion_session", "consultar_reunion_grabada"],
    ["savia_read_companion_recording_notes", "consultar_notas_de_grabacion"],
  ]);
  const { operations } = await catalog(client);
  const selected = operations.filter(
    (op) => op.legacyName && names.has(op.legacyName),
  );
  expect(selected).toHaveLength(names.size);
  for (const op of selected) expect(op.name).toBe(names.get(op.legacyName!));
  const created = await client.admin("POST", {
    name: "Meetings, calendar and forms",
    enabled: true,
    operations: selected.map((op) => op.id),
  });
  expect(created.status).toBe(200);
  const { data } = (await created.json()) as { data: { id: string } };
  const url = base + "/mcp/" + data.id;
  for (const modern of [false, true]) {
    const listing = result(
      (await client.mcp(url, "tools/list", {}, modern)).text,
    );
    const tools = listing.tools as {
      name: string;
      title: string;
      description: string;
      annotations: { title: string; readOnlyHint: boolean };
    }[];
    expect(tools.map((t) => t.name).sort()).toEqual([...names.values()].sort());
    expect(
      tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name),
    ).toEqual(["publicar_formulario"]);
    for (const tool of tools) {
      expect(tool.annotations.title).toEqual(tool.title);
      expect(tool.description).not.toMatch(/\/v1\/|savia_|companion/i);
      expect(tool).not.toHaveProperty("legacyName");
    }
    const read = async (name: string) =>
      result(
        (
          await client.mcp(
            url,
            "tools/call",
            { name, arguments: { query: { objectName: "tickets" } } },
            modern,
          )
        ).text,
      );
    const current = await read("consultar_formularios_publicos");
    expect(current.isError).not.toBe(true);
    expect(await read("savia_get_public_forms_556e69a55b55")).toEqual(current);
  }
});

it("lists version-pinned personal plugin presets and serves only explicitly selected OAuth operations", async () => {
  const admin = fixture("admin", true, undefined, companion);
  const data = await catalog(admin);
  const operations = data.operations.filter(
    (op) => op.plugin === myDay || op.plugin === recordings,
  );
  for (const [plugin, names] of [
    [myDay, dayNames],
    [recordings, recordingNames],
  ] as const) {
    const selected = operations.filter((op) => op.plugin === plugin);
    expect(selected.map((op) => op.name)).toEqual(
      expect.arrayContaining([...names]),
    );
    const installed = await env.DB.prepare(
      "SELECT version FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id=?",
    )
      .bind(plugin)
      .first<{ version: string }>();
    expect(installed).toBeTruthy();
    for (const op of selected) {
      expect(op.id).toContain(plugin);
      expect(op.id).toContain(installed!.version);
      expect(op.public).toBe(false);
    }
    expect(data.presets).toContainEqual(
      expect.objectContaining({
        plugin,
        operations: selected.filter((op) => !op.write).map((op) => op.id),
      }),
    );
  }
  const readDay = operations.find((op) => op.name === dayNames[0])!;
  const saveDay = operations.find((op) => op.name === dayNames[1])!;
  const listSessions = operations.find((op) => op.name === recordingNames[0])!;
  expect(readDay.write).toBe(false);
  expect(saveDay.write).toBe(true);
  expect(
    (
      await admin.admin("POST", {
        name: "Public personal data",
        access: "public",
        enabled: true,
        operations: [readDay.id],
      })
    ).status,
  ).toBe(400);
  const created = await admin.admin("POST", {
    name: "Personal tools",
    handle: "personal-tools",
    enabled: true,
    operations: [readDay.id, saveDay.id, listSessions.id],
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const { data: server } = (await created.json()) as { data: { id: string } };
  const url = base + "/mcp/personal-tools/" + server.id;
  const list = async (client = admin) =>
    result((await client.mcp(url, "tools/list", {}, true)).text).tools as {
      name: string;
      annotations: { readOnlyHint: boolean };
    }[];
  const listed = await list();
  const names = listed.map((tool) => tool.name);
  expect(listSessions.legacyName).toBe("savia_list_companion_sessions");
  expect(JSON.stringify(listed)).not.toContain("savia_");
  expect(listed).toContainEqual(
    expect.objectContaining({
      name: listSessions.name,
      description: expect.stringContaining("mis reuniones grabadas"),
      title: "Listar mis reuniones grabadas",
      _meta: expect.objectContaining({
        "openai/toolInvocation/invoking": "Buscando tus reuniones grabadas…",
        "openai/toolInvocation/invoked": "Tus reuniones grabadas",
      }),
      annotations: expect.objectContaining({
        title: "Listar mis reuniones grabadas",
        readOnlyHint: true,
      }),
    }),
  );
  expect(readDay).toMatchObject({ title: "Ver mis widgets de Mi día" });
  expect(names.sort()).toEqual(
    [readDay.name, saveDay.name, listSessions.name].sort(),
  );
  expect(
    (await list(fixture("admin", false, undefined, companion)))
      .map((t) => t.name)
      .sort(),
  ).toEqual([readDay.name, listSessions.name].sort());
  expect(
    (await admin.mcp(url, "tools/call", { name: recordingNames[1] })).text,
  ).toContain("Tool unavailable");
  expect(
    (await fixture("other", true, undefined, companion).mcp(url, "tools/list"))
      .status,
  ).toBe(403);
  const read = await admin.mcp(url, "tools/call", { name: readDay.name });
  const old = await admin.mcp(
    url,
    "tools/call",
    { name: "savia_read_my_day_widgets" },
    true,
  );
  expect(result(old.text).isError).not.toBe(true);
  expect(result(old.text).content).toEqual(result(read.text).content);
  const oldWrite = await fixture("admin", false, undefined, companion).mcp(
    url,
    "tools/call",
    { name: "savia_save_my_day_widgets" },
  );
  expect(oldWrite.text).toContain("Tool unavailable");
  expect(
    (
      await admin.mcp(url, "tools/call", {
        name: "savia_read_companion_session",
      })
    ).text,
  ).toContain("Tool unavailable");
  const layout = JSON.parse(result(read.text).content[0].text).data;
  const revision = JSON.parse(result(read.text).content[0].text).revision;
  expect(layout.version).toBe(1);
  expect(revision).toMatch(/^[a-f0-9]{64}$/);
  const save = (apiBasePath: string) => ({
    name: saveDay.name,
    arguments: {
      body: {
        revision,
        layout: {
          version: 1,
          widgets: [
            {
              id: "tickets",
              kind: "summary",
              collection: "tickets",
              apiBasePath,
            },
          ],
        },
      },
    },
  });
  const forbidden = await admin.mcp(url, "tools/call", save("/v1/studio/9472"));
  expect(result(forbidden.text).isError).toBe(true);
  const saved = await admin.mcp(url, "tools/call", save("/v1/studio/9471"));
  expect(result(saved.text).isError).not.toBe(true);
  const viewer = fixture("viewer", true, undefined, companion);
  const viewerRead = await viewer.mcp(url, "tools/call", {
    name: readDay.name,
  });
  expect(result(viewerRead.text).content[0].text).not.toContain("tickets");
  expect(
    (
      await fixture("admin", false, undefined, companion).mcp(
        url,
        "tools/call",
        save("/v1/studio/9471"),
      )
    ).text,
  ).toContain("Tool unavailable");

  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(myDay)
    .run();
  expect(
    (await admin.mcp(url, "tools/call", { name: "savia_read_my_day_widgets" }))
      .text,
  ).toContain("Tool unavailable");
  expect(
    (await admin.mcp(url, "tools/call", { name: readDay.name })).text,
  ).toContain("Tool unavailable");
  expect(
    (await catalog(admin)).operations.some((op) => op.plugin === myDay),
  ).toBe(false);

  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'companion-recordings',0,NULL)",
  ).run();
  expect(
    (await admin.mcp(url, "tools/call", { name: listSessions.name })).text,
  ).toContain("Tool unavailable");
  expect(
    (await catalog(admin)).operations.some((op) => op.plugin === recordings),
  ).toBe(false);
});

it("keeps recording calls private and rejects stale releases or unavailable storage", async () => {
  const admin = fixture("admin", true, undefined, companion);
  const data = await catalog(admin);
  const ops = data.operations.filter((op) => op.plugin === recordings);
  const find = (name: string) => ops.find((op) => op.name === name)!;
  const created = await admin.admin("POST", {
    name: "Recordings",
    handle: "recordings",
    enabled: true,
    operations: ops.map((op) => op.id),
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const { data: server } = (await created.json()) as { data: { id: string } };
  const url = base + "/mcp/recordings/" + server.id;
  const sessions = new CompanionSessions(env.DOCUMENTS);
  const owner = { ownerId: "admin", tenantId: 9471, requireTenant: true };
  const id = "10000000-0000-4000-8000-000000000011";
  const foreign = "10000000-0000-4000-8000-000000000012";
  const peer = "10000000-0000-4000-8000-000000000013";
  for (const [scope, sessionId] of [
    [owner, id],
    [{ ...owner, tenantId: 9472 }, foreign],
    [{ ...owner, ownerId: "viewer" }, peer],
  ] as const) {
    await sessions.create(scope, {
      id: sessionId,
      name: "Private meeting",
      sources: ["microphone"],
      consent: true,
    });
  }
  await sessions.mutate(owner, id, (manifest) => {
    manifest.job.transcripts["microphone:0"] = {
      source: "microphone",
      text: "Saved transcript",
      model: "private-model",
      durationSeconds: 10,
    };
    return manifest;
  });
  const call = async (name: string, args: unknown = {}, client = admin) =>
    result(
      (await client.mcp(url, "tools/call", { name, arguments: args })).text,
    );
  const list = await call(find(recordingNames[0]).name);
  expect(list.isError).not.toBe(true);
  expect(await call("savia_list_companion_sessions")).toEqual(list);
  expect(JSON.stringify(list)).not.toMatch(
    /Saved transcript|private-model|runId|audio|tenantId/i,
  );
  const detail = await call(find(recordingNames[1]).name, { path: { id } });
  expect(JSON.stringify(detail)).toContain("Saved transcript");
  expect(JSON.stringify(detail)).not.toMatch(
    /private-model|runId|sha256|lease/i,
  );
  for (const other of [foreign, peer]) {
    expect(
      (await call(find(recordingNames[1]).name, { path: { id: other } }))
        .isError,
    ).toBe(true);
    expect(
      (
        await call(find(recordingNames[2]).name, {
          path: { id: other },
          body: { name: "Forbidden" },
        })
      ).isError,
    ).toBe(true);
  }
  expect(
    (
      await call(
        find(recordingNames[1]).name,
        { path: { id } },
        fixture("viewer", true, undefined, companion),
      )
    ).isError,
  ).toBe(true);
  const ownerHash = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode("admin")),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const legacyId = "10000000-0000-4000-8000-000000000014";
  const key = "companion/samples/" + ownerHash + "/" + legacyId + ".ogg";
  await env.DOCUMENTS.put(key, "private audio bytes", {
    customMetadata: {
      id: legacyId,
      tenantId: "9471",
      source: "upload",
      format: "ogg",
      createdAt: "2026-01-01T00:00:00.000Z",
      sha256: "a".repeat(64),
      name: "Legacy recording",
    },
  });
  await new CompanionRecordings(env.DOCUMENTS).storeNotes(owner, legacyId, {
    transcript: {
      text: "Legacy transcript",
      source: "upload",
      model: "private-model",
      durationSeconds: null,
    },
    summary: null,
    language: "auto",
  } as never);
  const legacyList = await call(find(recordingNames[3]).name);
  expect(JSON.stringify(legacyList)).toContain("Legacy recording");
  expect(JSON.stringify(legacyList)).not.toMatch(
    /private audio bytes|sha256|private-model/,
  );
  const notes = await call(find(recordingNames[4]).name, {
    path: { id: legacyId },
  });
  expect(JSON.stringify(notes)).toContain("Legacy transcript");
  expect(JSON.stringify(notes)).not.toMatch(
    /private audio bytes|sha256|private-model/,
  );
  expect(
    (
      await call(
        find(recordingNames[4]).name,
        { path: { id: legacyId } },
        fixture("viewer", true, undefined, companion),
      )
    ).isError,
  ).toBe(true);
  const jobsBefore = await env.DOCUMENTS.list({
    prefix: "companion/session-jobs/",
  });
  await call(find(recordingNames[4]).name, { path: { id: legacyId } });
  const jobsAfter = await env.DOCUMENTS.list({
    prefix: "companion/session-jobs/",
  });
  expect(jobsAfter.objects.map((item) => item.key)).toEqual(
    jobsBefore.objects.map((item) => item.key),
  );
  const disabled = fixture("admin", true, undefined, {
    ...companion,
    enabled: false,
  });
  const noStorage = fixture("admin", true, undefined, {
    ...companion,
    storage: undefined,
  });
  for (const client of [disabled, noStorage]) {
    expect(
      (await catalog(client)).operations.some((op) => op.plugin === recordings),
    ).toBe(false);
    expect(
      (await call(find(recordingNames[1]).name, { path: { id } }, client))
        .isError,
    ).toBe(true);
  }
  const row = await env.DB.prepare(
    "SELECT manifest,store_json FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id=? ORDER BY version DESC LIMIT 1",
  )
    .bind(recordings)
    .first<{ manifest: string; store_json: string }>();
  const manifest = JSON.stringify({
    ...JSON.parse(row!.manifest),
    version: "9.9.9",
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471',?,'9.9.9',?,?,'export default {}','test',17)",
    ).bind(recordings, manifest, row!.store_json),
    env.DB.prepare(
      "UPDATE studio_extension_installations SET version='9.9.9',manifest=? WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(manifest, recordings),
  ]);
  expect(
    (await call(find(recordingNames[1]).name, { path: { id } })).isError,
  ).toBe(true);
  const updated = (await catalog(admin)).operations.filter(
    (op) => op.plugin === recordings,
  );
  expect(updated.every((op) => op.id.includes("9.9.9"))).toBe(true);
  expect(updated.map((op) => op.id)).not.toContain(find(recordingNames[1]).id);
  await env.DB.exec("UPDATE tenants SET is_active=0 WHERE id=9471");
  try {
    expect((await admin.mcp(url, "tools/list")).status).toBe(404);
  } finally {
    await env.DB.exec("UPDATE tenants SET is_active=1 WHERE id=9471");
  }
});
