import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
import { useOnlineStatus } from "@/offline/use-online-status";
import { useRealtimeQuery } from "@/realtime/use-realtime-query";
import {
  notificationClient,
  type InboxFilter,
  type NotificationClient,
} from "./client";

export function notificationReadKey(
  sessionGeneration: number,
  ...parts: Array<string | InboxFilter>
) {
  return ["notifications", sessionGeneration, ...parts] as const;
}

function inboxReadMeta(sessionGeneration: number) {
  return {
    discardGroupOnAccessDenied: `notification-inbox:${sessionGeneration}`,
  };
}

// Admin queries also run on disconnected starts so the local replica can
// serve them. The inbox and its header badge both require a live API.
function useNotificationReadsEnabled() {
  const online = useOnlineStatus();
  const paused = useSessionReadsPaused();
  return online && !paused;
}

export function useUnreadNotifications(
  client: NotificationClient = notificationClient,
) {
  const sessionGeneration = useSessionGeneration();
  const enabled = useNotificationReadsEnabled();
  const queryKey = notificationReadKey(sessionGeneration, "unread-count");
  useRealtimeQuery({
    topics: ["notifications"],
    queryKeys: [queryKey],
    enabled,
  });
  return useQuery({
    queryKey,
    enabled,
    meta: inboxReadMeta(sessionGeneration),
    queryFn: ({ signal }) => client.unreadCount(signal),
    // A short fresh window keeps this count out of the initial query burst.
    // On focus, React Query refreshes it after this window expires.
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnMount: false,
  });
}

export function useNotificationInbox(
  filter: InboxFilter,
  client: NotificationClient = notificationClient,
) {
  const sessionGeneration = useSessionGeneration();
  const enabled = useNotificationReadsEnabled();
  const queryKey = notificationReadKey(sessionGeneration, "inbox", filter);
  useRealtimeQuery({
    topics: ["notifications"],
    queryKeys: [queryKey],
    enabled,
  });
  return useInfiniteQuery({
    queryKey,
    enabled,
    meta: inboxReadMeta(sessionGeneration),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => client.inbox(filter, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
}

// A push can be opened after the notice has moved beyond the first page.
// Resolve only that event through the normal authenticated inbox scope.
export function useLinkedNotice(
  eventId: string | undefined,
  client: NotificationClient,
) {
  const sessionGeneration = useSessionGeneration();
  const enabled = useNotificationReadsEnabled() && Boolean(eventId);
  const queryKey = notificationReadKey(
    sessionGeneration,
    "inbox",
    "linked",
    eventId ?? "",
  );
  useRealtimeQuery({
    topics: ["notifications"],
    queryKeys: [queryKey],
    enabled,
  });
  return useQuery({
    queryKey,
    enabled,
    meta: inboxReadMeta(sessionGeneration),
    queryFn: async ({ signal }) => {
      if (!eventId) return null;
      const page = await client.inbox("all", undefined, signal, eventId);
      return (
        page.items.find(
          (item) =>
            item.id.startsWith(`dlv_${eventId}_`) &&
            item.source.kind !== "unavailable",
        ) ?? null
      );
    },
    retry: false,
    gcTime: 0,
  });
}
