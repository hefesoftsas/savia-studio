import { ApiClientError } from "@/api/api-client";
import { withRequestTimeout } from "@/api/request-timeout";

export interface NoticeItem {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  readAt: number | null;
  archivedAt: number | null;
  source: { kind: string; id?: string; collection?: string };
  actionState: "none" | "pending" | "done" | "expired" | "unavailable";
}

export interface InboxPage {
  items: NoticeItem[];
  nextCursor: string | null;
  cutoff: string;
}

export type InboxFilter = "all" | "unread" | "pending";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return withRequestTimeout(
    async (signal) => {
      const response = await fetch(`/api${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
        signal,
      });
      if (!response.ok) {
        const status = response.status;
        const message =
          status === 401
            ? "unauthorized"
            : status === 403
              ? "forbidden"
              : `notifications request failed: ${status}`;
        throw new ApiClientError(
          status,
          "NOTIFICATIONS_REQUEST_FAILED",
          message,
        );
      }
      return (await response.json()) as T;
    },
    undefined,
    init?.signal,
  );
}

export { request as notificationRequest };

export function createCollectionFollowClient(tenantId?: number) {
  const query = tenantId === undefined ? "" : `?tenantId=${tenantId}`;
  return {
    async follows(signal?: AbortSignal): Promise<string[]> {
      const { data } = await request<{ data: string[] }>(
        `/notifications/follows${query}`,
        { signal },
      );
      return data;
    },
    async follow(collection: string): Promise<void> {
      await request(`/notifications/follow${query}`, {
        method: "POST",
        body: JSON.stringify({ collection }),
      });
    },
    async unfollow(collection: string): Promise<void> {
      await request(
        `/notifications/follow/${encodeURIComponent(collection)}${query}`,
        { method: "DELETE" },
      );
    },
  };
}

export const notificationClient = {
  ...createCollectionFollowClient(),
  async inbox(
    filter: InboxFilter,
    cursor?: string,
    signal?: AbortSignal,
    eventId?: string,
  ): Promise<InboxPage> {
    const params = new URLSearchParams({ filter });
    if (cursor) params.set("cursor", cursor);
    if (eventId) params.set("eventId", eventId);
    const { data } = await request<{ data: InboxPage }>(
      `/notifications?${params}`,
      { signal },
    );
    return data;
  },
  async unreadCount(signal?: AbortSignal): Promise<number> {
    const { data } = await request<{ data: { count: number } }>(
      "/notifications/count?filter=unread",
      { signal },
    );
    return data.count;
  },
  async setRead(id: string, read: boolean): Promise<void> {
    await request(`/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
      body: JSON.stringify({ read }),
    });
  },
  async archive(id: string): Promise<void> {
    await request(`/notifications/${encodeURIComponent(id)}/archive`, {
      method: "POST",
    });
  },
  async readAll(
    cursor?: string,
  ): Promise<{ updated: number; nextCursor: string | null }> {
    const { data } = await request<{
      data: { updated: number; nextCursor: string | null };
    }>("/notifications/read-all", {
      method: "POST",
      body: JSON.stringify(cursor ? { cursor } : {}),
    });
    return data;
  },
  async resolve(id: string): Promise<void> {
    await request(`/notifications/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
    });
  },
  async sendAdminNotice(input: {
    scope: string;
    key: string;
    title: string;
    body: string;
    requireAcknowledgement?: boolean;
    audience:
      | { kind: "explicit"; principals: string[] }
      | { kind: "workspace-members" };
  }): Promise<{ eventId: string; status: string; duplicate: boolean }> {
    const { scope, ...rest } = input;
    const { data } = await request<{
      data: { eventId: string; status: string; duplicate: boolean };
    }>("/notifications/admin/send", {
      method: "POST",
      body: JSON.stringify({
        ...rest,
        scope: { kind: "workspace", id: scope },
      }),
    });
    return data;
  },
  async retryAdminNotice(eventId: string): Promise<{ retried: number }> {
    const { data } = await request<{ data: { retried: number } }>(
      `/notifications/admin/${encodeURIComponent(eventId)}/retry`,
      { method: "POST" },
    );
    return data;
  },
  async adminStatus(eventId: string): Promise<{
    status: string;
    delivered: number;
    failed: number;
    pendingRetries: number;
  }> {
    const { data } = await request<{
      data: {
        status: string;
        delivered: number;
        failed: number;
        pendingRetries: number;
      };
    }>(`/notifications/admin/${encodeURIComponent(eventId)}/status`);
    return data;
  },
};

export type NotificationClient = typeof notificationClient;
