import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DayMeetingTasks } from "./day-meeting-tasks";
import { setStudioRuntime } from "./runtime";
import { CompanionSessionsClient } from "@/features/companion/sessions-client";

const mocks = vi.hoisted(() => ({
  enabled: true,
  paused: false,
  services: true,
  tenant: 4 as number | null,
  dedicated: true,
  active: 4 as number | undefined,
  selectedEnabled: true,
  get: vi.fn(),
}));
vi.mock("@/features/assistant/assistant-context", () => ({
  useOptionalAppServices: () =>
    mocks.services ? { apiClient: { get: mocks.get } } : null,
}));
vi.mock("@/features/workspace-options/workspace-option-availability", () => ({
  useWorkspaceOptionAvailability: () => ({
    data: { "companion-recordings": mocks.enabled },
  }),
}));
vi.mock("@/features/tenants/use-current-tenant", () => ({
  useCurrentTenant: () => ({
    id: mocks.tenant,
    isDedicated: mocks.dedicated,
    isLoading: false,
    scopeStatus: mocks.dedicated
      ? mocks.tenant === null
        ? "error"
        : "resolved"
      : "platform",
  }),
}));
vi.mock("@/auth/session-scope", () => ({ useSessionGeneration: () => 1 }));
vi.mock("@/auth/logout-progress", () => ({
  useSessionReadsPaused: () => mocks.paused,
}));

const first = {
  id: "one",
  title: "Send report",
  dueDate: "2020-01-01",
  completed: false,
  origin: "marker:m1",
  sessionId: "session/1",
  sessionName: "Planning",
};
const second = {
  id: "two",
  title: "Review budget",
  dueDate: null,
  completed: true,
  origin: "action:r:0",
  sessionId: "session2",
  sessionName: "Budget",
};

beforeEach(() => {
  Object.assign(mocks, {
    enabled: true,
    paused: false,
    services: true,
    tenant: 4,
    dedicated: true,
    active: 4,
    selectedEnabled: true,
  });
  mocks.get.mockReset().mockImplementation(async (path: string) =>
    path.startsWith("/v1/assistant/active-tenant")
      ? {
          activeTenantId: mocks.active,
          tenants: mocks.active
            ? [{ id: mocks.active, name: "Workspace" }]
            : [],
        }
      : { data: { "companion-recordings": mocks.selectedEnabled } },
  );
  setStudioRuntime({ embedded: true, tenantId: 4 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setStudioRuntime({ embedded: false });
});

function mount(status: string) {
  const query = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <QueryClientProvider client={query}>
        <DayMeetingTasks status={status} />
      </QueryClientProvider>
    </StoreContextProvider>,
  );
}

it("does not read when unavailable, paused, or no active workspace is resolved", () => {
  const list = vi.spyOn(CompanionSessionsClient.prototype, "listTasks");
  mocks.enabled = false;
  const one = mount("pending");
  one.unmount();
  mocks.enabled = true;
  mocks.paused = true;
  const two = mount("pending");
  two.unmount();
  mocks.paused = false;
  mocks.tenant = null;
  mount("pending");
  expect(list).not.toHaveBeenCalled();
});

it("never reads private tasks for a different dedicated workspace or a platform workspace", () => {
  const list = vi.spyOn(CompanionSessionsClient.prototype, "listTasks");
  mocks.tenant = 7;
  const dedicated = mount("pending");
  dedicated.unmount();
  mocks.dedicated = false;
  mocks.tenant = null;
  setStudioRuntime({ embedded: true, tenantId: 0 });
  mount("pending");
  expect(list).not.toHaveBeenCalled();
  expect(mocks.get).not.toHaveBeenCalled();
});

it("requires the shared host active workspace and its own enabled option", async () => {
  mocks.dedicated = false;
  mocks.tenant = null;
  mocks.active = 7;
  const list = vi
    .spyOn(CompanionSessionsClient.prototype, "listTasks")
    .mockResolvedValue({
      tasks: [],
      cursor: null,
    });
  const mismatch = mount("pending");
  await waitFor(() => expect(mocks.get).toHaveBeenCalled());
  expect(list).not.toHaveBeenCalled();
  mismatch.unmount();
  mocks.active = 4;
  mocks.selectedEnabled = false;
  const disabled = mount("pending");
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith(
      "/v1/workspace-options?tenantId=4",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ),
  );
  expect(list).not.toHaveBeenCalled();
  disabled.unmount();
  mocks.selectedEnabled = true;
  mount("pending");
  await waitFor(() => expect(list).toHaveBeenCalledOnce());
  expect(
    mocks.get.mock.calls.filter(
      ([path]) => path === "/v1/assistant/active-tenant",
    ).length,
  ).toBeGreaterThanOrEqual(4);
});

it("discards a private response when the shared active workspace changes during the read", async () => {
  mocks.dedicated = false;
  mocks.tenant = null;
  vi.spyOn(CompanionSessionsClient.prototype, "listTasks").mockImplementation(
    async () => {
      mocks.active = 7;
      return { tasks: [first], cursor: null };
    },
  );
  mount("pending");
  await waitFor(() => expect(mocks.active).toBe(7));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Meeting tasks" })).toBeNull(),
  );
  expect(screen.queryByText("Send report")).toBeNull();
});

it("removes private tasks when the active workspace changes", async () => {
  mocks.dedicated = false;
  mocks.tenant = null;
  vi.spyOn(CompanionSessionsClient.prototype, "listTasks").mockResolvedValue({
    tasks: [first],
    cursor: null,
  });
  mount("pending");
  await screen.findByText("Send report");
  mocks.active = 7;
  fireEvent(window, new Event("savia:active-tenant-changed"));
  await waitFor(() => expect(screen.queryByText("Send report")).toBeNull());
});

it("paginates filtered private tasks and completes and reopens them", async () => {
  let complete = false;
  const list = vi
    .spyOn(CompanionSessionsClient.prototype, "listTasks")
    .mockImplementation(async (cursor) => ({
      tasks: cursor ? [second] : [{ ...first, completed: complete }],
      cursor: cursor ? null : "next",
    }));
  const change = vi
    .spyOn(CompanionSessionsClient.prototype, "completeTask")
    .mockImplementation(async (_session, id, next) => {
      complete = next;
      return { id, completed: next };
    });
  const user = userEvent.setup();
  const view = mount("pending");
  const check = await screen.findByRole("checkbox", {
    name: /Mark as complete · Send report/,
  });
  expect(
    screen.getByRole("link", { name: /Open meeting · Planning/ }),
  ).toHaveAttribute(
    "href",
    "#/companion-recordings?tab=sessions&session=session%2F1",
  );
  await user.click(
    screen.getByRole("button", { name: "Load more meeting tasks" }),
  );
  await waitFor(() =>
    expect(list).toHaveBeenCalledWith("next", expect.any(AbortSignal)),
  );
  expect(screen.queryByText("Review budget")).toBeNull();
  await user.click(check);
  await waitFor(() => expect(screen.queryByText("Send report")).toBeNull());
  expect(change.mock.calls[0].slice(0, 3)).toEqual(["session/1", "one", true]);
  view.unmount();
  mount("done");
  const reopen = await screen.findByRole("checkbox", {
    name: /Reopen task · Send report/,
  });
  await user.click(reopen);
  await waitFor(() =>
    expect(change.mock.calls[1].slice(0, 3)).toEqual([
      "session/1",
      "one",
      false,
    ]),
  );
});

it("hides the section when the private API denies access", async () => {
  const { ApiClientError } = await import("@/api/api-client");
  vi.spyOn(CompanionSessionsClient.prototype, "listTasks").mockRejectedValue(
    new ApiClientError(403, "FORBIDDEN", "Denied"),
  );
  mount("pending");
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Meeting tasks" })).toBeNull(),
  );
});
