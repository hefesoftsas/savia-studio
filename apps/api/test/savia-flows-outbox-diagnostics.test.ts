import { jwtVerify } from "jose";
import { bodyDigest } from "../src/savia-flows/protocol";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it } from "vitest";
import {
  CollectionEventOutbox,
  collectionOutboxCause,
} from "@savia/studio-server/collection-event-outbox";
import {
  agencyAdministratorAuthenticator,
  agencyMemberAuthenticator,
  platformAdministratorAuthenticator,
} from "./auth-fixtures";
import { createTestApp } from "./test-app";
import type { Authenticator } from "../src/auth/types";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql);

beforeAll(async () => {
  for (const migration of migrations) {
    for (const statement of migration.split("--> statement-breakpoint")) {
      const sql = statement
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (sql) await env.DB.exec(sql);
    }
  }
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at,kind) VALUES (101,'tenant-one','One',1,'2026-01-01','2026-01-01','commercial'),(102,'tenant-two','Two',1,'2026-01-01','2026-01-01','commercial')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES('test-agency-administrator','test','admin','admin@example.test','Admin',1,'2026-01-01','2026-01-01'),('test-platform-admin','test','platform','platform@example.test','Platform',1,'2026-01-01','2026-01-01')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES('diag-admin','test-agency-administrator',101,'agency_admin',1,'2026-01-01','2026-01-01')",
  ).run();
  await env.DB.prepare(
    "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES('test-platform-admin','platform_admin','2026-01-01')",
  ).run();
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM savia_flows_collection_recoveries").run();
  await env.DB.prepare("DELETE FROM savia_flows_collection_event_outbox").run();
  await env.DB.prepare(
    "UPDATE tenants SET is_active=1 WHERE id IN (101,102)",
  ).run();
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=1,role='agency_admin' WHERE id='diag-admin'",
  ).run();
});

async function seed(
  id: string,
  tenant: string,
  status: string,
  created: number,
  error: string | null,
) {
  await env.DB.prepare(
    `INSERT INTO savia_flows_collection_event_outbox
    (id,tenant_id,collection_name,operation,record_id,record_version,occurred_at,changed_fields,actor_kind,actor_id,status,attempt_count,created_at,last_error)
    VALUES(?,?,'contacts','created',?,1,?,'[]','user','test',?,20,?,?)`,
  )
    .bind(
      id,
      tenant,
      id,
      new Date(created).toISOString(),
      status,
      created,
      error,
    )
    .run();
}

function request(auth: Authenticator, path: string, init?: RequestInit) {
  const app = createTestApp({ auth });
  return app.request(path, init, env);
}

const path = "/v1/savia-flows/collection-outbox?tenant=tenant%3A101";

it("returns scoped, paginated failures and sanitized causes without snapshots", async () => {
  await seed(
    "a",
    "tenant:101",
    "failed",
    100,
    "Flows event admission returned 503",
  );
  await seed(
    "b",
    "tenant:101",
    "failed",
    200,
    "secret=private-token; raw record",
  );
  await seed("c", "tenant:101", "pending", 300, "fetch failed");
  await seed("d", "tenant:101", "delivered", 400, null);
  await seed("other", "tenant:102", "failed", 10, "private other tenant");
  const response = await request(
    agencyAdministratorAuthenticator(),
    path + "&limit=1",
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const first = (await response.json()) as any;
  expect(first).toMatchObject({
    pending: 1,
    failed: 2,
    recovery: "blocked",
    failures: [
      { id: "a", cause: { category: "admission_rejected", httpStatus: 503 } },
    ],
  });
  const next = await request(
    agencyAdministratorAuthenticator(),
    path + "&cursor=" + encodeURIComponent(first.nextCursor),
  );
  const second = (await next.json()) as any;
  expect(second.failures[0]).toMatchObject({
    id: "b",
    cause: { category: "unknown" },
  });
  expect(second.nextCursor).toBeNull();
  expect(JSON.stringify(second)).not.toMatch(/private|secret|snapshot|other/);
  expect(collectionOutboxCause("fetch failed")).toEqual({
    category: "transport_unavailable",
  });
  expect(
    collectionOutboxCause("Flows event admission returned 503 token=secret"),
  ).toEqual({ category: "unknown" });
  expect(
    (await request(agencyAdministratorAuthenticator(), path + "&cursor=bad"))
      .status,
  ).toBe(400);
});

it("requires current tenant admin access and rejects host mismatches and inactive tenants", async () => {
  expect((await request(agencyMemberAuthenticator(), path)).status).toBe(403);
  expect(
    (
      await request(
        agencyAdministratorAuthenticator(),
        path.replace("101", "102"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await request(agencyAdministratorAuthenticator(), path, {
        headers: { "x-savia-tenant-slug": "tenant-two" },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await request(
        platformAdministratorAuthenticator(),
        "https://tenant-two.savia.hefesoft.com" + path,
        { headers: { "x-savia-tenant-slug": "tenant-one" } },
      )
    ).status,
  ).toBe(403);
  expect(
    (await request(platformAdministratorAuthenticator(), path)).status,
  ).toBe(200);
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE id='diag-admin'",
  ).run();
  expect((await request(agencyAdministratorAuthenticator(), path)).status).toBe(
    403,
  );
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=101").run();
  expect(
    (await request(platformAdministratorAuthenticator(), path)).status,
  ).toBe(403);
  expect(
    (
      await request(
        platformAdministratorAuthenticator(),
        "/v1/savia-flows/collection-outbox?tenant=tenant:101",
        { method: "POST" },
      )
    ).status,
  ).toBe(404);
});

it("keeps concurrent delivery and diagnostics isolated and never reenqueues failed events", async () => {
  await seed("leased", "tenant:101", "pending", 100, null);
  await seed("failed", "tenant:102", "failed", 100, "private");
  const outbox = new CollectionEventOutbox(env.DB);
  const [claims, diagnostic] = await Promise.all([
    outbox.claim(1, Date.now()),
    outbox.diagnose("tenant:102"),
  ]);
  expect(claims).toHaveLength(1);
  expect(diagnostic).toMatchObject({
    pending: 0,
    failed: 1,
    failures: [{ id: "failed" }],
  });
  await Promise.all([
    outbox.retry("leased", claims[0].lease, "fetch failed", Date.now()),
    outbox.retry("leased", claims[0].lease, "fetch failed", Date.now()),
  ]);
  expect(await outbox.diagnose("tenant:101")).toMatchObject({
    pending: 0,
    failed: 1,
    recovery: "blocked",
    failures: [{ id: "leased", cause: { category: "transport_unavailable" } }],
  });
  expect(await outbox.claim(10, Date.now() + 1000000)).toHaveLength(0);
});

const reviewPath = "/v1/savia-flows/collection-outbox/recover";
const reviewReason = "Inspected the delivery history and fixed the connection";
const reviewSecret = crypto.randomUUID();

function reviewApp(
  fetch: (request: Request) => Promise<Response>,
  auth = agencyAdministratorAuthenticator(),
) {
  return createTestApp({
    auth,
    saviaFlows: { bridgeSecret: reviewSecret, service: { fetch } },
  });
}
function submitReview(
  app: ReturnType<typeof createTestApp>,
  id: string,
  input: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return app.request(
    reviewPath,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        tenant: "tenant:101",
        eventId: id,
        reason: reviewReason,
        ...input,
      }),
    },
    env,
  );
}
async function state(id: string) {
  return env.DB.prepare(
    `SELECT e.status,e.attempt_count,r.outcome,r.operator_id,r.reason,r.finished_at
     FROM savia_flows_collection_event_outbox e LEFT JOIN savia_flows_collection_recoveries r ON r.event_id=e.id
     WHERE e.id=?`,
  )
    .bind(id)
    .first();
}

it("allows a single audited review after 20 failures, with a dedicated signature and no record fields", async () => {
  const start = Date.now() - 2 * 60 * 60_000;
  await seed("recovered", "tenant:101", "pending", start, null);
  await env.DB.prepare(
    `UPDATE savia_flows_collection_event_outbox SET attempt_count=0,
    after_snapshot='{"private":"value"}',changed_fields='["private"]' WHERE id='recovered'`,
  ).run();
  const outbox = new CollectionEventOutbox(env.DB);
  for (let i = 0; i < 20; i++) {
    const now = start + i * 301_000;
    const [claim] = await outbox.claim(1, now);
    expect(claim.event.id).toBe("recovered");
    await outbox.retry(claim.event.id, claim.lease, "fetch failed", now);
  }
  expect(await outbox.claim(1, Date.now())).toHaveLength(0);
  const received: Request[] = [];
  const app = reviewApp(async (request) => {
    received.push(request);
    return Response.json({ recovered: true, accepted: 1 });
  });
  const diagnostics = await app.request(path, {}, env);
  expect(await diagnostics.json()).toMatchObject({
    recovery: "review",
    failures: [{ id: "recovered", reviewable: true }],
  });
  const both = await Promise.all([
    submitReview(app, "recovered"),
    submitReview(app, "recovered"),
  ]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(received).toHaveLength(1);
  expect(new URL(received[0].url).pathname).toBe(
    "/internal/savia/collection-events/recover",
  );
  const raw = await received[0].text();
  expect(raw).not.toContain("private");
  expect(raw).not.toContain(reviewReason);
  expect(JSON.parse(raw)).toMatchObject({
    id: "recovered",
    tenant: "tenant:101",
    after: null,
    before: null,
    changedFields: [],
  });
  const { payload } = await jwtVerify(
    received[0].headers.get("x-savia-flows-event")!,
    new TextEncoder().encode(reviewSecret),
    {
      issuer: "savia",
      audience: "savia-flows-collection-event-recovery",
      algorithms: ["HS256"],
    },
  );
  expect(payload).toMatchObject({
    tenant: "tenant:101",
    eventId: "recovered",
    bodyDigest: await bodyDigest(raw),
  });
  expect(await state("recovered")).toMatchObject({
    status: "delivered",
    attempt_count: 20,
    outcome: "delivered",
    operator_id: "test-agency-administrator",
    reason: reviewReason,
    finished_at: expect.any(Number),
  });
  expect((await submitReview(app, "recovered")).status).toBe(409);
  expect((await outbox.diagnose("tenant:101")).failed).toBe(0);
  await outbox.claim(1, Date.now() + 31 * 24 * 60 * 60_000);
  expect(await state("recovered")).toBeNull();
  expect(
    await env.DB.prepare(
      "SELECT outcome FROM savia_flows_collection_recoveries WHERE event_id='recovered'",
    ).first("outcome"),
  ).toBe("delivered");
});

it.each([
  "denied",
  "lost",
  "incomplete",
  "wrong-receipt",
  "server-error",
] as const)(
  "never retries an ambiguous or blocked recovery after %s",
  async (mode) => {
    await seed("uncertain", "tenant:101", "failed", Date.now() - 3000, null);
    let calls = 0;
    const app = reviewApp(async () => {
      calls++;
      if (mode === "lost") throw new Error("private bridge failure");
      if (mode === "denied")
        return Response.json({ error: "raw private detail" }, { status: 409 });
      if (mode === "server-error")
        return Response.json({ error: "raw private detail" }, { status: 503 });
      return Response.json(
        mode === "incomplete"
          ? { accepted: 1 }
          : { recovered: true, accepted: 0 },
      );
    });
    const response = await submitReview(app, "uncertain");
    expect(response.status).toBe(mode === "denied" ? 409 : 503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("private");
    expect(await state("uncertain")).toMatchObject({
      status: "failed",
      outcome: mode === "denied" ? "blocked" : "unconfirmed",
    });
    expect((await submitReview(app, "uncertain")).status).toBe(409);
    const diagnostics = await app.request(path, {}, env);
    expect(await diagnostics.json()).toMatchObject({
      failed: 1,
      failures: [{ reviewable: false }],
    });
    expect(
      await new CollectionEventOutbox(env.DB).claim(5, Date.now() + 1000000),
    ).toEqual([]);
    expect(calls).toBe(1);
  },
);

it("rejects absent, stale, leased, premature and cross-tenant events, invalid reasons and stale managers before a claim", async () => {
  const now = Date.now() - 1000;
  for (const id of [
    "current",
    "other",
    "old",
    "pending",
    "leased",
    "early",
    "cooldown",
  ])
    await seed(
      id,
      id === "other" ? "tenant:102" : "tenant:101",
      id === "pending" ? "pending" : "failed",
      id === "old" ? now - 86_400_000 : now,
      null,
    );
  await env.DB.prepare(
    "UPDATE savia_flows_collection_event_outbox SET attempt_count=19 WHERE id='early'",
  ).run();
  await env.DB.prepare(
    "UPDATE savia_flows_collection_event_outbox SET lease_token='held' WHERE id='leased'",
  ).run();
  await env.DB.prepare(
    "UPDATE savia_flows_collection_event_outbox SET available_at=? WHERE id='cooldown'",
  )
    .bind(now + 60_000)
    .run();
  let calls = 0;
  const fetch = async () => {
    calls++;
    return Response.json({ recovered: true, accepted: 1 });
  };
  const app = reviewApp(fetch);
  for (const id of [
    "missing",
    "other",
    "old",
    "pending",
    "leased",
    "early",
    "cooldown",
  ])
    expect((await submitReview(app, id)).status, id).toBe(409);
  for (const reason of [
    "short",
    "   ",
    "x".repeat(501),
    "test reason\nnot allowed",
    "review\u2028unexpected break",
  ])
    expect((await submitReview(app, "current", { reason })).status).toBe(400);
  expect(
    (await submitReview(app, "current", { operator: "other" })).status,
  ).toBe(400);
  expect(
    (await submitReview(app, "current", { tenant: "tenant:102" })).status,
  ).toBe(403);
  expect(
    (
      await submitReview(
        app,
        "current",
        {},
        { "x-savia-tenant-slug": "tenant-two" },
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await submitReview(
        reviewApp(fetch, agencyMemberAuthenticator()),
        "current",
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await submitReview(
        createTestApp({ auth: agencyAdministratorAuthenticator() }),
        "current",
      )
    ).status,
  ).toBe(409);
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE id='diag-admin'",
  ).run();
  expect((await submitReview(app, "current")).status).toBe(403);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM savia_flows_collection_recoveries",
    ).first("n"),
  ).toBe(0);
  expect(calls).toBe(0);
});
