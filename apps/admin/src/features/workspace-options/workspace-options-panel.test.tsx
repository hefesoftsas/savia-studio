import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import { rotateSessionScope } from "@/auth/session-scope";
import { createAdminQueryClient } from "@/queries/query-policy";
import { useAccessRealtime } from "@/realtime/use-access-realtime";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { workspaceOptionAvailabilityKey } from "./workspace-option-availability";
import { WorkspaceOptionsPanel } from "./workspace-options-panel";

vi.mock("@/realtime/use-realtime-refresh", () => ({
  useRealtimeRefresh: vi.fn(),
}));
vi.mock("@/realtime/use-realtime", () => ({
  useRealtimeTopics: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const path = "/v1/tenants/101/workspace-options";
const defaultRule = { enabled: true, roleIds: null };
const requestedRule = { ...defaultRule, enabled: false };

function workspaceSettings(
  pages: { enabled: boolean; roleIds: string[] | null } = defaultRule,
  bookings: { enabled: boolean; roleIds: string[] | null } = defaultRule,
) {
  return {
    data: {
      roles: [{ id: "reviewers", label: "Reviewers", systemRole: null }],
      rules: {
        bookings,
        pages,
        "companion-recordings": defaultRule,
      },
    },
  };
}

it("lets the first save finish verifying before saving a second option", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(workspaceSettings())
    .mockResolvedValueOnce(workspaceSettings(requestedRule))
    .mockResolvedValueOnce(workspaceSettings(requestedRule, requestedRule));
  let finishFirstSave!: () => void;
  const put = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirstSave = () => resolve({ data: requestedRule });
        }),
    )
    .mockResolvedValue({ data: requestedRule });
  renderPanel(get, put);

  const pages = within(await screen.findByRole("group", { name: /pages/i }));
  const bookings = within(screen.getByRole("group", { name: /bookings/i }));
  const user = userEvent.setup();
  for (const option of [pages, bookings]) {
    await user.click(
      option.getByRole("checkbox", { name: "Enabled for this workspace" }),
    );
  }
  const saveBookings = bookings.getByRole("button", { name: "Save" });
  await user.click(pages.getByRole("button", { name: "Save" }));
  expect(put).toHaveBeenCalledOnce();
  expect(saveBookings).toBeDisabled();

  await act(async () => finishFirstSave());
  expect(await pages.findByRole("status")).toHaveTextContent("Option saved.");
  await user.click(saveBookings);

  expect(await bookings.findByRole("status")).toHaveTextContent(
    "Option saved.",
  );
  expect(put.mock.calls.map(([target]) => target)).toEqual([
    `${path}/pages`,
    `${path}/bookings`,
  ]);
});

it("keeps the save confirmation read active when role changes arrive", async () => {
  const abortVerification = vi.fn();
  let finishVerification!: () => void;
  const saved = workspaceSettings(requestedRule);
  const get = vi
    .fn()
    .mockResolvedValueOnce(workspaceSettings())
    .mockImplementationOnce(
      (_path: string, { signal }: { signal: AbortSignal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", abortVerification);
          finishVerification = () => resolve(saved);
        }),
    )
    .mockResolvedValue(saved);
  const put = vi.fn().mockResolvedValue({ data: requestedRule });
  renderPanel(get, put);

  const pages = within(await screen.findByRole("group", { name: /pages/i }));
  const user = userEvent.setup();
  await user.click(
    pages.getByRole("checkbox", { name: "Enabled for this workspace" }),
  );
  await user.click(pages.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));

  const roleListener = vi.mocked(useRealtimeTopics).mock.lastCall?.[0];
  const event = { topic: "access-control", type: "updated" } as const;
  await act(async () => roleListener?.onEvent?.(event));
  expect(abortVerification).not.toHaveBeenCalled();
  const listener = vi.mocked(useRealtimeRefresh).mock.lastCall?.[0];
  expect(listener?.accepts?.(event)).toBe(true);
  expect(listener?.blocked).toBe(true);

  await act(async () => finishVerification());
  expect(await pages.findByRole("status")).toHaveTextContent("Option saved.");
});

it.each([false, true])(
  "refreshes the saved option while editing (draft: %s)",
  async (editing) => {
    const saved = { enabled: true, roleIds: ["reviewers"] };
    const get = vi
      .fn()
      .mockResolvedValueOnce(workspaceSettings())
      .mockResolvedValue(workspaceSettings(saved));
    const put = vi.fn();
    renderPanel(get, put);
    const option = within(await screen.findByRole("group", { name: /pages/i }));
    const enabled = option.getByRole("checkbox", {
      name: "Enabled for this workspace",
    });
    const allRoles = option.getByRole("checkbox", { name: "All roles" });
    const save = option.getByRole("button", { name: "Save" });
    const user = userEvent.setup();
    if (editing) await user.click(enabled);

    const listener = vi.mocked(useRealtimeRefresh).mock.lastCall?.[0];
    expect(listener).toMatchObject({
      tenantId: 101,
      topics: ["settings", "access-control"],
      enabled: true,
    });
    expect(
      listener?.accepts?.({
        topic: "settings",
        collection: "workspace-options",
        type: "updated",
      }),
    ).toBe(true);
    expect(
      listener?.accepts?.({
        topic: "settings",
        collection: "branding",
        type: "updated",
      }),
    ).toBe(false);
    await act(async () => {
      await listener?.refresh();
    });

    if (editing) {
      expect(await option.findByRole("alert")).toHaveTextContent(
        /saved option changed/i,
      );
      expect(enabled).not.toBeChecked();
      expect(allRoles).toBeChecked();
      expect(save).toBeDisabled();
      await user.click(save);
      await user.click(
        option.getByRole("button", { name: "Reload and discard draft" }),
      );
    }
    expect(
      await option.findByRole("checkbox", { name: "Reviewers" }),
    ).toBeChecked();
    expect(enabled).toBeChecked();
    expect(allRoles).not.toBeChecked();
    expect(save).toBeDisabled();
    expect(put).not.toHaveBeenCalled();
  },
);

it("keeps the draft and reloads options after a conflict from the API", async () => {
  const saved = { enabled: true, roleIds: ["reviewers"] };
  const get = vi
    .fn()
    .mockResolvedValueOnce(workspaceSettings())
    .mockResolvedValue(workspaceSettings(saved));
  const put = vi
    .fn()
    .mockRejectedValue(
      new ApiClientError(
        409,
        "WORKSPACE_OPTION_CONFLICT",
        "Reload the workspace option",
      ),
    );
  const { queryClient } = renderPanel(get, put);
  const availabilityKey = [...workspaceOptionAvailabilityKey, 101];
  queryClient.setQueryData(availabilityKey, { pages: true });
  const option = within(await screen.findByRole("group", { name: /pages/i }));
  const enabled = option.getByRole("checkbox", {
    name: "Enabled for this workspace",
  });
  const save = option.getByRole("button", { name: "Save" });
  const user = userEvent.setup();
  await user.click(enabled);
  await user.click(save);

  expect(await option.findByRole("alert")).toHaveTextContent(
    /saved option changed/i,
  );
  expect(enabled).not.toBeChecked();
  expect(save).toBeDisabled();
  expect(option.queryByRole("status")).toBeNull();
  expect(put).toHaveBeenCalledExactlyOnceWith(
    `${path}/pages`,
    { ...requestedRule, expectedRule: defaultRule },
    undefined,
    { expectedSuccessStatus: 200 },
  );
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(queryClient.getQueryState(availabilityKey)?.isInvalidated).toBe(true);
});

function renderPanel(
  get: ReturnType<typeof vi.fn>,
  put: ReturnType<typeof vi.fn>,
) {
  const queryClient = createAdminQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  function PanelWithRoleRefresh({ scope }: { scope: `tenant:${number}` }) {
    useAccessRealtime(scope);
    return (
      <WorkspaceOptionsPanel
        apiClient={{ get, put } as unknown as ApiClient}
        scope={scope}
      />
    );
  }
  const panel = (scope: `tenant:${number}`) => (
    <QueryClientProvider client={queryClient}>
      <PanelWithRoleRefresh scope={scope} />
    </QueryClientProvider>
  );
  const view = render(panel("tenant:101"));
  return {
    queryClient,
    renderScope: (scope: `tenant:${number}`) => view.rerender(panel(scope)),
  };
}

it.each(["missing receipt", "timeout", "unconfirmed saved state"])(
  "checks the saved rule after %s without submitting it twice",
  async (outcome) => {
    const observed =
      outcome === "unconfirmed saved state" ? defaultRule : requestedRule;
    const get = vi
      .fn()
      .mockResolvedValueOnce(workspaceSettings())
      .mockResolvedValue(workspaceSettings(observed));
    const put = vi.fn();
    if (outcome === "timeout")
      put.mockRejectedValue(
        new ApiClientError(0, "REQUEST_TIMEOUT", "Request timed out"),
      );
    else
      put.mockResolvedValue(
        outcome === "missing receipt" ? {} : { data: requestedRule },
      );
    renderPanel(get, put);

    const option = within(await screen.findByRole("group", { name: /pages/i }));
    const enabled = option.getByRole("checkbox", {
      name: "Enabled for this workspace",
    });
    const save = option.getByRole("button", { name: "Save" });
    const user = userEvent.setup();
    await user.click(enabled);
    await user.click(save);

    if (outcome === "unconfirmed saved state") {
      expect(await option.findByRole("alert")).toHaveTextContent(
        /could not confirm/i,
      );
      expect(save).toBeEnabled();
      expect(option.queryByRole("status")).toBeNull();
    } else {
      expect(await option.findByRole("status")).toHaveTextContent(
        "Option saved.",
      );
      expect(save).toBeDisabled();
    }
    expect(enabled).not.toBeChecked();
    expect(put).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith(path, {
      signal: expect.any(AbortSignal),
    });
  },
);

it.each([422, 429])(
  "keeps a rejected option draft after HTTP %s without checking for a successful save",
  async (status) => {
    const get = vi.fn().mockResolvedValue(workspaceSettings());
    const put = vi
      .fn()
      .mockRejectedValue(
        new ApiClientError(
          status,
          status === 422 ? "INVALID_WORKSPACE_OPTION_ROLE" : "RATE_LIMITED",
          "Rejected before saving",
        ),
      );
    renderPanel(get, put);

    const option = within(await screen.findByRole("group", { name: /pages/i }));
    const save = option.getByRole("button", { name: "Save" });
    const user = userEvent.setup();
    await user.click(
      option.getByRole("checkbox", { name: "Enabled for this workspace" }),
    );
    await user.click(save);

    await waitFor(() =>
      expect(option.getByRole("alert")).toHaveTextContent(
        "Could not save this option.",
      ),
    );
    expect(save).toBeEnabled();
    expect(put).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledOnce();
  },
);

it.each(["workspace switch", "session change"])(
  "keeps the new editor independent after a %s during save",
  async (change) => {
    const get = vi.fn().mockResolvedValue(workspaceSettings());
    let finishSave!: (result: unknown) => void;
    const put = vi.fn(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    const view = renderPanel(get, put);
    const user = userEvent.setup();
    const original = within(
      await screen.findByRole("group", { name: /pages/i }),
    );
    await user.click(
      original.getByRole("checkbox", { name: "Enabled for this workspace" }),
    );
    await user.click(original.getByRole("button", { name: "Save" }));
    expect(put).toHaveBeenCalledOnce();

    if (change === "workspace switch") view.renderScope("tenant:202");
    else act(() => rotateSessionScope("principal-change"));

    const current = within(
      await screen.findByRole("group", { name: /pages/i }),
    );
    const enabled = current.getByRole("checkbox", {
      name: "Enabled for this workspace",
    });
    expect(enabled).toBeChecked();
    await act(async () => finishSave({ data: requestedRule }));
    expect(enabled).toBeChecked();
    expect(current.queryByRole("status")).toBeNull();
    expect(get.mock.calls.map(([target]) => target)).toEqual([
      path,
      change === "workspace switch"
        ? "/v1/tenants/202/workspace-options"
        : path,
    ]);
  },
);

it("keeps the draft paused when the verification read is temporarily unavailable", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(workspaceSettings())
    .mockRejectedValueOnce(
      new ApiClientError(503, "UNAVAILABLE", "Private diagnostic"),
    )
    .mockResolvedValue(workspaceSettings());
  const put = vi.fn().mockResolvedValue({ data: requestedRule });
  renderPanel(get, put);
  const option = within(await screen.findByRole("group", { name: /pages/i }));
  const checkbox = option.getByRole("checkbox", {
    name: "Enabled for this workspace",
  });
  const save = option.getByRole("button", { name: "Save" });
  const user = userEvent.setup();
  await user.click(checkbox);
  await user.click(save);

  expect(await option.findByRole("alert")).toHaveTextContent(
    /could not confirm/i,
  );
  expect(checkbox).toBeDisabled();
  expect(checkbox).not.toBeChecked();
  expect(screen.queryByText(/Private diagnostic/)).toBeNull();

  await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(save).toBeEnabled());
  expect(checkbox).not.toBeChecked();
  expect(put).toHaveBeenCalledOnce();
});
