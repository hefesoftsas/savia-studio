import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationInbox } from "./notification-inbox";
import type { NotificationClient, NoticeItem } from "./client";

afterEach(cleanup);

const item: NoticeItem = {
  id: "dlv_ntf_0123456789abcdef_current-user",
  title: "Review request",
  body: "Please review",
  createdAt: 1,
  readAt: null,
  archivedAt: null,
  source: { kind: "admin-message" },
  actionState: "none",
};

it.each([
  ["ntf_0123456789abcdef", true],
  ["ntf_0000000000000000", false],
  ["missing", false],
])("focuses only a loaded notice for %s", async (id, focused) => {
  const setRead = vi.fn();
  const client = {
    inbox: vi
      .fn()
      .mockResolvedValue({ items: [item], nextCursor: null, cutoff: "" }),
    setRead,
  } as unknown as NotificationClient;
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/notifications?noticeId=" + id]}>
        <NotificationInbox client={client} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const row = await screen.findByRole("listitem", { name: item.title });
  if (focused) {
    expect(row).toHaveFocus();
    expect(row).toHaveAttribute("aria-current", "true");
  } else {
    expect(row).not.toHaveFocus();
    expect(row).not.toHaveAttribute("aria-current");
  }
  expect(setRead).not.toHaveBeenCalled();
  cache.clear();
});

it("loads a linked event outside the first page without paging through unrelated messages", async () => {
  const eventId = "ntf_0123456789abcdef";
  const current = {
    ...item,
    id: "dlv_ntf_1234567890abcdef_current-user",
    title: "Newer notice",
  };
  const inbox = vi
    .fn()
    .mockResolvedValueOnce({
      items: [current],
      nextCursor: "older",
      cutoff: "",
    })
    .mockResolvedValueOnce({ items: [item], nextCursor: null, cutoff: "" });
  const client = { inbox } as unknown as NotificationClient;
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/notifications?noticeId=" + eventId]}>
        <NotificationInbox client={client} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const linked = await screen.findByRole("listitem", { name: item.title });
  expect(linked).toHaveFocus();
  expect(
    screen.getByRole("listitem", { name: current.title }),
  ).not.toHaveFocus();
  expect(inbox).toHaveBeenCalledTimes(2);
  expect(inbox.mock.calls[1][1]).toBeUndefined();
  expect(inbox.mock.calls[1][3]).toBe(eventId);
  cache.clear();
});
