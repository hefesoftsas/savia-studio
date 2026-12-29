import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { base64url, jwtVerify } from "jose";
import { NotificationRepository } from "@savia/studio-server/notifications/repository";
import { publicAuthUrls } from "../src/public-origin";
import { createTestApp } from "./test-app";
import { platformAdministratorAuthenticator } from "./auth-fixtures";
import { applyPushMigrations } from "./web-push-fixture";
import { dispatchInbox } from "../src/notifications";
import {
  mayCreateNotices,
  pushRoom,
  runWebPushAlarm,
  scheduleWebPush,
  wakeWebPush,
} from "../src/web-push/background";
import { deliverWebPush } from "../src/web-push/delivery";
import { WebPushStore } from "../src/web-push/store";
import { endpointHash, endpointSchema } from "../src/web-push/subscription";

const origin = "https://savia.example.test";
const principal = "test-platform-admin";
const endpoint = "https://fcm.googleapis.com/fcm/send/simulated-device";
const secret = crypto.randomUUID();
const config = { secret, publicOrigin: origin };
const store = new WebPushStore(env.DB);
const auth = platformAdministratorAuthenticator();

function app(key = secret, authenticator = auth) {
  return createTestApp({
    auth: authenticator,
    studioIntegrationKey: key,
    oauthUrls: publicAuthUrls(origin, origin),
  });
}

function post(
  action: string,
  body: object,
  instance = app(),
  headers: Record<string, string> = {},
) {
  return instance.request(
    origin + "/api/notifications/push/" + action,
    {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    },
    { DB: env.DB } as never,
  );
}

async function device() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  return {
    locale: "es",
    subscription: {
      endpoint,
      expirationTime: null,
      keys: {
        auth: base64url.encode(crypto.getRandomValues(new Uint8Array(16))),
        p256dh: base64url.encode(
          new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
        ),
      },
    },
  };
}

async function subscribe() {
  const input = await device();
  const response = await post("subscribe", input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: { subscribed: true } });
  return input;
}

async function notice(createdAt = Date.now()) {
  return new NotificationRepository(env.DB).accept({
    scope: { kind: "account", id: principal },
    actor: { kind: "system", id: null },
    audience: { kind: "explicit", principals: [principal] },
    source: { kind: "security-request", id: "private-resource" },
    title: "Private notice title",
    body: "Private notice body",
    key: "push-test-" + crypto.randomUUID(),
    createdAt,
    expiresAt: null,
  });
}

const pending = () =>
  env.DB.prepare("SELECT count(*) AS n FROM web_push_outbox").first<number>(
    "n",
  );

beforeAll(applyPushMigrations);
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM web_push_devices"),
    env.DB.prepare("DELETE FROM web_push_identity"),
    env.DB.prepare("DELETE FROM notification_deliveries"),
    env.DB.prepare("DELETE FROM notification_events"),
    env.DB.prepare("DELETE FROM identity_principal WHERE id=?").bind(principal),
    env.DB.prepare(
      `INSERT INTO identity_principal (id,issuer,subject,email,display_name,is_active,created_at,updated_at)
       VALUES(?,?,?,?,?,1,?,?)`,
    ).bind(
      principal,
      "savia:better-auth",
      principal,
      "admin@savia.test",
      "Test",
      "2026-01-01",
      "2026-01-01",
    ),
  ]);
});

describe("device enrollment", () => {
  it("exposes only the stable public key and current device status", async () => {
    const first = await post("status", {});
    expect(first.headers.get("cache-control")).toBe("no-store");
    const { data } = (await first.json()) as { data: { publicKey: string } };
    expect(data).toEqual({
      available: true,
      subscribed: false,
      publicKey: expect.any(String),
    });
    expect(base64url.decode(data.publicKey)).toHaveLength(65);
    const input = await subscribe();
    expect(await (await post("status", { endpoint })).json()).toEqual({
      data: { ...data, subscribed: true },
    });
    const row = await store.getDevice(
      principal,
      "",
      origin,
      await endpointHash(endpoint),
    );
    expect(row).not.toBeNull();
    for (const part of [
      endpoint,
      input.subscription.keys.auth,
      input.subscription.keys.p256dh,
      secret,
    ])
      expect(JSON.stringify(row)).not.toContain(part);
    expect((await post("status", {}, app(crypto.randomUUID()))).status).toBe(
      503,
    );
    expect(await (await post("unsubscribe", { endpoint })).json()).toEqual({
      data: { subscribed: false },
    });
    expect(await (await post("status", { endpoint })).json()).toEqual({ data });
  });

  it("requires an interactive first-party request and configured encryption", async () => {
    expect(
      (
        await post("status", {}, app(), {
          Origin: "https://other.example.test",
        })
      ).status,
    ).toBe(403);
    expect(
      (await post("status", {}, app(), { "Sec-Fetch-Site": "cross-site" }))
        .status,
    ).toBe(403);
    expect(
      (await post("status", {}, app(), { "Content-Type": "text/plain" }))
        .status,
    ).toBe(415);
    const tokenApp = app(secret, {
      async authenticate(...args) {
        const actor = await auth.authenticate(...args);
        return { ...actor, credential: { kind: "oauth", scopes: [] } };
      },
    });
    expect((await post("status", {}, tokenApp)).status).toBe(403);
    expect(await (await post("status", {}, app(""))).json()).toEqual({
      data: { available: false, publicKey: null, subscribed: false },
    });
    expect((await post("subscribe", await device(), app(""))).status).toBe(503);
    expect(await store.getIdentity()).toBeNull();
  });

  it("rejects invalid keys, expired subscriptions, oversized bodies and arbitrary URLs", async () => {
    const input = await device();
    expect((await post("status", { data: "x".repeat(5000) })).status).toBe(413);
    for (const url of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.test/fcm/send/abc",
      "https://fcm.googleapis.com:8080/fcm/send/abc",
      "https://fcm.googleapis.com/other",
      "https://user:password@web.push.apple.com/abc",
      "https://localhost/fcm/send/secret",
      endpoint + "#fragment",
      endpoint + "?next=elsewhere",
    ]) {
      expect(endpointSchema.safeParse(url).success).toBe(false);
    }
    for (const url of [
      endpoint,
      "https://web.push.apple.com/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-bl2p.notify.windows.com/w/?token=abc",
    ]) {
      expect(endpointSchema.safeParse(url).success).toBe(true);
    }
    input.subscription.endpoint = "https://untrusted.test/path";
    expect((await post("subscribe", input)).status).toBe(400);
    input.subscription.endpoint = endpoint;
    expect(
      (
        await post("subscribe", {
          ...input,
          subscription: {
            ...input.subscription,
            expirationTime: Date.now() - 1000,
          },
        })
      ).status,
    ).toBe(400);
    input.subscription.keys.p256dh = "A".repeat(87);
    expect((await post("subscribe", input)).status).toBe(400);
    expect(await store.getIdentity()).toBeNull();
  });
});

describe("background device delivery", () => {
  it("delivers only new notices with encrypted Web Push and a verifiable VAPID token", async () => {
    await notice(Date.now() - 120_000);
    await subscribe();
    const event = await notice();
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 201 }));
    const storage = {
      getAlarm: vi.fn().mockResolvedValue(null),
      setAlarm: vi.fn(),
    };
    const enabled = { ...config, fetcher };
    await runWebPushAlarm(env.DB, env.REALTIME_HUB, storage, enabled);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(storage.setAlarm).not.toHaveBeenCalled();
    expect(await pending()).toBe(0);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    const headers = new Headers(init.headers);
    expect(headers.get("content-encoding")).toBe("aes128gcm");
    expect(headers.get("topic")).toBe(event.id.slice(4));
    expect(headers.get("ttl")).toBe("300");
    const body = new TextDecoder().decode(init.body);
    expect(init.body.byteLength).toBe(4096);
    for (const value of [
      principal,
      event.id,
      "private-resource",
      "Private notice",
      secret,
    ])
      expect(body).not.toContain(value);
    const identity = await store.getIdentity();
    const token = headers
      .get("authorization")!
      .match(/^vapid t=(.+), k=(.+)$/)!;
    expect(token[2]).toBe(identity?.publicKey);
    const verifyKey = await crypto.subtle.importKey(
      "raw",
      base64url.decode(token[2]),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const { payload } = await jwtVerify(token[1], verifyKey, {
      algorithms: ["ES256"],
      audience: new URL(endpoint).origin,
      subject: origin + "/",
    });
    expect(payload.exp).toBeGreaterThan(Date.now() / 1000);
    await deliverWebPush(env.DB, enabled);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("resolves one linked event only in the authenticated, non-archived inbox", async () => {
    const target = await notice();
    await notice();
    await dispatchInbox(env.DB);
    const lookup = async (eventId: string) => {
      const response = await app().request(
        origin + "/api/notifications?eventId=" + eventId,
        {},
        { DB: env.DB } as never,
      );
      expect(response.status).toBe(200);
      return ((await response.json()) as { data: { items: { id: string }[] } })
        .data.items;
    };
    const result = await lookup(target.id);
    expect(result.map((row) => row.id)).toEqual([
      "dlv_" + target.id + "_" + principal,
    ]);
    expect(await lookup("ntf_0000000000000000")).toEqual([]);
    await env.DB.prepare(
      "UPDATE notification_deliveries SET archived_at=1 WHERE event_id=?",
    )
      .bind(target.id)
      .run();
    expect(await lookup(target.id)).toEqual([]);
  });

  it("never forwards a request to a provider redirect", async () => {
    await subscribe();
    await notice();
    await dispatchInbox(env.DB);
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      const request = new Request(url, init);
      expect(request.redirect).toBe("manual");
      return new Response(null, {
        status: 307,
        headers: { Location: "https://other.example.test" },
      });
    });
    await deliverWebPush(env.DB, {
      ...config,
      fetcher: fetcher as typeof fetch,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(endpoint);
    expect(await pending()).toBe(0);
  });

  it("keeps the inbox running after the last device opts out", async () => {
    await subscribe();
    await post("unsubscribe", { endpoint });
    const event = await notice();
    const storage = {
      getAlarm: vi.fn().mockResolvedValue(null),
      setAlarm: vi.fn(),
    };
    const fetcher = vi.fn();
    const target = {
      fetch: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
    };
    const namespace = { idFromName: vi.fn(), get: vi.fn(() => target) };
    await wakeWebPush(env.DB, namespace as unknown as DurableObjectNamespace);
    expect(target.fetch).toHaveBeenCalledOnce();
    await runWebPushAlarm(env.DB, env.REALTIME_HUB, storage, {
      ...config,
      fetcher,
    });
    expect(
      await env.DB.prepare(
        "SELECT recipient_id FROM notification_deliveries WHERE event_id=?",
      )
        .bind(event.id)
        .first("recipient_id"),
    ).toBe(principal);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await pending()).toBe(0);
    expect(storage.setAlarm).not.toHaveBeenCalled();
  });

  it("honors provider backoff, leases and removal after expiration", async () => {
    await subscribe();
    await notice();
    const storage = {
      getAlarm: vi.fn().mockResolvedValue(null),
      setAlarm: vi.fn(),
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    const enabled = { ...config, fetcher };
    const started = Date.now();
    await runWebPushAlarm(env.DB, env.REALTIME_HUB, storage, enabled);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(storage.setAlarm.mock.calls[0][0]).toBeGreaterThanOrEqual(
      started + 120000,
    );
    expect(await pending()).toBe(1);
    await deliverWebPush(env.DB, enabled);
    expect(fetcher).toHaveBeenCalledOnce();
    await env.DB.prepare("UPDATE web_push_outbox SET next_retry=0").run();
    await deliverWebPush(env.DB, enabled);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await pending()).toBe(0);
    expect(
      await store.getDevice(
        principal,
        "",
        origin,
        await endpointHash(endpoint),
      ),
    ).toBeNull();
  });

  it("does not send after a read, revocation or loss of access", async () => {
    const fetcher = vi.fn();
    await subscribe();
    for (const change of [
      "UPDATE notification_deliveries SET read_at=100",
      "UPDATE identity_principal SET is_active=0",
      "DELETE FROM web_push_devices",
    ]) {
      await notice();
      await dispatchInbox(env.DB);
      expect(await pending()).toBe(1);
      await env.DB.prepare(change).run();
      await deliverWebPush(env.DB, { ...config, fetcher });
      expect(await pending()).toBe(0);
      await env.DB.prepare("UPDATE identity_principal SET is_active=1").run();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("coalesces wakes, ignores reads, and reserves the real alarm for the internal room", async () => {
    expect(mayCreateNotices(new Request(origin + "/api/notifications"))).toBe(
      false,
    );
    expect(
      mayCreateNotices(
        new Request(origin + "/api/notifications/push/status", {
          method: "POST",
        }),
      ),
    ).toBe(false);
    expect(
      mayCreateNotices(
        new Request(origin + "/api/notifications/admin/send", {
          method: "POST",
        }),
      ),
    ).toBe(true);
    const storage = {
      getAlarm: vi.fn().mockResolvedValue(1500),
      setAlarm: vi.fn(),
    };
    await scheduleWebPush(storage, 2000);
    expect(storage.setAlarm).not.toHaveBeenCalled();
    await scheduleWebPush(storage, 1000);
    expect(storage.setAlarm).toHaveBeenCalledWith(1000);
    const wake = (name: string) =>
      env.REALTIME_HUB.get(env.REALTIME_HUB.idFromName(name)).fetch(
        "https://realtime.internal/wake-notifications",
        { method: "POST" },
      );
    expect((await wake("principal:someone")).status).toBe(404);
    expect((await wake(pushRoom)).status).toBe(204);
    const mock = {
      idFromName: vi.fn(),
      get: vi.fn(() => ({
        fetch: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
      })),
    };
    await wakeWebPush(env.DB, mock as unknown as DurableObjectNamespace);
    expect(mock.get).not.toHaveBeenCalled();
    await subscribe();
    await notice();
    await wakeWebPush(env.DB, mock as unknown as DurableObjectNamespace);
    expect(mock.idFromName).toHaveBeenCalledWith(pushRoom);
    expect(mock.get).toHaveBeenCalledOnce();
  });
});
