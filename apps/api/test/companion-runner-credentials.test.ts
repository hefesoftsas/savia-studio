import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import {
  createLinuxRunnerCredential,
  createRunnerCredential,
  listLinuxRunnerCredentials,
  revokeLinuxRunnerCredential,
  revokeRunnerCredential,
  authenticateRunnerCredential,
} from "../src/companion-runner/credentials";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import runnerCredentials from "../../../packages/db/migrations/0121_companion_runner_credentials.sql?raw";
import linuxRunnerCredentials from "../../../packages/db/migrations/0123_companion_runner_linux_credentials.sql?raw";
import renewal from "../../../packages/db/migrations/0138_companion_runner_renewal.sql?raw";

const db = env.DB;

async function setupPrincipal(id: string, active = true) {
  const principalTable = baseline.match(
    /CREATE TABLE (?:IF NOT EXISTS )?`identity_principal` \([\s\S]+?\);/i,
  )![0];
  await db
    .prepare(
      principalTable.replace(/^CREATE TABLE /i, "CREATE TABLE IF NOT EXISTS "),
    )
    .run();
  for (const statement of `${runnerCredentials}\n${linuxRunnerCredentials}`
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)) {
    await db
      .prepare(
        statement.replace(/^CREATE TABLE /i, "CREATE TABLE IF NOT EXISTS "),
      )
      .run();
  }
  const { results } = await db
    .prepare("PRAGMA table_info(companion_runner_credentials)")
    .all<{ name: string }>();
  if (!results.some(({ name }) => name === "renewal_token_hash")) {
    for (const statement of renewal.split("--> statement-breakpoint"))
      await db.prepare(statement.trim()).run();
  }
  await db
    .prepare(
      "INSERT OR REPLACE INTO identity_principal (id, issuer, subject, email, display_name, is_active, created_at, updated_at) VALUES (?, 'test', ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    )
    .bind(id, id, `${id}@example.test`, id, active ? 1 : 0)
    .run();
}

function runnerRequest(token: string, path = "/v1/companion/runner/claim") {
  return new Request(`https://savia.test${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

it("issues one hashed 30-day credential per active principal and replaces atomically", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T12:00:00.000Z"));
  const principalId = `runner-credentials-${crypto.randomUUID()}`;
  await setupPrincipal(principalId);

  const first = await createRunnerCredential(db, principalId);
  expect(first.token).toMatch(/^savia_runner_[A-Za-z0-9_-]{43}$/);
  expect(first.expiresAt).toBe("2027-01-03T12:00:00.000Z");
  const stored = await db
    .prepare(
      "SELECT token_hash FROM companion_runner_credentials WHERE principal_id = ?",
    )
    .bind(principalId)
    .first<{ token_hash: string }>();
  expect(stored?.token_hash).not.toBe(first.token);

  const second = await createRunnerCredential(db, principalId);
  expect(second.token).not.toBe(first.token);
  await expect(
    authenticateRunnerCredential(runnerRequest(first.token), db),
  ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  const actor = await authenticateRunnerCredential(
    runnerRequest(second.token),
    db,
  );
  expect(actor).toMatchObject({
    credential: { kind: "companion-runner", expiresAt: second.expiresAt },
    principal: { id: principalId, isActive: true },
    globalRoles: [],
    memberships: [],
  });
});

it("isolates credentials by principal and rejects an inactive owner", async () => {
  const ownerId = `runner-owner-${crypto.randomUUID()}`;
  const otherId = `runner-other-${crypto.randomUUID()}`;
  const inactiveId = `runner-inactive-${crypto.randomUUID()}`;
  await setupPrincipal(ownerId);
  await setupPrincipal(otherId);
  await setupPrincipal(inactiveId, false);

  const owner = await createRunnerCredential(db, ownerId);
  const other = await createRunnerCredential(db, otherId);
  await expect(createRunnerCredential(db, inactiveId)).rejects.toMatchObject({
    code: "AUTHORIZATION_FORBIDDEN",
  });
  expect(
    await authenticateRunnerCredential(runnerRequest(owner.token), db),
  ).toMatchObject({ principal: { id: ownerId } });
  expect(
    await authenticateRunnerCredential(runnerRequest(other.token), db),
  ).toMatchObject({ principal: { id: otherId } });
});

it("revokes credentials and expires them after 30 days", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T12:00:00.000Z"));
  const principalId = `runner-revoke-${crypto.randomUUID()}`;
  await setupPrincipal(principalId);
  const credential = await createRunnerCredential(db, principalId);

  vi.setSystemTime(new Date("2027-01-03T12:00:00.000Z"));
  await expect(
    authenticateRunnerCredential(runnerRequest(credential.token), db),
  ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  vi.setSystemTime(new Date("2026-12-05T12:00:00.000Z"));
  await expect(
    authenticateRunnerCredential(runnerRequest(credential.token), db),
  ).resolves.toMatchObject({ principal: { id: principalId } });

  await revokeRunnerCredential(db, principalId);
  await expect(
    authenticateRunnerCredential(runnerRequest(credential.token), db),
  ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
});

it("delegates non-Runner credentials but rejects Runner tokens outside execution routes", async () => {
  const principalId = `runner-route-${crypto.randomUUID()}`;
  await setupPrincipal(principalId);
  const credential = await createRunnerCredential(db, principalId);

  await expect(
    authenticateRunnerCredential(
      runnerRequest("savia_pat_not-a-runner-token"),
      db,
    ),
  ).resolves.toBeUndefined();
  for (const path of [
    "/v1/companion/runner/status",
    "/v1/companion/runner/credential",
    "/v1/tenants/current",
    "/api/assistant/threads",
  ]) {
    await expect(
      authenticateRunnerCredential(runnerRequest(credential.token, path), db),
    ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  }
  await expect(
    authenticateRunnerCredential(
      new Request("https://savia.test/v1/companion/runner/jobs", {
        method: "GET",
        headers: { Authorization: `Bearer ${credential.token}` },
      }),
      db,
    ),
  ).resolves.toMatchObject({ principal: { id: principalId } });
  await expect(
    authenticateRunnerCredential(
      runnerRequest(credential.token, "/v1/companion/runner/claim"),
      db,
    ),
  ).resolves.toMatchObject({ principal: { id: principalId } });
  await expect(
    authenticateRunnerCredential(
      runnerRequest(credential.token, "/v1/companion/runner/jobs"),
      db,
    ),
  ).resolves.toMatchObject({ principal: { id: principalId } });
});

it("issues named Linux device credentials that can be revoked independently", async () => {
  const principalId = `runner-linux-${crypto.randomUUID()}`;
  await setupPrincipal(principalId);
  const desktop = await createRunnerCredential(db, principalId);
  const first = await createLinuxRunnerCredential(db, principalId, "build VPS");
  const second = await createLinuxRunnerCredential(
    db,
    principalId,
    "backup VPS",
  );

  expect(first.token).toMatch(/^savia_runner_[A-Za-z0-9_-]{43}$/);
  await expect(
    createLinuxRunnerCredential(db, principalId, "build VPS"),
  ).rejects.toMatchObject({ status: 409 });
  const devices = await listLinuxRunnerCredentials(db, principalId);
  expect(devices).toHaveLength(2);
  expect(devices).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: second.id, name: "backup VPS" }),
      expect.objectContaining({ id: first.id, name: "build VPS" }),
    ]),
  );
  expect(
    JSON.stringify(await listLinuxRunnerCredentials(db, principalId)),
  ).not.toContain(first.token);
  await expect(
    authenticateRunnerCredential(
      new Request("https://savia.test/v1/companion/runner/jobs", {
        method: "GET",
        headers: { Authorization: `Bearer ${first.token}` },
      }),
      db,
    ),
  ).resolves.toMatchObject({
    principal: { id: principalId },
    credential: { kind: "companion-runner", expiresAt: first.expiresAt },
  });

  await revokeLinuxRunnerCredential(db, principalId, first.id);
  await expect(
    authenticateRunnerCredential(runnerRequest(first.token), db),
  ).rejects.toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  await expect(
    authenticateRunnerCredential(runnerRequest(second.token), db),
  ).resolves.toMatchObject({ principal: { id: principalId } });
  await expect(
    authenticateRunnerCredential(runnerRequest(desktop.token), db),
  ).resolves.toMatchObject({ principal: { id: principalId } });
  await revokeLinuxRunnerCredential(db, `other-${principalId}`, second.id);
  await expect(
    authenticateRunnerCredential(runnerRequest(second.token), db),
  ).resolves.toMatchObject({ principal: { id: principalId } });
});
