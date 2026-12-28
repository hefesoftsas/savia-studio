import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import {
  createRunnerCredential,
  createLinuxRunnerCredential,
} from "../src/companion-runner/credentials";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";
import credentials from "../../../packages/db/migrations/0121_companion_runner_credentials.sql?raw";
import linux from "../../../packages/db/migrations/0123_companion_runner_linux_credentials.sql?raw";
import renewal from "../../../packages/db/migrations/0138_companion_runner_renewal.sql?raw";

const db = env.DB;
const root = "https://savia.test/v1/companion/runner";
const day = 86_400_000;
const start = Date.parse("2026-12-04T12:00:00.000Z");

beforeAll(async () => {
  const principal = baseline.match(
    /CREATE TABLE (?:IF NOT EXISTS )?`identity_principal` \([\s\S]+?\);/i,
  )![0];
  for (const sql of [principal, jobs, presence, credentials, linux, renewal]
    .join("\n")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)) {
    await db.prepare(sql).run();
  }
  // Empty workspace tables used by the worker's sections response.
  for (const sql of [
    "CREATE TABLE identity_global_role (principal_id TEXT, role TEXT)",
    "CREATE TABLE tenants (id INTEGER, kind TEXT, is_active INTEGER)",
    "CREATE TABLE identity_tenant_membership (tenant_id INTEGER, principal_id TEXT, is_active INTEGER, role TEXT)",
    "CREATE TABLE studio_extension_installations (tenant_id TEXT, enabled INTEGER, id TEXT, version TEXT)",
    "CREATE TABLE plugin_store_artifacts (tenant_id TEXT, id TEXT, version TEXT, store_json TEXT)",
    "CREATE TABLE workspace_options (tenant_id INTEGER, option_id TEXT, enabled INTEGER, role_ids TEXT)",
    "CREATE TABLE access_assignments (scope TEXT, principal_id TEXT, role_id TEXT)",
    "CREATE TABLE access_roles (scope TEXT, id TEXT, enabled INTEGER, protected INTEGER, legacy_role TEXT)",
  ])
    await db.prepare(sql).run();
});

afterEach(() => vi.useRealTimers());

async function digest(token: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
  );
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function testKey() {
  return `savia_runner_${crypto.randomUUID().replaceAll("-", "")}${crypto.randomUUID().slice(0, 11)}`;
}

async function fixture() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  const owner = `renewal-${crypto.randomUUID()}`;
  const other = `renewal-${crypto.randomUUID()}`;
  for (const id of [owner, other]) {
    await db
      .prepare(
        "INSERT INTO identity_principal (id, issuer, subject, email, display_name, created_at, updated_at) VALUES (?, 'test', ?, ?, ?, '2026-01-01', '2026-01-01')",
      )
      .bind(id, id, `${id}@example.test`, id)
      .run();
  }
  const auth = {
    async authenticate(request: Request) {
      const actor = await agencyMemberAuthenticator().authenticate(request, db);
      const kind = request.headers.get("x-test-kind");
      return {
        ...actor,
        principal: {
          ...actor.principal,
          id: request.headers.get("x-test-owner") ?? owner,
        },
        ...(kind === "oauth"
          ? {
              credential: {
                kind: "oauth" as const,
                scopes: ["savia.api.read", "savia.api.write"],
              },
            }
          : {}),
        ...(kind === "impersonated"
          ? {
              impersonation: {
                sessionId: "test-session",
                tenantId: 1,
                expiresAt: new Date(start + day).toISOString(),
                actor: {
                  id: other,
                  email: "other@example.test",
                  displayName: "Other",
                },
              },
            }
          : {}),
      };
    },
  };
  const app = createApp(db, undefined, undefined, auth);
  const request = (
    path: string,
    options: {
      method?: string;
      body?: unknown;
      token?: string;
      principal?: string;
      kind?: string;
      origin?: string;
    } = {},
  ) => {
    const headers = new Headers({
      "content-type": "application/json",
      "x-test-owner": options.principal ?? owner,
    });
    if (options.token) headers.set("authorization", `Bearer ${options.token}`);
    if (options.kind) headers.set("x-test-kind", options.kind);
    if (options.origin) headers.set("origin", options.origin);
    return app.request(root + path, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers,
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
  };
  const current = await createRunnerCredential(db, owner);
  const successor = testKey();
  const hash = await digest(successor);
  const future = testKey();
  const futureHash = await digest(future);
  const propose = (tokenHash = hash, token = current.token) =>
    request("/credential/renewal/request", { token, body: { tokenHash } });
  const approve = (code = hash.slice(0, 16), enabled = true) =>
    request("/credential/renewal", { body: { enabled, code } });
  const renew = (token = successor, tokenHash = futureHash) =>
    request("/credential/renew", { token, body: { tokenHash } });
  return {
    owner,
    other,
    request,
    current,
    successor,
    future,
    hash,
    propose,
    approve,
    renew,
  };
}

it("requires owner approval and promotes only within the final seven days", async () => {
  const f = await fixture();
  const pending = await f.propose();
  expect(pending.status).toBe(200);
  const pendingText = await pending.text();
  expect(JSON.parse(pendingText)).toMatchObject({
    credentialRenewal: {
      state: "pending",
      code: f.hash.slice(0, 16),
      expiresAt: f.current.expiresAt,
    },
  });
  expect(pendingText).not.toContain(f.hash);
  expect(pendingText).not.toContain(f.successor);
  expect((await f.renew()).status).toBe(401);
  const status = await f.request("/status");
  expect(status.headers.get("cache-control")).toBe("private, no-store");
  expect(await status.json()).toMatchObject({
    credentialRenewal: { state: "pending", code: f.hash.slice(0, 16) },
  });
  expect((await f.approve()).status).toBe(200);
  expect((await f.renew(f.current.token)).status).toBe(401);
  const jobs = await f.request("/jobs?sections=1", { token: f.current.token });
  expect(jobs.status).toBe(200);
  expect(await jobs.json()).toMatchObject({
    credentialRenewal: { state: "enabled", due: false },
  });
  vi.setSystemTime(start + 23 * day - 1);
  expect((await f.renew()).status).toBe(409);
  vi.setSystemTime(start + 23 * day);
  const due = await f.request("/jobs?sections=1", { token: f.current.token });
  expect(await due.json()).toMatchObject({
    credentialRenewal: { state: "enabled", due: true },
  });
  const rotated = await f.renew();
  expect(rotated.status).toBe(200);
  expect(await rotated.json()).toEqual({
    expiresAt: new Date(start + 53 * day).toISOString(),
  });
  expect((await f.request("/jobs", { token: f.current.token })).status).toBe(
    401,
  );
  // A lost response is recoverable by using the promoted token directly.
  const promoted = await f.request("/jobs", { token: f.successor });
  expect(promoted.status).toBe(200);
  expect(await promoted.text()).not.toContain(f.hash);
  expect((await f.renew()).status).toBe(401);
});

it("chains renewals without another approval and disables only the next change", async () => {
  const f = await fixture();
  expect((await f.propose()).status).toBe(200);
  expect((await f.approve()).status).toBe(200);
  vi.setSystemTime(start + 23 * day);
  expect((await f.renew()).status).toBe(200);
  const next = testKey();
  const nextHash = await digest(next);
  // A delayed request for an older pairing cannot cancel this one.
  expect((await f.approve(undefined, false)).status).toBe(409);
  expect((await f.renew(f.future, nextHash)).status).toBe(409);
  vi.setSystemTime(start + 46 * day);
  const second = await f.renew(f.future, nextHash);
  expect(second.status).toBe(200);
  expect(await second.json()).toEqual({
    expiresAt: new Date(start + 76 * day).toISOString(),
  });
  for (const token of [f.current.token, f.successor, next])
    expect((await f.request("/jobs", { token })).status).toBe(401);
  const status = await f.request("/jobs?sections=1", { token: f.future });
  expect(await status.json()).toMatchObject({
    credentialRenewal: {
      state: "enabled",
      code: nextHash.slice(0, 16),
      due: false,
    },
  });
  expect((await f.approve(nextHash.slice(0, 16), false)).status).toBe(200);
  vi.setSystemTime(start + 69 * day);
  expect((await f.renew(next, await digest(testKey()))).status).toBe(401);
  expect((await f.request("/jobs", { token: f.future })).status).toBe(200);
});

it("cannot promote a prepared key for an inactive account", async () => {
  const f = await fixture();
  expect((await f.propose()).status).toBe(200);
  expect((await f.approve()).status).toBe(200);
  await db
    .prepare("UPDATE identity_principal SET is_active = 0 WHERE id = ?")
    .bind(f.owner)
    .run();
  vi.setSystemTime(start + 23 * day);
  expect((await f.renew()).status).toBe(401);
  expect((await f.request("/jobs", { token: f.current.token })).status).toBe(
    401,
  );
});

it("rejects reused successor hashes and an expired current credential", async () => {
  const f = await fixture();
  const currentHash = await digest(f.current.token);
  expect((await f.propose(currentHash)).status).toBe(409);
  expect((await f.propose()).status).toBe(200);
  expect((await f.approve()).status).toBe(200);
  vi.setSystemTime(start + 23 * day);
  expect((await f.renew(f.successor, currentHash)).status).toBe(409);
  expect((await f.renew(f.successor, f.hash)).status).toBe(409);
  vi.setSystemTime(start + 30 * day);
  expect((await f.renew()).status).toBe(401);
  expect((await f.propose()).status).toBe(401);
});

it("rejects wrong owners, codes, origins and noninteractive approval", async () => {
  const f = await fixture();
  expect((await f.propose()).status).toBe(200);
  const body = { enabled: true, code: f.hash.slice(0, 16) };
  for (const options of [
    { principal: f.other },
    { kind: "oauth" },
    { kind: "impersonated" },
    { origin: "https://evil.test" },
    { token: f.current.token },
  ]) {
    const response = await f.request("/credential/renewal", {
      body,
      ...options,
    });
    expect(response.ok).toBe(false);
  }
  expect((await f.approve("0".repeat(16))).ok).toBe(false);
  expect(
    (await f.request("/credential/renewal", { body: { ...body, extra: true } }))
      .ok,
  ).toBe(false);
  expect(
    (
      await f.request("/credential/renewal/request", {
        token: f.current.token,
        body: { tokenHash: f.hash.toUpperCase() },
      })
    ).ok,
  ).toBe(false);
  expect((await f.approve()).status).toBe(200);
  expect((await f.request("/jobs", { token: f.successor })).status).toBe(401);
});

it("expires pending approval after fifteen minutes and allows a fresh request", async () => {
  const f = await fixture();
  expect((await f.propose()).status).toBe(200);
  vi.setSystemTime(start + 15 * 60_000);
  expect(await (await f.request("/status")).json()).toMatchObject({
    credentialRenewal: { state: "available" },
  });
  expect((await f.approve()).status).toBe(409);
  expect((await f.renew()).status).toBe(401);
  expect((await f.propose()).status).toBe(200);
  expect((await f.approve()).status).toBe(200);
  expect((await f.approve(undefined, false)).status).toBe(200);
  expect((await f.renew()).status).toBe(401);
});

it("keeps Linux credentials independent and excludes them from renewal", async () => {
  const f = await fixture();
  const linuxCredential = await createLinuxRunnerCredential(
    db,
    f.owner,
    "Test Linux",
  );
  expect(
    (await f.request("/jobs", { token: linuxCredential.token })).status,
  ).toBe(200);
  expect((await f.propose(f.hash, linuxCredential.token)).status).toBe(401);
  expect((await f.renew(linuxCredential.token)).status).toBe(401);
  expect((await f.propose()).status).toBe(200);
  expect((await f.approve()).status).toBe(200);
  vi.setSystemTime(start + 23 * day);
  expect((await f.renew()).status).toBe(200);
  expect(
    (await f.request("/jobs", { token: linuxCredential.token })).status,
  ).toBe(200);
});

it.each(["replace", "revoke"] as const)(
  "invalidates the approved successor on manual %s",
  async (action) => {
    const f = await fixture();
    expect((await f.propose()).status).toBe(200);
    expect((await f.approve()).status).toBe(200);
    vi.setSystemTime(start + 23 * day);
    const response =
      action === "replace"
        ? await f.request("/credential", { method: "POST" })
        : await f.request("/credential", { method: "DELETE" });
    expect(response.status).toBe(action === "replace" ? 201 : 204);
    expect((await f.renew()).status).toBe(401);
    expect((await f.request("/jobs", { token: f.current.token })).status).toBe(
      401,
    );
    const status = (await (await f.request("/status")).json()) as {
      credentialRenewal?: { state: string };
    };
    expect(status.credentialRenewal?.state).toBe(
      action === "replace" ? "available" : undefined,
    );
  },
);

it("fences competing proposals and concurrent promotion", async () => {
  const f = await fixture();
  const competingHash = "c".repeat(64);
  const proposals = await Promise.all([f.propose(), f.propose(competingHash)]);
  expect(proposals.map((response) => response.status).sort()).toEqual([
    200, 409,
  ]);
  const winner = (await proposals
    .find((response) => response.status === 200)!
    .json()) as {
    credentialRenewal: { code: string };
  };
  // The first proposal can lose the race, so use the winning digest's token.
  const winningHash =
    winner.credentialRenewal.code === f.hash.slice(0, 16)
      ? f.hash
      : competingHash;
  const winningToken = winningHash === f.hash ? f.successor : undefined;
  if (!winningToken) {
    expect((await f.approve(winner.credentialRenewal.code)).status).toBe(200);
    expect((await f.approve(winner.credentialRenewal.code, false)).status).toBe(
      200,
    );
    expect((await f.propose()).status).toBe(200);
  }
  expect((await f.approve()).status).toBe(200);
  vi.setSystemTime(start + 23 * day);
  const rotations = await Promise.all([f.renew(), f.renew()]);
  expect(rotations.filter((response) => response.status === 200)).toHaveLength(
    1,
  );
  expect(
    rotations.some((response) => [401, 409].includes(response.status)),
  ).toBe(true);
  expect((await f.request("/jobs", { token: f.successor })).status).toBe(200);
});
