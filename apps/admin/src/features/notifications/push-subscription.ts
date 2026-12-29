import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import type { AppLocale } from "@/i18n/app-locale";
import { notificationRequest } from "./client";

interface PushStatus {
  available: boolean;
  publicKey: string | null;
  subscribed: boolean;
}

export type PushSupport = "supported" | "unsupported" | "install";

export function pushSupport(): PushSupport {
  if (typeof window === "undefined" || !window.isSecureContext)
    return "unsupported";
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "install";
  if (
    !("Notification" in window) ||
    !("PushManager" in window) ||
    !("serviceWorker" in navigator)
  )
    return "unsupported";
  return "supported";
}

/** Initial precaching can take tens of seconds. A failed install never resolves ready. */
export async function pushRegistration(
  signal: AbortSignal,
  onSlow: () => void,
): Promise<ServiceWorkerRegistration> {
  signal.throwIfAborted();
  const slow = setTimeout(onSlow, 8_000);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        deadline = setTimeout(
          () => reject(new Error("Service worker unavailable")),
          120_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(slow);
    clearTimeout(deadline);
    if (abort) signal.removeEventListener("abort", abort);
  }
}

export function pushKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4)
    throw new Error("Invalid push key");
  return bytes;
}

export function matchesPushKey(subscription: PushSubscription, key: string) {
  const existing = subscription.options.applicationServerKey;
  if (!existing) return false;
  const expected = pushKeyBytes(key);
  const actual = new Uint8Array(existing);
  return (
    actual.length === expected.length &&
    actual.every((byte, index) => byte === expected[index])
  );
}

export async function pushStatus(endpoint?: string): Promise<PushStatus> {
  const { data } = await notificationRequest<{ data: PushStatus }>(
    "/notifications/push/status",
    { method: "POST", body: JSON.stringify(endpoint ? { endpoint } : {}) },
  );
  return data;
}

async function removeServerSubscription(endpoint: string) {
  const { data } = await notificationRequest<{ data: { subscribed: boolean } }>(
    "/notifications/push/unsubscribe",
    { method: "POST", body: JSON.stringify({ endpoint }) },
  );
  if (data.subscribed) throw new Error("Push removal failed");
}

// Serialize server writes with logout cleanup. Permission prompts do not hold
// this lock, since a browser may leave them open indefinitely.
let pendingWrite: Promise<unknown> | null = null;
function trackWrite<T>(work: () => Promise<T>): Promise<T> {
  if (pendingWrite) return Promise.reject(new Error("Push operation pending"));
  const operation = work();
  pendingWrite = operation;
  return operation.finally(() => {
    if (pendingWrite === operation) pendingWrite = null;
  });
}

export function pushSessionCurrent(generation: number) {
  return generation === getSessionGeneration() && !getSessionReadsPaused();
}

/** Called from a user gesture with a ready registration and validated key. */
export async function enablePush(
  registration: ServiceWorkerRegistration,
  existing: PushSubscription | null,
  key: string,
  locale: AppLocale,
  generation: number,
): Promise<void> {
  if (!pushSessionCurrent(generation)) return;
  // Calling subscribe before the first await preserves browser user activation.
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: pushKeyBytes(key),
    }));
  if (!pushSessionCurrent(generation)) {
    if (!existing) await subscription.unsubscribe().catch(() => false);
    return;
  }
  try {
    await trackWrite(async () => {
      if (!pushSessionCurrent(generation)) return;
      const { data } = await notificationRequest<{
        data: { subscribed: boolean };
      }>("/notifications/push/subscribe", {
        method: "POST",
        body: JSON.stringify({ subscription: subscription.toJSON(), locale }),
      });
      if (!data.subscribed) throw new Error("Push registration failed");
    });
  } catch (error) {
    if (!existing) await subscription.unsubscribe().catch(() => false);
    throw error;
  }
}

export async function disablePush(
  subscription: PushSubscription,
  generation: number,
): Promise<void> {
  if (!pushSessionCurrent(generation)) return;
  await trackWrite(async () => {
    if (!pushSessionCurrent(generation)) return;
    await removeServerSubscription(subscription.endpoint);
    // Do not remove a subscription belonging to a replacement session.
    if (generation !== getSessionGeneration()) return;
    if (!(await subscription.unsubscribe()))
      throw new Error("Browser push removal failed");
  });
}

/** Best-effort cleanup while the explicitly authenticated session still exists.
 * Call after pausing reads and before invalidating the server session.
 */
export async function disableNotificationPushForLogout(): Promise<void> {
  const generation = getSessionGeneration();
  if (pendingWrite) await pendingWrite.catch(() => undefined);
  if (generation !== getSessionGeneration() || pushSupport() !== "supported")
    return;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration || generation !== getSessionGeneration()) return;
    const closeNotices = registration
      .getNotifications?.()
      .then((notices) => {
        if (generation !== getSessionGeneration()) return;
        for (const notice of notices)
          if (notice.tag.startsWith("savia-notice-")) notice.close();
      })
      .catch(() => undefined);
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription || generation !== getSessionGeneration()) return;
    await Promise.allSettled([
      closeNotices,
      removeServerSubscription(subscription.endpoint),
      subscription.unsubscribe(),
    ]);
  } catch {
    // Logout must remain available when the browser or API is offline.
  }
}
