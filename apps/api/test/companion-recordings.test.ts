import { env } from "cloudflare:workers";
import { opusFixture } from "./fixtures/companion-tone";
import { describe, expect, it, vi } from "vitest";
import { CompanionRecordings } from "../src/companion/recordings";
import {
  deleteTenantFiles,
  tenantCompanionKeys,
} from "../src/routes/tenant-purge";
const bytes = opusFixture();
const data = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
const input = () => ({
  id: crypto.randomUUID(),
  source: "system" as const,
  audio: { data, format: "ogg" as const },
  consent: true as const,
});
function importedWav(seconds = 75) {
  const dataBytes = seconds * 16000 * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const put = (offset: number, value: string) =>
    Array.from(value).forEach((c, i) => (bytes[offset + i] = c.charCodeAt(0)));
  put(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, "data");
  view.setUint32(40, dataBytes, true);
  return bytes;
}
describe("private compressed Companion recordings", () => {
  it("stores imported long audio and round-trips its format, name, origin and unknown-capable duration", async () => {
    const repo = new CompanionRecordings(env.DOCUMENTS),
      owner = crypto.randomUUID(),
      id = crypto.randomUUID();
    const bytes = importedWav();
    try {
      const saved = await repo.saveImported(owner, {
        id,
        name: "Interview.wav",
        origin: "google_drive",
        bytes,
        format: "wav",
      });
      expect(saved).toMatchObject({
        source: "upload",
        format: "wav",
        bytes: bytes.length,
        durationSeconds: 75,
        name: "Interview.wav",
        origin: "google_drive",
      });
      const audio = await new CompanionRecordings(env.DOCUMENTS).getAudio(
        owner,
        id,
      );
      expect(audio).toMatchObject({
        source: "upload",
        format: "wav",
        durationSeconds: 75,
        name: "Interview.wav",
      });
      expect(audio.bytes.byteLength).toBe(bytes.byteLength);
      expect(audio.bytes[0]).toBe(bytes[0]);
      expect((await repo.list(owner)).recordings).toContainEqual(saved);
    } finally {
      await repo.remove(owner, id).catch(() => {});
    }
  }, 45000);
  it("hashes only the persisted bytes when importing a Uint8Array view", async () => {
    const repo = new CompanionRecordings(env.DOCUMENTS);
    const owner = crypto.randomUUID();
    const id = crypto.randomUUID();
    const fixture = opusFixture();
    const backing = new Uint8Array(fixture.length + 14).fill(0xa5);
    backing.set(fixture, 7);
    const view = backing.subarray(7, 7 + fixture.length);
    try {
      const saved = await repo.saveImported(owner, {
        id,
        name: "clip.ogg",
        origin: "local",
        bytes: view,
        format: "ogg",
      });
      const expected = new Uint8Array(
        await crypto.subtle.digest("SHA-256", fixture),
      );
      const sha256 = Array.from(expected, (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      expect(saved.sha256).toBe(sha256);
      expect((await repo.getAudio(owner, id)).bytes).toEqual(fixture);
    } finally {
      await repo.remove(owner, id).catch(() => {});
    }
  });
  it("stores compressed bytes, lists durable metadata, reads privately and deletes", async () => {
    const repo = new CompanionRecordings(env.DOCUMENTS),
      owner = crypto.randomUUID(),
      payload = input();
    try {
      const saved = await repo.save(owner, payload);
      expect(saved).toMatchObject({
        id: payload.id,
        source: "system",
        format: "ogg",
        bytes: bytes.length,
        durationSeconds: 0.1,
      });
      expect(
        (await new CompanionRecordings(env.DOCUMENTS).list(owner)).recordings,
      ).toEqual([saved]);
      const object = await repo.get(owner, payload.id);
      expect(new Uint8Array(await object.arrayBuffer())).toEqual(bytes);
      await expect(repo.get("different-owner", payload.id)).rejects.toThrow(
        "not found",
      );
      expect((await repo.list("different-owner")).recordings).toEqual([]);
      await expect(repo.remove("different-owner", payload.id)).rejects.toThrow(
        "not found",
      );
      await repo.remove(owner, payload.id);
      await expect(repo.get(owner, payload.id)).rejects.toThrow("not found");
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });
  it("makes same-id retries idempotent and refuses conflicting contents", async () => {
    const repo = new CompanionRecordings(env.DOCUMENTS),
      owner = crypto.randomUUID(),
      payload = input();
    try {
      const first = await repo.save(owner, payload);
      expect(await repo.save(owner, payload)).toEqual(first);
      await expect(
        repo.save(owner, { ...payload, source: "microphone" }),
      ).rejects.toThrow("different sample");
      expect((await repo.list(owner)).recordings).toHaveLength(1);
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it.each(["sample", "import"] as const)(
    "rejects an in-flight %s retry after its recording has been deleted",
    async (kind) => {
      const bucket = env.DOCUMENTS;
      const repo = new CompanionRecordings(bucket);
      const access = {
        ownerId: crypto.randomUUID(),
        tenantId: 101,
        requireTenant: true,
      };
      const payload = input();
      const save = (target = repo, scope = access) =>
        kind === "sample"
          ? target.save(scope, payload)
          : target.saveImported(scope, {
              id: payload.id,
              name: "Meeting.wav",
              origin: "local",
              format: "wav",
              bytes: importedWav(1),
            });
      await save();
      const audio = await repo.get(access, payload.id);
      await audio.body.cancel();

      const started = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const retrying = new CompanionRecordings({
        head: bucket.head.bind(bucket),
        async put(key: string, value: Uint8Array, options: R2PutOptions) {
          started.resolve();
          await resume.promise;
          return bucket.put(key, value, options);
        },
      } as unknown as R2Bucket);
      const pending = save(retrying);
      try {
        await Promise.race([started.promise, pending]);
        await repo.remove(access, payload.id);
        resume.resolve();

        await expect(pending).rejects.toMatchObject({
          code: "RECORDING_DELETED",
          status: 409,
        });
        await expect(save()).rejects.toMatchObject({
          code: "RECORDING_DELETED",
        });
        await expect(
          save(repo, { ...access, tenantId: 102 }),
        ).rejects.toMatchObject({
          code: "RECORDING_CONFLICT",
        });
        await expect(repo.get(access, payload.id)).rejects.toMatchObject({
          code: "RECORDING_NOT_FOUND",
        });
        await expect(repo.getNotes(access, payload.id)).rejects.toMatchObject({
          code: "RECORDING_NOT_FOUND",
        });
        expect((await repo.list(access)).recordings).toEqual([]);
        expect(await bucket.head(audio.key)).toMatchObject({
          size: 0,
          customMetadata: { deleted: "true", tenantId: "101" },
        });
      } finally {
        resume.resolve();
        await pending.catch(() => {});
        await bucket.delete(audio.key);
      }
    },
  );

  it("purges active and legacy recording leases with their stored tenant", async () => {
    const bucket = env.DOCUMENTS;
    const repo = new CompanionRecordings(bucket);
    const ownerId = crypto.randomUUID();
    const tenantId = 982057;
    const access = { ownerId, tenantId, requireTenant: true };
    const otherAccess = { ...access, tenantId: 982058 };
    const save = async (scope: typeof access) => {
      const payload = input();
      await repo.save(scope, payload);
      const audio = await repo.get(scope, payload.id);
      await audio.body.cancel();
      return {
        id: payload.id,
        audioKey: audio.key,
        leaseKey: audio.key
          .replace("companion/samples/", "companion/recording-leases/")
          .replace(/\.ogg$/, ""),
      };
    };
    const recording = await save(access);
    const legacy = await save(access);
    const other = await save(otherAccess);
    await repo.withNotesLock(ownerId, other.id, async () => {});
    await repo.remove(access, legacy.id);
    await bucket.put(legacy.leaseKey, "released");
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const pending = repo.withNotesLock(ownerId, recording.id, async () => {
      started.resolve();
      await resume.promise;
    });
    try {
      await Promise.race([started.promise, pending]);
      const keys = await tenantCompanionKeys(bucket, tenantId);
      expect(keys).toContain(recording.leaseKey);
      expect(keys).toContain(legacy.leaseKey);
      expect(keys).not.toContain(other.leaseKey);
      expect((await bucket.head(recording.leaseKey))?.customMetadata).toEqual({
        tenantId: String(tenantId),
        expiresAt: expect.any(String),
      });

      expect((await bucket.head(other.leaseKey))?.customMetadata).toEqual({
        tenantId: String(otherAccess.tenantId),
      });

      await deleteTenantFiles(bucket, keys, async () => {});
      resume.resolve();
      await pending;
      expect(await bucket.head(recording.audioKey)).toBeNull();
      expect(await bucket.head(recording.leaseKey)).toBeNull();
      expect(await bucket.head(legacy.leaseKey)).toBeNull();
      expect(await bucket.head(other.leaseKey)).not.toBeNull();
    } finally {
      resume.resolve();
      await pending.catch(() => {});
      await bucket.delete(
        [recording, legacy, other].flatMap(({ audioKey, leaseKey }) => [
          audioKey,
          leaseKey,
        ]),
      );
    }
  });

  it.each(["sample", "import"] as const)(
    "confirms a stored %s after the upload reply from R2 is lost",
    async (kind) => {
      const bucket = env.DOCUMENTS;
      const owner = crypto.randomUUID();
      const payload = input();
      const repo = new CompanionRecordings(bucket);
      const uploading = new CompanionRecordings({
        head: bucket.head.bind(bucket),
        async put(key: string, value: Uint8Array, options: R2PutOptions) {
          await bucket.put(key, value, options);
          throw new Error("Upload reply unavailable");
        },
      } as unknown as R2Bucket);
      try {
        const saved =
          kind === "sample"
            ? uploading.save(owner, payload)
            : uploading.saveImported(owner, {
                id: payload.id,
                name: "Meeting.wav",
                origin: "local",
                format: "wav",
                bytes: importedWav(1),
              });
        await expect(saved).resolves.toMatchObject({ id: payload.id });
        expect((await repo.list(owner)).recordings).toEqual([await saved]);
      } finally {
        await repo.remove(owner, payload.id).catch(() => {});
      }
    },
  );

  it("keeps the audio available for retry when deleting its saved notes fails", async () => {
    const bucket = env.DOCUMENTS;
    const repo = new CompanionRecordings(bucket);
    const owner = crypto.randomUUID();
    const payload = input();
    const failure = new Error("Notes removal interrupted");
    let interrupt = true;
    const removing = new CompanionRecordings({
      head: bucket.head.bind(bucket),
      put: bucket.put.bind(bucket),
      async delete(keys: string | string[]) {
        for (const key of typeof keys === "string" ? [keys] : keys) {
          if (interrupt && key.endsWith(".notes.json")) throw failure;
          await bucket.delete(key);
        }
      },
    } as unknown as R2Bucket);
    try {
      await repo.save(owner, payload);
      await repo.storeNotes(owner, payload.id, {
        language: "en",
        transcript: {
          text: "Saved notes before deletion.",
          source: payload.source,
          model: "test/stt",
          durationSeconds: 0.1,
        },
        summary: null,
      });
      const audio = await repo.get(owner, payload.id);
      await audio.body.cancel();
      const notesKey = audio.key.replace(/\.ogg$/, ".notes.json");

      await expect(removing.remove(owner, payload.id)).rejects.toBe(failure);
      expect(await bucket.head(audio.key)).not.toBeNull();
      expect(await bucket.head(notesKey)).not.toBeNull();

      interrupt = false;
      await removing.remove(owner, payload.id);
      expect(await bucket.head(audio.key)).toMatchObject({ size: 0 });
      await expect(repo.get(owner, payload.id)).rejects.toMatchObject({
        code: "RECORDING_NOT_FOUND",
      });
      expect(await bucket.head(notesKey)).toBeNull();
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it("removes a late notes write after the audio was replaced by a deletion marker", async () => {
    const bucket = env.DOCUMENTS;
    const repo = new CompanionRecordings(bucket);
    const owner = crypto.randomUUID();
    const payload = input();
    await repo.save(owner, payload);
    const audio = await repo.get(owner, payload.id);
    await audio.body.cancel();
    const notesKey = audio.key.replace(/\.ogg$/, ".notes.json");
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const writer = new CompanionRecordings({
      head: bucket.head.bind(bucket),
      delete: bucket.delete.bind(bucket),
      async put(key: string, value: string, options: R2PutOptions) {
        started.resolve();
        await resume.promise;
        return bucket.put(key, value, options);
      },
    } as unknown as R2Bucket);
    const writing = writer.storeNotes(owner, payload.id, {
      language: "en",
      transcript: {
        text: "Late transcript.",
        source: payload.source,
        model: "test/stt",
        durationSeconds: 0.1,
      },
      summary: null,
    });
    try {
      await Promise.race([started.promise, writing]);
      await repo.remove(owner, payload.id);
      resume.resolve();
      await expect(writing).rejects.toMatchObject({
        code: "RECORDING_NOT_FOUND",
      });
      expect(await bucket.head(notesKey)).toBeNull();
    } finally {
      resume.resolve();
      await writing.catch(() => {});
      await bucket.delete([audio.key, notesKey]);
    }
  });

  it.each([false, true])(
    "checks the audio object after an ambiguous deletion reply (applied: %s)",
    async (deleted) => {
      const bucket = env.DOCUMENTS;
      const repo = new CompanionRecordings(bucket);
      const owner = crypto.randomUUID();
      const payload = input();
      const removing = new CompanionRecordings({
        head: bucket.head.bind(bucket),
        delete: bucket.delete.bind(bucket),
        async put(key: string, value: string, options: R2PutOptions) {
          if (key.endsWith(".ogg")) {
            if (deleted) await bucket.put(key, value, options);
            throw new Error("Audio deletion reply unavailable");
          }
          return bucket.put(key, value, options);
        },
      } as unknown as R2Bucket);
      try {
        await repo.save(owner, payload);
        const result = removing.remove(owner, payload.id);
        if (deleted) {
          await expect(result).resolves.toBeUndefined();
          expect((await repo.list(owner)).recordings).toEqual([]);
        } else {
          await expect(result).rejects.toMatchObject({
            code: "STORAGE_UNAVAILABLE",
          });
          expect((await repo.list(owner)).recordings).toHaveLength(1);
        }
      } finally {
        await repo.remove(owner, payload.id).catch(() => {});
      }
    },
  );

  it("persists and reads notes beside a private recording without opening its audio stream", async () => {
    const owner = crypto.randomUUID();
    const repo = new CompanionRecordings(env.DOCUMENTS);
    const payload = input();
    const notes = {
      language: "auto",
      transcript: {
        text: "Reviewed the launch date.",
        source: payload.source,
        model: "test/stt",
        durationSeconds: 0.1,
      },
      summary: {
        summary: "The team reviewed the launch date.",
        decisions: [],
        actions: [],
        openQuestions: [],
      },
    };
    try {
      await repo.save(owner, payload);
      const get = vi.fn((key: string) => env.DOCUMENTS.get(key));
      const notesRepo = new CompanionRecordings({
        get,
        head: env.DOCUMENTS.head.bind(env.DOCUMENTS),
        put: env.DOCUMENTS.put.bind(env.DOCUMENTS),
      } as unknown as R2Bucket);
      await notesRepo.storeNotes(owner, payload.id, notes);
      expect(await notesRepo.getNotes(owner, payload.id)).toEqual(notes);
      expect(get.mock.calls).toEqual([
        [expect.stringContaining(`/${payload.id}.notes.json`)],
      ]);
      expect((await repo.list(owner)).recordings).toHaveLength(1);
      await expect(
        repo.getNotes("different-owner", payload.id),
      ).rejects.toThrow("not found");
      await repo.remove(owner, payload.id);
      await expect(repo.getNotes(owner, payload.id)).rejects.toThrow(
        "not found",
      );
      expect((await repo.list(owner)).recordings).toEqual([]);
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it("rejects malformed persisted notes instead of trusting cached provider output", async () => {
    const owner = crypto.randomUUID();
    const repo = new CompanionRecordings(env.DOCUMENTS);
    const payload = input();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(owner),
    );
    const prefix = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const key = `companion/samples/${prefix}/${payload.id}.notes.json`;
    try {
      await repo.save(owner, payload);
      await env.DOCUMENTS.put(
        key,
        JSON.stringify({
          transcript: { text: "too long".repeat(10000) },
          summary: null,
        }),
      );
      await expect(repo.getNotes(owner, payload.id)).rejects.toThrow(
        "Stored recording notes are invalid",
      );
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it("rejects oversized notes sidecars before parsing them", async () => {
    const owner = crypto.randomUUID();
    const repo = new CompanionRecordings(env.DOCUMENTS);
    const payload = input();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(owner),
    );
    const prefix = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const key = `companion/samples/${prefix}/${payload.id}.notes.json`;
    const cancel = vi.fn();
    const get = async (path: string) => {
      const object = await env.DOCUMENTS.get(path);
      if (!object || path !== key) return object;
      const cancelStream = object.body.cancel.bind(object.body);
      vi.spyOn(object.body, "cancel").mockImplementationOnce(async () => {
        cancel();
        await cancelStream();
      });
      return object;
    };
    const notesRepo = new CompanionRecordings({
      get,
      head: env.DOCUMENTS.head.bind(env.DOCUMENTS),
    } as unknown as R2Bucket);
    try {
      await repo.save(owner, payload);
      await env.DOCUMENTS.put(key, " ".repeat(128 * 1024 + 1));
      await expect(notesRepo.getNotes(owner, payload.id)).rejects.toThrow(
        "Stored recording notes are invalid",
      );
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it("rejects oversized schema-valid notes without replacing a saved transcript", async () => {
    const owner = crypto.randomUUID();
    const repo = new CompanionRecordings(env.DOCUMENTS);
    const payload = input();
    const previous = {
      language: "auto",
      transcript: {
        text: "The group reviewed next steps.",
        source: payload.source,
        model: "test/stt",
        durationSeconds: 0.1,
      },
      summary: null,
    };
    const oversized = {
      transcript: previous.transcript,
      summary: {
        summary: "A summary",
        decisions: Array.from({ length: 50 }, () => "d".repeat(2000)),
        actions: [],
        openQuestions: Array.from({ length: 50 }, () => "q".repeat(2000)),
      },
    };
    try {
      await repo.save(owner, payload);
      await repo.storeNotes(owner, payload.id, previous);
      await expect(
        repo.storeNotes(owner, payload.id, oversized),
      ).rejects.toThrow(
        "Provider returned recording notes that exceed the storage limit",
      );
      await expect(repo.getNotes(owner, payload.id)).resolves.toEqual(previous);
    } finally {
      await repo.remove(owner, payload.id).catch(() => {});
    }
  });

  it("rejects unavailable storage, missing consent and invalid audio", async () => {
    await expect(
      new CompanionRecordings().save("owner", input()),
    ).rejects.toThrow("storage");
    const repo = new CompanionRecordings(env.DOCUMENTS);
    await expect(
      repo.save("owner", { ...input(), consent: false } as any),
    ).rejects.toThrow();
    await expect(
      repo.save("owner", {
        ...input(),
        audio: { data: "invalid", format: "ogg" },
      }),
    ).rejects.toThrow();
  });
});

it("checks ownership before conversation cleanup and preserves audio if cleanup fails", async () => {
  const owner = crypto.randomUUID(),
    payload = input();
  const cleanup = vi
    .fn()
    .mockRejectedValue(new Error("Conversation cleanup failed"));
  const repo = new CompanionRecordings(env.DOCUMENTS, cleanup);
  await repo.save(owner, payload);
  await expect(repo.remove("another-owner", payload.id)).rejects.toThrow(
    "not found",
  );
  expect(cleanup).not.toHaveBeenCalled();
  await expect(repo.remove(owner, payload.id)).rejects.toThrow(
    "Conversation cleanup failed",
  );
  expect(await repo.get(owner, payload.id)).toBeTruthy();
  cleanup.mockResolvedValue(undefined);
  await repo.remove(owner, payload.id);
  expect(cleanup).toHaveBeenCalledWith(owner, payload.id);
  await expect(repo.get(owner, payload.id)).rejects.toThrow("not found");
});
