import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const script = readFileSync(
  resolve(import.meta.dirname, "../../public/savia-notifications-v1.js"),
  "utf8",
);
const origin = "https://savia.example.test";
const noticeId = "ntf_0123456789abcdef";

function worker(windows: object[] = []) {
  const listeners = new Map<string, (event: object) => void>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const openWindow = vi.fn().mockResolvedValue(undefined);
  const self = {
    addEventListener: (name: string, listener: (event: object) => void) =>
      listeners.set(name, listener),
    clients: { matchAll: async () => windows, openWindow },
    registration: { showNotification },
    location: { origin },
  };
  runInNewContext(script, { self, URL });
  async function send(type: string, event: object) {
    const tasks: Promise<unknown>[] = [];
    listeners.get(type)!({
      ...event,
      waitUntil: (task: Promise<unknown>) => tasks.push(task),
    });
    await Promise.all(tasks);
  }
  return { send, showNotification, openWindow };
}

it.each([
  ["es", "Tienes un aviso nuevo."],
  ["pt", "Você tem um novo aviso."],
  ["en", "You have a new notification."],
])(
  "shows a localized Savia alert without private data in %s",
  async (locale, prefix) => {
    const w = worker();
    await w.send("push", {
      data: {
        json: () => ({
          v: 1,
          locale,
          noticeId,
          title: "Private title",
          body: "Private text",
          url: "https://example.org",
        }),
      },
    });
    expect(w.showNotification).toHaveBeenCalledOnce();
    const [title, options] = w.showNotification.mock.calls[0];
    expect(title).toBe("Savia");
    expect(options.body.startsWith(prefix)).toBe(true);
    expect(options.lang).toBe(locale);
    expect(options.icon).toBe("/savia-icon-192-v6.png");
    expect(options.badge).toBe("/savia-icon-192-v3.png");
    expect(options.tag).toBe("savia-notice-" + noticeId);
    expect(options.data).toEqual({ noticeId });
    expect(JSON.stringify(options)).not.toContain("Private");
    expect(JSON.stringify(options)).not.toContain("example.org");
  },
);

it("falls back to a visible generic notice for an invalid payload", async () => {
  const w = worker();
  await w.send("push", {
    data: {
      json() {
        throw new Error("invalid data");
      },
    },
  });
  expect(w.showNotification).toHaveBeenCalledOnce();
  expect(w.showNotification.mock.calls[0][1].data.noticeId).toBeNull();
});

it("brings an inbox to the front without navigating an editor or foreign window", async () => {
  const focus = vi.fn().mockResolvedValue(undefined);
  const navigate = vi.fn().mockResolvedValue({ focus });
  const other = vi.fn();
  const w = worker([
    { url: origin + "/#/edit/record", navigate: other },
    { url: "https://foreign.test/#/notifications", navigate: other },
    { url: origin + "/#/notifications", navigate },
  ]);
  const close = vi.fn();
  await w.send("notificationclick", {
    notification: { tag: "savia-notice-test", data: { noticeId }, close },
  });
  expect(close).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith(
    origin + "/#/notifications?noticeId=" + noticeId,
  );
  expect(focus).toHaveBeenCalledOnce();
  expect(w.openWindow).not.toHaveBeenCalled();
});

it("opens a fixed, same-origin inbox and ignores unrelated notifications", async () => {
  const w = worker();
  const close = vi.fn();
  await w.send("notificationclick", {
    notification: { tag: "unrelated", close },
  });
  expect(close).not.toHaveBeenCalled();
  expect(w.openWindow).not.toHaveBeenCalled();
  for (const id of [
    noticeId.repeat(2),
    "https://foreign.test",
    noticeId + "0123456789abcdef",
  ]) {
    await w.send("notificationclick", {
      notification: { tag: "savia-notice-test", data: { noticeId: id }, close },
    });
  }
  expect(w.openWindow.mock.calls).toEqual([
    [origin + "/#/notifications"],
    [origin + "/#/notifications"],
    [origin + "/#/notifications?noticeId=" + noticeId + "0123456789abcdef"],
  ]);
});
