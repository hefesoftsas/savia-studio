import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";
import type { AppServices } from "@/app-services";
import { ApiClientError } from "@/api/api-client";
import { createAdminQueryClient } from "@/queries/query-policy";
import { useRealtimeTopics } from "@/realtime/use-realtime";

vi.mock("@/realtime/use-realtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/realtime/use-realtime")>()),
  useRealtimeTopics: vi.fn(() => ({ status: "connecting", lastEvent: null })),
}));

const tenantAdminPermissions = {
  canReadDocuments: true,
  canExecuteCommands: false,
  canManageIdentity: false,
  memberships: [{ tenantId: 101, role: "tenant_admin" }],
};

function services() {
  const dataProvider = {
    getList: vi.fn().mockResolvedValue({ data: [], total: 0 }),
    getOne: vi
      .fn()
      .mockResolvedValue({ data: { id: 101, name: "North workspace" } }),
    getMany: vi.fn().mockResolvedValue({ data: [] }),
    getManyReference: vi.fn(),
    create: vi.fn().mockResolvedValue({ data: { id: "new-user" } }),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    startImpersonation: vi.fn().mockResolvedValue(undefined),
  };
  return {
    authSession: {
      checkSession: vi.fn(),
      getPermissions: vi.fn().mockResolvedValue(tenantAdminPermissions),
      getIdentity: vi.fn(),
    },
    authProvider: {
      checkAuth: vi.fn().mockResolvedValue(undefined),
      checkError: vi.fn(),
      getIdentity: vi
        .fn()
        .mockResolvedValue({ id: "admin", fullName: "Admin" }),
      getPermissions: vi.fn().mockResolvedValue(tenantAdminPermissions),
      canAccess: vi.fn().mockResolvedValue(true),
      login: vi.fn(),
      logout: vi.fn(),
    },
    dataProvider,
    apiClient: {
      get: vi.fn().mockImplementation(async (path: string) => {
        if (path.includes("user-capacity")) {
          return {
            data: { tenantId: 101, maxActiveUsers: null, activeUsers: 1 },
          };
        }
        if (path.includes("access-control/roles")) return { roles: [] };
        throw new Error(`Unexpected API request: ${path}`);
      }),
    },
    domains: { list: vi.fn().mockResolvedValue([]) },
    commands: { execute: vi.fn() },
    assistantConfiguration: {
      summary: vi.fn().mockResolvedValue({ global: null, tenants: [] }),
      models: vi.fn().mockResolvedValue([]),
      activeTenant: vi.fn().mockResolvedValue({ tenants: [] }),
    },
  } as unknown as AppServices;
}

async function renderApp(appServices: AppServices) {
  await act(async () => {
    render(<App services={appServices} />);
  });
}

function open(path: string) {
  window.history.replaceState({}, "", "/");
  window.location.hash = `#${path}`;
}

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path !== "/api/public/tenant-branding")
      throw new Error(`Unexpected user-page request: ${path}`);
    return new Response(JSON.stringify({ data: null }), {
      headers: { "content-type": "application/json" },
    });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("tenant-admin user pages", () => {
  it.each([
    ["an older record", undefined],
    [
      "an older missing response",
      new ApiClientError(404, "USER_NOT_FOUND", "User not found"),
    ],
    [
      "an older denied response",
      new ApiClientError(403, "AUTHORIZATION_FORBIDDEN", "Access denied"),
    ],
  ] as const)(
    "keeps the newer user record when a realtime read returns %s",
    async (_, oldError) => {
      open("/users/user-1");
      const appServices = services();
      const queryClient = createAdminQueryClient();
      appServices.queryClient = queryClient;
      const member = {
        id: "user-1",
        displayName: "Ari Rios",
        firstName: "Ari",
        lastName: "Rios",
        email: "ari@example.test",
        platformAdmin: false,
        isActive: true,
        memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
      };
      const getOne = vi.mocked(appServices.dataProvider.getOne);
      getOne.mockResolvedValue({ data: member });
      await renderApp(appServices);
      await screen.findByDisplayValue("Ari");

      type ReadResponse = { data: typeof member };
      let finishOlderRead!: (
        value: ReadResponse | Promise<ReadResponse>,
      ) => void;
      getOne.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOlderRead = resolve;
          }),
      );
      const subscription = vi
        .mocked(useRealtimeTopics)
        .mock.calls.map(([options]) => options)
        .filter(
          (options) =>
            options.enabled && options.topics.includes("access-control"),
        )
        .at(-1);
      expect(subscription).toBeDefined();
      await act(async () => {
        subscription?.onEvent?.({
          topic: "access-control",
          type: "updated",
          collection: "memberships",
          id: member.id,
        });
      });
      await waitFor(() => expect(finishOlderRead).toBeTypeOf("function"));

      const newer = {
        ...member,
        displayName: "Nora Rios",
        firstName: "Nora",
        memberships: [{ tenantId: 101, role: "operator", isActive: true }],
      };
      const key = ["users", "getOne", { id: member.id }];
      getOne.mockResolvedValueOnce({ data: newer });
      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: key });
      });
      await screen.findByDisplayValue("Nora");

      await act(async () => {
        finishOlderRead(oldError ? Promise.reject(oldError) : { data: member });
      });
      expect(queryClient.getQueryData(key)).toEqual(newer);
      expect(screen.getByDisplayValue("Nora")).toBeVisible();
      expect(window.location.hash).toBe("#/users/user-1");
    },
  );

  it("shows a retry action and hides account changes for a pending deletion", async () => {
    open("/users/user-1/show");
    const appServices = services();
    vi.mocked(appServices.dataProvider.getOne).mockResolvedValue({
      data: {
        id: "user-1",
        displayName: "Ari Rios",
        email: "ari@example.test",
        isActive: false,
        deletionPending: true,
        memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
      },
    });
    vi.mocked(appServices.dataProvider.delete).mockResolvedValue({
      data: { id: "user-1" },
    });
    await renderApp(appServices);
    expect(await screen.findByText("Eliminación pendiente")).toBeVisible();
    const retryDeletion = await screen.findByRole("button", {
      name: "Reintentar eliminación",
    });
    expect(
      screen.queryByRole("button", { name: /reactivar usuario/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(retryDeletion);
    const confirmation = await screen.findByRole("dialog", {
      name: "Reintentar eliminación",
    });
    expect(confirmation).toHaveTextContent(
      /eliminar definitivamente a Ari Rios/i,
    );
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Eliminar" }),
    );
    await waitFor(() =>
      expect(appServices.dataProvider.delete).toHaveBeenCalledWith(
        "users",
        expect.objectContaining({ id: "user-1" }),
      ),
    );
  });

  it("preserves a user draft when a tenant membership event arrives", async () => {
    open("/users/user-1");
    const appServices = services();
    const record = {
      id: "user-1",
      displayName: "Ari Rios",
      firstName: "Ari",
      lastName: "Rios",
      email: "ari@example.test",
      platformAdmin: false,
      isActive: true,
      memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
    };
    vi.mocked(appServices.dataProvider.getOne).mockResolvedValue({
      data: record,
    });
    await renderApp(appServices);
    const firstName = await screen.findByDisplayValue("Ari");
    fireEvent.change(firstName, { target: { value: "Draft" } });
    const subscription = vi
      .mocked(useRealtimeTopics)
      .mock.calls.map(([options]) => options)
      .filter(
        (options) =>
          options.enabled && options.topics.includes("access-control"),
      )
      .at(-1);
    expect(subscription).toMatchObject({ tenantId: 101 });
    vi.useFakeTimers();
    try {
      await act(async () => {
        subscription?.onEvent?.({
          topic: "access-control",
          type: "updated",
          collection: "memberships",
          id: "another-user",
        });
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(
        screen.queryByRole("button", { name: /descartar/i }),
      ).not.toBeInTheDocument();
      expect(firstName).toHaveValue("Draft");
    } finally {
      vi.useRealTimers();
    }
    vi.mocked(appServices.dataProvider.getOne)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({
        data: { ...record, firstName: "Updated", displayName: "Updated Rios" },
      });
    await act(async () => {
      subscription?.onEvent?.({
        topic: "access-control",
        type: "updated",
        collection: "memberships",
        id: record.id,
      });
    });
    expect(
      await screen.findByRole("button", { name: /descartar/i }),
    ).toBeVisible();
    expect(firstName).toHaveValue("Draft");
    let rejectSave!: (error: Error) => void;
    vi.mocked(appServices.dataProvider.update).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSave = reject;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(rejectSave).toBeTypeOf("function"));
    expect(screen.getByRole("button", { name: /descartar/i })).toBeDisabled();
    await act(async () => {
      rejectSave(new Error("Save rejected"));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /descartar/i }));
    });
    expect(window.location.hash).toBe("#/users/user-1");
    expect(firstName).toHaveValue("Draft");
    expect(screen.getByRole("button", { name: /descartar/i })).toBeVisible();
    const updated = {
      ...record,
      firstName: "Updated",
      displayName: "Updated Rios",
    };
    let finishReload!: (result: { data: typeof record }) => void;
    vi.mocked(appServices.dataProvider.getOne).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReload = resolve;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: /descartar/i }));
    await waitFor(() => expect(finishReload).toBeTypeOf("function"));
    const reload = screen.getByRole("button", { name: "Recargando…" });
    expect(reload).toBeDisabled();
    const reads = vi.mocked(appServices.dataProvider.getOne).mock.calls.length;
    fireEvent.click(reload);
    fireEvent.change(firstName, {
      target: { value: "Edited while reloading" },
    });
    await act(async () => {
      finishReload({ data: updated });
    });
    expect(firstName).toHaveValue("Edited while reloading");
    expect(appServices.dataProvider.getOne).toHaveBeenCalledTimes(reads);

    await act(async () => {
      subscription?.onEvent?.({
        topic: "access-control",
        type: "updated",
        collection: "memberships",
        id: record.id,
      });
    });
    await screen.findByRole("button", { name: /descartar/i });
    fireEvent.click(screen.getByRole("button", { name: /descartar/i }));
    expect(await screen.findByDisplayValue("Updated")).toBeVisible();
  });

  it("creates users in the administrator's tenant without platform or tenant-transfer controls", async () => {
    open("/users/create");
    const appServices = services();
    vi.mocked(appServices.dataProvider.create).mockRejectedValueOnce(
      new ApiClientError(
        400,
        "USER_TEMPORARY_PASSWORD_INVALID",
        "Invalid password",
      ),
    );
    await renderApp(appServices);

    expect(await screen.findByText(/North workspace/)).toBeVisible();
    expect(screen.queryByDisplayValue("101")).toBeNull();
    expect(screen.queryByLabelText("Tenant")).toBeNull();
    expect(
      screen.getByRole("combobox", { name: /Rol principal/ }),
    ).toHaveTextContent("Solo lectura");
    expect(
      screen.queryByRole("button", { name: "Limpiar selección" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Administrador de plataforma")).toBeNull();
    expect(screen.queryByLabelText("Espacio de trabajo")).toBeNull();
    const identityFields = screen.getAllByRole("textbox");
    fireEvent.change(identityFields[0], {
      target: { value: "Ari" },
    });
    fireEvent.change(identityFields[1], {
      target: { value: "   " },
    });
    fireEvent.change(identityFields[2], {
      target: { value: "ari@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(identityFields[1]).toHaveAttribute("aria-invalid", "true"),
    );
    expect(identityFields[1]).toHaveAccessibleDescription(/\S/);
    expect(appServices.dataProvider.create).not.toHaveBeenCalled();

    fireEvent.change(identityFields[1], { target: { value: "Rios" } });
    await waitFor(() =>
      expect(identityFields[1]).toHaveAttribute("aria-invalid", "false"),
    );
    expect(identityFields[1]).not.toHaveAttribute("aria-describedby");
    const password = screen.getByLabelText("Contraseña temporal");
    const save = screen.getByRole("button", { name: "Guardar" });
    fireEvent.change(password, { target: { value: "too-short" } });
    fireEvent.click(save);
    expect(
      await screen.findByText("Debe tener al menos 12 caracteres"),
    ).toBeVisible();
    expect(appServices.dataProvider.create).not.toHaveBeenCalled();
    fireEvent.change(password, { target: { value: "a".repeat(129) } });
    expect(
      await screen.findByText("Debe tener 128 caracteres o menos"),
    ).toBeVisible();
    expect(appServices.dataProvider.create).not.toHaveBeenCalled();

    const temporaryPassword = "example-12!?";
    fireEvent.change(password, { target: { value: temporaryPassword } });
    await waitFor(() =>
      expect(password).toHaveAttribute("aria-invalid", "false"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(appServices.dataProvider.create).toHaveBeenCalledWith(
        "users",
        expect.objectContaining({
          data: expect.objectContaining({
            tenantId: 101,
            platformAdmin: false,
            agencyRole: "viewer",
            temporaryPassword,
          }),
        }),
      ),
    );
    await waitFor(() => expect(password).toHaveFocus());
    expect(password).toHaveAccessibleDescription(
      /La contraseña temporal debe tener entre 12 y 128 caracteres/,
    );
    expect(password).toHaveValue(temporaryPassword);
    expect(identityFields[0]).toHaveValue("Ari");

    fireEvent.change(password, { target: { value: `${temporaryPassword}a` } });
    await waitFor(() =>
      expect(password).toHaveAttribute("aria-invalid", "false"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(appServices.dataProvider.create).toHaveBeenCalledTimes(2),
    );
  });

  it.each(["North workspace", ""])(
    "uses the tenant name without exposing IDs when the name is %s",
    async (name) => {
      open("/users");
      const appServices = services();
      vi.mocked(appServices.dataProvider.getOne).mockResolvedValue({
        data: { id: 101, name },
      });
      vi.mocked(appServices.dataProvider.getList).mockImplementation(
        async (resource) =>
          resource === "users"
            ? {
                data: [
                  {
                    id: "user-1",
                    displayName: "Ari Rios",
                    email: "ari@example.test",
                    platformAdmin: false,
                    isActive: true,
                    twoFactorEnabled: false,
                    memberships: [
                      {
                        tenantId: 101,
                        agencyId: 101,
                        role: "viewer",
                        isActive: true,
                      },
                    ],
                  },
                ],
                total: 1,
              }
            : { data: [], total: 0 },
      );
      await renderApp(appServices);
      expect(await screen.findByText("ari@example.test")).toBeVisible();
      if (name) {
        expect(
          await screen.findByText("Usuarios de North workspace"),
        ).toBeVisible();
        expect(
          await screen.findByText("North workspace", { selector: "td span" }),
        ).toBeVisible();
      } else {
        expect(
          await screen.findByText("Usuarios del espacio de trabajo"),
        ).toBeVisible();
      }
      expect(screen.queryByText(/#101/)).not.toBeInTheDocument();
    },
  );

  it("does not expose tenant selection from the tenant-admin user list", async () => {
    open("/users");
    const appServices = services();
    await renderApp(appServices);

    expect(
      await screen.findByText("Usuarios de North workspace"),
    ).toBeVisible();
    const search = await screen.findByRole("textbox", {
      name: "Buscar por usuario o correo…",
    });
    expect(search).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByLabelText("Espacio de trabajo")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ver todos los usuarios" }),
    ).toBeNull();
    await waitFor(() =>
      expect(appServices.dataProvider.getList).toHaveBeenCalled(),
    );
  });

  it("refreshes the tenant-admin users list after a scoped membership update", async () => {
    open("/users");
    const appServices = services();
    vi.mocked(appServices.dataProvider.getList).mockImplementation(
      async (resource) =>
        resource === "users"
          ? {
              data: [
                {
                  id: "user-1",
                  displayName: "Ari Rios",
                  email: "ari@example.test",
                  isActive: true,
                  platformAdmin: false,
                  memberships: [
                    { tenantId: 101, role: "viewer", isActive: true },
                  ],
                },
              ],
              total: 1,
            }
          : { data: [], total: 0 },
    );
    await renderApp(appServices);
    expect(await screen.findByText("ari@example.test")).toBeVisible();
    const subscription = vi
      .mocked(useRealtimeTopics)
      .mock.calls.map(([options]) => options)
      .filter(
        (options) =>
          options.enabled && options.topics.includes("access-control"),
      )
      .at(-1);
    expect(subscription).toMatchObject({
      tenantId: 101,
      topics: ["access-control"],
    });
    const listCalls = vi.mocked(appServices.dataProvider.getList).mock.calls
      .length;
    await act(async () => {
      subscription?.onEvent?.({
        topic: "access-control",
        type: "updated",
        collection: "roles",
      });
    });
    expect(appServices.dataProvider.getList).toHaveBeenCalledTimes(listCalls);
    vi.mocked(appServices.dataProvider.getList).mockResolvedValue({
      data: [],
      total: 0,
    });
    await act(async () => {
      subscription?.onEvent?.({
        topic: "access-control",
        type: "updated",
        collection: "memberships",
      });
    });
    await waitFor(() =>
      expect(screen.queryByText("ari@example.test")).not.toBeInTheDocument(),
    );
  });

  it("shows 'Ver como usuario' for eligible tenant viewers and calls startImpersonation after confirmation", async () => {
    open("/users/viewer-1/show");
    const appServices = services();
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, hash: "#/users/viewer-1/show", reload },
    });
    vi.mocked(appServices.dataProvider.getOne).mockResolvedValue({
      data: {
        id: "viewer-1",
        displayName: "Ana Abogada",
        firstName: "Ana",
        lastName: "Abogada",
        email: "ana@example.test",
        platformAdmin: false,
        isActive: true,
        isBanned: false,
        memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
      },
    });

    await renderApp(appServices);
    const trigger = await screen.findByRole("button", {
      name: /Ver como usuario|View as user/i,
    });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: /Ver como usuario|View as user/i,
      }),
    );

    await waitFor(() =>
      expect(appServices.dataProvider.startImpersonation).toHaveBeenCalledWith(
        "viewer-1",
        101,
      ),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it.each([
    [
      "another tenant_admin",
      {
        id: "peer-admin",
        platformAdmin: false,
        isActive: true,
        isBanned: false,
        memberships: [{ tenantId: 101, role: "tenant_admin", isActive: true }],
      },
    ],
    [
      "a platform_admin",
      {
        id: "plat-1",
        platformAdmin: true,
        isActive: true,
        isBanned: false,
        memberships: [],
      },
    ],
    [
      "a suspended viewer",
      {
        id: "suspended-1",
        platformAdmin: false,
        isActive: false,
        isBanned: false,
        memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
      },
    ],
    [
      "the current user",
      {
        id: "admin",
        platformAdmin: false,
        isActive: true,
        isBanned: false,
        memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
      },
    ],
  ])("hides 'Ver como usuario' for %s", async (_, overrides) => {
    open(`/users/${overrides.id}/show`);
    const appServices = services();
    vi.mocked(appServices.dataProvider.getOne).mockResolvedValue({
      data: {
        displayName: "Test User",
        firstName: "Test",
        lastName: "User",
        email: "test@example.test",
        ...overrides,
      },
    });
    await renderApp(appServices);
    await screen.findByText("test@example.test");
    expect(
      screen.queryByRole("button", { name: /Ver como usuario|View as user/i }),
    ).toBeNull();
  });
});

describe("user directory bulk deletion", () => {
  function user(id: string, name: string, isActive = true) {
    return {
      id,
      displayName: name,
      firstName: name,
      lastName: "Test",
      email: `${name.toLowerCase()}@example.test`,
      platformAdmin: false,
      isActive,
      twoFactorEnabled: false,
      memberships: [{ tenantId: 101, role: "viewer", isActive: true }],
    };
  }

  async function openDirectory() {
    open("/users");
    const appServices = services();
    let records = [
      user("admin", "Admin"),
      user("ari", "Ari"),
      user("bea", "Bea"),
      user("inactive", "Inactive", false),
    ];
    vi.mocked(appServices.dataProvider.getList).mockImplementation(
      async (resource, params) => {
        if (resource !== "users") return { data: [], total: 0 };
        const filtered = records.filter(
          (record) =>
            (params.filter?.isActive === undefined ||
              record.isActive === params.filter.isActive) &&
            (!params.filter?.q ||
              record.email.includes(String(params.filter.q).toLowerCase())),
        );
        return { data: filtered, total: filtered.length };
      },
    );
    vi.mocked(appServices.dataProvider.delete).mockImplementation(
      async (_resource, params) => {
        const record = records.find((item) => item.id === params.id);
        if (!record) throw new Error("Unknown test user");
        records = records.filter((item) => item.id !== params.id);
        return { data: record };
      },
    );
    await renderApp(appServices);
    await screen.findByText("ari@example.test");
    return appServices;
  }

  function select(email: string) {
    fireEvent.click(
      screen.getByRole("checkbox", { name: `Seleccionar ${email}` }),
    );
  }

  async function openConfirmation() {
    fireEvent.click(
      screen.getByRole("button", { name: "Eliminar 2 usuarios" }),
    );
    return screen.findByRole("dialog");
  }

  it("confirms once and deletes selected users individually", async () => {
    const appServices = await openDirectory();
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar admin@example.test" }),
    ).toBeDisabled();
    const page = screen.getByRole("checkbox", {
      name: "Seleccionar usuarios de esta página",
    });
    select("ari@example.test");
    expect(page).toBePartiallyChecked();
    fireEvent.click(page);
    const dialog = await openConfirmation();
    expect(dialog).toHaveTextContent("ari@example.test");
    expect(dialog).toHaveTextContent("bea@example.test");
    expect(appServices.dataProvider.delete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await waitFor(() =>
      expect(appServices.dataProvider.delete).toHaveBeenCalledTimes(2),
    );
    for (const id of ["ari", "bea"]) {
      expect(appServices.dataProvider.delete).toHaveBeenCalledWith(
        "users",
        expect.objectContaining({
          id,
          previousData: expect.objectContaining({ id }),
        }),
      );
    }
    expect(appServices.dataProvider.deleteMany).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByText("ari@example.test")).not.toBeInTheDocument(),
    );
  });

  it("cancels without deleting and keeps the selection", async () => {
    const appServices = await openDirectory();
    select("ari@example.test");
    select("bea@example.test");
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(appServices.dataProvider.delete).not.toHaveBeenCalled();
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar ari@example.test" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar bea@example.test" }),
    ).toBeChecked();
  });

  it("reports partial failures and leaves failed users selected for retry", async () => {
    const appServices = await openDirectory();
    const remove = vi.mocked(appServices.dataProvider.delete);
    remove.mockRejectedValueOnce(
      new ApiClientError(409, "LAST_ACTIVE_MEMBER", "Last active member"),
    );
    select("ari@example.test");
    select("bea@example.test");
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await within(dialog).findByText("1 de 2 usuarios eliminados");
    expect(dialog).toHaveTextContent("ari@example.test");
    expect(dialog).toHaveTextContent(
      /tenant debe conservar al menos un usuario activo/i,
    );
    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Cerrar" })[0],
    );
    await waitFor(() =>
      expect(screen.queryByText("bea@example.test")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar ari@example.test" }),
    ).toBeChecked();
    expect(remove).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar 1 usuario" }));
    const retry = await screen.findByRole("dialog");
    fireEvent.click(within(retry).getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(screen.queryByText("ari@example.test")).not.toBeInTheDocument(),
    );
  });

  it("clears selection when switching status tabs", async () => {
    await openDirectory();
    select("ari@example.test");
    fireEvent.mouseDown(
      screen.getByRole("tab", { name: /Suspendidos|Inactivos/i }),
      { button: 0 },
    );
    await screen.findByText("inactive@example.test");
    fireEvent.mouseDown(
      screen.getByRole("tab", { name: /Usuarios activos/i }),
      {
        button: 0,
      },
    );
    await screen.findByText("ari@example.test");
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar ari@example.test" }),
    ).not.toBeChecked();
  });

  it("clears selection when searching", async () => {
    await openDirectory();
    select("ari@example.test");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Buscar por usuario o correo…" }),
      { target: { value: "bea" } },
    );
    await waitFor(() =>
      expect(screen.queryByText("ari@example.test")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar bea@example.test" }),
    ).not.toBeChecked();
    expect(
      screen.queryByRole("button", { name: /Eliminar 1 usuario/ }),
    ).not.toBeInTheDocument();
  });

  it("hides selection when deletion is denied", async () => {
    open("/users");
    const appServices = services();
    vi.mocked(appServices.authProvider.canAccess!).mockImplementation(
      async ({ action }) => action !== "delete",
    );
    vi.mocked(appServices.dataProvider.getList).mockResolvedValue({
      data: [user("ari", "Ari")],
      total: 1,
    });
    await renderApp(appServices);
    await screen.findByText("ari@example.test");
    expect(
      screen.queryByRole("checkbox", { name: /Seleccionar/ }),
    ).not.toBeInTheDocument();
  });

  it("stops before the next deletion if the active tenant changes", async () => {
    const appServices = await openDirectory();
    let finish!: (value: { data: { id: string } }) => void;
    vi.mocked(appServices.dataProvider.delete).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    select("ari@example.test");
    select("bea@example.test");
    const dialog = await openConfirmation();
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => {
      window.dispatchEvent(new Event("savia:active-tenant-changed"));
      finish({ data: { id: "ari" } });
    });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(appServices.dataProvider.delete).toHaveBeenCalledTimes(1);
  });
});
