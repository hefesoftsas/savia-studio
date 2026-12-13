import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { usePermissions } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { createAdminQueryClient } from "@/queries/query-policy";
import { useRealtimeTopics } from "@/realtime/use-realtime";

import {
  useWorkspaceOptionAvailability,
  WorkspaceOptionAvailabilityProvider,
} from "./workspace-option-availability";

vi.mock("ra-core", () => ({ usePermissions: vi.fn() }));
vi.mock("@/features/tenants/use-current-tenant", () => ({
  useCurrentTenant: vi.fn(),
}));

vi.mock("@/realtime/use-realtime", () => ({
  useRealtimeTopics: vi.fn(() => ({ status: "live", lastEvent: null })),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();

  vi.clearAllMocks();
});

const available = {
  data: { bookingTenantIds: [42], pages: true, "companion-recordings": true },
};
const disabled = { data: { ...available.data, bookingTenantIds: [] } };

function mount(
  get: ReturnType<typeof vi.fn>,
  { dedicated = true, platform = false, membershipIds = [42] } = {},
  takeInitial?: () => typeof available.data | undefined,
) {
  vi.mocked(useCurrentTenant).mockReturnValue({
    id: dedicated ? 42 : null,
    isDedicated: dedicated,
    isPlatformAdmin: platform,
    isLoading: false,
  } as ReturnType<typeof useCurrentTenant>);
  vi.mocked(usePermissions).mockReturnValue({
    permissions: {
      memberships: platform
        ? []
        : membershipIds.map((tenantId) => ({ tenantId, role: "viewer" })),
    },
  } as ReturnType<typeof usePermissions>);
  const queryClient = createAdminQueryClient();
  function Availability() {
    return (
      <output>
        {JSON.stringify(
          useWorkspaceOptionAvailability()?.data?.bookingTenantIds ?? null,
        )}
      </output>
    );
  }
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceOptionAvailabilityProvider
        takeInitial={takeInitial}
        apiClient={{ get } as unknown as ApiClient}
      >
        <Availability />
      </WorkspaceOptionAvailabilityProvider>
    </QueryClientProvider>,
  );
}

function listenerFor(topic: "account" | "settings", tenantId?: number) {
  return [...vi.mocked(useRealtimeTopics).mock.calls]
    .reverse()
    .find(
      ([listener]) =>
        listener.topics.includes(topic) &&
        (tenantId === undefined || listener.tenantId === tenantId),
    )?.[0];
}

it.each([
  {
    scope: "dedicated workspace",
    dedicated: true,
    platform: false,
    room: 42,
    path: "/v1/workspace-options?tenantId=42",
  },
  {
    scope: "same-origin member",
    dedicated: false,
    platform: false,
    room: 42,
    path: "/v1/workspace-options",
  },
  {
    scope: "platform selector",
    dedicated: false,
    platform: true,
    room: 0,
    path: "/v1/workspace-options",
  },
])(
  "refreshes the $scope after a workspace option change",
  async ({ dedicated, platform, room, path }) => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(available)
      .mockResolvedValue(disabled);
    mount(get, { dedicated, platform });
    expect(await screen.findByText("[42]")).toBeVisible();

    const listener = listenerFor("settings");
    expect(listener).toMatchObject({
      tenantId: room,
      topics: ["settings"],
    });
    vi.useFakeTimers();
    act(() =>
      listener?.onEvent?.({
        topic: "settings",
        type: "updated",
        collection: "branding",
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    vi.useRealTimers();
    expect(get).toHaveBeenCalledTimes(1);
    act(() =>
      listener?.onEvent?.({
        topic: "settings",
        type: "updated",
        collection: "workspace-options",
      }),
    );
    expect(await screen.findByText("[]")).toBeVisible();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith(path, {
      signal: expect.any(AbortSignal),
    });
  },
);

it("rechecks aggregated same-origin availability when another authorized workspace changes", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({
      data: { ...available.data, bookingTenantIds: [42, 43] },
    })
    .mockResolvedValue(available);
  mount(get, { dedicated: false, membershipIds: [42, 43] });
  expect(await screen.findByText("[42,43]")).toBeVisible();

  expect(listenerFor("settings", 42)).toBeDefined();
  const secondWorkspace = listenerFor("settings", 43);
  expect(secondWorkspace).toBeDefined();
  await act(async () => {
    secondWorkspace?.onEvent?.({
      topic: "settings",
      type: "updated",
      collection: "workspace-options",
    });
  });

  expect(await screen.findByText("[42]")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenLastCalledWith("/v1/workspace-options", {
    signal: expect.any(AbortSignal),
  });
});

it("rechecks the options when the signed-in account's roles change", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(available)
    .mockResolvedValue(disabled);
  mount(get);
  expect(await screen.findByText("[42]")).toBeVisible();

  const listener = listenerFor("account");
  expect(listener).toMatchObject({ enabled: true, topics: ["account"] });
  expect(listener?.tenantId).toBeUndefined();
  vi.useFakeTimers();
  act(() =>
    listener?.onEvent?.({
      topic: "account",
      type: "updated",
      collection: "preferences",
    }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  vi.useRealTimers();
  expect(get).toHaveBeenCalledTimes(1);
  act(() =>
    listener?.onEvent?.({
      topic: "account",
      type: "updated",
      collection: "security",
    }),
  );
  expect(await screen.findByText("[]")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);
});

it("rechecks roles changed before the account channel finishes connecting", async () => {
  let roleIsActive = true;
  const get = vi.fn(async () => (roleIsActive ? available : disabled));
  mount(get);
  expect(await screen.findByText("[42]")).toBeVisible();

  const channels = vi
    .mocked(useRealtimeTopics)
    .mock.calls.map(([topic]) => topic);
  const settings = channels.find(({ topics }) => topics.includes("settings"));
  const account = channels.find(({ topics }) => topics.includes("account"));
  expect(settings?.onConnected).toBeDefined();
  expect(account?.onConnected).toBeDefined();
  act(() => settings?.onConnected?.("initial"));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));

  roleIsActive = false;
  act(() => account?.onConnected?.("initial"));

  expect(await screen.findByText("[]")).toBeVisible();
  expect(get).toHaveBeenCalledTimes(3);
});

it.each(["settings", "account"] as const)(
  "replaces an initial read when a newer %s update arrives",
  async (topic) => {
    let finishOldRead!: (result: typeof available) => void;
    const get = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOldRead = resolve;
          }),
      )
      .mockResolvedValue(disabled);
    mount(get);
    await waitFor(() => expect(get).toHaveBeenCalledOnce());
    const signal = get.mock.calls[0][1].signal as AbortSignal;
    const listener = listenerFor(topic);
    expect(listener).toBeDefined();

    await act(async () => {
      listener?.onEvent?.({
        topic,
        type: "updated",
        collection: topic === "account" ? "security" : "workspace-options",
      });
    });
    await waitFor(() => expect(signal.aborted).toBe(true));
    expect(await screen.findByText("[]")).toBeVisible();
    await act(async () => finishOldRead(available));
    expect(screen.queryByText("[42]")).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
  },
);

it("shares one catch-up read across account and tenant acknowledgements", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(available)
    .mockResolvedValue(disabled);
  mount(get, { dedicated: false, membershipIds: [42, 43] });
  expect(await screen.findByText("[42]")).toBeVisible();
  vi.useFakeTimers();
  try {
    await act(async () => {
      listenerFor("account")?.onConnected?.("initial");
      await vi.advanceTimersByTimeAsync(30);
      listenerFor("settings", 42)?.onConnected?.("initial");
      await vi.advanceTimersByTimeAsync(40);
      listenerFor("settings", 43)?.onConnected?.("recovered");
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.getByText("[]")).toBeVisible();
    await act(async () => {
      listenerFor("settings", 42)?.onConnected?.("subscription-change");
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(get).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("follows a pending settings refresh with a newer account check", async () => {
  let finish!: (value: typeof available) => void;
  const get = vi
    .fn()
    .mockResolvedValueOnce(available)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue(disabled);
  mount(get);
  expect(await screen.findByText("[42]")).toBeVisible();
  vi.useFakeTimers();
  await act(async () => {
    listenerFor("settings")?.onConnected?.("initial");
    await vi.advanceTimersByTimeAsync(250);
    listenerFor("account")?.onEvent?.({
      topic: "account",
      type: "updated",
      collection: "security",
    });
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(get).toHaveBeenCalledTimes(2);
  await act(async () => {
    finish(available);
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(get).toHaveBeenCalledTimes(3);
  expect(screen.getByText("[]")).toBeVisible();
});

it("uses a current-host handoff for the opening query only", async () => {
  const get = vi.fn().mockResolvedValue(disabled);
  const initial = vi.fn().mockReturnValueOnce(available.data);
  mount(get, { dedicated: false }, initial);
  await screen.findByText("[42]");
  expect(get).not.toHaveBeenCalled();
  act(() =>
    listenerFor("settings", 42)?.onEvent?.({
      topic: "settings",
      type: "updated",
      collection: "workspace-options",
    }),
  );
  await screen.findByText("[]");
  expect(get).toHaveBeenCalledOnce();
});

it("never consumes current-host options on an explicit tenant query", async () => {
  const get = vi.fn().mockResolvedValue(available);
  const initial = vi.fn().mockReturnValue(disabled.data);
  mount(get, { dedicated: true }, initial);
  await screen.findByText("[42]");
  expect(initial).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledOnce();
});
