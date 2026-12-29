import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebPushStore, type PushDevice } from "../src/web-push/store";
import { applyPushMigrations } from "./web-push-fixture";

beforeAll(applyPushMigrations);
const store = new WebPushStore(env.DB);
const origin = "https://push.savia.test";
const device = (overrides: Partial<PushDevice> = {}): PushDevice => ({
  id: "push-test-device",
  principalId: "push-test-alice",
  tenant: "tenant:42",
  origin,
  locale: "es",
  endpointHash: "push-test-endpoint",
  sealedSubscription: "sealed",
  createdAt: 1000,
  updatedAt: 1000,
  ...overrides,
});

async function notice(
  id: string,
  scopeKind = "workspace",
  scopeId = "tenant:42",
  recipient = "push-test-alice",
  createdAt = 2000,
  expiresAt: number | null = null,
) {
  await env.DB.prepare(
    `INSERT INTO notification_events(id,scope_kind,scope_id,event_key,payload,created_at,expires_at)
     VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(
      "event-" + id,
      scopeKind,
      scopeId,
      "push-test-" + id,
      "{}",
      createdAt,
      expiresAt,
    )
    .run();
  await env.DB.prepare(
    `INSERT INTO notification_deliveries(id,event_id,scope_kind,scope_id,recipient_id,created_at)
     VALUES (?,?,?,?,?,?)`,
  )
    .bind(id, "event-" + id, scopeKind, scopeId, recipient, createdAt)
    .run();
}

async function clean() {
  await env.DB.prepare(
    "DELETE FROM web_push_devices WHERE principal_id IN (?,?)",
  )
    .bind("push-test-alice", "push-test-bob")
    .run();
  await env.DB.prepare(
    "DELETE FROM notification_deliveries WHERE id LIKE 'push-test-%'",
  ).run();
  await env.DB.prepare(
    "DELETE FROM notification_events WHERE id LIKE 'event-push-test-%'",
  ).run();
  await env.DB.prepare("DELETE FROM identity_principal WHERE id IN (?,?)")
    .bind("push-test-alice", "push-test-bob")
    .run();
}

beforeEach(async () => {
  await clean();
  for (const id of ["push-test-alice", "push-test-bob"]) {
    await env.DB.prepare(
      `INSERT INTO identity_principal
      (id,issuer,subject,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
    )
      .bind(
        id,
        "test",
        id,
        id + "@example.test",
        id,
        "2026-01-01",
        "2026-01-01",
      )
      .run();
  }
});
afterEach(clean);

describe("Web Push store", () => {
  it("persists one installation identity and rejects endpoint takeover", async () => {
    await env.DB.prepare("DELETE FROM web_push_identity").run();
    const first = {
      publicKey: "public",
      sealedPrivateKey: "sealed-key",
      createdAt: 1000,
    };
    expect(await store.insertIdentityIfAbsent(first)).toEqual(first);
    expect(
      await store.insertIdentityIfAbsent({ ...first, publicKey: "other" }),
    ).toEqual(first);
    expect(await store.saveDevice(device())).toBe(true);
    expect(
      await store.saveDevice(
        device({ id: "other", principalId: "push-test-bob" }),
      ),
    ).toBe(false);
    expect(
      await store.saveDevice(
        device({ id: "other", origin: "https://other.test" }),
      ),
    ).toBe(false);
    expect(
      await store.getDevice(
        "push-test-alice",
        "tenant:42",
        origin,
        "push-test-endpoint",
      ),
    ).toEqual(device());
    await env.DB.prepare("DELETE FROM web_push_identity").run();
  });

  it("only enqueues opted-in matching recipients and scopes, including account notices", async () => {
    await store.saveDevice(device());
    await notice(
      "push-test-old",
      "workspace",
      "tenant:42",
      "push-test-alice",
      999,
    );
    await notice("push-test-other-tenant", "workspace", "tenant:43");
    await notice(
      "push-test-other-user",
      "workspace",
      "tenant:42",
      "push-test-bob",
    );
    await notice("push-test-account", "account", "push-test-alice");
    await notice("push-test-workspace");
    await notice(
      "push-test-expired",
      "workspace",
      "tenant:42",
      "push-test-alice",
      2000,
      2000,
    );
    const rows = await store.lease(2500, "claim");
    expect(rows.map((row) => row.deliveryId).sort()).toEqual([
      "push-test-account",
      "push-test-workspace",
    ]);
  });

  it("keeps valid jobs when another is read, and fences retries and acknowledgments", async () => {
    await store.saveDevice(device());
    await notice("push-test-read");
    await notice("push-test-unread");
    await env.DB.prepare(
      "UPDATE notification_deliveries SET read_at=2200 WHERE id=?",
    )
      .bind("push-test-read")
      .run();
    const [row] = await store.lease(2500, "first");
    expect(row.deliveryId).toBe("push-test-unread");
    expect(
      await store.getLeased(row.deliveryId, row.deviceId, "first", 2500),
    ).not.toBeNull();
    await store.retry(row.deliveryId, row.deviceId, "first", 3000);
    expect(await store.lease(2999, "early")).toHaveLength(0);
    const [second] = await store.lease(3000, "second");
    expect(second.attempts).toBe(2);
    await store.ack(row.deliveryId, row.deviceId, "first");
    expect(
      await store.getLeased(row.deliveryId, row.deviceId, "second", 3000),
    ).not.toBeNull();
    await env.DB.prepare(
      "UPDATE notification_deliveries SET archived_at=3100 WHERE id=?",
    )
      .bind(row.deliveryId)
      .run();
    expect(
      await store.getLeased(row.deliveryId, row.deviceId, "second", 3100),
    ).toBeNull();
  });

  it("invalidates queued jobs on rebind and cascades revocation and invalid endpoints", async () => {
    await store.saveDevice(device());
    await notice("push-test-before");
    const [row] = await store.lease(2500, "first");
    await store.saveDevice(
      device({ tenant: "tenant:43", createdAt: 3000, updatedAt: 3000 }),
    );
    expect(
      await store.getLeased(row.deliveryId, row.deviceId, "first", 3000),
    ).toBeNull();
    await notice(
      "push-test-after",
      "workspace",
      "tenant:43",
      "push-test-alice",
      4000,
    );
    const [next] = await store.lease(4500, "next");
    await store.removeInvalid(next.deliveryId, next.deviceId, "wrong");
    expect(
      await store.getDevice(
        "push-test-alice",
        "tenant:43",
        origin,
        "push-test-endpoint",
      ),
    ).not.toBeNull();
    await store.removeInvalid(next.deliveryId, next.deviceId, "next");
    expect(
      await store.getDevice(
        "push-test-alice",
        "tenant:43",
        origin,
        "push-test-endpoint",
      ),
    ).toBeNull();
    expect(await store.lease(5000, "empty")).toHaveLength(0);
    await store.saveDevice(device());
    await store.revokeDevice("push-test-bob", origin, "push-test-endpoint");
    expect(
      await store.getDevice(
        "push-test-alice",
        "tenant:42",
        origin,
        "push-test-endpoint",
      ),
    ).not.toBeNull();
    await store.revokeDevice("push-test-alice", origin, "push-test-endpoint");
    expect(
      await store.getDevice(
        "push-test-alice",
        "tenant:42",
        origin,
        "push-test-endpoint",
      ),
    ).toBeNull();
  });

  it("fences a previously leased subscription when its keys are refreshed", async () => {
    await store.saveDevice(device());
    await notice("push-test-refresh");
    const [row] = await store.lease(2500, "old");
    await store.saveDevice(
      device({ sealedSubscription: "new-sealed", updatedAt: 2600 }),
    );
    await store.removeInvalid(row.deliveryId, row.deviceId, "old");
    expect(
      await store.getLeased(row.deliveryId, row.deviceId, "old", 2600),
    ).toBeNull();
    const [refreshed] = await store.lease(2600, "new");
    expect(refreshed.sealedSubscription).toBe("new-sealed");
    expect(refreshed.attempts).toBe(2);
  });

  it("bounds retry attempts and caps registrations per origin", async () => {
    for (let i = 0; i < 20; i++)
      expect(
        await store.saveDevice(
          device({
            id: "push-test-device-" + i,
            endpointHash: "push-test-endpoint-" + i,
          }),
        ),
      ).toBe(true);
    expect(await store.saveDevice(device())).toBe(false);
    await notice("push-test-retry");
    for (let i = 0; i < 5; i++) {
      const rows = await store.lease(2500 + i, "retry-" + i);
      expect(rows).toHaveLength(20);
      for (const row of rows)
        await store.retry(row.deliveryId, row.deviceId, "retry-" + i, 2501 + i);
    }
    expect(await store.lease(2505, "exhausted")).toHaveLength(0);
  });
});
