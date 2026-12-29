import { afterEach, expect, it, vi } from "vitest";
import { getSessionGeneration, rotateSessionScope } from "@/auth/session-scope";
import { beginLogout } from "@/auth/logout-progress";
import {
  disableNotificationPushForLogout,
  disablePush,
  enablePush,
  matchesPushKey,
  pushKeyBytes,
  pushRegistration,
} from "./push-subscription";

const bytes = Uint8Array.from({ length: 65 }, (_, index) =>
  index === 0 ? 4 : index,
);
const key = btoa(String.fromCharCode(...bytes))
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/, "");

function subscription() {
  return {
    endpoint: "https://push.example.test/opaque",
    options: { applicationServerKey: bytes.buffer },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({
      endpoint: "https://push.example.test/opaque",
      keys: { p256dh: "test", auth: "test" },
    }),
  } as unknown as PushSubscription;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("validates VAPID keys and detects changed subscriptions", () => {
  expect(pushKeyBytes(key)).toEqual(bytes);
  expect(() => pushKeyBytes("invalid")).toThrow();
  expect(matchesPushKey(subscription(), key)).toBe(true);
  const changed = new Uint8Array(bytes);
  changed[3] = 90;
  const otherKey = btoa(String.fromCharCode(...changed))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  expect(matchesPushKey(subscription(), otherKey)).toBe(false);
});

it("subscribes in the user gesture and registers only after browser success", async () => {
  const sub = subscription();
  const subscribe = vi.fn().mockResolvedValue(sub);
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ data: { subscribed: true } }));
  vi.stubGlobal("fetch", fetcher);
  const work = enablePush(
    { pushManager: { subscribe } } as unknown as ServiceWorkerRegistration,
    null,
    key,
    "pt",
    getSessionGeneration(),
  );
  expect(subscribe).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
  await work;
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("/api/notifications/push/subscribe");
  expect(JSON.parse(init.body)).toEqual({
    subscription: sub.toJSON(),
    locale: "pt",
  });
});

it("cleans up a new browser subscription when registration fails", async () => {
  const sub = subscription();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
  );
  const registration = {
    pushManager: { subscribe: vi.fn().mockResolvedValue(sub) },
  } as unknown as ServiceWorkerRegistration;
  await expect(
    enablePush(registration, null, key, "es", getSessionGeneration()),
  ).rejects.toThrow();
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
});

it("does not register a subscription after the session changes", async () => {
  const sub = subscription();
  let finish!: (sub: PushSubscription) => void;
  const subscribe = vi.fn(
    () =>
      new Promise<PushSubscription>((resolve) => {
        finish = resolve;
      }),
  );
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const work = enablePush(
    { pushManager: { subscribe } } as unknown as ServiceWorkerRegistration,
    null,
    key,
    "es",
    getSessionGeneration(),
  );
  rotateSessionScope("principal-change");
  finish(sub);
  await work;
  expect(fetcher).not.toHaveBeenCalled();
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
});

it("preserves the browser subscription when server removal fails", async () => {
  const sub = subscription();
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(disablePush(sub, getSessionGeneration())).rejects.toThrow();
  expect(sub.unsubscribe).not.toHaveBeenCalled();
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("/api/notifications/push/unsubscribe");
  expect(JSON.parse(init.body)).toEqual({ endpoint: sub.endpoint });
});

it("bounds service worker readiness", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", {
    serviceWorker: { ready: new Promise(() => {}) },
  });
  const slow = vi.fn();
  const work = pushRegistration(new AbortController().signal, slow);
  const result = expect(work).rejects.toThrow("Service worker unavailable");
  await vi.advanceTimersByTimeAsync(120_000);
  await result;
  expect(slow).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("cancels the pending worker check when the user leaves the inbox", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", {
    serviceWorker: { ready: new Promise(() => {}) },
  });
  const slow = vi.fn();
  const controller = new AbortController();
  const work = pushRegistration(controller.signal, slow);
  controller.abort();
  await expect(work).rejects.toBe(controller.signal.reason);
  expect(slow).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("revokes and removes the device while logout has paused normal reads", async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  const sub = subscription();
  const close = vi.fn();
  const unrelated = vi.fn();
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "granted" });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => ({
        getNotifications: async () => [
          { tag: "savia-notice-test", close },
          { tag: "unrelated", close: unrelated },
        ],
        pushManager: { getSubscription: async () => sub },
      }),
    },
  });
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ data: { subscribed: false } }));
  vi.stubGlobal("fetch", fetcher);
  const finish = beginLogout();
  try {
    await disableNotificationPushForLogout();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe(
      "/api/notifications/push/unsubscribe",
    );
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(unrelated).not.toHaveBeenCalled();
  } finally {
    finish();
    if (original) Object.defineProperty(navigator, "serviceWorker", original);
    else Reflect.deleteProperty(navigator, "serviceWorker");
  }
});
