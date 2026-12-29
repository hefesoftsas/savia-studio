import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PushDeviceControl } from "./push-device-control";

const bytes = Uint8Array.from({ length: 65 }, (_, index) =>
  index === 0 ? 4 : index,
);
const key = btoa(String.fromCharCode(...bytes))
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/, "");
let restoreWorker: (() => void) | undefined;

function browser(
  permission: NotificationPermission = "default",
  initiallyRegistered = false,
  conflict = false,
) {
  const original = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
  let local: PushSubscription | null = null;
  let registered = initiallyRegistered;
  const sub = {
    endpoint: "https://push.example.test/opaque",
    options: { applicationServerKey: bytes.buffer },
    toJSON: () => ({
      endpoint: "https://push.example.test/opaque",
      keys: { p256dh: "test", auth: "test" },
    }),
    unsubscribe: vi.fn(async () => {
      local = null;
      return true;
    }),
  } as unknown as PushSubscription;
  const subscribe = vi.fn(() => {
    local = sub;
    return Promise.resolve(sub);
  });
  const registration = {
    pushManager: { subscribe, getSubscription: vi.fn(async () => local) },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve(registration) },
  });
  restoreWorker = () => {
    if (original) Object.defineProperty(navigator, "serviceWorker", original);
    else Reflect.deleteProperty(navigator, "serviceWorker");
  };
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission, requestPermission: vi.fn() });
  const fetcher = vi.fn(async (path: string) => {
    if (path.endsWith("/subscribe") && conflict)
      return new Response(null, { status: 409 });
    if (path.endsWith("/subscribe")) registered = true;
    if (path.endsWith("/unsubscribe")) registered = false;
    return Response.json({
      data: { available: true, publicKey: key, subscribed: registered },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    subscribe,
    fetcher,
    sub,
    setLocal: () => {
      local = sub;
    },
  };
}

afterEach(() => {
  cleanup();
  restoreWorker?.();
  restoreWorker = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("automatically offers opt-in after a slow first installation", async () => {
  vi.useFakeTimers();
  const { subscribe, fetcher } = browser();
  const registration = await navigator.serviceWorker.ready;
  Object.defineProperty(navigator.serviceWorker, "ready", {
    value: new Promise((resolve) =>
      setTimeout(() => resolve(registration), 33_000),
    ),
  });
  render(<PushDeviceControl />);
  await act(() => vi.advanceTimersByTimeAsync(8_000));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Savia is preparing notifications",
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(25_000));
  vi.useRealTimers();
  expect(await screen.findByRole("button", { name: "Enable" })).toBeEnabled();
  expect(subscribe).not.toHaveBeenCalled();
  expect(Notification.requestPermission).not.toHaveBeenCalled();
});

it("allows disabling a registered device when browser permission is blocked", async () => {
  const { setLocal, sub } = browser("denied", true);
  setLocal();
  render(<PushDeviceControl />);
  fireEvent.click(await screen.findByRole("button", { name: "Disable" }));
  await waitFor(() => expect(sub.unsubscribe).toHaveBeenCalledOnce());
});

it("offers explicit reset after an existing subscription conflicts with another account", async () => {
  const { setLocal, sub, subscribe } = browser("granted", false, true);
  setLocal();
  render(<PushDeviceControl />);
  fireEvent.click(await screen.findByRole("button", { name: "Enable" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reset" }));
  await screen.findByRole("button", { name: "Enable" });
  expect(sub.unsubscribe).toHaveBeenCalledOnce();
  expect(subscribe).not.toHaveBeenCalled();
});

it("never prompts until the user enables notifications and can disable them", async () => {
  const { subscribe, fetcher } = browser();
  render(<PushDeviceControl />);
  const enable = await screen.findByRole("button", { name: "Enable" });
  expect(subscribe).not.toHaveBeenCalled();
  expect(Notification.requestPermission).not.toHaveBeenCalled();
  fireEvent.click(enable);
  expect(subscribe).toHaveBeenCalledOnce();
  const disable = await screen.findByRole("button", { name: "Disable" });
  fireEvent.click(disable);
  await screen.findByRole("button", { name: "Enable" });
  expect(fetcher.mock.calls.map(([path]) => path)).toContain(
    "/api/notifications/push/unsubscribe",
  );
});

it("explains blocked permission without prompting", async () => {
  const { subscribe } = browser("denied");
  render(<PushDeviceControl />);
  expect(
    await screen.findByText("Notifications are blocked in browser settings."),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Enable" })).toBeNull();
  expect(subscribe).not.toHaveBeenCalled();
});

it("does not register an existing browser subscription without explicit consent", async () => {
  const { subscribe, fetcher, setLocal } = browser("granted");
  setLocal();
  render(<PushDeviceControl />);
  await screen.findByRole("button", { name: "Enable" });
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  expect(subscribe).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.map(([path]) => path)).not.toContain(
    "/api/notifications/push/subscribe",
  );
});
