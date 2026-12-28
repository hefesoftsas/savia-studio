import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { useWorkspaceRoute } from "@/features/tenants/workspace-route";
import { ApiClientError } from "@/api/api-client";
import { notifyStudioTenantsChanged } from "@/api/tenant-workspaces-client";
import { afterEach, expect, it, vi } from "vitest";
import { RolePages } from "./role-pages";

const accessClient = vi.hoisted(() => ({
  listRoles: vi.fn(),
  getMembers: vi.fn().mockResolvedValue([]),
  getCatalog: vi.fn(),
  saveRole: vi.fn(),
  deleteRole: vi.fn(),
}));
vi.mock("@/api/access-control-client", () => ({
  createAccessControlClient: () => accessClient,
}));
vi.mock("@/realtime/use-access-realtime", () => ({
  useAccessRealtime: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  ["tenantId=102", "tenant:102"],
  ["tenantId=103", ""],
  ["tenantId=102&tenantId=101", ""],
])(
  "opens only the requested authorized role scope for %s",
  async (search, expected) => {
    accessClient.listRoles.mockResolvedValue({ roles: [], revision: 1 });
    accessClient.getCatalog.mockResolvedValue([]);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const services = {
      apiClient: {
        get: vi.fn().mockResolvedValue({
          data: [
            { id: "one", tenantId: 101, label: "One" },
            { id: "two", tenantId: 102, label: "Two" },
          ],
        }),
      },
      queryClient,
    };
    function Route() {
      const workspace = useWorkspaceRoute();
      return (
        <>
          <output>{useLocation().search}</output>
          <RolePages
            key={workspace?.requestedTenantId}
            workspace={workspace}
            services={services as never}
          />
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={[`/roles?${search}&tab=members`]}>
        <QueryClientProvider client={queryClient}>
          <Route />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    await screen.findByRole("option", { name: "Two" });
    await waitFor(() =>
      expect(screen.getByLabelText("Workspace")).toHaveValue(expected),
    );
    expect(accessClient.listRoles.mock.calls).toEqual(
      expected ? [[expected]] : [],
    );
    fireEvent.change(screen.getByLabelText("Workspace"), {
      target: { value: "tenant:101" },
    });
    await waitFor(() =>
      expect(accessClient.listRoles).toHaveBeenCalledWith("tenant:101"),
    );
    expect(screen.getByText("?tenantId=101&tab=members")).toBeInTheDocument();
  },
);

it("keeps the same-scope role editor and draft mounted during a transient refresh error", async () => {
  accessClient.listRoles.mockResolvedValue({ roles: [], revision: 1 });
  accessClient.getCatalog.mockResolvedValue([]);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const services = {
    apiClient: {
      get: vi.fn().mockResolvedValue({
        data: [
          {
            id: "workspace-1",
            tenantId: 101,
            label: "Workspace",
            kind: "tenant",
          },
        ],
      }),
    },
    queryClient,
  };

  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={services as never} />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create role" }));
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "reviewer" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Reviewer draft" },
  });

  accessClient.listRoles.mockRejectedValueOnce(
    new Error("Temporary network failure"),
  );
  void queryClient.invalidateQueries({
    queryKey: ["access-control", "roles", "tenant:101"],
  });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Temporary network failure",
  );
  expect(screen.getByLabelText("Display name")).toHaveValue("Reviewer draft");
  await waitFor(() => expect(accessClient.listRoles).toHaveBeenCalledTimes(2));
});

it.each(["save", "delete"] as const)(
  "reloads the saved role after a %s conflict before accepting another edit",
  async (operation) => {
    const role = {
      id: "reviewer",
      name: "reviewer",
      label: "Reviewer",
      enabled: true,
      protected: false,
      grants: [],
    };
    accessClient.listRoles
      .mockResolvedValueOnce({ roles: [role], revision: 1 })
      .mockResolvedValue({
        roles: [{ ...role, label: "Updated reviewer" }],
        revision: 2,
      });
    accessClient.getCatalog.mockResolvedValue([]);
    accessClient.saveRole.mockResolvedValue({ id: role.id, revision: 3 });
    const write =
      operation === "save" ? accessClient.saveRole : accessClient.deleteRole;
    write.mockRejectedValueOnce(
      new ApiClientError(409, "ACCESS_CHANGED", "Reload before saving."),
    );
    const apiClient = {
      get: vi.fn().mockResolvedValue({
        data: [{ id: "workspace", tenantId: 101, label: "Workspace" }],
      }),
    };
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <RolePages services={{ apiClient, queryClient } as never} />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reviewer" }));
    const label = screen.getByLabelText("Display name");
    const save = screen.getByRole("button", { name: "Save role" });
    fireEvent.change(label, { target: { value: "Unsaved name" } });
    if (operation === "save") {
      fireEvent.click(save);
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Delete role" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm delete role" }),
      );
    }
    const reload = await screen.findByRole("button", {
      name: "Reload and discard draft",
    });
    expect(label).toHaveValue("Unsaved name");
    expect(save).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /^(Confirm delete|Delete) role$/ }),
    ).toBeDisabled();
    expect(write).toHaveBeenCalledOnce();

    fireEvent.click(reload);
    await waitFor(() =>
      expect(screen.getByLabelText("Display name")).toHaveValue(
        "Updated reviewer",
      ),
    );
    fireEvent.change(screen.getByLabelText("Display name"), {
      target: { value: "New edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await waitFor(() =>
      expect(accessClient.saveRole).toHaveBeenLastCalledWith(
        expect.objectContaining({ label: "New edit", expectedRevision: 2 }),
        role.id,
      ),
    );
  },
);

it("keeps a new role draft after reloading from a conflict via the header action", async () => {
  let finishReload!: () => void;
  accessClient.listRoles
    .mockResolvedValueOnce({ roles: [], revision: 1 })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReload = () => resolve({ roles: [], revision: 2 });
        }),
    )
    .mockResolvedValue({ roles: [], revision: 2 });
  accessClient.getCatalog.mockResolvedValue([]);
  let rejectSave!: () => void;
  accessClient.saveRole
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSave = () =>
            reject(
              new ApiClientError(
                409,
                "ACCESS_CHANGED",
                "Reload before saving.",
              ),
            );
        }),
    )
    .mockResolvedValue({ id: "new-role", revision: 3 });
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      data: [{ id: "workspace", tenantId: 101, label: "Workspace" }],
    }),
  };
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={{ apiClient, queryClient } as never} />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create role" }));
  const roleName = screen.getByLabelText("Role name");
  expect(roleName).toHaveFocus();
  fireEvent.change(roleName, {
    target: { value: "new-role" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "New draft" },
  });
  const headerSave = screen
    .getAllByRole("button", { name: "Save role" })
    .find((button) => button.getAttribute("form") === "access-role-editor")!;
  fireEvent.click(headerSave);
  expect(headerSave).toBeDisabled();
  await act(async () => rejectSave());
  const reload = await screen.findByRole("button", {
    name: "Reload permissions",
  });
  expect(headerSave).toBeDisabled();
  fireEvent.click(headerSave);
  expect(accessClient.saveRole).toHaveBeenCalledOnce();
  fireEvent.click(reload);
  expect(headerSave).toBeDisabled();
  await act(async () => finishReload());
  await waitFor(() =>
    expect(screen.queryByText(/Permissions changed elsewhere/)).toBeNull(),
  );
  expect(headerSave).toBeEnabled();
  expect(screen.getByLabelText("Display name")).toHaveValue("New draft");
  fireEvent.click(headerSave);
  await waitFor(() =>
    expect(accessClient.saveRole).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "new-role",
        label: "New draft",
        expectedRevision: 2,
      }),
      undefined,
    ),
  );
});

it.each(["save", "delete"] as const)(
  "preserves a new workspace's role draft when an earlier %s finishes",
  async (operation) => {
    const reviewer = {
      id: "reviewer",
      name: "reviewer",
      label: "Reviewer",
      enabled: true,
      protected: false,
      grants: [],
    };
    accessClient.listRoles.mockResolvedValue({
      roles: [reviewer],
      revision: 1,
    });
    accessClient.getCatalog.mockResolvedValue([]);
    let finishWrite!: () => void;
    const write =
      operation === "save" ? accessClient.saveRole : accessClient.deleteRole;
    write.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve({ id: reviewer.id, revision: 2 });
        }),
    );
    const apiClient = {
      get: vi.fn().mockResolvedValue({
        data: [
          { id: "first", tenantId: 101, label: "First workspace" },
          { id: "second", tenantId: 102, label: "Second workspace" },
        ],
      }),
    };
    const queryClient = new QueryClient();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <RolePages services={{ apiClient, queryClient } as never} />
      </QueryClientProvider>,
    );

    await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
    await user.click(await screen.findByRole("button", { name: "Reviewer" }));
    if (operation === "save") {
      await user.click(screen.getByRole("button", { name: "Save role" }));
    } else {
      await user.click(screen.getByRole("button", { name: "Delete role" }));
      await user.click(
        screen.getByRole("button", { name: "Confirm delete role" }),
      );
    }
    expect(write).toHaveBeenCalledOnce();
    await user.selectOptions(screen.getByLabelText("Workspace"), "tenant:102");
    await userEvent.click(await screen.findByRole("tab", { name: "Roles" }));
    await user.click(
      await screen.findByRole("button", { name: "Create role" }),
    );
    await user.type(screen.getByLabelText("Display name"), "Second draft");

    await act(async () => finishWrite());

    expect(screen.getByLabelText("Display name")).toHaveValue("Second draft");
    expect(screen.getByLabelText("Workspace")).toHaveValue("tenant:102");
    expect(screen.queryByText(/^Role (?:saved|deleted)\./)).toBeNull();
    expect(accessClient.listRoles.mock.calls).toEqual([
      ["tenant:101"],
      ["tenant:102"],
    ]);
    expect(
      queryClient.getQueryCache().find({
        queryKey: ["access-control", "roles", "tenant:101"],
        exact: false,
      })?.state.isInvalidated,
    ).toBe(true);
  },
);

it("shows a reloadable empty state when no workspaces are authorized", async () => {
  const apiClient = { get: vi.fn().mockResolvedValue({ data: [] }) };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={{ apiClient, queryClient } as never} />
    </QueryClientProvider>,
  );

  expect(
    await screen.findByText("You don't have access to any workspaces yet."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "Workspace" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Reload permissions" }),
  ).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Reload permissions" }));
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
  expect(accessClient.listRoles).not.toHaveBeenCalled();
  expect(accessClient.getCatalog).not.toHaveBeenCalled();
});

it("clears a removed workspace selection and waits for an explicit choice", async () => {
  const workspaces = [
    { id: "one", tenantId: 101, label: "Workspace One", kind: "tenant" },
    { id: "two", tenantId: 102, label: "Workspace Two", kind: "tenant" },
  ];
  let authorized = workspaces;
  const apiClient = { get: vi.fn(async () => ({ data: authorized })) };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  accessClient.listRoles.mockResolvedValue({ roles: [], revision: 1 });
  accessClient.getCatalog.mockResolvedValue([]);
  const user = userEvent.setup();

  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={{ apiClient, queryClient } as never} />
    </QueryClientProvider>,
  );
  await screen.findByRole("tab", { name: "Roles" });
  expect(accessClient.listRoles).toHaveBeenCalledWith("tenant:101");

  authorized = [workspaces[1]];
  act(() => notifyStudioTenantsChanged());

  expect(
    await screen.findByText(
      "Workspace access changed. Select a workspace to continue.",
    ),
  ).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Roles" })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Workspace"), "tenant:102");
  expect(await screen.findByRole("tab", { name: "Roles" })).toBeVisible();
  expect(
    accessClient.listRoles.mock.calls.filter(([key]) => key === "tenant:101"),
  ).toHaveLength(1);
});

it("replaces an opening catalog read after workspace access changes", async () => {
  const oldWorkspace = { id: "one", tenantId: 101, label: "Old workspace" };
  const currentWorkspace = {
    id: "two",
    tenantId: 102,
    label: "Current workspace",
  };
  let finishOldRead!: () => void;
  const apiClient = {
    get: vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOldRead = () => resolve({ data: [oldWorkspace] });
          }),
      )
      .mockResolvedValue({ data: [currentWorkspace] }),
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  accessClient.listRoles.mockResolvedValue({ roles: [], revision: 1 });
  accessClient.getCatalog.mockResolvedValue([]);
  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={{ apiClient, queryClient } as never} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledOnce());

  act(() => notifyStudioTenantsChanged());

  await screen.findByRole("tab", { name: "Roles" });
  await act(async () => finishOldRead());
  expect(screen.getByLabelText("Workspace")).toHaveValue("tenant:102");
  expect(accessClient.listRoles).toHaveBeenCalledExactlyOnceWith("tenant:102");
  expect(accessClient.getCatalog).toHaveBeenCalledExactlyOnceWith("tenant:102");
});

it("saves a role selection for only the selected workspace option", async () => {
  accessClient.listRoles.mockResolvedValue({ roles: [], revision: 1 });
  accessClient.getCatalog.mockResolvedValue([]);
  const queryClient = new QueryClient();
  const allowedForAll = { enabled: true, roleIds: null };
  let pagesRule: { enabled: boolean; roleIds: string[] | null } = allowedForAll;
  const apiClient = {
    get: vi.fn(async (path: string) => ({
      data:
        path === "/v1/tenant-workspaces"
          ? [
              {
                id: "tenant:101",
                tenantId: 101,
                label: "Workspace",
                kind: "tenant",
              },
            ]
          : {
              roles: [
                { id: "reviewers", label: "Reviewers", systemRole: null },
              ],
              rules: {
                bookings: allowedForAll,
                pages: pagesRule,
                "companion-recordings": allowedForAll,
              },
            },
    })),
    put: vi.fn(
      async (_path: string, { enabled, roleIds }: typeof pagesRule) => {
        pagesRule = { enabled, roleIds };
        return { data: pagesRule };
      },
    ),
  };
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RolePages services={{ apiClient, queryClient } as never} />
    </QueryClientProvider>,
  );

  await user.click(
    await screen.findByRole("tab", { name: "Workspace options" }),
  );
  const pages = within(await screen.findByRole("group", { name: /pages/i }));
  await user.click(pages.getByRole("checkbox", { name: "All roles" }));
  await user.click(pages.getByRole("checkbox", { name: "Reviewers" }));
  await user.click(pages.getByRole("button", { name: "Save" }));

  expect(await pages.findByRole("status")).toHaveTextContent("Option saved.");
  expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
    "/v1/tenants/101/workspace-options/pages",
    { enabled: true, roleIds: ["reviewers"], expectedRule: allowedForAll },
    undefined,
    { expectedSuccessStatus: 200 },
  );
});
