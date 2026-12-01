import { requireOAuthScope } from "../src/auth/oauth-resource";
import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { describe, expect, it } from "vitest";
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
): Authenticator {
  return {
    async authenticate(request) {
      requireOAuthScope(
        { scopes: new Set(scopes) } as Parameters<typeof requireOAuthScope>[0],
        request,
      );
      return {
        principal: {
          id: "session-route-member",
          issuer: "savia:better-auth",
          subject: "session-route-member",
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
          principalId: "session-route-member",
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
) {
  const result = new OpenAPIHono();
  result.onError((error) =>
    error instanceof AuthenticationError
      ? authenticationErrorResponse(error)
      : Response.json({ error: { code: "ERROR" } }, { status: 500 }),
  );
  result.use(
    "/v1/companion/*",
    authenticationMiddleware({} as D1Database, workspaceAuthenticator(scopes)),
  );
  registerCompanionRoutes(result, {
    enabled: true,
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
      await sessions.rename(access, input.id, { name: "Budget review" });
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
