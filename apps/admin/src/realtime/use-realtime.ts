import { useEffect, useRef, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import { retryDeadlineFromError } from "@/api/retry-after";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useAppServices } from "@/features/assistant/assistant-context";
import { useOnlineStatus } from "@/offline/use-online-status";

export type RealtimeConnectionReason =
  "initial" | "subscription-change" | "recovered";

export type RealtimeStatus = "live" | "connecting" | "unavailable";

export type RealtimeChangeEvent = {
  topic: string;
  type: "created" | "updated" | "deleted";
  collection?: string;
  id?: string | number;
  version?: number;
  at?: string;
  actor?: string;
};

type TicketResponse = {
  data: {
    room: string;
    ticket: string;
    topics: string[];
    expiresAt: string;
  };
};

const TENANT_STARTUP_BATCH_MS = 500;
// A short circuit through several screens can take 8–11 seconds. Keep
// the original deadline even if the remaining listeners change again.
const TENANT_SHRINK_DELAY_MS = 12_000;
const MAX_BACKOFF_MS = 60_000;
const PRINCIPAL_RETRY_JITTER_MS = 5_000;
const STABLE_CONNECTION_MS = 60_000;

function subscribeUrl(apiUrl: string, room: string, ticket: string): string {
  const base = apiUrl.replace(/^http/, "ws").replace(/\/$/, "");
  return `${base}/v1/realtime/subscribe?room=${encodeURIComponent(room)}&ticket=${encodeURIComponent(ticket)}`;
}

function isChangeEvent(message: unknown): message is RealtimeChangeEvent {
  if (typeof message !== "object" || message === null) return false;
  const candidate = message as Record<string, unknown>;
  return (
    typeof candidate.topic === "string" &&
    (candidate.type === "created" ||
      candidate.type === "updated" ||
      candidate.type === "deleted")
  );
}

type Listener = {
  waitForRoute?: boolean;
  topics: string[];
  status: (status: RealtimeStatus) => void;
  connected: (reason: RealtimeConnectionReason | "after-limit") => void;
  event: (event: RealtimeChangeEvent) => void;
};
type SharedRoom = {
  listeners: Set<Listener>;
  topicsKey: string;
  acknowledged?: boolean;
  status: RealtimeStatus;
  stop?: () => void;
  scheduled: boolean;
  startupTimer?: ReturnType<typeof setTimeout>;
  startupStarted?: number;
  shrinkTimer?: ReturnType<typeof setTimeout>;
  disposed?: boolean;
  dispose?: () => void;
};
const connections = new WeakMap<ApiClient, Map<string, SharedRoom>>();
// Room listeners may all unmount during navigation. Keep only the retry
// deadline, never tickets, across mounts within this authenticated session.
const ticketCooldowns = new WeakMap<
  ApiClient,
  { generation: number; deadlines: Map<string, number> }
>();
// An unmarked 429 may be a single room's capacity limit. Only the API's
// explicit principal rate-limit signal applies to other rooms.
const PRINCIPAL_LIMIT = "principal";
function ticketLimitKey(error: unknown, roomKey: string) {
  const failure = error as {
    code?: string;
    details?: { error?: { scope?: string } };
  };
  return failure.code === "REALTIME_LIMIT" &&
    failure.details?.error?.scope === PRINCIPAL_LIMIT
    ? PRINCIPAL_LIMIT
    : roomKey;
}
const PERSONAL_TOPICS = new Set([
  "notifications",
  "personal-integrations",
  "account",
  "assistant-threads",
  "request-pages",
]);
const PLATFORM_TOPICS = new Set(["users", "tenants"]);

function subscribe(
  apiClient: ApiClient,
  tenantId: number | undefined,
  listener: Listener,
) {
  let rooms = connections.get(apiClient);
  if (!rooms) {
    rooms = new Map();
    connections.set(apiClient, rooms);
  }
  const key = listener.topics.every((topic) => PERSONAL_TOPICS.has(topic))
    ? "self"
    : listener.topics.every((topic) => PLATFORM_TOPICS.has(topic))
      ? "platform"
      : `tenant:${tenantId ?? "current"}`;
  let room = rooms.get(key);
  if (!room) {
    room = {
      listeners: new Set(),
      topicsKey: "",
      status: "connecting",
      scheduled: false,
    };
    rooms.set(key, room);
    const created = room;
    created.dispose = () => {
      created.disposed = true;
      clearTimeout(created.startupTimer);
      clearTimeout(created.shrinkTimer);
      created.stop?.();
      for (const item of created.listeners) item.status("unavailable");
      created.listeners.clear();
      if (rooms!.get(key) === created) rooms!.delete(key);
      window.removeEventListener("savia:session-cleared", created.dispose!);
      window.removeEventListener("savia:principal-changed", created.dispose!);
    };
    window.addEventListener("savia:session-cleared", created.dispose);
    window.addEventListener("savia:principal-changed", created.dispose);
  }
  const shared = room;
  const schedule = (shrinkNow = false) => {
    if (shared.scheduled || shared.disposed) return;
    shared.scheduled = true;
    // Batch components mounting/unmounting together into one ticket request.
    queueMicrotask(() => {
      shared.scheduled = false;
      if (shared.disposed) return;
      const requestedTopics = new Set(
        [...shared.listeners].flatMap((item) => item.topics),
      );
      // Principal topics share one authorization scope. Subscribe to the
      // complete set up front so mounting a route-specific principal listener
      // does not replace the account/notifications socket and trigger a broad
      // reconnect refresh across the app.
      const topicsKey = [
        ...new Set([
          ...requestedTopics,
          ...(requestedTopics.size > 0 && key === "self"
            ? PERSONAL_TOPICS
            : []),
        ]),
      ]
        .sort()
        .join(",");
      if (!topicsKey) {
        shared.dispose?.();
        return;
      }
      // A quick return can reuse an already authorized live tenant socket.
      // Deliver only to current listeners. Never delay additions, teardown,
      // or a retry that must request a fresh ticket with the current topics.
      if (
        !shrinkNow &&
        tenantId !== undefined &&
        tenantId > 0 &&
        key.startsWith("tenant:") &&
        shared.status === "live" &&
        topicsKey !== shared.topicsKey &&
        [...requestedTopics].every((topic) =>
          shared.topicsKey.split(",").includes(topic),
        )
      ) {
        shared.shrinkTimer ??= setTimeout(
          () => schedule(true),
          TENANT_SHRINK_DELAY_MS,
        );
        return;
      }
      clearTimeout(shared.shrinkTimer);
      shared.shrinkTimer = undefined;
      if (topicsKey === shared.topicsKey && shared.stop) return;
      const initialReason: RealtimeConnectionReason = !shared.acknowledged
        ? "initial"
        : shared.status === "live"
          ? "subscription-change"
          : "recovered";
      // Only batch before the first ticket. Let the route supply its own
      // authorized topics, without guessing what it will subscribe to.
      clearTimeout(shared.startupTimer);
      if (
        !shared.stop &&
        tenantId &&
        tenantId > 0 &&
        key.startsWith("tenant:")
      ) {
        const sidebar =
          (topicsKey === "records,settings,studio" ||
            topicsKey === "records,studio") &&
          [...shared.listeners].some((item) => item.waitForRoute);
        // Request can mount before the sidebar resolves its authorized tenant.
        // Wait only for opted-in listeners and never extend branding's deadline.
        const request =
          (topicsKey === "integrations,settings" ||
            topicsKey === "integrations") &&
          [...shared.listeners].some(
            (item) => item.waitForRoute && item.topics.includes("integrations"),
          );
        // The workspace knows the engine topics before its bridge mounts.
        // Keep the sidebar's original deadline while scripts are in flight.
        const studioLoading =
          topicsKey === "integrations,records,settings,studio,workflows" &&
          [...shared.listeners].every(
            (item) => !item.topics.includes("workflows") || item.waitForRoute,
          );
        if (sidebar || request || studioLoading || topicsKey === "settings") {
          const now = Date.now();
          shared.startupStarted ??= now;
          // Request now joins before its editor loads. Keep one deadline
          // from the first listener even if the workspace joins later.
          const deadline = shared.startupStarted + TENANT_STARTUP_BATCH_MS;
          const remaining = deadline - now;
          if (remaining > 0) {
            shared.startupTimer = setTimeout(() => schedule(), remaining);
            return;
          }
        }
      }
      shared.stop?.();
      shared.topicsKey = topicsKey;
      shared.stop = connectRoom(
        apiClient,
        key,
        tenantId,
        topicsKey,
        (status) => {
          shared.status = status;
          if (status !== "live") clearTimeout(shared.shrinkTimer);
          if (status === "unavailable") shared.shrinkTimer = undefined;
          for (const item of shared.listeners) item.status(status);
        },
        (reason) => {
          shared.acknowledged = true;
          for (const item of shared.listeners) item.connected(reason);
        },
        (event) => {
          for (const item of shared.listeners)
            if (item.topics.includes(event.topic)) item.event(event);
        },
        initialReason,
        () => {
          if (shared.shrinkTimer === undefined) return false;
          schedule(true);
          return true;
        },
      );
    });
  };
  shared.listeners.add(listener);
  listener.status(shared.status);
  if (
    shared.status === "live" &&
    listener.topics.every((topic) =>
      shared.topicsKey.split(",").includes(topic),
    )
  )
    listener.connected("initial");
  schedule();
  return () => {
    shared.listeners.delete(listener);
    schedule();
  };
}

function connectRoom(
  apiClient: ApiClient,
  roomKey: string,
  tenantId: number | undefined,
  topicsKey: string,
  setStatus: (status: RealtimeStatus) => void,
  onConnected: Listener["connected"],
  onEvent: (event: RealtimeChangeEvent) => void,
  initialReason: RealtimeConnectionReason,
  reconcileBeforeRetry: () => boolean,
): () => void {
  const generation = getSessionGeneration();
  let limits = ticketCooldowns.get(apiClient);
  if (!limits || limits.generation !== generation) {
    limits = { generation, deadlines: new Map() };
    ticketCooldowns.set(apiClient, limits);
  }
  const { deadlines } = limits;
  const scope = new AbortController();
  let delayedByLimit = false;
  const stopped = () => scope.signal.aborted || getSessionReadsPaused();
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoffMs = 1000;
  let openedAt: number | undefined;
  let connectedBefore = false;
  const wanted = topicsKey.split(",");

  const scheduleRetry = (jitterMs = backoffMs) => {
    if (stopped()) return;
    setStatus("connecting");
    retryTimer = setTimeout(
      () => {
        if (!stopped() && !reconcileBeforeRetry()) void connect();
      },
      backoffMs + Math.random() * jitterMs,
    );
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  };

  const connect = async () => {
    if (stopped()) return;
    setStatus("connecting");
    const remaining =
      Math.max(
        deadlines.get(roomKey) ?? 0,
        deadlines.get(PRINCIPAL_LIMIT) ?? 0,
      ) - Date.now();
    if (remaining > 0) {
      delayedByLimit = true;
      retryTimer = setTimeout(
        () => void connect(),
        Math.min(remaining, MAX_BACKOFF_MS),
      );
      return;
    }
    deadlines.delete(roomKey);
    deadlines.delete(PRINCIPAL_LIMIT);
    let ticket: TicketResponse;
    try {
      ticket = await apiClient.post<TicketResponse>(
        "/v1/realtime/ticket",
        tenantId === undefined
          ? { topics: wanted }
          : { topics: wanted, tenantId },
        { signal: scope.signal },
      );
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      // Navigation can dispose the listener after the API has parsed a
      // rejection. Keep its cooldown for the same session without reviving
      // the old room or scheduling a retry for it.
      if (generation !== getSessionGeneration() || getSessionReadsPaused())
        return;
      if (scope.signal.aborted && status !== 429) return;
      // Permanent failures hide the indicator instead of retrying forever
      // with a stuck "connecting" state. 503 covers REALTIME_UNAVAILABLE
      // when the hub is not configured for this environment.
      if (status && [400, 401, 403, 404, 422, 503].includes(status)) {
        setStatus("unavailable");
        return;
      }
      if (status === 429) {
        const now = Date.now();
        for (const [key, until] of deadlines)
          if (until <= now) deadlines.delete(key);
        const key = ticketLimitKey(error, roomKey);
        const retryAt = retryDeadlineFromError(error);
        const explicit =
          key === PRINCIPAL_LIMIT && retryAt !== undefined && retryAt > now;
        backoffMs = explicit
          ? Math.min(MAX_BACKOFF_MS, retryAt - now)
          : MAX_BACKOFF_MS;
        deadlines.set(
          key,
          Math.max(deadlines.get(key) ?? 0, now + backoffMs, retryAt ?? 0),
        );
        // Spread retries without adding another minute to the API's
        // explicit cooldown. connect() rechecks longer shared deadlines.
        if (explicit) {
          scheduleRetry(PRINCIPAL_RETRY_JITTER_MS);
          return;
        }
      }
      scheduleRetry();
      return;
    }
    if (stopped()) return;
    const apiUrl = import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin;
    try {
      socket = new WebSocket(
        subscribeUrl(apiUrl, ticket.data.room, ticket.data.ticket),
      );
    } catch {
      scheduleRetry();
      return;
    }
    socket.onopen = () => {
      if (stopped()) return;
      openedAt = Date.now();
    };
    let acknowledged = false;
    socket.onmessage = (message) => {
      if (stopped()) return;
      if (typeof message.data !== "string") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== "object") return;
      const kind = (parsed as { type?: unknown }).type;
      if (kind === "connected") {
        setStatus("live");
        if (!acknowledged) {
          acknowledged = true;
          onConnected(
            delayedByLimit
              ? "after-limit"
              : connectedBefore
                ? "recovered"
                : initialReason,
          );
          delayedByLimit = false;
          connectedBefore = true;
        }
        return;
      }
      if (kind === "pong" || kind === "subscriptions") return;
      if (isChangeEvent(parsed) && wanted.includes(parsed.topic)) {
        onEvent(parsed);
      }
    };
    socket.onerror = () => {
      socket?.close();
    };
    socket.onclose = (event) => {
      if (stopped()) return;
      if (
        openedAt !== undefined &&
        Date.now() - openedAt >= STABLE_CONNECTION_MS
      )
        backoffMs = 1000;
      openedAt = undefined;
      socket = null;
      if (event?.code === 1008) {
        setStatus("unavailable");
        return;
      }
      scheduleRetry();
    };
  };

  void connect();
  return () => {
    scope.abort();
    if (retryTimer) clearTimeout(retryTimer);
    socket?.close();
  };
}

/** One authenticated socket per room in this browser tab. Messages are hints only. */
export function useRealtimeTopics({
  topics,
  tenantId,
  enabled = true,
  onEvent,
  waitForRoute,
  onConnected,
}: {
  topics: string[];
  tenantId?: number;
  enabled?: boolean;
  waitForRoute?: boolean;
  onEvent?: (event: RealtimeChangeEvent) => void;
  onConnected?: (reason: RealtimeConnectionReason) => void;
}): { status: RealtimeStatus; lastEvent: RealtimeChangeEvent | null } {
  let apiClient: ApiClient | undefined;
  try {
    apiClient = useAppServices().apiClient;
  } catch {
    apiClient = undefined;
  }
  const online = useOnlineStatus();
  const readsPaused = useSessionReadsPaused();
  const sessionGeneration = useSessionGeneration();
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const [lastEvent, setLastEvent] = useState<RealtimeChangeEvent | null>(null);
  const callbacks = useRef({ onEvent, onConnected, waitForRoute });
  const acknowledgedScope = useRef<{
    apiClient: ApiClient;
    scope: string;
  } | null>(null);
  callbacks.current = { onEvent, onConnected, waitForRoute };
  const topicsKey = [...topics].sort().join(",");
  useEffect(() => {
    setLastEvent(null);
    if (
      import.meta.env.VITE_SAVIA_REALTIME_DISABLED === "true" ||
      !enabled ||
      readsPaused ||
      !online ||
      !apiClient ||
      !topicsKey
    ) {
      setStatus("unavailable");
      return;
    }
    return subscribe(apiClient, tenantId, {
      // A route change alone must not resubscribe a live sidebar.
      waitForRoute: callbacks.current.waitForRoute,
      topics: topicsKey.split(","),
      status: setStatus,
      connected: (reason) => {
        const scope = `${sessionGeneration}:${tenantId ?? "current"}:${topicsKey}`;
        const sameScope =
          acknowledgedScope.current?.apiClient === apiClient &&
          acknowledgedScope.current.scope === scope;
        // A surviving listener returning online is a recovery even if the
        // room was disposed while offline. A new read scope starts fresh.
        const effective =
          reason === "after-limit"
            ? "recovered"
            : sameScope
              ? reason === "initial"
                ? "recovered"
                : reason
              : "initial";
        acknowledgedScope.current = { apiClient, scope };
        callbacks.current.onConnected?.(effective);
      },
      event: (event) => {
        setLastEvent(event);
        callbacks.current.onEvent?.(event);
      },
    });
  }, [
    apiClient,
    enabled,
    readsPaused,
    online,
    tenantId,
    topicsKey,
    sessionGeneration,
  ]);
  return { status, lastEvent };
}
