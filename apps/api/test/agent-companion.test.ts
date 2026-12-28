import { env } from "cloudflare:workers";
import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import type { AppActor } from "../src/auth/types";
import { requireOAuthScope } from "../src/auth/oauth-resource";
import { CompanionSessions } from "../src/companion/sessions";
import { CompanionRecordings } from "../src/companion/recordings";
import { companionTools } from "../src/tenant-mcp/companion-tools";
import { find, run } from "./agent-fixture";

const owner = { ownerId: "admin", tenantId: 9471, requireTenant: true };
const id = "10000000-0000-4000-8000-000000000001";
const foreign = "10000000-0000-4000-8000-000000000002";
const peer = "10000000-0000-4000-8000-000000000003";
const runId = "10000000-0000-4000-8000-000000000004";
const access = { path: { id } };
const create = (
  sessions: CompanionSessions,
  scope: typeof owner,
  sessionId: string,
) =>
  sessions.create(scope, {
    id: sessionId,
    name: "Private meeting",
    sources: ["microphone"],
    consent: true,
  });

function appFor(
  options: {
    id?: string;
    write?: boolean;
    enabled?: boolean;
    storage?: boolean;
  } = {},
) {
  const scopes = [
    "savia.api.read",
    ...(options.write ? ["savia.api.write"] : []),
  ];
  const principal = options.id ?? "admin";
  const actor = {
    principal: { id: principal, isActive: true },
    credential: { kind: "oauth", scopes },
    globalRoles: [],
    memberships: [
      {
        tenantId: 9471,
        isActive: true,
        role: principal === "admin" ? "tenant_admin" : "viewer",
      },
      ...(principal === "admin"
        ? [{ tenantId: 9472, isActive: true, role: "tenant_admin" }]
        : []),
    ],
  } as AppActor;
  const args: Parameters<typeof createApp> = [
    env.DB,
    env.DOCUMENTS,
    undefined,
    {
      authenticate: async (request) => {
        requireOAuthScope({ scopes: new Set(scopes) } as never, request);
        return actor;
      },
    },
  ];
  args[25] = {
    enabled: options.enabled ?? true,
    storage: options.storage === false ? undefined : env.DOCUMENTS,
    configuration: {
      effectiveConfigurationFor: vi.fn(async () => ({ model: "test/model" })),
      activeTenantFor: vi.fn(async () => 9472),
    },
  };
  return createApp(...args);
}

beforeEach(async () => {
  const id = "custom.personal-companion-recordings";
  await env.DB.prepare(
    "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id='companion-recordings'",
  ).run();
  await env.DB.prepare(
    "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(id)
    .run();
  await env.DB.prepare(
    "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(id)
    .run();
  await env.DB.prepare(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) SELECT 'tenant:9471',id,version,manifest,store_json,entry_js,sha256,size_bytes FROM personal_screen_defaults WHERE id=?",
  )
    .bind(id)
    .run();
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) SELECT 'tenant:9471',id,version,manifest,1 FROM personal_screen_defaults WHERE id=?",
  )
    .bind(id)
    .run();
});

it("gates discovery on the installed workspace feature, server storage and write grant", async () => {
  expect(companionTools(false)).toEqual([]);
  expect(companionTools(true, "my-day")).toEqual([]);
  const reader = appFor();
  expect(
    (await find(reader, "?name=savia_list_companion_sessions")).total,
  ).toBe(1);
  expect(
    (await find(reader, "?name=savia_rename_companion_session")).total,
  ).toBe(0);
  expect(
    (
      await run(reader, "write", "savia_rename_companion_session", {
        ...access,
        body: { name: "Changed" },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await find(
        appFor({ write: true }),
        "?name=savia_rename_companion_session",
      )
    ).total,
  ).toBe(1);
  expect(
    (
      await find(
        appFor({ storage: false }),
        "?name=savia_list_companion_sessions",
      )
    ).total,
  ).toBe(0);
  expect(
    (
      await find(
        appFor({ enabled: false }),
        "?name=savia_list_companion_sessions",
      )
    ).total,
  ).toBe(0);
  await env.DB.prepare(
    "UPDATE workspace_options SET enabled=0 WHERE tenant_id=9471 AND option_id='companion-recordings'",
  ).run();
  await env.DB.prepare(
    "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'companion-recordings',0,NULL)",
  ).run();
  expect(
    (await find(reader, "?name=savia_list_companion_sessions")).total,
  ).toBe(0);
});

it("pins the workspace and principal for reads and renames without scheduling processing", async () => {
  const sessions = new CompanionSessions(env.DOCUMENTS);
  await create(sessions, owner, id);
  await create(sessions, { ...owner, tenantId: 9472 }, foreign);
  await create(sessions, { ...owner, ownerId: "viewer" }, peer);
  await sessions.mutate(owner, id, (manifest) => {
    manifest.job.status = "queued";
    manifest.job.runId = runId;
    manifest.job.transcripts["microphone:0"] = {
      source: "microphone",
      text: "Saved transcript",
      model: "private-model",
      durationSeconds: 10,
    };
    return manifest;
  });
  const app = appFor({ write: true });
  const list = await run(app, "read", "savia_list_companion_sessions");
  expect(list.status).toBe(200);
  const page = ((await list.json()) as { data: { sessions: unknown[] } }).data;
  expect(page.sessions).toHaveLength(1);
  expect(JSON.stringify(page)).not.toMatch(
    /Saved transcript|private-model|runId|"chunks"|tenantId/i,
  );
  const before = await env.DOCUMENTS.list({
    prefix: "companion/session-jobs/",
  });
  const detail = await run(app, "read", "savia_read_companion_session", access);
  expect(detail.status).toBe(200);
  const body = await detail.text();
  expect(body).toContain("Saved transcript");
  expect(body).not.toMatch(/private-model|runId|sha256|lease|summaryWork/);
  const after = await env.DOCUMENTS.list({ prefix: "companion/session-jobs/" });
  expect(after.objects.map((o) => o.key)).toEqual(
    before.objects.map((o) => o.key),
  );
  for (const other of [foreign, peer]) {
    const result = await run(app, "read", "savia_read_companion_session", {
      path: { id: other },
    });
    expect(result.status).not.toBe(200);
    expect(
      (
        await run(app, "write", "savia_rename_companion_session", {
          path: { id: other },
          body: { name: "Forbidden" },
        })
      ).status,
    ).not.toBe(200);
  }
  expect(
    (
      await run(
        appFor({ id: "viewer", write: true }),
        "read",
        "savia_read_companion_session",
        access,
      )
    ).status,
  ).not.toBe(200);
  expect(
    (
      await run(app, "write", "savia_rename_companion_session", {
        ...access,
        body: { name: "Changed", tenantId: 9472 },
      })
    ).status,
  ).not.toBe(200);
  expect(
    (
      await run(app, "write", "savia_rename_companion_session", {
        ...access,
        body: { name: "  Changed  " },
      })
    ).status,
  ).toBe(200);
  expect((await sessions.get(owner, id)).name).toBe("Changed");
  expect((await sessions.get({ ...owner, tenantId: 9472 }, foreign)).name).toBe(
    "Private meeting",
  );
});

async function ownerHash(value: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

it("projects legacy metadata and saved notes without audio or provider identifiers", async () => {
  const prefix = "companion/samples/" + (await ownerHash("admin")) + "/";
  const metadata = {
    id,
    tenantId: "9471",
    source: "upload",
    format: "ogg",
    createdAt: "2026-01-01T00:00:00.000Z",
    sha256: "a".repeat(64),
    name: "Legacy",
  };
  await env.DOCUMENTS.put(prefix + id + ".ogg", "fake audio bytes", {
    customMetadata: metadata,
  });
  await env.DOCUMENTS.put(prefix + foreign + ".ogg", "fake audio bytes", {
    customMetadata: { ...metadata, id: foreign, tenantId: "9472" },
  });
  const notes = {
    transcript: {
      text: "Legacy transcript",
      source: "upload",
      model: "private-model",
      durationSeconds: null,
    },
    summary: null,
    language: "auto",
  };
  await new CompanionRecordings(env.DOCUMENTS).storeNotes(
    owner,
    id,
    notes as never,
  );
  const app = appFor();
  const listing = await run(app, "read", "savia_list_companion_recordings");
  expect(listing.status).toBe(200);
  const text = await listing.text();
  expect(text).toContain("Legacy");
  expect(text).not.toMatch(
    /sha256|fake audio|tenantId|private-model|10000000-0000-4000-8000-000000000002/,
  );
  const result = await run(
    app,
    "read",
    "savia_read_companion_recording_notes",
    access,
  );
  expect(result.status).toBe(200);
  const content = await result.text();
  expect(content).toContain("Legacy transcript");
  expect(content).not.toContain("private-model");
  expect(
    (
      await run(app, "read", "savia_read_companion_recording_notes", {
        path: { id: foreign },
      })
    ).status,
  ).not.toBe(200);
});

it("pages legacy recordings using only owned identifiers and bounds foreign scans", async () => {
  const prefix = "companion/samples/" + (await ownerHash("admin")) + "/";
  const metadata = {
    tenantId: "9471",
    source: "upload",
    format: "ogg",
    createdAt: "2026-01-01T00:00:00.000Z",
    sha256: "a".repeat(64),
  };
  const ids = Array.from(
    { length: 51 },
    (_, i) => `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
  for (const recordingId of ids) {
    await env.DOCUMENTS.put(prefix + recordingId + ".ogg", "audio", {
      customMetadata: { ...metadata, id: recordingId },
    });
  }
  const recordings = new CompanionRecordings(env.DOCUMENTS);
  const first = await recordings.listScoped(owner);
  expect(first.recordings).toHaveLength(50);
  expect(first.cursor).toBe(first.recordings.at(-1)!.id);
  const second = await recordings.listScoped(owner, first.cursor!);
  const found = [...first.recordings, ...second.recordings].map((r) => r.id);
  expect(ids.every((recordingId) => found.includes(recordingId))).toBe(true);
  expect(found).not.toContain(foreign);
  expect(second.cursor).toBeNull();
  await expect(
    recordings.listScoped(owner, "opaque-storage-cursor"),
  ).rejects.toMatchObject({
    code: "INVALID_REQUEST",
  });

  let calls = 0;
  const list = vi.fn(async ({ prefix }: { prefix: string }) => {
    calls++;
    return {
      objects: Array.from({ length: 50 }, (_, i) => ({
        key: prefix + String(calls * 50 + i).padStart(8, "0") + ".ogg",
        customMetadata: { tenantId: "9472" },
        size: 1,
      })),
      truncated: true,
    };
  });
  const bounded = new CompanionRecordings({ list } as unknown as R2Bucket);
  await expect(bounded.listScoped(owner)).rejects.toMatchObject({
    code: "STORAGE_UNAVAILABLE",
  });
  expect(list).toHaveBeenCalledTimes(4);
  const repeated = vi.fn(async ({ prefix }: { prefix: string }) => ({
    objects: [
      {
        key: prefix + "same.ogg",
        customMetadata: { tenantId: "9472" },
        size: 1,
      },
    ],
    truncated: true,
  }));
  await expect(
    new CompanionRecordings({
      list: repeated,
    } as unknown as R2Bucket).listScoped(owner),
  ).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
  expect(repeated).toHaveBeenCalledTimes(2);
});
