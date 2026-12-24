import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { AssignmentEditor } from "./assignment-editor";
import { ApiClientError } from "@/api/api-client";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import type {
  AccessControlClient,
  AccessRole,
} from "@/api/access-control-client";

vi.mock("@/realtime/use-realtime-refresh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/realtime/use-realtime-refresh")>()),
  useRealtimeRefresh: vi.fn(({ refresh }) => ({
    changed: false,
    status: "live",
    reload: async () => {
      await refresh();
      return true;
    },
  })),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function refreshMemberships() {
  await act(async () => {
    const { refresh } = vi.mocked(useRealtimeRefresh).mock.lastCall![0];
    await refresh();
  });
}

it("distinguishes an empty roster from a search with no matches", async () => {
  const client = {
    getMembers: vi.fn().mockResolvedValue([]),
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={[]}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByText("No members are available in this workspace yet."),
  ).toBeVisible();
  expect(screen.queryByLabelText("User")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search members" }), {
    target: { value: "Alex" },
  });
  expect(
    await screen.findByText("No members match your search."),
  ).toBeVisible();
  expect(screen.queryByLabelText("User")).toBeNull();
});

it.each(["member list", "assignments"] as const)(
  "clears the member editor after access is denied by the %s read",
  async (deniedRead) => {
    const roster = [
      { id: "first", displayName: "Ada", email: "ada@example.test" },
      { id: "second", displayName: "Sam", email: "sam@example.test" },
    ];
    const assignments = { revision: 2, roleIds: ["reader"] };
    const getMembers = vi.fn().mockResolvedValue(roster);
    const getAssignments = vi.fn().mockResolvedValue(assignments);
    const client = {
      getMembers,
      getAssignments,
      getEffective: async () => ({ grants: [] }),
    } as unknown as AccessControlClient;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AssignmentEditor
          scope="tenant:101"
          client={client}
          roles={
            [
              {
                id: "reader",
                label: "Reader",
                enabled: true,
                protected: false,
              },
            ] as AccessRole[]
          }
          onSaved={() => {}}
        />
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Ada — ada@example.test" });
    const selector = screen.getByLabelText("User");
    fireEvent.change(selector, { target: { value: "first" } });
    const reader = () => screen.getByRole("checkbox", { name: "Reader" });
    await vi.waitFor(() => expect(reader()).toBeChecked());

    const denied = new ApiClientError(403, "ACCESS_DENIED", "Access denied");
    let finishEarlierRead!: () => void;
    if (deniedRead === "member list") {
      getMembers.mockRejectedValueOnce(denied);
      getAssignments.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishEarlierRead = () => resolve(assignments);
          }),
      );
    } else {
      getAssignments.mockRejectedValueOnce(denied);
      getMembers.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishEarlierRead = () => resolve(roster);
          }),
      );
    }
    await refreshMemberships();
    expect(getMembers).toHaveBeenCalledTimes(2);
    expect(getAssignments).toHaveBeenCalledTimes(2);

    await screen.findByText(/Could not load workspace members/);
    await act(async () => finishEarlierRead());
    expect(selector).toHaveValue("");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(
      screen.queryByRole("heading", { name: "Effective permissions" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save assignments" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("option", { name: "Sam — sam@example.test" });
    expect(selector).toHaveValue("");
    expect(getAssignments).toHaveBeenCalledTimes(2);
  },
);

it("keeps the selected member until refreshed assignments confirm removal", async () => {
  const first = { id: "first", displayName: "Ada", email: "ada@example.test" };
  const second = {
    id: "second",
    displayName: "Sam",
    email: "sam@example.test",
  };
  const getMembers = vi
    .fn()
    .mockResolvedValueOnce([first, second])
    .mockResolvedValue([second]);
  const getAssignments = vi
    .fn()
    .mockResolvedValue({ revision: 2, roleIds: ["reader"] });
  const client = {
    getMembers,
    getAssignments,
    getEffective: async () => ({ grants: [] }),
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={
          [
            { id: "reader", label: "Reader", enabled: true, protected: false },
          ] as AccessRole[]
        }
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  const selector = screen.getByLabelText("User");
  fireEvent.change(selector, { target: { value: "first" } });
  const reader = () => screen.getByRole("checkbox", { name: "Reader" });
  await vi.waitFor(() => expect(reader()).toBeChecked());

  // Absence from a capped roster does not confirm loss of membership.
  await refreshMemberships();
  expect(selector).toHaveValue("first");
  expect(reader()).toBeChecked();

  getAssignments.mockRejectedValueOnce(
    new ApiClientError(404, "PRINCIPAL_NOT_FOUND", "User not found."),
  );
  await refreshMemberships();

  await screen.findByText(
    "This user is no longer available in this workspace.",
  );
  expect(selector).toHaveValue("");
  expect(
    screen.queryByRole("option", { name: "Ada — ada@example.test" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Save assignments" })).toBeNull();
  fireEvent.change(selector, { target: { value: "second" } });
  const nextReader = () => screen.getByRole("checkbox", { name: "Reader" });
  await vi.waitFor(() => expect(nextReader()).toBeChecked());
  expect(getAssignments).toHaveBeenLastCalledWith("tenant:101", "second");
});

it("finds members outside the opening list through workspace search", async () => {
  const first = { id: "first", displayName: "Ada", email: "ada@example.test" };
  const other = { id: "other", displayName: "Jo", email: "jo@example.test" };
  const second = {
    id: "second",
    displayName: "Sam",
    email: "sam@example.test",
  };
  const getMembers = vi.fn(async (_scope: string, q?: string) =>
    q === second.email ? [second] : [first, other],
  );
  const getAssignments = vi
    .fn()
    .mockResolvedValue({ revision: 2, roleIds: ["reader"] });
  const client = {
    getMembers,
    getAssignments,
    getEffective: async () => ({ grants: [] }),
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={
          [
            { id: "reader", label: "Reader", enabled: true, protected: false },
          ] as AccessRole[]
        }
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  const selector = screen.getByLabelText("User");
  fireEvent.change(selector, { target: { value: "first" } });
  const reader = () => screen.getByRole("checkbox", { name: "Reader" });
  await vi.waitFor(() => expect(reader()).toBeChecked());

  fireEvent.change(screen.getByRole("searchbox", { name: "Search members" }), {
    target: { value: ` ${second.email} ` },
  });
  expect(
    screen.queryByRole("option", { name: "Jo — jo@example.test" }),
  ).toBeNull();
  expect(selector).toHaveValue("first");
  await screen.findByRole("option", { name: "Sam — sam@example.test" });
  expect(getMembers).toHaveBeenLastCalledWith("tenant:101", second.email);
  expect(selector).toHaveValue("first");
  expect(reader()).toBeChecked();
  expect(getAssignments).toHaveBeenCalledOnce();

  fireEvent.change(selector, { target: { value: "second" } });
  await vi.waitFor(() =>
    expect(getAssignments).toHaveBeenLastCalledWith("tenant:101", "second"),
  );
});

it("retries only the current member search and ignores a delayed older response", async () => {
  const member = { id: "ada", displayName: "Ada", email: "ada@example.test" };
  const olderMatch = {
    id: "sam",
    displayName: "Sam",
    email: "sam@example.test",
  };
  const latestMatch = { id: "jo", displayName: "Jo", email: "jo@example.test" };
  let finishOldSearch!: () => void;
  const getMembers = vi
    .fn()
    .mockResolvedValueOnce([member])
    .mockRejectedValueOnce(new Error("First search failed"))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOldSearch = () => resolve([olderMatch]);
        }),
    )
    .mockRejectedValueOnce(new Error("Latest search failed"))
    .mockResolvedValue([latestMatch]);
  const client = { getMembers } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={[]}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  const search = screen.getByRole("searchbox", { name: "Search members" });
  fireEvent.change(search, { target: { value: "missing" } });
  await screen.findByRole("button", { name: "Retry" });

  fireEvent.change(search, { target: { value: "sam" } });
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await vi.waitFor(() => expect(getMembers).toHaveBeenCalledTimes(3));

  fireEvent.change(search, { target: { value: "jo" } });
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByRole("option", { name: "Jo — jo@example.test" });
  await act(async () => finishOldSearch());

  expect(getMembers.mock.calls.map(([, q]) => q)).toEqual([
    "",
    "missing",
    "sam",
    "jo",
    "jo",
  ]);
  expect(
    screen.queryByRole("option", { name: "Sam — sam@example.test" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it.each(["members", "assignments"] as const)(
  "retries a failed %s read independently",
  async (failedRead) => {
    const getMembers = vi
      .fn()
      .mockResolvedValue([
        { id: "member", displayName: "Ada", email: "ada@example.test" },
      ]);
    const getAssignments = vi
      .fn()
      .mockResolvedValue({ revision: 2, roleIds: ["reader"] });
    const replaceAssignments = vi.fn();
    const error = new Error("Network interrupted");
    if (failedRead === "members") getMembers.mockRejectedValueOnce(error);
    else getAssignments.mockRejectedValueOnce(error);
    const client = {
      getMembers,
      getAssignments,
      getEffective: async () => ({ grants: [] }),
      replaceAssignments,
    } as unknown as AccessControlClient;
    const roles = [
      { id: "reader", label: "Reader", enabled: true, protected: false },
    ] as AccessRole[];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AssignmentEditor
          scope="tenant:101"
          client={client}
          roles={roles}
          onSaved={() => {}}
        />
      </QueryClientProvider>,
    );
    const selectMember = async () => {
      await screen.findByRole("option", { name: "Ada — ada@example.test" });
      fireEvent.change(screen.getByLabelText("User"), {
        target: { value: "member" },
      });
    };
    if (failedRead === "assignments") await selectMember();

    const retry = await screen.findByRole("button", { name: "Retry" });
    if (failedRead === "assignments") {
      const save = screen.getByRole("button", { name: "Save assignments" });
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(replaceAssignments).not.toHaveBeenCalled();
    }
    fireEvent.click(retry);

    if (failedRead === "members") await selectMember();
    const reader = () => screen.getByRole("checkbox", { name: "Reader" });
    await vi.waitFor(() => expect(reader()).toBeChecked());
    expect(reader()).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(getMembers).toHaveBeenCalledTimes(failedRead === "members" ? 2 : 1);
    expect(getAssignments).toHaveBeenCalledTimes(
      failedRead === "assignments" ? 2 : 1,
    );
  },
);

it("saves multiple custom roles without editing the protected role", async () => {
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 3 });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds: [] }),
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  const roles = [
    { id: "a", label: "Reader", enabled: true, protected: false },
    { id: "b", label: "Editor", enabled: true, protected: false },
    { id: "builtin", label: "Protected", enabled: true, protected: true },
  ] as AccessRole[];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "u" } });
  const reader = () => screen.getByLabelText("Reader");
  await vi.waitFor(() => expect(reader()).not.toBeDisabled());
  fireEvent.click(reader());
  fireEvent.click(screen.getByLabelText("Editor"));
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await screen.findByText("Roles saved.");
  expect(replaceAssignments).toHaveBeenCalledWith({
    scope: "tenant:101",
    principalId: "u",
    roleIds: ["a", "b"],
    expectedRevision: 2,
  });
  expect(screen.queryByLabelText("Protected")).toBeNull();
});

it.each(["success", "failure"] as const)(
  "keeps another member's assignments locked until their own read finishes after a %s",
  async (outcome) => {
    let finishFirstSave!: () => void;
    let finishSecondRead!: () => void;
    const replaceAssignments = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finishFirstSave = () => {
              if (outcome === "success") resolve({ revision: 3 });
              else reject(new Error("First member save failed"));
            };
          }),
      )
      .mockResolvedValue({ revision: 24 });
    const client = {
      getMembers: async () => [
        { id: "first", displayName: "Ada", email: "ada@example.test" },
        { id: "second", displayName: "Sam", email: "sam@example.test" },
      ],
      getAssignments: vi
        .fn()
        .mockResolvedValueOnce({ revision: 2, roleIds: ["reader"] })
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishSecondRead = () =>
                resolve({ revision: 23, roleIds: ["editor"] });
            }),
        ),
      getEffective: async () => ({ grants: [] }),
      replaceAssignments,
    } as unknown as AccessControlClient;
    const onSaved = vi.fn();
    const roles = [
      { id: "reader", label: "Reader", enabled: true, protected: false },
      { id: "editor", label: "Editor", enabled: true, protected: false },
    ] as AccessRole[];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AssignmentEditor
          scope="tenant:101"
          client={client}
          roles={roles}
          onSaved={onSaved}
        />
      </QueryClientProvider>,
    );
    await screen.findByRole("option", { name: "Sam — sam@example.test" });
    fireEvent.change(screen.getByLabelText("User"), {
      target: { value: "first" },
    });
    const reader = () => screen.getByLabelText("Reader");
    await vi.waitFor(() => expect(reader()).toBeChecked());
    fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
    expect(replaceAssignments).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("User"), {
      target: { value: "second" },
    });
    await vi.waitFor(() =>
      expect(client.getAssignments).toHaveBeenCalledWith(
        "tenant:101",
        "second",
      ),
    );

    await act(async () => finishFirstSave());

    expect(reader()).toBeDisabled();
    expect(screen.queryByText("Roles saved.")).toBeNull();
    expect(screen.queryByText("First member save failed")).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(outcome === "success" ? 1 : 0);

    await act(async () => finishSecondRead());
    expect(reader()).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Editor" })).toBeChecked();
    fireEvent.click(reader());
    fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
    await screen.findByText("Roles saved.");
    expect(replaceAssignments).toHaveBeenLastCalledWith({
      scope: "tenant:101",
      principalId: "second",
      roleIds: ["editor", "reader"],
      expectedRevision: 23,
    });
  },
);

it.each([
  { change: "deleted role", savedAfterChange: [], canKeepDraft: true },
  {
    change: "disabled role",
    savedAfterChange: ["removed"],
    canKeepDraft: true,
  },
  {
    change: "new assignment not in the displayed role catalog",
    savedAfterChange: ["external"],
    canKeepDraft: false,
  },
])("reviews an unavailable selection after a $change", async (scenario) => {
  const reader = {
    id: "reader",
    label: "Reader",
    enabled: true,
    protected: false,
  } as AccessRole;
  const removed = { ...reader, id: "removed", label: "Removed role" };
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 6 });
  const getAssignments = vi
    .fn()
    .mockResolvedValueOnce({ revision: 2, roleIds: [removed.id] })
    .mockResolvedValue({ revision: 5, roleIds: scenario.savedAfterChange });
  const client = {
    getMembers: async () => [
      { id: "member", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments,
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  const queryClient = new QueryClient();
  const editor = (roles: AccessRole[]) => (
    <QueryClientProvider client={queryClient}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(editor([reader, removed]));
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), {
    target: { value: "member" },
  });
  const readerChoice = () => screen.getByRole("checkbox", { name: "Reader" });
  await vi.waitFor(() => expect(readerChoice()).toBeEnabled());
  fireEvent.click(readerChoice());
  rerender(
    editor(
      scenario.change === "disabled role"
        ? [reader, { ...removed, enabled: false }]
        : [reader],
    ),
  );

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Some selected roles are no longer available.",
  );
  const save = screen.getByRole("button", { name: "Save assignments" });
  expect(save).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove unavailable roles" }),
  );
  await vi.waitFor(() => expect(getAssignments).toHaveBeenCalledTimes(2));
  expect(readerChoice()).toBeChecked();
  expect(replaceAssignments).not.toHaveBeenCalled();

  if (scenario.canKeepDraft) {
    await vi.waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByText("Roles saved.");
    expect(replaceAssignments).toHaveBeenCalledExactlyOnceWith({
      scope: "tenant:101",
      principalId: "member",
      roleIds: [reader.id],
      expectedRevision: 5,
    });
  } else {
    const reload = await screen.findByRole("button", {
      name: "Reload and discard draft",
    });
    expect(save).toBeDisabled();
    expect(readerChoice()).toBeChecked();
    rerender(
      editor([reader, { ...reader, id: "external", label: "External" }]),
    );
    fireEvent.click(reload);
    const external = () => screen.getByRole("checkbox", { name: "External" });
    await vi.waitFor(() => expect(external()).toBeChecked());
    expect(readerChoice()).not.toBeChecked();
    expect(replaceAssignments).not.toHaveBeenCalled();
  }
});

it("keeps the draft until an assignment conflict is explicitly reloaded", async () => {
  const replaceAssignments = vi
    .fn()
    .mockRejectedValue(
      new ApiClientError(409, "ACCESS_CHANGED", "Reload before saving."),
    );
  const client = {
    getMembers: async () => [
      { id: "member", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: vi
      .fn()
      .mockResolvedValueOnce({ revision: 2, roleIds: ["reader"] })
      .mockResolvedValue({ revision: 3, roleIds: ["editor"] }),
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  const roles = [
    { id: "reader", label: "Reader", enabled: true, protected: false },
    { id: "editor", label: "Editor", enabled: true, protected: false },
  ] as AccessRole[];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), {
    target: { value: "member" },
  });
  const reader = () => screen.getByRole("checkbox", { name: "Reader" });
  await vi.waitFor(() => expect(reader()).toBeChecked());
  const editor = () => screen.getByRole("checkbox", { name: "Editor" });
  fireEvent.click(editor());
  const save = screen.getByRole("button", { name: "Save assignments" });
  fireEvent.click(save);

  const reload = await screen.findByRole("button", {
    name: "Reload and discard draft",
  });
  expect(reader()).toBeChecked();
  expect(editor()).toBeChecked();
  expect(save).toBeDisabled();
  fireEvent.click(reload);
  await vi.waitFor(() => expect(save).toBeEnabled());
  expect(reader()).not.toBeChecked();
  expect(editor()).toBeChecked();
  expect(replaceAssignments).toHaveBeenCalledOnce();
});

it("allows changing a full role selection without sending more than 100 roles", async () => {
  const roles = Array.from({ length: 101 }, (_, index) => ({
    id: `role-${index}`,
    label: `Role ${index}`,
    enabled: true,
    protected: false,
  })) as AccessRole[];
  const roleIds = roles.slice(0, 100).map(({ id }) => id);
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 3 });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds }),
    getEffective: async () => ({ grants: [] }),
    replaceAssignments,
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        scope="tenant:101"
        client={client}
        roles={roles}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "u" } });
  const previous = () => screen.getByRole("checkbox", { name: "Role 99" });
  await vi.waitFor(() => expect(previous()).toBeChecked());
  const extra = screen.getByRole("checkbox", { name: "Role 100" });
  expect(extra).toBeDisabled();
  expect(screen.getByText(/up to 100 custom roles/)).toBeVisible();
  fireEvent.click(previous());
  expect(extra).not.toBeDisabled();
  fireEvent.click(extra);
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await screen.findByText("Roles saved.");
  expect(replaceAssignments).toHaveBeenCalledWith({
    scope: "tenant:101",
    principalId: "u",
    roleIds: [...roleIds.slice(0, 99), "role-100"],
    expectedRevision: 2,
  });
});

it("stages a dragged page permission and saves a new role only for the selected user", async () => {
  const saveRole = vi.fn().mockResolvedValue({ id: "new", revision: 4 });
  const replaceAssignments = vi.fn().mockResolvedValue({ revision: 5 });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 3, roleIds: ["base"] }),
    getEffective: async () => ({ grants: [] }),
    saveRole,
    replaceAssignments,
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        client={client}
        scope="tenant:101"
        roles={
          [
            { id: "base", label: "Reader", protected: false, enabled: true },
          ] as AccessRole[]
        }
        catalog={[
          {
            resource: "page:orders",
            label: "Orders",
            restricted: false,
            actions: ["read"],
            fields: [],
            creatorSupported: false,
            fieldTypes: {},
          },
        ]}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "Ada — ada@example.test" });
  fireEvent.change(screen.getByLabelText("User"), { target: { value: "u" } });
  await screen.findByRole("checkbox", { name: "Reader", checked: true });
  const source = screen
    .getByLabelText("Page access · Orders · Read")
    .closest("label")!;
  const target = screen.getByRole("region", { name: "Selected access" });
  const dataTransfer = {
    setData: vi.fn(),
    getData: (): string => dataTransfer.setData.mock.calls[0][1],
  };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  expect(screen.getByLabelText("Page access · Orders · Read")).toBeChecked();
  expect(saveRole).not.toHaveBeenCalled();
  expect(replaceAssignments).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(
    screen.getByLabelText("Page access · Orders · Read"),
  ).not.toBeChecked();
  fireEvent.click(screen.getByLabelText("Page access · Orders · Read"));
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await screen.findByText("Roles saved.");
  expect(saveRole).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: 3,
      grants: [
        {
          resource: "page:orders",
          action: "read",
          fields: [],
          predicate: { all: true },
        },
      ],
    }),
  );
  expect(replaceAssignments).toHaveBeenCalledWith({
    scope: "tenant:101",
    principalId: "u",
    roleIds: ["base", "new"],
    expectedRevision: 4,
  });
});

it("keeps read and update fields independent and excludes protected fields from bulk edits", async () => {
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds: [] }),
    getEffective: async () => ({ grants: [] }),
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        client={client}
        scope="tenant:101"
        roles={[]}
        catalog={[
          {
            resource: "collection:orders",
            label: "Orders",
            restricted: false,
            actions: ["read", "update"],
            fields: ["id", "total", "name"],
            creatorSupported: false,
            fieldTypes: {},
          },
        ]}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Ada/ }));
  fireEvent.click(await screen.findByText("Record access · Orders"));
  await vi.waitFor(() =>
    expect(
      screen.getByLabelText("Record access · Orders · Read"),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByLabelText("Record access · Orders · Read"));
  fireEvent.click(screen.getByLabelText("Record access · Orders · Update"));
  expect(screen.getAllByRole("table", { name: /Orders/ })).toHaveLength(1);
  fireEvent.click(screen.getByLabelText("Orders · Read · All fields"));
  expect(screen.getByLabelText("Orders · Read · id")).toBeChecked();
  expect(screen.queryByLabelText("Orders · Update · id")).toBeNull();
  expect(screen.getByLabelText("Orders · Update · total")).not.toBeChecked();
  const save = screen.getByRole("button", { name: "Save assignments" });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Orders · Update · name"));
  expect(save).toBeEnabled();
  expect(
    screen.getByLabelText("Orders · Update · All fields"),
  ).toBePartiallyChecked();
  fireEvent.click(screen.getByLabelText("Orders · Read · All fields"));
  expect(save).toBeDisabled();
  expect(screen.getByLabelText("Orders · Update · name")).toBeChecked();
});

it("loads effective permissions only when the user opens the details", async () => {
  const getEffective = vi.fn().mockResolvedValue({ grants: [] });
  const client = {
    getMembers: async () => [
      { id: "u", displayName: "Ada", email: "ada@example.test" },
    ],
    getAssignments: async () => ({ revision: 2, roleIds: [] }),
    getEffective,
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AssignmentEditor
        client={client}
        scope="tenant:101"
        roles={[]}
        onSaved={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Ada/ }));
  const summary = await screen.findByText("Effective permissions");
  expect(getEffective).not.toHaveBeenCalled();
  fireEvent.click(summary);
  await screen.findByRole("table");
  expect(getEffective).toHaveBeenCalledWith("tenant:101", "u");
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await vi.waitFor(() =>
    expect(screen.queryByRole("table", { hidden: true })).toBeNull(),
  );
});
