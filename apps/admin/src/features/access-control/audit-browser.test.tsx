import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import { beginLogout } from "@/auth/logout-progress";
import { rotateSessionScope } from "@/auth/session-scope";
import { createAdminQueryClient } from "@/queries/query-policy";
import AuditBrowser from "./audit-browser";

const entry = {
  id: "event-1",
  scope: "tenant:101",
  actor: { id: "actor-1", displayName: "Ada" },
  action: "role.saved",
  targetId: "reviewer",
  createdAt: "2026-09-19T12:00:00.000Z",
};
const makeClient = () => ({
  listAudit: vi.fn().mockResolvedValue({ data: [entry], nextCursor: null }),
  getAudit: vi.fn().mockResolvedValue({
    ...entry,
    before: { label: "Old label" },
    after: { label: "New label" },
  }),
});
function mount(client = makeClient(), scope = "tenant:101") {
  const queryClient = createAdminQueryClient();
  const ui = (value: string) => (
    <QueryClientProvider client={queryClient}>
      <AuditBrowser scope={value} client={client} />
    </QueryClientProvider>
  );
  const view = render(ui(scope));
  return {
    ...view,
    client,
    queryClient,
    changeScope: (next: string) => view.rerender(ui(next)),
  };
}
afterEach(cleanup);
function openFilters() {
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
}
it("loads only summaries until the user selects an event, then compares captured values", async () => {
  const { client } = mount();
  expect(await screen.findByText("Ada")).toBeInTheDocument();
  expect(client.getAudit).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  expect(await screen.findByText("Old label")).toBeInTheDocument();
  expect(screen.getByText("New label")).toBeInTheDocument();
  expect(client.getAudit).toHaveBeenCalledWith("tenant:101", "event-1");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByText("Old label")).not.toBeInTheDocument();
});
it("pages by cursor and resets pagination and detail selection when filters change", async () => {
  const client = makeClient();
  client.listAudit.mockResolvedValue({ data: [entry], nextCursor: "next" });
  mount(client);
  await screen.findByText("Ada");
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  await waitFor(() =>
    expect(client.listAudit).toHaveBeenLastCalledWith(
      "tenant:101",
      expect.objectContaining({ cursor: "next", limit: 25 }),
    ),
  );
  openFilters();
  fireEvent.change(screen.getByLabelText("Action"), {
    target: { value: "assignments.saved" },
  });
  fireEvent.change(screen.getByLabelText("Actor ID"), {
    target: { value: " actor-2 " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.listAudit).toHaveBeenLastCalledWith("tenant:101", {
      limit: 25,
      action: "assignments.saved",
      actorId: "actor-2",
    }),
  );
  expect(screen.queryByRole("button", { name: "Previous page" })).toBeNull();
});

it("retries the failed history page with the same cursor and filters", async () => {
  const client = makeClient();
  const firstPage = { data: [entry], nextCursor: "older-page" };
  client.listAudit.mockResolvedValue(firstPage);
  mount(client);
  await screen.findByText("Ada");
  openFilters();
  fireEvent.change(screen.getByLabelText("Action"), {
    target: { value: "role.saved" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await screen.findByText("Ada");
  client.listAudit.mockRejectedValueOnce(new Error("History unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "History unavailable",
  );
  client.listAudit.mockResolvedValueOnce({
    data: [
      {
        ...entry,
        id: "event-older",
        actor: { id: "actor-2", displayName: "Sam" },
      },
    ],
    nextCursor: null,
  });

  fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
  expect(await screen.findByText("Sam")).toBeInTheDocument();
  expect(client.listAudit).toHaveBeenLastCalledWith("tenant:101", {
    action: "role.saved",
    cursor: "older-page",
    limit: 25,
  });
  expect(screen.getByText("Ada")).toBeInTheDocument();
});

it("returns to the first filtered history page when the API rejects an old cursor", async () => {
  const client = makeClient();
  client.listAudit.mockResolvedValue({
    data: [entry],
    nextCursor: "old-cursor",
  });
  mount(client);
  await screen.findByText("Ada");
  openFilters();
  fireEvent.change(screen.getByLabelText("Action"), {
    target: { value: "role.saved" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await screen.findByText("Ada");
  client.listAudit.mockRejectedValueOnce(
    new ApiClientError(
      422,
      "INVALID_AUDIT_CURSOR",
      "Invalid audit cursor for this scope and filters.",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Show first page" }),
  );

  await screen.findByText("Ada");
  expect(client.listAudit).toHaveBeenLastCalledWith("tenant:101", {
    action: "role.saved",
    limit: 25,
  });
  expect(
    client.listAudit.mock.calls.filter(([, options]) => options.cursor),
  ).toHaveLength(1);
});
it("does not display cached summaries or snapshots after an authorization failure", async () => {
  const { client, queryClient } = mount();
  await screen.findByText("Ada");
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  await screen.findByText("Old label");
  client.listAudit.mockRejectedValue(
    Object.assign(new Error("Access denied"), { status: 403 }),
  );
  await act(() =>
    queryClient.invalidateQueries({ queryKey: ["access-control", "audit"] }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Access denied");
  expect(screen.queryByText("Ada")).not.toBeInTheDocument();
  expect(screen.queryByText("Old label")).not.toBeInTheDocument();
  client.listAudit.mockResolvedValue({ data: [], nextCursor: null });
  fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
  expect(
    await screen.findByText("No permission changes match these filters."),
  ).toBeInTheDocument();
});
it("clears old scope data while the new scope loads", async () => {
  const { client, changeScope } = mount();
  await screen.findByText("Ada");
  client.listAudit.mockImplementation(() => new Promise(() => {}));
  changeScope("tenant:202");
  expect(screen.queryByText("Ada")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Loading history");
  expect(client.getAudit).not.toHaveBeenCalled();
});

it("starts fresh after a session change in the same workspace", async () => {
  const { client } = mount();
  await screen.findByText("Ada");
  openFilters();
  fireEvent.change(screen.getByLabelText("Actor ID"), {
    target: { value: "actor-1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await screen.findByText("Ada");
  let rejectEarlierDetail!: () => void;
  client.getAudit.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectEarlierDetail = () =>
          reject(
            Object.assign(new Error("Earlier session denied"), { status: 403 }),
          );
      }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  await waitFor(() => expect(client.getAudit).toHaveBeenCalledOnce());

  client.listAudit.mockResolvedValueOnce({
    data: [
      {
        ...entry,
        id: "new-event",
        actor: { id: "actor-2", displayName: "Sam" },
      },
    ],
    nextCursor: null,
  });
  act(() => rotateSessionScope("principal-change"));
  openFilters();
  expect(screen.getByLabelText("Actor ID")).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByText("Sam")).toBeVisible();
  expect(client.listAudit).toHaveBeenLastCalledWith("tenant:101", {
    limit: 25,
  });
  expect(client.getAudit).toHaveBeenCalledOnce();

  await act(async () => rejectEarlierDetail());
  expect(screen.getByText("Sam")).toBeVisible();
  expect(screen.queryByText("Earlier session denied")).toBeNull();
});

it("hides the audit view and stops requesting history while logout is pending", async () => {
  const { client, queryClient } = mount();
  await screen.findByText("Ada");
  let finishLogout!: () => void;
  act(() => {
    finishLogout = beginLogout();
  });
  try {
    expect(
      screen.queryByRole("region", { name: "Permission history" }),
    ).toBeNull();
    await act(() =>
      queryClient.invalidateQueries({ queryKey: ["access-control", "audit"] }),
    );
    expect(client.listAudit).toHaveBeenCalledOnce();
  } finally {
    act(() => finishLogout());
  }
});
it("keeps loaded history visible while a same-scope refresh is pending", async () => {
  const { client } = mount();
  expect(await screen.findByText("Ada")).toBeInTheDocument();
  let finishRefresh!: (page: {
    data: (typeof entry)[];
    nextCursor: null;
  }) => void;
  client.listAudit.mockImplementationOnce(
    () => new Promise((resolve) => (finishRefresh = resolve)),
  );

  fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));

  expect(screen.getByText("Ada")).toBeInTheDocument();
  finishRefresh({ data: [entry], nextCursor: null });
  await waitFor(() => expect(client.listAudit).toHaveBeenCalledTimes(2));
});
it("keeps selected audit detail visible while it is revalidated", async () => {
  const { client, queryClient } = mount();
  expect(await screen.findByText("Ada")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  expect(await screen.findByText("Old label")).toBeInTheDocument();
  let finishRefresh!: (detail: {
    before: { label: string };
    after: { label: string };
  }) => void;
  client.getAudit.mockImplementationOnce(
    () => new Promise((resolve) => (finishRefresh = resolve)),
  );

  void queryClient.invalidateQueries({
    queryKey: ["access-control", "audit-detail", "tenant:101", "event-1"],
  });

  await waitFor(() => expect(client.getAudit).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Old label")).toBeInTheDocument();
  finishRefresh({
    ...entry,
    before: { label: "Old label" },
    after: { label: "New label" },
  });
  expect(await screen.findByText("New label")).toBeInTheDocument();
});

it("keeps details through a transient failure and stops showing them after the event disappears", async () => {
  const { client, queryClient } = mount();
  await screen.findByText("Ada");
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  await screen.findByText("Old label");
  client.getAudit.mockRejectedValueOnce(
    new Error("Detail temporarily unavailable"),
  );
  await act(() =>
    queryClient.invalidateQueries({
      queryKey: ["access-control", "audit-detail"],
    }),
  );
  const retry = await screen.findByRole("button", { name: "Retry details" });
  expect(screen.getByText("Old label")).toBeVisible();

  let finishRetry!: () => void;
  client.getAudit.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        finishRetry = () =>
          reject(
            Object.assign(new Error("Audit entry not found."), { status: 404 }),
          );
      }),
  );
  fireEvent.click(retry);
  await waitFor(() => expect(retry).toBeDisabled());
  await act(async () => finishRetry());

  expect(
    await screen.findByText("This change is no longer available."),
  ).toBeVisible();
  expect(screen.queryByText("Old label")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry details" })).toBeNull();
  expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
  expect(screen.getByText("Ada")).toBeVisible();
});
it("rejects reversed date filters before requesting history", async () => {
  const { client } = mount();
  await screen.findByText("Ada");
  openFilters();
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-09-20T12:00" },
  });
  fireEvent.change(screen.getByLabelText("To"), {
    target: { value: "2026-09-19T12:00" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Start must be before end",
  );
  expect(client.listAudit).toHaveBeenCalledTimes(1);
});

it("keeps cached summaries hidden while retrying after detail access was revoked", async () => {
  const client = makeClient();
  client.getAudit.mockRejectedValue(
    Object.assign(new Error("Permissions revoked"), { status: 403 }),
  );
  mount(client);
  await screen.findByText("Ada");
  fireEvent.click(
    screen.getByRole("button", { name: "View changes to reviewer" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Permissions revoked",
  );
  expect(screen.queryByText("Ada")).not.toBeInTheDocument();
  let finishRetry!: () => void;
  client.listAudit.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRetry = () => resolve({ data: [], nextCursor: null });
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry history" }));
  await waitFor(() => expect(client.listAudit).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("Ada")).not.toBeInTheDocument();
  await act(async () => finishRetry());
  expect(
    await screen.findByText("No permission changes match these filters."),
  ).toBeInTheDocument();
});

it("shows API key changes in a dialog and ignores a late response from the prior row", async () => {
  const client = makeClient();
  const created = {
    ...entry,
    id: "create",
    action: "personal_api_key.create",
    targetId: "key-1",
  };
  const revoked = {
    ...entry,
    id: "revoke",
    action: "personal_api_key.revoke",
    targetId: "key-2",
  };
  client.listAudit.mockResolvedValue({
    data: [created, revoked],
    nextCursor: null,
  });
  mount(client);
  const calls = await screen.findAllByRole("button", {
    name: /View changes to/,
  });
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  client.getAudit.mockReturnValueOnce(pending).mockResolvedValueOnce({
    ...created,
    before: null,
    after: {
      principalId: entry.actor.id,
      name: "Read reports",
      scopes: ["read"],
    },
  });
  fireEvent.click(calls[1]);
  expect(
    await screen.findByRole("dialog", { name: "Change details" }),
  ).toHaveTextContent("API key revoked");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(calls[0]);
  await screen.findByText("Read reports");
  await act(async () => finish({ ...revoked, after: { name: "Stale" } }));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Key name");
  expect(dialog).not.toHaveTextContent(/Stale|Role name|principalId/);
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(calls[0]).toHaveFocus());
});

it("appends visible pages once, skips duplicate events and stops on repeated cursors", async () => {
  let intersect!: () => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    const client = makeClient();
    client.listAudit
      .mockResolvedValueOnce({ data: [entry], nextCursor: "more" })
      .mockResolvedValueOnce({
        data: [
          entry,
          { ...entry, id: "older", actor: { id: "a2", displayName: "Lin" } },
        ],
        nextCursor: "more",
      });
    mount(client);
    await screen.findByText("Ada");
    await waitFor(() => expect(intersect).toBeDefined());
    act(() => {
      intersect();
      intersect();
    });
    expect(await screen.findByText("Lin")).toBeVisible();
    expect(screen.getAllByText("Ada")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(client.listAudit).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("discards unsubmitted drawer fields and can clear an applied filter", async () => {
  const { client } = mount();
  await screen.findByText("Ada");
  openFilters();
  fireEvent.change(screen.getByLabelText("Actor ID"), {
    target: { value: "draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  openFilters();
  expect(screen.getByLabelText("Actor ID")).toHaveValue("");
  expect(client.listAudit).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Actor ID"), {
    target: { value: "actor" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  await waitFor(() =>
    expect(client.listAudit).toHaveBeenLastCalledWith("tenant:101", {
      limit: 25,
    }),
  );
});
