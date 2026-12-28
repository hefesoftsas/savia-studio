import { env } from "cloudflare:workers";
import { generateText } from "ai";
import { beforeAll, expect, it } from "vitest";
import { createApp } from "../src/app";
import { companionInferenceModel } from "../src/companion-runner/inference";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";
import credentials from "../../../packages/db/migrations/0121_companion_runner_credentials.sql?raw";
import renewal from "../../../packages/db/migrations/0138_companion_runner_renewal.sql?raw";

beforeAll(async () => {
  const db = env.DB;
  const principalTable = baseline.match(
    /CREATE TABLE (?:IF NOT EXISTS )?`identity_principal` \([\s\S]+?\);/i,
  )![0];
  for (const statement of [principalTable, jobs, presence, credentials, renewal]
    .join("\n")
    .replaceAll("--> statement-breakpoint", "")
    .split(";")
    .filter((sql) => sql.trim())) {
    await db.prepare(statement).run();
  }
  for (const id of ["runner-owner", "runner-other", "runner-recovery"]) {
    await db
      .prepare(
        "INSERT INTO identity_principal (id, issuer, subject, email, display_name, created_at, updated_at) VALUES (?, 'test', ?, ?, ?, '2026-01-01', '2026-01-01')",
      )
      .bind(id, id, `${id}@example.test`, id)
      .run();
  }
});

function runnerFixture() {
  const db = env.DB;
  const authenticator = {
    async authenticate(request: Request) {
      const actor = await agencyMemberAuthenticator().authenticate(request, db);
      return {
        ...actor,
        principal: {
          ...actor.principal,
          id: request.headers.get("x-test-principal") ?? actor.principal.id,
        },
      };
    },
  };
  const appArguments: Parameters<typeof createApp> = [
    db,
    undefined,
    undefined,
    authenticator,
  ];
  appArguments[31] = { authorize: ({ kind }) => kind === "diagnostic" };
  const app = createApp(...appArguments);
  const root = "/v1/companion/runner";
  const request = (path: string, principal: string, init?: RequestInit) =>
    app.request(`http://127.0.0.1:8787${root}${path}`, {
      ...init,
      headers: {
        "x-test-principal": principal,
        "content-type": "application/json",
      },
    });

  return { db, request };
}

it("reclaims only an expired diagnostic in place and fences its former lease", async () => {
  const { db, request } = runnerFixture();
  const post = (path: string, body?: unknown, principal = "runner-recovery") =>
    request(path, principal, { method: "POST", body: JSON.stringify(body) });
  const queued = await post("/jobs");
  expect(queued.status).toBe(201);
  const claim = async () =>
    (
      (await (await post("/claim")).json()) as {
        data: { id: string; lease: string };
      }
    ).data;
  const first = await claim();
  const resume = { kind: "diagnostic", input: { resumeId: first.id } };
  expect((await post("/jobs", resume)).status).toBe(409);
  await db
    .prepare(
      "UPDATE companion_runner_jobs SET lease_expires_at = ? WHERE id = ?",
    )
    .bind("2000-01-01T00:00:00Z", first.id)
    .run();
  expect(
    await (await request("/jobs", "runner-recovery")).json(),
  ).toMatchObject({
    data: [{ id: first.id, state: "interrupted", canResume: true }],
  });
  expect((await post("/jobs", resume, "runner-other")).status).toBe(409);
  const attempts = await Promise.all([
    post("/jobs", resume),
    post("/jobs", resume),
  ]);
  expect(attempts.map((res) => res.status).sort()).toEqual([201, 409]);
  const next = await claim();
  expect(next.id).toBe(first.id);
  expect(next.lease).not.toBe(first.lease);
  const complete = (lease: string) =>
    post(`/jobs/${first.id}/complete`, {
      lease,
      result: { platform: "macos", arch: "aarch64", version: "test" },
    });
  expect((await complete(first.lease)).status).toBe(409);
  expect((await complete(next.lease)).status).toBe(200);
  expect((await complete(next.lease)).status).toBe(200);
  expect((await post("/jobs", resume)).status).toBe(409);
  const history = await (await request("/jobs", "runner-recovery")).json();
  expect(history).toMatchObject({
    data: [{ id: first.id, state: "succeeded" }],
  });
});

it("shows recent Runner claims only to the account that made them", async () => {
  const { db, request } = runnerFixture();
  const initial = await request("/status", "runner-owner");
  expect(initial.status).toBe(200);
  expect(await initial.json()).toEqual({
    connected: false,
    lastSeenAt: null,
    capabilities: [],
  });

  const claim = await request("/claim", "runner-owner", {
    method: "POST",
    body: JSON.stringify({ capabilities: ["diagnostic"] }),
  });
  expect(claim.status).toBe(200);
  const status = await request("/status", "runner-owner");
  expect(status.headers.get("cache-control")).toBe("private, no-store");
  expect(await status.json()).toEqual({
    connected: true,
    lastSeenAt: expect.any(String),
    capabilities: ["diagnostic"],
  });
  expect(await (await request("/status", "runner-other")).json()).toEqual({
    connected: false,
    lastSeenAt: null,
    capabilities: [],
  });

  await db
    .prepare(
      "UPDATE companion_runner_presence SET last_seen_at = ? WHERE principal_id = ?",
    )
    .bind("2026-01-01T00:00:00.000Z", "runner-owner")
    .run();
  expect(await (await request("/status", "runner-owner")).json()).toEqual({
    connected: false,
    lastSeenAt: "2026-01-01T00:00:00.000Z",
    capabilities: [],
  });

  const send = (path: string, principal: string, body: unknown) =>
    request(path, principal, { method: "POST", body: JSON.stringify(body) });
  expect(
    (await send("/jobs", "runner-owner", { kind: "savia.ai.chat", input: {} }))
      .status,
  ).toBe(400);
  await send("/claim", "runner-owner", { capabilities: ["savia-ai"] });

  const response = generateText({
    model: companionInferenceModel(db, "runner-owner"),
    prompt: "A synthetic test prompt",
  });
  type ClaimedJob = {
    id: string;
    lease: string;
    input: { messages: unknown[] };
  };
  let job: ClaimedJob | null = null;
  for (let attempt = 0; attempt < 20 && !job; attempt++) {
    const wrongAccount = await send("/claim", "runner-other", {
      capabilities: ["savia-ai"],
    });
    expect(await wrongAccount.json()).toEqual({ data: null });
    const claim = await send("/claim", "runner-owner", {
      capabilities: ["savia-ai"],
    });
    job = ((await claim.json()) as { data: ClaimedJob | null }).data;
    if (!job) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!job) throw new Error("Companion did not receive the assistant task");
  expect(JSON.stringify(job.input.messages)).toContain(
    "A synthetic test prompt",
  );
  const queued = generateText({
    model: companionInferenceModel(db, "runner-owner"),
    prompt: "A second synthetic test prompt",
    maxRetries: 0,
  }).then(
    (result) => result.text,
    (error: unknown) => error,
  );
  const publicJobs = await request("/jobs", "runner-owner");
  expect(await publicJobs.text()).not.toContain("A synthetic test prompt");
  await new Promise((resolve) => setTimeout(resolve, 125));
  const completed = await send(`/jobs/${job.id}/complete`, "runner-owner", {
    lease: job.lease,
    result: {
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Verified" },
          finish_reason: "stop",
        },
      ],
    },
  });
  expect(completed.status).toBe(200);
  expect((await response).text).toBe("Verified");
  expect(
    await db
      .prepare("SELECT id FROM companion_runner_jobs WHERE id = ?")
      .bind(job.id)
      .first(),
  ).toBeNull();

  let secondJob: ClaimedJob | null = null;
  await expect
    .poll(async () => {
      const claim = await send("/claim", "runner-owner", {
        capabilities: ["savia-ai"],
      });
      secondJob = ((await claim.json()) as { data: ClaimedJob | null }).data;
      return secondJob?.input.messages;
    })
    .toEqual(expect.any(Array));
  const next = secondJob as ClaimedJob | null;
  if (!next) throw new Error("Companion did not receive the waiting task");
  expect(JSON.stringify(next.input.messages)).toContain(
    "A second synthetic test prompt",
  );
  expect(
    (
      await send(`/jobs/${next.id}/complete`, "runner-owner", {
        lease: next.lease,
        result: {
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "Second verified" },
              finish_reason: "stop",
            },
          ],
        },
      })
    ).status,
  ).toBe(200);
  expect(await queued).toBe("Second verified");
});
