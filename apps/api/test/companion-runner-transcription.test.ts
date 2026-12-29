import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { expect, it } from "vitest";
import { authenticationMiddleware } from "../src/auth/middleware";
import { registerCompanionRunnerRoutes } from "../src/companion-runner/routes";
import {
  cleanupRunnerTranscription,
  createRunnerTranscription,
  runnerTranscriptionCapability,
  runnerTranscriptionKind,
  runnerTranscriptionOptions,
} from "../src/companion-runner/transcription";
import { CompanionSessions } from "../src/companion/sessions";
import { CompanionSessionJobs } from "../src/companion/session-jobs";
import { CompanionService } from "../src/companion/service";
import { opusFixtureBase64 } from "./fixtures/companion-tone";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";

// This integration test transfers a full 16 MiB slice through R2 and waits
// for two independently claimed jobs on the shared CI runner.
it("serves only authorized audio slices and removes the source after transcription", async () => {
  const db = env.DB;
  const files = env.DOCUMENTS;
  const prefix = "companion/runner-transcription/";
  const owner = "runner-transcription-owner";
  const other = "runner-transcription-other";
  const principalTable = baseline.match(
    /CREATE TABLE (?:IF NOT EXISTS )?`identity_principal` \([\s\S]+?\);/i,
  )![0];
  for (const sql of [principalTable, jobs, presence]
    .join("\n")
    .split(";")
    .filter((statement) => statement.trim()))
    await db.prepare(sql).run();
  for (const id of [owner, other])
    await db
      .prepare(
        "INSERT INTO identity_principal (id,issuer,subject,email,display_name,created_at,updated_at) VALUES (?,'tests',?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
      )
      .bind(id, id, `${id}@example.test`, id)
      .run();

  const app = new OpenAPIHono();
  app.use(
    "*",
    authenticationMiddleware(db, {
      async authenticate(request) {
        const actor = await agencyMemberAuthenticator().authenticate(
          request,
          db,
        );
        return {
          ...actor,
          principal: {
            ...actor.principal,
            id: request.headers.get("x-test-principal") ?? owner,
          },
        };
      },
    }),
  );
  registerCompanionRunnerRoutes(app, db, runnerTranscriptionOptions(files));
  const send = (path: string, body: unknown, principal = owner) =>
    app.request(`http://127.0.0.1:8787/v1/companion/runner${path}`, {
      method: "POST",
      headers: {
        "x-test-principal": principal,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const capabilities = [runnerTranscriptionCapability];
  expect(
    (await send("/jobs", { kind: runnerTranscriptionKind, input: {} })).status,
  ).toBe(400);
  await send("/claim", { capabilities });

  const sliceSize = 16 * 1024 * 1024;
  const bytes = new Uint8Array(sliceSize + 2);
  bytes[0] = 32;
  bytes[sliceSize] = 99;
  bytes[sliceSize + 1] = 42;
  const pending = createRunnerTranscription(db, files)(owner, {
    bytes,
    format: "wav",
    language: "es",
  });

  type Claim = {
    id: string;
    lease: string;
    acceptsModel?: true;
    input: { assetId: string };
  };
  const claimNext = async () => {
    let claim: Claim | null = null;
    // The claim becomes available only after the 16 MiB R2 write completes.
    // Bound each wait independently and stop as soon as the job is visible.
    await expect
      .poll(
        async () => {
          const response = await send("/claim", { capabilities });
          const body = await response.json<{ data: Claim | null }>();
          claim = body.data;
          return claim;
        },
        { interval: 100, timeout: 10_000 },
      )
      .toMatchObject({ id: expect.any(String) });
    if (!claim) throw new Error("Missing Runner audio claim");
    return claim as Claim;
  };
  const job = await claimNext();
  expect(job.acceptsModel).toBe(true);
  expect(job.input).not.toHaveProperty("acceptsModel");
  const path = `/jobs/${job.id}/assets`;
  const { assetId } = job.input;
  const asset = (index: number) => ({
    lease: job.lease,
    assetId: `${assetId}-${index}`,
  });
  expect((await send(path, asset(0), other)).status).toBe(409);
  expect((await send(path, asset(2))).status).toBe(404);
  const first = await send(path, asset(0));
  expect(first.status).toBe(200);
  const firstSlice = new Uint8Array(await first.arrayBuffer());
  expect(firstSlice.length).toBe(sliceSize);
  expect(firstSlice[0]).toBe(32);

  const next = await send(path, asset(1));
  expect(next.status).toBe(200);
  expect(new Uint8Array(await next.arrayBuffer())).toEqual(
    new Uint8Array([99, 42]),
  );
  expect(
    (
      await send(`/jobs/${job.id}/complete`, {
        lease: job.lease,
        result: { text: "A synthetic transcript.", model: "unknown-model" },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await send(`/jobs/${job.id}/complete`, {
        lease: job.lease,
        result: { text: "A synthetic transcript.", model: "gemini-4-argon" },
      })
    ).status,
  ).toBe(200);
  await expect(pending).resolves.toEqual({
    text: "A synthetic transcript.",
    model: "gemini-4-argon",
  });
  expect((await files.list({ prefix })).objects).toEqual([]);

  const sessions = new CompanionSessions(files);
  const access = { ownerId: owner, tenantId: 101, requireTenant: true };
  const sessionId = crypto.randomUUID();
  await sessions.create(access, {
    id: sessionId,
    name: "Recording with a Runner transcript",
    sources: ["microphone"],
    consent: true,
  });
  await sessions.putChunk(access, sessionId, {
    source: "microphone",
    sequence: 0,
    startSeconds: 0,
    audio: { data: opusFixtureBase64, format: "ogg" },
  });
  await sessions.finalize(access, sessionId, {
    durationSeconds: 1,
    expectedChunks: 1,
  });
  await sessions.requestProcessing(access, sessionId, {
    consent: true,
    transcriptionProvider: "companion-runner",
    provider: "openrouter",
  });
  const processor = new CompanionSessionJobs(
    sessions,
    new CompanionService({
      executeTranscription: createRunnerTranscription(db, files),
    }),
    async () => ({ model: "test/summary" }),
  );
  const processing = processor.processOne();
  const sessionJob = await claimNext();
  const sessionAudio = await send(`/jobs/${sessionJob.id}/assets`, {
    lease: sessionJob.lease,
    assetId: `${sessionJob.input.assetId}-0`,
  });
  expect(sessionAudio.status).toBe(200);
  expect(new Uint8Array(await sessionAudio.arrayBuffer()).slice(0, 4)).toEqual(
    new TextEncoder().encode("OggS"),
  );
  expect(
    (
      await send(`/jobs/${sessionJob.id}/complete`, {
        lease: sessionJob.lease,
        result: { text: "The recorded words are saved." },
      })
    ).status,
  ).toBe(200);
  await expect(processing).resolves.toMatchObject({
    processed: true,
    sessionId,
  });
  expect(await sessions.get(access, sessionId)).toMatchObject({
    job: {
      status: "summarizing",
      transcriptionProvider: "companion-runner",
      provider: "openrouter",
      transcripts: {
        "microphone:0": {
          model: "muse-ember-1.1",
          text: "The recorded words are saved.",
        },
      },
    },
  });
  expect((await files.list({ prefix })).objects).toEqual([]);

  const expired = `${prefix}0000000000000/test/expired`;
  const valid = `${prefix}${Date.now() + 120_000}/test/valid`;
  await files.put(expired, "expired");
  await files.put(valid, "valid");
  await cleanupRunnerTranscription(files);
  expect(await files.head(expired)).toBeNull();
  expect(await files.head(valid)).not.toBeNull();
  await files.delete(valid);
}, 60_000);
