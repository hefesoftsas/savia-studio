import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { opusFixture } from "./fixtures/companion-tone";
import { CompanionSessions } from "../src/companion/sessions";
import {
  isGenericSessionName,
  sessionNameForDate,
} from "../src/companion/sessions";
import { CompanionSessionJobs } from "../src/companion/session-jobs";
import {
  CompanionError,
  type CompanionService,
} from "../src/companion/service";
import type { RecordingAccess } from "../src/companion/recordings";
import type { EffectiveAssistantConfiguration } from "../src/assistant/configuration";

const fixture = opusFixture();
const data = btoa(
  Array.from(fixture, (byte) => String.fromCharCode(byte)).join(""),
);
const chunk = (sequence = 0, startSeconds = 0) => ({
  source: "microphone" as const,
  sequence,
  startSeconds,
  audio: { data, format: "ogg" as const },
});
const clean = async (owner: string, tenantId?: number) => {
  const prefixBytes = new TextEncoder().encode(`${owner}\0${tenantId ?? ""}`);
  const prefixHash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", prefixBytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const prefix = `companion/sessions/${prefixHash}/`;
  let cursor: string | undefined;
  do {
    const result = await env.DOCUMENTS.list({ prefix, limit: 1000, cursor });
    // Remove this fixture's queue indexes before deleting their manifests.
    // Otherwise later scheduler tests randomly consume an orphaned candidate.
    for (const object of result.objects) {
      if (!object.key.endsWith("/manifest.json")) continue;
      const stored = await env.DOCUMENTS.get(object.key);
      const manifest = await stored?.json<{
        id: string;
        job?: { runId: string | null };
        runId?: string | null;
      }>();
      const runId = manifest?.job?.runId ?? manifest?.runId;
      const id = manifest?.id ?? stored?.customMetadata?.id;
      if (runId && id)
        await new CompanionSessions(env.DOCUMENTS).deleteSchedule(
          ownerAccess(owner, tenantId),
          id,
          runId,
        );
    }
    if (result.objects.length)
      await env.DOCUMENTS.delete(result.objects.map((object) => object.key));
    cursor = result.truncated ? result.cursor : undefined;
  } while (cursor);
};
const ownerAccess = (ownerId: string, tenantId?: number): RecordingAccess => ({
  ownerId,
  ...(tenantId !== undefined ? { tenantId } : {}),
  requireTenant: tenantId !== undefined,
});

describe("private Companion sessions", () => {
  it("keeps a session created after an interrupted deletion checks its manifest", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 76);
    const id = crypto.randomUUID();
    const repository = new CompanionSessions(env.DOCUMENTS);
    let created = false;
    const storage = new Proxy(env.DOCUMENTS, {
      get(target, property) {
        if (property === "get")
          return async (key: string) => {
            const object = await target.get(key);
            if (!object && key.endsWith("/manifest.json") && !created) {
              created = true;
              await repository.create(access, {
                id,
                name: "Newly created recording",
                sources: ["microphone"],
                consent: true,
              });
              await repository.putChunk(access, id, chunk());
            }
            return object;
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    try {
      await expect(
        new CompanionSessions(storage).remove(access, id),
      ).rejects.toMatchObject({
        code: "SESSION_BUSY",
        status: 409,
      });
      expect(await repository.get(access, id)).toMatchObject({
        name: "Newly created recording",
        chunks: [expect.objectContaining({ sequence: 0 })],
      });
    } finally {
      await clean(owner, 76);
    }
  });

  it("loads long audio chunks concurrently without rereading the manifest", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 76);
    const id = crypto.randomUUID();
    let manifestReads = 0;
    let activeChunkReads = 0;
    let maximumChunkReads = 0;
    const storage = new Proxy(env.DOCUMENTS, {
      get(target, property, receiver) {
        if (property === "get")
          return async (key: string, ...args: unknown[]) => {
            if (key.endsWith("/manifest.json")) manifestReads++;
            if (key.includes("/chunks/")) {
              activeChunkReads++;
              maximumChunkReads = Math.max(maximumChunkReads, activeChunkReads);
              await new Promise((resolve) => setTimeout(resolve, 10));
              try {
                return await target.get(key, ...(args as []));
              } finally {
                activeChunkReads--;
              }
            }
            return target.get(key, ...(args as []));
          };
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as R2Bucket;
    const repo = new CompanionSessions(storage);
    try {
      await repo.create(access, {
        id,
        name: "Long audio",
        sources: ["microphone"],
        consent: true,
      });
      for (let sequence = 0; sequence < 3; sequence++)
        await repo.putChunk(access, id, chunk(sequence, sequence));
      await repo.finalize(access, id, {
        expectedChunks: 3,
        durationSeconds: 3,
      });
      manifestReads = 0;

      const audio = await repo.getFullAudio(access, id, "microphone");

      expect(audio.chunks).toBe(3);
      expect(manifestReads).toBe(1);
      expect(maximumChunkReads).toBeGreaterThan(1);
    } finally {
      await clean(owner, 76);
    }
  });

  it("keeps tenant namespaces isolated and makes same-byte chunk retries idempotent", async () => {
    const owner = crypto.randomUUID();
    const id = crypto.randomUUID();
    const one = ownerAccess(owner, 101);
    const two = ownerAccess(owner, 202);
    const repo = new CompanionSessions(env.DOCUMENTS);
    try {
      await repo.create(one, {
        id,
        name: "Interview",
        sources: ["microphone"],
        consent: true,
      });
      await repo.create(two, {
        id,
        name: "Other interview",
        sources: ["microphone"],
        consent: true,
      });
      const saved = await repo.putChunk(one, id, chunk());
      const retried = await repo.putChunk(one, id, chunk());
      expect(retried.chunks).toEqual(saved.chunks);
      await expect(repo.get(two, id)).resolves.toMatchObject({
        name: "Other interview",
        chunks: [],
      });
      await expect(repo.get(ownerAccess(owner, 303), id)).rejects.toMatchObject(
        { status: 404 },
      );
      await expect(
        repo.putChunk(one, id, { ...chunk(), startSeconds: 1 }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        repo.getAudio(two, id, "microphone", 0),
      ).rejects.toMatchObject({ status: 404 });
    } finally {
      await clean(owner, 101);
      await clean(owner, 202);
    }
  });

  it("rejects partial or noncontiguous uploads and locks chunks after finalization", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 77);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    try {
      await repo.create(access, {
        id,
        name: "Draft",
        sources: ["microphone"],
        consent: true,
      });
      await repo.putChunk(access, id, chunk(1, 2));
      await expect(
        repo.finalize(access, id, { expectedChunks: 2, durationSeconds: 3 }),
      ).rejects.toMatchObject({ code: "SESSION_INCOMPLETE" });
      await expect(
        repo.finalize(access, id, { expectedChunks: 1, durationSeconds: 3 }),
      ).rejects.toMatchObject({ code: "SESSION_INCOMPLETE" });
    } finally {
      await clean(owner, 77);
    }
  });

  it.each(["retry", "extra chunk", "extra chunk with cleanup retry"] as const)(
    "handles a delayed %s when another request finalizes the session",
    async (scenario) => {
      const owner = crypto.randomUUID();
      const access = ownerAccess(owner, 77);
      const id = crypto.randomUUID();
      const bucket = env.DOCUMENTS;
      const repo = new CompanionSessions(bucket);
      await repo.create(access, {
        id,
        name: "Interrupted upload",
        sources: ["microphone"],
        consent: true,
      });
      const started = Promise.withResolvers<string>();
      const resume = Promise.withResolvers<void>();
      const failureOnCleanup = scenario === "extra chunk with cleanup retry";
      const delayed = new CompanionSessions({
        get: bucket.get.bind(bucket),
        async delete(key: string) {
          if (failureOnCleanup) throw new Error("R2 cleanup unavailable");
          await bucket.delete(key);
        },
        async put(
          key: string,
          value: Uint8Array | string,
          options: R2PutOptions,
        ) {
          if (key.includes("/chunks/")) {
            started.resolve(key);
            await resume.promise;
          }
          return bucket.put(key, value, options);
        },
      } as R2Bucket);
      const payload = scenario === "retry" ? chunk() : chunk(1, 1);
      const pending = delayed.putChunk(access, id, payload);
      try {
        const key = await Promise.race([
          started.promise,
          pending.then(() => {
            throw new Error("Chunk upload finished before it could be delayed");
          }),
        ]);
        await repo.putChunk(access, id, chunk());
        const session = await repo.finalize(access, id, {
          expectedChunks: 1,
          durationSeconds: 1,
        });
        resume.resolve();
        if (scenario === "retry") {
          await expect(pending).resolves.toEqual(session);
          await expect(repo.putChunk(access, id, payload)).resolves.toEqual(
            session,
          );
          await expect(
            repo.putChunk(access, id, { ...payload, startSeconds: 0.5 }),
          ).rejects.toMatchObject({ code: "SESSION_FINALIZED" });
          expect(await bucket.head(key)).not.toBeNull();
        } else {
          await expect(pending).rejects.toMatchObject({
            code: failureOnCleanup
              ? "STORAGE_UNAVAILABLE"
              : "SESSION_FINALIZED",
          });
          if (failureOnCleanup) {
            expect(await bucket.head(key)).not.toBeNull();
            await expect(
              repo.putChunk(access, id, payload),
            ).rejects.toMatchObject({
              code: "SESSION_FINALIZED",
            });
          }
          expect(await bucket.head(key)).toBeNull();
          await expect(repo.get(access, id)).resolves.toEqual(session);
        }
      } finally {
        resume.resolve();
        await pending.catch(() => {});
        await clean(owner, 77);
      }
    },
  );

  it("paginates sessions by directory when one workspace has over a thousand chunk objects", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 78);
    const repo = new CompanionSessions(env.DOCUMENTS);
    const ids = Array.from({ length: 55 }, () => crypto.randomUUID());
    const ownerPrefixBytes = new TextEncoder().encode(
      `${owner}\0${access.tenantId}`,
    );
    const ownerHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", ownerPrefixBytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const storagePrefix = `companion/sessions/${ownerHash}/`;
    try {
      await Promise.all(
        ids.map((id, index) =>
          repo.create(access, {
            id,
            name: `Session ${index}`,
            sources: ["microphone"],
            consent: true,
          }),
        ),
      );
      for (let batch = 0; batch < 11; batch++) {
        await Promise.all(
          Array.from({ length: 100 }, (_, index) => {
            const sequence = batch * 100 + index;
            return env.DOCUMENTS.put(
              `${storagePrefix}bulk/chunks/${sequence}.ogg`,
              "fixture",
            );
          }),
        );
      }
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await repo.list(access, cursor);
        seen.push(...page.sessions.map((session) => session.id));
        cursor = page.cursor ?? undefined;
      } while (cursor);
      expect(new Set(seen)).toEqual(new Set(ids));
    } finally {
      await clean(owner, 78);
    }
  }, 45000);

  it("persists an ambiguous provider outcome and requires explicit retry consent", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 88);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    let transcribeCalls = 0;
    const fakeService = {
      async transcribe() {
        transcribeCalls++;
        if (transcribeCalls === 1)
          throw new CompanionError(
            "PROVIDER_TIMEOUT",
            "Provider outcome unknown.",
            504,
          );
        return {
          text: "The session has started.",
          source: "microphone",
          model: "test/model",
          durationSeconds: 0.1,
        };
      },
      async summarize() {
        return {
          summary: "A session began.",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
    } as unknown as CompanionService;
    const engine = new CompanionSessionJobs(
      repo,
      fakeService,
      async () => ({}) as EffectiveAssistantConfiguration,
    );
    try {
      await repo.create(access, {
        id,
        name: "Processing",
        sources: ["microphone"],
        consent: true,
      });
      await repo.putChunk(access, id, chunk());
      await repo.finalize(access, id, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      await repo.requestProcessing(access, id, { consent: true });
      await engine.processOne();
      expect(await repo.get(access, id)).toMatchObject({
        job: {
          status: "needs_attention",
          completedChunks: 0,
          error: "PROVIDER_TIMEOUT",
        },
      });
      expect(await engine.processOne()).toEqual({ processed: false });
      expect(transcribeCalls).toBe(1);
      await expect(
        repo.requestProcessing(access, id, { consent: true }),
      ).rejects.toMatchObject({ code: "PROCESSING_RECONCILIATION_REQUIRED" });
      await repo.requestProcessing(access, id, {
        consent: true,
        retryAmbiguous: true,
      });
      await engine.processOne();
      await engine.processOne();
      expect(transcribeCalls).toBe(2);
      expect(await repo.get(access, id)).toMatchObject({
        job: {
          status: "complete",
          completedChunks: 1,
          summary: { summary: "A session began." },
        },
      });
      const library = await repo.list(access);
      expect(library.sessions).toHaveLength(1);
      expect(library.sessions[0].job).toMatchObject({
        status: "complete",
        completedChunks: 1,
        transcripts: {},
        summary: null,
      });
      expect(
        Object.keys((await repo.get(access, id)).job.transcripts),
      ).toHaveLength(1);
    } finally {
      await clean(owner, 88);
    }
  }, 45000);

  it("lets one isolate own a lease when scheduled workers race", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 89);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    let transcribeCalls = 0;
    const fakeService = {
      async transcribe() {
        transcribeCalls++;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return {
          text: "One durable transcript.",
          source: "microphone",
          model: "test/model",
          durationSeconds: 0.1,
        };
      },
      async summarize() {
        return {
          summary: "Done.",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
    } as unknown as CompanionService;
    const engineA = new CompanionSessionJobs(
      repo,
      fakeService,
      async () => ({}) as EffectiveAssistantConfiguration,
    );
    const engineB = new CompanionSessionJobs(
      repo,
      fakeService,
      async () => ({}) as EffectiveAssistantConfiguration,
    );
    try {
      await repo.create(access, {
        id,
        name: "Race",
        sources: ["microphone"],
        consent: true,
      });
      await repo.putChunk(access, id, chunk());
      await repo.finalize(access, id, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      await repo.requestProcessing(access, id, { consent: true });
      await Promise.all([engineA.processOne(), engineB.processOne()]);
      expect(transcribeCalls).toBe(1);
      expect(await repo.get(access, id)).toMatchObject({
        job: { completedChunks: 1, status: "summarizing" },
      });
    } finally {
      await clean(owner, 89);
    }
    const remaining = await Promise.all(
      (await repo.listJobCandidates()).map((key) => repo.readSchedule(key)),
    );
    expect(remaining.some((item) => item?.access.ownerId === owner)).toBe(
      false,
    );
  });

  it("marks an expired in-flight lease for reconciliation and stops before a cancelled call", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 90);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    let transcribeCalls = 0;
    const fakeService = {
      async transcribe() {
        transcribeCalls++;
        return {
          text: "Never called.",
          source: "microphone",
          model: "test/model",
          durationSeconds: 0.1,
        };
      },
      async summarize() {
        return {
          summary: "Done.",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
    } as unknown as CompanionService;
    try {
      await repo.create(access, {
        id,
        name: "Recovery",
        sources: ["microphone"],
        consent: true,
      });
      await repo.putChunk(access, id, chunk());
      await repo.finalize(access, id, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      await repo.requestProcessing(access, id, { consent: true });
      await repo.writeJob(access, id, (manifest) => {
        manifest.job.status = "transcribing";
        manifest.job.lease = {
          token: crypto.randomUUID(),
          expiresAt: new Date(0).toISOString(),
          phase: "transcribe",
          chunkKey: "microphone:0",
          providerStarted: true,
        };
        return manifest;
      });
      await new CompanionSessionJobs(
        repo,
        fakeService,
        async () => ({}) as EffectiveAssistantConfiguration,
      ).processOne();
      expect(await repo.get(access, id)).toMatchObject({
        job: { status: "needs_attention", error: "PROVIDER_OUTCOME_UNKNOWN" },
      });
      expect(transcribeCalls).toBe(0);

      const cancelId = crypto.randomUUID();
      await repo.create(access, {
        id: cancelId,
        name: "Cancel",
        sources: ["microphone"],
        consent: true,
      });
      await repo.putChunk(access, cancelId, chunk());
      await repo.finalize(access, cancelId, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      await repo.requestProcessing(access, cancelId, { consent: true });
      const engine = new CompanionSessionJobs(repo, fakeService, async () => {
        await repo.cancelProcessing(access, cancelId);
        return {} as EffectiveAssistantConfiguration;
      });
      await engine.processOne();
      expect(await repo.get(access, cancelId)).toMatchObject({
        job: { status: "cancelled" },
      });
      expect(transcribeCalls).toBe(0);
    } finally {
      await clean(owner, 90);
    }
  });

  it("dispatches different sessions concurrently and persists both results", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 91);
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const repo = new CompanionSessions(env.DOCUMENTS);
    let calls = 0;
    const transcribed: Array<{ provider?: string; owner?: string }> = [];
    const summarized: Array<{ provider?: string; owner?: string }> = [];
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = {
      async transcribe(
        _config: EffectiveAssistantConfiguration,
        input: { provider?: string },
        owner?: string,
      ) {
        transcribed.push({ provider: input.provider, owner });
        calls++;
        if (calls === 2) release();
        await bothStarted;
        return {
          text: "Session transcript",
          source: "microphone",
          model: "test/model",
          durationSeconds: 0.1,
        };
      },
      async summarize(
        _config: EffectiveAssistantConfiguration,
        input: { provider?: string },
        owner?: string,
      ) {
        summarized.push({ provider: input.provider, owner });
        return {
          summary: "Session summary",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
    } as unknown as CompanionService;
    const engine = new CompanionSessionJobs(
      repo,
      service,
      async () => ({}) as EffectiveAssistantConfiguration,
    );
    try {
      for (const id of ids) {
        await repo.create(access, {
          id,
          name: "Parallel session",
          sources: ["microphone"],
          consent: true,
        });
        await repo.putChunk(access, id, chunk());
        await repo.finalize(access, id, {
          expectedChunks: 1,
          durationSeconds: 1,
        });
        await repo.requestProcessing(access, id, {
          consent: true,
          ...(id === ids[0]
            ? { provider: "companion-runner" }
            : { transcriptionProvider: "companion-runner" }),
        });
        if (id === ids[0]) {
          const repeated = await repo.requestProcessing(access, id, {
            consent: true,
            provider: "openrouter",
            transcriptionProvider: "companion-runner",
          });
          expect(repeated.job.provider).toBe("companion-runner");
          expect(repeated.job.transcriptionProvider).toBeUndefined();
        }
      }
      expect(await repo.listJobCandidates()).toHaveLength(2);
      expect(await engine.processBatch({ maxCandidates: 2 })).toEqual({
        scanned: 2,
        processed: 2,
        failed: 0,
      });
      expect(calls).toBe(2);
      expect(transcribed).toEqual(
        expect.arrayContaining([
          { provider: "companion-runner", owner: access.ownerId },
          { provider: undefined, owner: access.ownerId },
        ]),
      );
      for (const id of ids)
        expect(await repo.get(access, id)).toMatchObject({
          job: { status: "summarizing", completedChunks: 1 },
        });
      expect(await engine.processBatch({ maxCandidates: 2 })).toEqual({
        scanned: 2,
        processed: 2,
        failed: 0,
      });
      expect(summarized).toHaveLength(2);
      expect(summarized).toEqual(
        expect.arrayContaining([
          { provider: "companion-runner", owner: access.ownerId },
          { provider: undefined, owner: access.ownerId },
        ]),
      );
      for (const id of ids)
        expect(await repo.get(access, id)).toMatchObject({
          job: { status: "complete", summary: { summary: "Session summary" } },
        });
    } finally {
      release();
      for (const id of ids) {
        const session = await repo.get(access, id).catch(() => null);
        if (session) await repo.deleteSchedule(access, id, session.job.runId);
      }
      await clean(owner, 91);
    }
  });

  it("renames sessions and rejects blank names", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 92);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    try {
      await repo.create(access, {
        id,
        name: "Recording fee82c71",
        sources: ["microphone"],
        consent: true,
      });
      const renamed = await repo.rename(access, id, {
        name: "  Budget review  ",
      });
      expect(renamed.name).toBe("Budget review");
      await expect(repo.get(ownerAccess(owner, 93), id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        repo.rename(access, id, { name: "   " }),
      ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    } finally {
      await clean(owner, 92);
    }
  });

  it("detects generic default names and formats a day-hour fallback", () => {
    expect(isGenericSessionName("Recording fee82c71")).toBe(true);
    expect(isGenericSessionName("Grabación fee82c71")).toBe(true);
    expect(isGenericSessionName("Recording.m4a")).toBe(true);
    expect(isGenericSessionName("Budget review")).toBe(false);
    expect(sessionNameForDate("2026-10-06T09:47:00.000Z")).toBe(
      "Recording 2026-10-06 09:47",
    );
  });

  it("applies the AI title on completion when the name is still generic", async () => {
    const owner = crypto.randomUUID();
    const access = ownerAccess(owner, 94);
    const id = crypto.randomUUID();
    const repo = new CompanionSessions(env.DOCUMENTS);
    const service = {
      async transcribe() {
        return {
          text: "We agreed on the launch date.",
          source: "microphone",
          model: "test/model",
          durationSeconds: 0.1,
        };
      },
      async summarize() {
        return {
          title: "Launch date decision",
          summary: "We agreed on the launch date.",
          decisions: [],
          actions: [],
          openQuestions: [],
        };
      },
    } as unknown as CompanionService;
    const engine = new CompanionSessionJobs(
      repo,
      service,
      async () => ({}) as EffectiveAssistantConfiguration,
    );
    const creation = {
      id,
      name: "Recording fee82c71",
      sources: ["microphone"],
      consent: true,
    } satisfies Parameters<CompanionSessions["create"]>[1];
    try {
      await repo.create(access, creation);
      await repo.putChunk(access, id, chunk());
      await repo.finalize(access, id, {
        expectedChunks: 1,
        durationSeconds: 1,
      });
      await repo.requestProcessing(access, id, { consent: true });
      await engine.processOne();
      await engine.processOne();
      const done = await repo.get(access, id);
      expect(done.job.status).toBe("complete");
      expect(done.name).toBe("Launch date decision");
      await expect(repo.create(access, creation)).resolves.toEqual(done);
    } finally {
      const session = await repo.get(access, id).catch(() => null);
      if (session) await repo.deleteSchedule(access, id, session.job.runId);
      await clean(owner, 94);
    }
  });
});
