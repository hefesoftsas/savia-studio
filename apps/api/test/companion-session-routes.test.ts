import { requireOAuthScope } from "../src/auth/oauth-resource";
import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { describe, expect, it, vi } from "vitest";
import { registerCompanionRoutes } from "../src/companion/routes";
import { CompanionSessions } from "../src/companion/sessions";
import { CompanionSessionJobs } from "../src/companion/session-jobs";
import { CompanionError, CompanionService } from "../src/companion/service";
import {
  authenticationErrorResponse,
  authenticationMiddleware,
} from "../src/auth/middleware";
import type { Authenticator } from "../src/auth/types";
import { AuthenticationError } from "../src/auth/types";
import { requiredRecordingScope } from "../src/auth/recording-scope-policy";
import { authorizePersonalApiKeyRequest } from "../src/auth/personal-api-key-policy";
import type { RecordingScope } from "../src/auth/personal-api-keys";
import { opusFixture } from "./fixtures/companion-tone";

function workspaceAuthenticator(
  scopes = ["recordings:read", "recordings:upload", "recordings:process"],
  ownerId = "session-route-member",
): Authenticator {
  return {
    async authenticate(request) {
      requireOAuthScope(
        { scopes: new Set(scopes) } as Parameters<typeof requireOAuthScope>[0],
        request,
      );
      return {
        principal: {
          id: ownerId,
          issuer: "savia:better-auth",
          subject: ownerId,
          email: "member@savia.test",
          displayName: "Session Route Member",
          isActive: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        credential: { kind: "oauth", scopes },
        globalRoles: [],
        memberships: [101, 202].map((tenantId) => ({
          id: `membership-${tenantId}`,
          principalId: ownerId,
          tenantId,
          agencyId: tenantId,
          tenantName: `Workspace ${tenantId}`,
          tenantSlug: `workspace-${tenantId}`,
          role: "viewer",
          isActive: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        })),
      };
    },
  };
}

function app(
  service: CompanionService,
  scopes?: string[],
  storage = env.DOCUMENTS,
  ownerId = "session-route-member",
  recordingEnabled = true,
) {
  const result = new OpenAPIHono();
  result.onError((error) =>
    error instanceof AuthenticationError
      ? authenticationErrorResponse(error)
      : Response.json({ error: { code: "ERROR" } }, { status: 500 }),
  );
  result.use(
    "/v1/companion/*",
    authenticationMiddleware(
      {} as D1Database,
      workspaceAuthenticator(scopes, ownerId),
    ),
  );
  registerCompanionRoutes(result, {
    enabled: true,
    recordingEnabled: async () => recordingEnabled,
    storage,
    service,
    configuration: {
      effectiveConfigurationFor: async () => ({
        apiKey: "test-key",
        model: "test/summary",
      }),
      effectiveConfigurationForTenant: async (_ownerId, tenantId) => ({
        apiKey: `tenant-${tenantId}-key`,
        model: "test/summary",
        transcriptionModel: "test/transcription",
      }),
      activeTenantFor: async () => 101,
    },
  });
  return result;
}

const tenantHeaders = (tenantId: number) => ({
  "x-savia-tenant-id": String(tenantId),
  "x-savia-tenant-slug": `workspace-${tenantId}`,
});

describe("Companion long recording routes", () => {
  it("confirms an existing upload after its title changes without requiring read scope", async () => {
    const instance = app(new CompanionService(), ["recordings:upload"]);
    const sessions = new CompanionSessions(env.DOCUMENTS);
    const access = {
      ownerId: "session-route-member",
      tenantId: 101,
      requireTenant: true,
    };
    const input = {
      id: crypto.randomUUID(),
      name: "Draft on device",
      sources: ["microphone"],
      consent: true,
    };
    const create = (body = input) =>
      instance.request("/v1/companion/sessions", {
        method: "POST",
        headers: { ...tenantHeaders(101), "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    try {
      expect((await create()).status).toBe(200);
      const renamed = await instance.request(
        `/v1/companion/sessions/${input.id}`,
        {
          method: "PATCH",
          headers: {
            ...tenantHeaders(101),
            "content-type": "application/json",
          },
          body: JSON.stringify({ name: "Budget review" }),
        },
      );
      expect(renamed.status).toBe(200);
      const metadata = await renamed.json();
      expect(metadata).toMatchObject({ id: input.id, name: "Budget review" });
      for (const field of ["job", "markers", "tasks"])
        expect(metadata).not.toHaveProperty(field);
      const retry = await create();
      expect(retry.status).toBe(200);
      await expect(retry.json()).resolves.toMatchObject({
        id: input.id,
        name: "Budget review",
        state: "uploading",
      });

      const data = btoa(
        Array.from(opusFixture(), (byte) => String.fromCharCode(byte)).join(""),
      );
      await sessions.putChunk(access, input.id, {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        audio: { data, format: "ogg" },
      });
      await sessions.finalize(access, input.id, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      const recovery = await create();
      expect(recovery.status).toBe(200);
      const body = await recovery.json();
      expect(body).toMatchObject({
        id: input.id,
        name: "Budget review",
        state: "ready",
        chunks: [{ source: "microphone", sequence: 0 }],
      });
      expect(body).not.toHaveProperty("job");
      const conflict = await create({ ...input, sources: ["system"] });
      expect(conflict.status).toBe(409);
      await expect(conflict.json()).resolves.toMatchObject({
        error: { code: "SESSION_CONFLICT" },
      });
    } finally {
      await sessions.remove(access, input.id);
    }
  });

  it("queues, persists transcript and summary, answers with evidence, and enforces tenant access", async () => {
    const fixture = opusFixture();
    const audioData = btoa(
      Array.from(fixture, (byte) => String.fromCharCode(byte)).join(""),
    );
    const service = {
      sttModel: "test/transcription",
      async transcribe(_config: unknown, input: { source: string }) {
        return {
          text: "The budget is 45 dollars.",
          source: input.source,
          model: "test/transcription",
          durationSeconds: 0.1,
        };
      },
      async summarize() {
        return {
          summary: "The budget is 45 dollars.",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
      async answer() {
        return {
          answer: "The budget is 45 dollars.",
          insufficientEvidence: false,
        };
      },
    } as unknown as CompanionService;
    const instance = app(service);
    const sessions = new CompanionSessions(env.DOCUMENTS);
    const id = crypto.randomUUID();
    const headers = {
      ...tenantHeaders(101),
      "content-type": "application/json",
    };
    const create = await instance.request("/v1/companion/sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        name: "Budget meeting",
        sources: ["microphone"],
        consent: true,
      }),
    });
    expect(create.status).toBe(200);
    await expect(create.json()).resolves.toMatchObject({
      id,
      state: "uploading",
    });

    const upload = await instance.request(
      `/v1/companion/sessions/${id}/chunks`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          source: "microphone",
          sequence: 0,
          startSeconds: 0,
          audio: { data: audioData, format: "ogg" },
        }),
      },
    );
    expect(upload.status).toBe(200);
    const finalize = await instance.request(
      `/v1/companion/sessions/${id}/finalize`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ expectedChunks: 1, durationSeconds: 1 }),
      },
    );
    expect(finalize.status).toBe(200);

    const queued = await instance.request(
      `/v1/companion/sessions/${id}/notes`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ consent: true }),
      },
    );
    expect(queued.status).toBe(200);
    await expect(queued.json()).resolves.toMatchObject({
      job: { status: "queued" },
    });

    const engine = new CompanionSessionJobs(
      sessions,
      service,
      async (_ownerId, tenantId) => ({
        apiKey: `tenant-${tenantId}-key`,
        model: "test/summary",
      }),
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      if (
        (
          await sessions.get(
            {
              ownerId: "session-route-member",
              tenantId: 101,
              requireTenant: true,
            },
            id,
          )
        ).job.status === "complete"
      )
        break;
      await engine.processOne();
    }
    const uploadOnly = app(service, ["recordings:upload"]);
    const duplicateCreate = await uploadOnly.request("/v1/companion/sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        name: "Budget meeting",
        sources: ["microphone"],
        consent: true,
      }),
    });
    expect(duplicateCreate.status).toBe(200);
    expect(await duplicateCreate.json()).not.toHaveProperty("job");
    expect(
      (
        await uploadOnly.request(`/v1/companion/sessions/${id}`, {
          headers: tenantHeaders(101),
        })
      ).status,
    ).toBe(403);
    const get = await instance.request(`/v1/companion/sessions/${id}`, {
      headers: tenantHeaders(101),
    });
    expect(get.status).toBe(200);
    await expect(get.json()).resolves.toMatchObject({
      state: "ready",
      job: {
        status: "complete",
        transcripts: { "microphone:0": { text: "The budget is 45 dollars." } },
        summary: { summary: "The budget is 45 dollars." },
      },
    });

    const question = await instance.request(
      `/v1/companion/sessions/${id}/questions`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          question: "What is the budget?",
          consent: true,
        }),
      },
    );
    expect(question.status).toBe(200);
    await expect(question.json()).resolves.toMatchObject({
      answer: "The budget is 45 dollars.",
      partial: false,
      evidence: [{ source: "microphone", sequence: 0, startSeconds: 0 }],
    });

    const crossTenant = await instance.request(`/v1/companion/sessions/${id}`, {
      headers: tenantHeaders(202),
    });
    expect(crossTenant.status).toBe(404);
    const unavailableWithoutWorkspace = await instance.request(
      `/v1/companion/sessions/${id}`,
    );
    expect(unavailableWithoutWorkspace.status).toBe(403);
  });

  it("deletes an owned session with its audio and enforces the delete scope", async () => {
    const fixture = opusFixture();
    const audioData = btoa(
      Array.from(fixture, (byte) => String.fromCharCode(byte)).join(""),
    );
    const service = {} as unknown as CompanionService;
    const instance = app(service, [
      "recordings:read",
      "recordings:upload",
      "recordings:delete",
    ]);
    const id = crypto.randomUUID();
    const headers = {
      ...tenantHeaders(101),
      "content-type": "application/json",
    };
    const create = await instance.request("/v1/companion/sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        name: "Delete me",
        sources: ["microphone"],
        consent: true,
      }),
    });
    expect(create.status).toBe(200);
    const upload = await instance.request(
      `/v1/companion/sessions/${id}/chunks`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          source: "microphone",
          sequence: 0,
          startSeconds: 0,
          audio: { data: audioData, format: "ogg" },
        }),
      },
    );
    expect(upload.status).toBe(200);

    const readOnly = app(service, ["recordings:read"]);
    const forbidden = await readOnly.request(`/v1/companion/sessions/${id}`, {
      method: "DELETE",
      headers: tenantHeaders(101),
    });
    expect(forbidden.status).toBe(403);

    const remove = await instance.request(`/v1/companion/sessions/${id}`, {
      method: "DELETE",
      headers: tenantHeaders(101),
    });
    expect(remove.status).toBe(204);
    const missing = await instance.request(`/v1/companion/sessions/${id}`, {
      headers: tenantHeaders(101),
    });
    expect(missing.status).toBe(404);
    const missingAudio = await instance.request(
      `/v1/companion/sessions/${id}/chunks/microphone/0`,
      { headers: tenantHeaders(101) },
    );
    expect(missingAudio.status).toBe(404);
    const repeat = await instance.request(`/v1/companion/sessions/${id}`, {
      method: "DELETE",
      headers: tenantHeaders(101),
    });
    expect(repeat.status).toBe(404);
    const listed = await instance.request("/v1/companion/sessions", {
      headers: tenantHeaders(101),
    });
    const { sessions: visible } = (await listed.json()) as {
      sessions: Array<{ id: string }>;
    };
    expect(visible).not.toContainEqual(expect.objectContaining({ id }));
    const reuse = await instance.request("/v1/companion/sessions", {
      method: "POST",
      headers,
      body: JSON.stringify({
        id,
        name: "New recording",
        sources: ["microphone"],
        consent: true,
      }),
    });
    expect(reuse.status).toBe(409);
    const remaining = (await env.DOCUMENTS.list()).objects.filter((object) =>
      object.key.includes(`/${id}/`),
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0].key).toMatch(/\/manifest\.json$/);
    expect(await (await env.DOCUMENTS.get(remaining[0].key))?.json()).toEqual({
      deleted: true,
      runId: null,
    });
    await env.DOCUMENTS.delete(remaining[0].key);
  });

  it.each(["legacy deletion", "interrupted cleanup"])(
    "resumes a partially applied %s only in the original workspace",
    async (mode) => {
      const id = crypto.randomUUID();
      const access = {
        ownerId: "session-route-member",
        tenantId: 101,
        requireTenant: true,
      };
      const repository = new CompanionSessions(env.DOCUMENTS);
      await repository.create(access, {
        id,
        name: "Partially deleted recording",
        sources: ["microphone"],
        consent: true,
      });
      const audioData = btoa(
        Array.from(opusFixture(), (byte) => String.fromCharCode(byte)).join(""),
      );
      await repository.putChunk(access, id, {
        source: "microphone",
        sequence: 0,
        startSeconds: 0,
        audio: { data: audioData, format: "ogg" },
      });

      const objects = (await env.DOCUMENTS.list()).objects.filter((object) =>
        object.key.includes(`/${id}/`),
      );
      const manifestKey = objects.find((object) =>
        object.key.endsWith("/manifest.json"),
      )!.key;
      const chunkKey = objects.find((object) =>
        object.key.includes("/chunks/"),
      )!.key;
      let interrupt = mode === "interrupted cleanup";
      const storage = new Proxy(env.DOCUMENTS, {
        get(target, property) {
          if (property === "delete")
            return async (keys: string | string[]) => {
              if (interrupt && Array.isArray(keys) && keys.includes(chunkKey)) {
                interrupt = false;
                throw new Error(
                  "Storage interrupted before removing the audio",
                );
              }
              return target.delete(keys);
            };
          const value = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const instance = app(
        {} as CompanionService,
        ["recordings:delete"],
        storage,
      );
      const remove = (tenantId: number) =>
        instance.request(`/v1/companion/sessions/${id}`, {
          method: "DELETE",
          headers: tenantHeaders(tenantId),
        });

      try {
        if (mode === "legacy deletion") await env.DOCUMENTS.delete(manifestKey);
        else expect((await remove(101)).status).toBe(503);
        expect(await env.DOCUMENTS.head(chunkKey)).not.toBeNull();
        expect((await remove(202)).status).toBe(404);
        expect(await env.DOCUMENTS.head(chunkKey)).not.toBeNull();
        expect((await remove(101)).status).toBe(204);
        expect(await env.DOCUMENTS.head(chunkKey)).toBeNull();
        expect((await remove(101)).status).toBe(404);
      } finally {
        await env.DOCUMENTS.delete([manifestKey, chunkKey]);
      }
    },
  );

  it("restores a queued job whose schedule write failed when the owner opens its details", async () => {
    const id = crypto.randomUUID();
    const owner = {
      ownerId: "session-route-member",
      tenantId: 101,
      requireTenant: true,
    };
    const repository = new CompanionSessions(env.DOCUMENTS);
    await repository.create(owner, {
      id,
      name: "Recover the processing queue",
      sources: ["microphone"],
      consent: true,
    });
    await repository.putChunk(owner, id, {
      source: "microphone",
      sequence: 0,
      startSeconds: 0,
      audio: {
        data: btoa(
          Array.from(opusFixture(), (byte) => String.fromCharCode(byte)).join(
            "",
          ),
        ),
        format: "ogg",
      },
    });
    await repository.finalize(owner, id, {
      expectedChunks: 1,
      durationSeconds: 1,
    });
    let indexWrites = 0;
    const storage = new Proxy(env.DOCUMENTS, {
      get(target, property) {
        if (property === "put")
          return async (
            key: string,
            content: string,
            options?: R2PutOptions,
          ) => {
            if (key.startsWith("companion/session-jobs/") && ++indexWrites <= 2)
              throw new CompanionError(
                "STORAGE_UNAVAILABLE",
                "Queue storage interrupted",
                503,
              );
            return target.put(key, content, options);
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const instance = app(
      {} as CompanionService,
      ["recordings:read", "recordings:process"],
      storage,
    );
    const url = `/v1/companion/sessions/${id}`;
    const headers = tenantHeaders(101);

    try {
      const queue = await instance.request(`${url}/notes`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ consent: true }),
      });
      expect(queue.status).toBe(503);
      const { job } = await repository.get(owner, id);
      expect(job.status).toBe("queued");
      expect(job.runId).toBeTruthy();

      expect(
        (await instance.request(url, { headers: tenantHeaders(202) })).status,
      ).toBe(404);
      expect(
        (await instance.request("/v1/companion/sessions", { headers })).status,
      ).toBe(200);
      expect(indexWrites).toBe(1);
      const detail = await instance.request(url, { headers });
      expect(detail.status).toBe(200);
      expect(await detail.json()).toMatchObject({
        job: { status: "queued", runId: job.runId },
      });
      expect(indexWrites).toBe(2);
      expect((await instance.request(url, { headers })).status).toBe(200);
      expect(indexWrites).toBe(3);
      expect(await repository.listJobCandidates()).toEqual(
        expect.arrayContaining([expect.stringContaining(`${job.runId}.json`)]),
      );
      expect((await instance.request(url, { headers })).status).toBe(200);
      expect(indexWrites).toBe(3);
    } finally {
      await repository.remove(owner, id);
    }
  });

  it("maps route operations to their required recording scopes", () => {
    const request = new Request("https://savia.test/v1/companion/sessions", {
      method: "POST",
    });
    const scope = requiredRecordingScope(request);
    expect(scope).toBe("recordings:upload");
    expect(() =>
      authorizePersonalApiKeyRequest(request, [scope as RecordingScope]),
    ).not.toThrow();
    expect(() =>
      authorizePersonalApiKeyRequest(request, ["recordings:read"]),
    ).toThrow();
  });
});

const meetingOwner = {
  ownerId: "session-route-member",
  tenantId: 101,
  requireTenant: true,
};
const jsonHeaders = {
  ...tenantHeaders(101),
  "content-type": "application/json",
};
const fixtureAudio = () =>
  btoa(Array.from(opusFixture(), (byte) => String.fromCharCode(byte)).join(""));

/** Reframe packets from the existing synthetic tone fixture into a 30-second link. */
function thirtySecondAudio() {
  const original = opusFixture();
  const firstBody = 27 + original[26];
  const head = original.slice(firstBody, firstBody + original[27]);
  const second = 47;
  const tagsBody = second + 27 + original[second + 26];
  const tags = original.slice(tagsBody, tagsBody + original[second + 27]);
  const third = tagsBody + tags.length;
  const packetBody = third + 27 + original[third + 26];
  const packet = original.slice(packetBody, packetBody + original[third + 27]);
  const table = Uint32Array.from({ length: 256 }, (_, byte) => {
    let crc = byte << 24;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    return crc >>> 0;
  });
  const page = (
    packets: Uint8Array[],
    flags: number,
    granule: number,
    sequence: number,
  ) => {
    const bytes = new Uint8Array(
      27 + packets.length + packets.reduce((sum, p) => sum + p.length, 0),
    );
    const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode("OggS"));
    bytes[5] = flags;
    view.setBigUint64(6, BigInt(granule), true);
    view.setUint32(14, 12345, true);
    view.setUint32(18, sequence, true);
    bytes[26] = packets.length;
    let offset = 27 + packets.length;
    packets.forEach((p, i) => {
      if (p.length >= 255) throw new Error("Fixture packet needs lacing");
      bytes[27 + i] = p.length;
      bytes.set(p, offset);
      offset += p.length;
    });
    let crc = 0;
    for (const byte of bytes)
      crc = ((crc << 8) ^ table[((crc >>> 24) ^ byte) & 255]) >>> 0;
    view.setUint32(22, crc, true);
    return bytes;
  };
  const pages = [page([head], 2, 0, 0), page([tags], 0, 0, 1)];
  const count = 1501; // 20 ms packets, including the fixture's 312-sample pre-skip.
  for (let start = 0; start < count; start += 25) {
    const length = Math.min(25, count - start);
    const last = start + length === count;
    pages.push(
      page(
        Array.from({ length }, () => packet),
        last ? 4 : 0,
        last ? 30 * 48000 + 312 : (start + length) * 960,
        pages.length,
      ),
    );
  }
  const bytes = new Uint8Array(pages.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of pages) {
    bytes.set(part, offset);
    offset += part.length;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 4096)
    binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(binary);
}

const createWebMeeting = (
  repository: CompanionSessions,
  webSource: "microphone" | "tab" | "system" = "system",
  name = "Operations planning 2026-12-24",
) => {
  const id = crypto.randomUUID();
  return repository.create(meetingOwner, {
    id,
    name,
    webSource,
    consent: true,
    sources:
      webSource === "microphone" ? ["microphone"] : ["microphone", "system"],
  });
};
const putMeetingChunk = (
  repository: CompanionSessions,
  id: string,
  source: "microphone" | "system",
  sequence: number,
  data = fixtureAudio(),
) =>
  repository.putChunk(meetingOwner, id, {
    source,
    sequence,
    startSeconds: sequence * 30,
    audio: { format: "ogg", data },
  });

describe("web meeting invariants", () => {
  it("pins the setup workspace and lists only owned recoverable blocks", async () => {
    const instance = app({} as CompanionService);
    const disabled = app(
      {} as CompanionService,
      undefined,
      env.DOCUMENTS,
      undefined,
      false,
    );
    const repo = new CompanionSessions(env.DOCUMENTS);
    const path = "/v1/companion/meeting-drafts";
    const request = async (tenantId = 101) =>
      instance.request(path, { headers: tenantHeaders(tenantId) });
    const id = crypto.randomUUID();
    const draft = {
      id,
      expectedTenantId: 101,
      name: "Private standup",
      webSource: "tab",
      sources: ["microphone", "system"],
      consent: true,
    };
    const open = (target: typeof instance, tenantId: number) =>
      target.request("/v1/companion/sessions", {
        method: "POST",
        headers: { ...jsonHeaders, ...tenantHeaders(tenantId) },
        body: JSON.stringify(draft),
      });
    try {
      expect(
        (await disabled.request(path, { headers: jsonHeaders })).status,
      ).toBe(403);
      expect((await open(disabled, 101)).status).toBe(403);
      expect((await open(instance, 202)).status).toBe(409);
      await expect(
        repo.get({ ...meetingOwner, tenantId: 202 }, id),
      ).rejects.toMatchObject({ status: 404 });
      expect((await open(instance, 101)).status).toBe(200);
      expect(await (await request()).json()).toMatchObject({
        tenantId: 101,
        drafts: [],
      });
      await putMeetingChunk(repo, id, "microphone", 0);
      await repo.addMarker(meetingOwner, id, {
        id: crypto.randomUUID(),
        kind: "decision",
        text: "Personal note",
        atSeconds: 0.05,
      });
      const list = await (await request()).json();
      expect(list).toEqual({
        tenantId: 101,
        cursor: null,
        drafts: [
          { id, name: draft.name, createdAt: expect.any(String), through: 0.1 },
        ],
      });
      expect(await (await request(202)).json()).toMatchObject({
        tenantId: 202,
        drafts: [],
      });
      expect(
        (
          await repo.listMeetingDrafts({
            ...meetingOwner,
            ownerId: "a different user",
          })
        ).drafts,
      ).toEqual([]);
      await repo.finalize(meetingOwner, id, {
        durationSeconds: 0.1,
        expectedChunks: 1,
        recover: true,
      });
      expect(await (await request()).json()).toMatchObject({
        tenantId: 101,
        drafts: [],
      });
    } finally {
      await repo.remove(meetingOwner, id).catch(() => {});
    }
  });
  it("requires consent and the source layout, while preserving legacy sessions", async () => {
    const instance = app({} as CompanionService, ["recordings:upload"]);
    const repository = new CompanionSessions(env.DOCUMENTS);
    const ids: string[] = [];
    const create = (body: Record<string, unknown>) =>
      instance.request("/v1/companion/sessions", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(body),
      });
    try {
      for (const input of [
        {
          webSource: "microphone",
          sources: ["microphone", "system"],
          consent: true,
        },
        { webSource: "tab", sources: ["microphone"], consent: true },
        {
          webSource: "system",
          sources: ["system", "microphone"],
          consent: true,
        },
        {
          webSource: "system",
          sources: ["microphone", "microphone"],
          consent: true,
        },
        {
          webSource: "system",
          sources: ["microphone", "system"],
          consent: false,
        },
      ]) {
        const response = await create({
          id: crypto.randomUUID(),
          name: "Consent check",
          ...input,
        });
        expect(response.status).toBe(400);
      }
      for (const webSource of ["microphone", "tab", "system"] as const) {
        const id = crypto.randomUUID();
        ids.push(id);
        const body = {
          id,
          name: "Planning",
          webSource,
          consent: true,
          sources:
            webSource === "microphone"
              ? ["microphone"]
              : ["microphone", "system"],
        };
        const response = await create(body);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          id,
          webSource,
          sources: body.sources,
        });
        expect((await create(body)).status).toBe(200);
        const conflicting =
          webSource === "microphone"
            ? { ...body, webSource: "tab", sources: ["microphone", "system"] }
            : { ...body, webSource: webSource === "tab" ? "system" : "tab" };
        expect((await create(conflicting)).status).toBe(409);
      }
      const legacyId = crypto.randomUUID();
      ids.push(legacyId);
      expect(
        (
          await create({
            id: legacyId,
            name: "Legacy recording",
            sources: ["microphone"],
            consent: true,
          })
        ).status,
      ).toBe(200);
      const marker = {
        id: crypto.randomUUID(),
        kind: "task" as const,
        atSeconds: 0,
        text: "Review",
      };
      await expect(
        repository.addMarker(meetingOwner, legacyId, marker),
      ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await putMeetingChunk(repository, legacyId, "microphone", 0);
      await expect(
        repository.finalize(meetingOwner, legacyId, {
          expectedChunks: 1,
          durationSeconds: 0.1,
          recover: true,
        }),
      ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await repository.finalize(meetingOwner, legacyId, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      await expect(
        repository.createTask(meetingOwner, legacyId, {
          origin: "marker:" + marker.id,
          title: "Review",
          dueDate: null,
        }),
      ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    } finally {
      for (const id of ids)
        await repository.remove(meetingOwner, id).catch(() => {});
    }
  });

  it("makes markers idempotent, rejects conflicts, and hides private details from list and upload responses", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(repository);
    const marker = {
      id: crypto.randomUUID(),
      atSeconds: 0.05,
      kind: "task" as const,
      text: "Review budget",
    };
    const late = {
      id: crypto.randomUUID(),
      atSeconds: 120,
      kind: "decision" as const,
      text: "Unfinished note",
    };
    const upload = app({} as CompanionService, ["recordings:upload"]);
    const read = app({} as CompanionService, ["recordings:read"]);
    const markerRequest = (instance: ReturnType<typeof app>, body: unknown) =>
      instance.request(`/v1/companion/sessions/${meeting.id}/markers`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(body),
      });
    try {
      expect((await markerRequest(read, marker)).status).toBe(403);
      expect((await markerRequest(upload, marker)).status).toBe(200);
      expect((await markerRequest(upload, marker)).status).toBe(200);
      expect(
        (await markerRequest(upload, { ...marker, text: "Different" })).status,
      ).toBe(409);
      await repository.addMarker(meetingOwner, meeting.id, late);
      await putMeetingChunk(repository, meeting.id, "microphone", 0);
      const finalized = await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
        recover: true,
      });
      expect(finalized.markers).toEqual([marker]);
      expect((await markerRequest(upload, marker)).status).toBe(200);
      expect(
        (await markerRequest(upload, { ...marker, id: crypto.randomUUID() }))
          .status,
      ).toBe(409);
      const task = await repository.createTask(meetingOwner, meeting.id, {
        origin: "marker:" + marker.id,
        title: "Review budget",
        dueDate: null,
      });
      const detail = await read.request(
        `/v1/companion/sessions/${meeting.id}`,
        { headers: tenantHeaders(101) },
      );
      expect(await detail.json()).toMatchObject({
        markers: [marker],
        tasks: [task],
      });
      const list = await repository.list(meetingOwner);
      const listed = list.sessions.find((s) => s.id === meeting.id)!;
      expect(listed).toBeTruthy();
      expect(listed).not.toHaveProperty("markers");
      expect(listed).not.toHaveProperty("tasks");
      const duplicate = await upload.request("/v1/companion/sessions", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          id: meeting.id,
          name: meeting.name,
          sources: ["microphone", "system"],
          webSource: "system",
          consent: true,
        }),
      });
      // Recovery changed the declared source list, so a mismatched retry cannot reveal details.
      expect(duplicate.status).toBe(409);
      const uploadRetry = await upload.request(
        `/v1/companion/sessions/${meeting.id}/finalize`,
        {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify({ expectedChunks: 1, durationSeconds: 0.1 }),
        },
      );
      expect(uploadRetry.status).toBe(200);
      const publicUpload = await uploadRetry.json();
      expect(publicUpload).not.toHaveProperty("markers");
      expect(publicUpload).not.toHaveProperty("tasks");
      expect(publicUpload).not.toHaveProperty("job");
    } finally {
      await repository.remove(meetingOwner, meeting.id);
    }
  });

  it("requires exact counts and complete tracks for normal finalize, and recovers a first-source upload", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(repository);
    try {
      await putMeetingChunk(
        repository,
        meeting.id,
        "microphone",
        0,
        thirtySecondAudio(),
      );
      await putMeetingChunk(
        repository,
        meeting.id,
        "system",
        0,
        thirtySecondAudio(),
      );
      await putMeetingChunk(repository, meeting.id, "microphone", 1);
      await expect(
        repository.finalize(meetingOwner, meeting.id, {
          expectedChunks: 2,
          durationSeconds: 30.1,
          recover: true,
        }),
      ).rejects.toMatchObject({ code: "SESSION_INCOMPLETE" });
      await expect(
        repository.finalize(meetingOwner, meeting.id, {
          expectedChunks: 3,
          durationSeconds: 30.1,
        }),
      ).rejects.toMatchObject({ code: "SESSION_INCOMPLETE" });
      const recovered = await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 3,
        durationSeconds: 30.1,
        recover: true,
      });
      expect(recovered).toMatchObject({
        state: "ready",
        recovered: true,
        sources: ["microphone", "system"],
      });
      await expect(
        repository.finalize(meetingOwner, meeting.id, {
          expectedChunks: 2,
          durationSeconds: 30.1,
          recover: true,
        }),
      ).rejects.toMatchObject({ code: "SESSION_FINALIZED" });
    } finally {
      await repository.remove(meetingOwner, meeting.id);
    }
    const firstOnly = await createWebMeeting(
      repository,
      "tab",
      "Customer review 2026-12-23",
    );
    try {
      await putMeetingChunk(repository, firstOnly.id, "microphone", 0);
      await expect(
        repository.finalize(meetingOwner, firstOnly.id, {
          expectedChunks: 1,
          durationSeconds: 0.1,
        }),
      ).rejects.toMatchObject({ code: "SESSION_INCOMPLETE" });
      const recovered = await repository.finalize(meetingOwner, firstOnly.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
        recover: true,
      });
      expect(recovered).toMatchObject({
        recovered: true,
        sources: ["microphone"],
        state: "ready",
      });
    } finally {
      await repository.remove(meetingOwner, firstOnly.id);
    }
  });

  it("normally finalizes both complete tracks with an exact partial tail", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(
      repository,
      "system",
      "Planning 2026-12-22",
    );
    try {
      const full = thirtySecondAudio();
      for (const source of ["microphone", "system"] as const) {
        await putMeetingChunk(repository, meeting.id, source, 0, full);
        await putMeetingChunk(repository, meeting.id, source, 1);
      }
      const finalized = await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 4,
        durationSeconds: 30.1,
      });
      expect(finalized).toMatchObject({
        state: "ready",
        durationSeconds: 30.1,
        sources: ["microphone", "system"],
      });
      expect(finalized.recovered).toBeUndefined();
      expect(
        await repository.finalize(meetingOwner, meeting.id, {
          expectedChunks: 4,
          durationSeconds: 30.1,
        }),
      ).toMatchObject({ state: "ready" });
    } finally {
      await repository.remove(meetingOwner, meeting.id);
    }
  });

  it("isolates meeting details, markers and task indexes by owner and workspace", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(
      repository,
      "microphone",
      "Budget review 2026-12-22",
    );
    const ownerApp = app({} as CompanionService, [
      "recordings:read",
      "recordings:upload",
      "recordings:delete",
    ]);
    const otherApp = app(
      {} as CompanionService,
      ["recordings:read", "recordings:upload", "recordings:delete"],
      env.DOCUMENTS,
      "other-session-member",
    );
    const url = `/v1/companion/sessions/${meeting.id}`;
    const marker = {
      id: crypto.randomUUID(),
      atSeconds: 0.05,
      kind: "task" as const,
      text: "Review the budget",
    };
    const markerPost = (
      instance: ReturnType<typeof app>,
      headers: Record<string, string>,
    ) =>
      instance.request(`${url}/markers`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(marker),
      });
    try {
      await repository.addMarker(meetingOwner, meeting.id, marker);
      await putMeetingChunk(repository, meeting.id, "microphone", 0);
      await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      const task = await repository.createTask(meetingOwner, meeting.id, {
        origin: "marker:" + marker.id,
        title: "Review the budget",
        dueDate: null,
      });
      for (const [instance, headers] of [
        [otherApp, tenantHeaders(101)],
        [ownerApp, tenantHeaders(202)],
      ] as const) {
        expect((await instance.request(url, { headers })).status).toBe(404);
        expect((await markerPost(instance, headers)).status).toBe(404);
        expect(
          (await instance.request(url, { method: "DELETE", headers })).status,
        ).toBe(404);
        const list = await instance.request("/v1/companion/meeting-tasks", {
          headers,
        });
        expect(list.status).toBe(200);
        expect(
          ((await list.json()) as { tasks: unknown[] }).tasks,
        ).not.toContainEqual(expect.objectContaining({ id: task.id }));
      }
      expect(
        (await ownerApp.request(url, { headers: tenantHeaders(101) })).status,
      ).toBe(200);
    } finally {
      await repository.remove(meetingOwner, meeting.id);
    }
  });

  it("creates only grounded tasks for the current run and supports deduplication, completion and reopening", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(
      repository,
      "microphone",
      "Planning 2026-12-21",
    );
    const taskMarker = {
      id: crypto.randomUUID(),
      atSeconds: 0.01,
      kind: "task" as const,
      text: "Send forecast",
    };
    const noteMarker = {
      id: crypto.randomUUID(),
      atSeconds: 0.02,
      kind: "note" as const,
      text: "Discuss forecast",
    };
    const runId = crypto.randomUUID();
    const nextRun = crypto.randomUUID();
    const instance = app({} as CompanionService);
    const url = `/v1/companion/sessions/${meeting.id}`;
    const post = (path: string, body: unknown) =>
      instance.request(`${url}/${path}`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(body),
      });
    const summary = {
      summary: "Forecast reviewed.",
      decisions: [],
      actions: [
        { description: "Send forecast", owner: null, dueDate: null },
        { description: "Follow up", owner: null, dueDate: null },
      ],
      openQuestions: [],
    };
    try {
      await repository.addMarker(meetingOwner, meeting.id, taskMarker);
      await repository.addMarker(meetingOwner, meeting.id, noteMarker);
      await putMeetingChunk(repository, meeting.id, "microphone", 0);
      await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      await repository.writeJob(meetingOwner, meeting.id, (manifest) => {
        manifest.job.runId = runId;
        manifest.job.summary = summary;
        manifest.job.status = "complete";
        return manifest;
      });
      const markerInput = {
        origin: "marker:" + taskMarker.id,
        title: "Send forecast",
        dueDate: "2026-12-28",
      };
      const actionInput = {
        origin: `action:${runId}:0`,
        title: "Publish forecast",
        dueDate: null,
      };
      expect(
        (
          await post("tasks", {
            ...markerInput,
            origin: "marker:" + noteMarker.id,
          })
        ).status,
      ).toBe(409);
      expect(
        (await post("tasks", { ...actionInput, origin: `action:${runId}:2` }))
          .status,
      ).toBe(409);
      const created = await post("tasks", markerInput);
      expect(created.status).toBe(200);
      const markerTask = (await created.json()) as { id: string };
      const retry = await post("tasks", markerInput);
      expect(await retry.json()).toMatchObject({
        id: markerTask.id,
        completed: false,
      });
      expect(
        (await post("tasks", { ...markerInput, title: "Different title" }))
          .status,
      ).toBe(409);
      const action = await post("tasks", actionInput);
      expect(action.status).toBe(200);
      const actionTask = (await action.json()) as { id: string };
      expect(
        (await post("task-status", { id: actionTask.id, completed: true }))
          .status,
      ).toBe(200);
      expect(
        (await post("task-status", { id: actionTask.id, completed: false }))
          .status,
      ).toBe(200);
      await repository.writeJob(meetingOwner, meeting.id, (manifest) => {
        manifest.job.runId = nextRun;
        manifest.job.summary = {
          ...summary,
          actions: [
            { description: "Review risks", owner: null, dueDate: null },
          ],
        };
        return manifest;
      });
      // An existing task remains idempotent, but an unused action from the old run cannot create one.
      expect((await post("tasks", actionInput)).status).toBe(200);
      const staleOrigin = `action:${runId}:1`;
      expect(
        (await post("tasks", { ...actionInput, origin: staleOrigin })).status,
      ).toBe(409);
      const newAction = await post("tasks", {
        origin: `action:${nextRun}:0`,
        title: "Review risks",
        dueDate: null,
      });
      expect(newAction.status).toBe(200);
      const list = await instance.request("/v1/companion/meeting-tasks", {
        headers: tenantHeaders(101),
      });
      const tasks = (
        (await list.json()) as {
          tasks: Array<{ id: string; completed: boolean; sessionId: string }>;
        }
      ).tasks;
      expect(
        tasks.filter((task) => task.sessionId === meeting.id),
      ).toHaveLength(3);
      expect(tasks.find((task) => task.id === actionTask.id)?.completed).toBe(
        false,
      );
      expect(
        (
          await post("task-status", {
            id: crypto.randomUUID(),
            completed: true,
          })
        ).status,
      ).toBe(404);
    } finally {
      await repository.remove(meetingOwner, meeting.id);
    }
  });

  it("removes the task index on deletion and ignores stale index entries", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(
      repository,
      "microphone",
      "Operations review 2026-12-23",
    );
    const marker = {
      id: crypto.randomUUID(),
      atSeconds: 0.01,
      kind: "task" as const,
      text: "Review risks",
    };
    let indexKey: string | undefined;
    try {
      await repository.addMarker(meetingOwner, meeting.id, marker);
      await putMeetingChunk(repository, meeting.id, "microphone", 0);
      await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      await repository.createTask(meetingOwner, meeting.id, {
        origin: "marker:" + marker.id,
        title: "Review risks",
        dueDate: null,
      });
      const entries = await env.DOCUMENTS.list({
        prefix: "companion/meeting-tasks/",
      });
      indexKey = entries.objects.find((entry) =>
        entry.key.endsWith("/" + meeting.id),
      )?.key;
      expect(indexKey).toBeTruthy();
      await repository.remove(meetingOwner, meeting.id);
      expect(await env.DOCUMENTS.head(indexKey!)).toBeNull();
      // A stale index from an interrupted write must never expose a deleted meeting.
      await env.DOCUMENTS.put(indexKey!, "");
      expect(
        (await repository.listTasks(meetingOwner)).tasks,
      ).not.toContainEqual(expect.objectContaining({ sessionId: meeting.id }));
    } finally {
      await repository.remove(meetingOwner, meeting.id).catch(() => {});
      if (indexKey) await env.DOCUMENTS.delete(indexKey);
    }
  });

  it("assigns narrow scopes to meeting routes and rejects unrecognized paths", () => {
    const id = crypto.randomUUID();
    const cases = [
      ["GET", "/v1/companion/meeting-tasks", "recordings:read"],
      ["GET", "/v1/companion/meeting-drafts", "recordings:read"],
      ["POST", `/v1/companion/sessions/${id}/markers`, "recordings:upload"],
      ["POST", `/v1/companion/sessions/${id}/tasks`, "recordings:upload"],
      ["POST", `/v1/companion/sessions/${id}/task-status`, "recordings:upload"],
    ] as const;
    const scopes = [
      "recordings:read",
      "recordings:upload",
      "recordings:process",
      "recordings:delete",
    ] as const;
    for (const [method, path, expected] of cases) {
      const request = new Request("https://savia.test" + path, { method });
      expect(requiredRecordingScope(request)).toBe(expected);
      for (const scope of scopes) {
        if (scope === expected)
          expect(() =>
            authorizePersonalApiKeyRequest(request, [scope]),
          ).not.toThrow();
        else
          expect(() =>
            authorizePersonalApiKeyRequest(request, [scope]),
          ).toThrow();
      }
    }
    for (const [method, path] of [
      ["GET", `/v1/companion/sessions/${id}/markers`],
      ["GET", `/v1/companion/sessions/${id}/tasks`],
      ["POST", `/v1/companion/sessions/${id}/task-status/microphone/0`],
      ["POST", "/v1/companion/meeting-tasks"],
    ]) {
      expect(
        requiredRecordingScope(
          new Request("https://savia.test" + path, { method }),
        ),
      ).toBeNull();
    }
  });
});

describe("consented web meeting advancement", () => {
  it("advances one leased step without exposing content or duplicating provider calls", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const meeting = await createWebMeeting(
      repository,
      "microphone",
      "Forecast review 2026-12-24",
    );
    let entered!: () => void;
    const providerEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const providerRelease = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transcribe = vi.fn(
      async (_configuration: unknown, input: { source: string }) => {
        entered();
        await providerRelease;
        return {
          text: "The forecast is ready.",
          source: input.source,
          model: "test/transcription",
          durationSeconds: 0.1,
        };
      },
    );
    const summarize = vi.fn(async () => ({
      summary: "Forecast ready.",
      decisions: [],
      actions: [
        { description: "Send the forecast", owner: null, dueDate: null },
      ],
      openQuestions: [],
    }));
    const service = { transcribe, summarize } as unknown as CompanionService;
    const process = app(service, ["recordings:process"]);
    const read = app(service, ["recordings:read"]);
    const upload = app(service, ["recordings:upload"]);
    const base = `/v1/companion/sessions/${meeting.id}`;
    const post = (
      instance: ReturnType<typeof app>,
      path: string,
      body: unknown,
      tenantId = 101,
    ) =>
      instance.request(`${base}/${path}`, {
        method: "POST",
        headers: {
          ...tenantHeaders(tenantId),
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    try {
      await putMeetingChunk(repository, meeting.id, "microphone", 0);
      await repository.finalize(meetingOwner, meeting.id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      for (const field of ["provider", "transcriptionProvider"]) {
        const rejected = await post(process, "notes", {
          consent: true,
          [field]: "companion-runner",
        });
        expect(rejected.status).toBe(400);
      }
      expect((await repository.get(meetingOwner, meeting.id)).job.status).toBe(
        "idle",
      );
      const queued = await post(process, "notes", { consent: true });
      expect(queued.status).toBe(200);
      const job = (
        (await queued.json()) as { job: { runId: string; status: string } }
      ).job;
      expect(job.status).toBe("queued");
      expect(job.runId).toMatch(/^[a-f0-9-]{36}$/);
      const consent = { runId: job.runId, consent: true };
      expect((await post(read, "advance", consent)).status).toBe(403);
      expect((await post(upload, "advance", consent)).status).toBe(403);
      expect((await post(process, "advance", consent, 202)).status).toBe(404);
      expect(
        (
          await post(process, "advance", {
            ...consent,
            runId: crypto.randomUUID(),
          })
        ).status,
      ).toBe(409);
      for (const invalid of [
        { runId: job.runId },
        { runId: job.runId, consent: false },
        { ...consent, extra: true },
        { runId: "invalid", consent: true },
      ])
        expect((await post(process, "advance", invalid)).status).toBe(400);
      expect(transcribe).not.toHaveBeenCalled();
      expect(summarize).not.toHaveBeenCalled();

      const first = post(process, "advance", consent);
      // A failed route must fail the test immediately instead of waiting for the provider.
      await Promise.race([
        providerEntered,
        first.then((response) => {
          throw new Error(
            `Advance returned ${response.status} before entering the provider`,
          );
        }),
      ]);
      const concurrent = await post(process, "advance", consent);
      expect(concurrent.status).toBe(200);
      const busy = (await concurrent.json()) as Record<string, unknown>;
      expect(Object.keys(busy).sort()).toEqual([
        "busy",
        "completedChunks",
        "runId",
        "status",
        "totalChunks",
      ]);
      expect(busy).toMatchObject({
        runId: job.runId,
        busy: true,
        totalChunks: 1,
      });
      expect(transcribe).toHaveBeenCalledOnce();
      expect(summarize).not.toHaveBeenCalled();
      release();

      const transcribed = await first;
      expect(transcribed.status).toBe(200);
      const progress = (await transcribed.json()) as Record<string, unknown>;
      expect(Object.keys(progress).sort()).toEqual([
        "busy",
        "completedChunks",
        "runId",
        "status",
        "totalChunks",
      ]);
      expect(progress).toMatchObject({
        runId: job.runId,
        completedChunks: 1,
        totalChunks: 1,
        busy: false,
      });
      const finished = await post(process, "advance", consent);
      expect(finished.status).toBe(200);
      const complete = (await finished.json()) as Record<string, unknown>;
      expect(Object.keys(complete).sort()).toEqual([
        "busy",
        "completedChunks",
        "runId",
        "status",
        "totalChunks",
      ]);
      expect(complete).toMatchObject({
        runId: job.runId,
        status: "complete",
        busy: false,
        completedChunks: 1,
        totalChunks: 1,
      });
      expect(JSON.stringify(complete)).not.toContain("forecast");
      const terminal = await post(process, "advance", consent);
      expect(terminal.status).toBe(200);
      expect(await terminal.json()).toMatchObject({
        runId: job.runId,
        status: "complete",
        busy: false,
      });
      expect(transcribe).toHaveBeenCalledOnce();
      expect(summarize).toHaveBeenCalledOnce();

      const action = await post(app(service, ["recordings:upload"]), "tasks", {
        origin: `action:${job.runId}:0`,
        title: "Send the forecast",
        dueDate: null,
      });
      expect(action.status).toBe(200);
      expect(await action.json()).toMatchObject({
        origin: `action:${job.runId}:0`,
        title: "Send the forecast",
        completed: false,
      });
    } finally {
      release();
      await repository.remove(meetingOwner, meeting.id);
    }
  });

  it("rejects legacy sessions even when they have a queued, consented run", async () => {
    const repository = new CompanionSessions(env.DOCUMENTS);
    const id = crypto.randomUUID();
    await repository.create(meetingOwner, {
      id,
      name: "Legacy review 2026-12-23",
      sources: ["microphone"],
      consent: true,
    });
    const transcribe = vi.fn();
    const process = app({ transcribe } as unknown as CompanionService, [
      "recordings:process",
    ]);
    const base = `/v1/companion/sessions/${id}`;
    const post = (path: string, body: unknown) =>
      process.request(`${base}/${path}`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify(body),
      });
    try {
      await putMeetingChunk(repository, id, "microphone", 0);
      await repository.finalize(meetingOwner, id, {
        expectedChunks: 1,
        durationSeconds: 0.1,
      });
      const queued = await post("notes", { consent: true });
      expect(queued.status).toBe(200);
      const { job } = (await queued.json()) as { job: { runId: string } };
      expect(
        (await post("advance", { runId: job.runId, consent: true })).status,
      ).toBe(409);
      expect(transcribe).not.toHaveBeenCalled();
    } finally {
      await repository.remove(meetingOwner, id);
    }
  });

  it("requires only the processing scope for the exact advance path", () => {
    const id = crypto.randomUUID();
    const base = `/v1/companion/sessions/${id}/advance`;
    const request = new Request("https://savia.test" + base, {
      method: "POST",
    });
    expect(requiredRecordingScope(request)).toBe("recordings:process");
    expect(() =>
      authorizePersonalApiKeyRequest(request, ["recordings:process"]),
    ).not.toThrow();
    for (const scope of [
      "recordings:read",
      "recordings:upload",
      "recordings:delete",
    ] as const)
      expect(() => authorizePersonalApiKeyRequest(request, [scope])).toThrow();
    for (const path of [base, base + "/microphone/0"]) {
      const method = path === base ? "GET" : "POST";
      expect(
        requiredRecordingScope(
          new Request("https://savia.test" + path, { method }),
        ),
      ).toBeNull();
    }
  });
});
