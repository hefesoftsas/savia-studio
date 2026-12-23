import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocalSyncStatus } from "./sync-status";
import { RecordSyncRetry } from "./record-sync-retry";
import type { LocalWorkspace } from "./workspaces";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function simulateOfflineBrowser() {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  // The connectivity check can override the browser's offline hint.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(
    new TypeError("Network unavailable"),
  );
}

it("surfaces storage failure and prevents retrying a server-deleted record", async () => {
  const mutation = {
    mutationId: "m",
    collection: "people",
    id: "a",
    state: "conflict",
    error: "Version conflict",
  };
  const workspace = {
    store: {
      syncSnapshot: async () => ({
        status: {
          pending: 0,
          conflicts: 1,
          errors: 0,
          syncError: "Storage is full",
        },
        ops: [mutation],
        states: [{ collection: "people", hydrated: true }],
        collections: [{ name: "people", capability: "read-write" }],
        conflicts: [{ mutationId: "m", master: { deleted_at: "2026-09-18" } }],
      }),
      subscribeSyncStatus: () => () => {},
    },
    requestSync: vi.fn(),
    syncNow: vi.fn(),
  } as unknown as LocalWorkspace;
  render(<LocalSyncStatus workspace={workspace} />);
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Storage is full"),
  );
  expect(
    screen.getByText("Conservar mis cambios").closest("button"),
  ).toBeDisabled();
  expect(
    screen.getByText("Usar versión del servidor").closest("button"),
  ).toBeEnabled();
});

for (const state of ["error", "conflict"] as const) {
  it(`resolves a ${state} as a complete form using fresh server state`, async () => {
    const resolveBundle = vi.fn().mockResolvedValue(undefined);
    const workspace = {
      store: {
        syncSnapshot: async () => ({
          status: {
            pending: 0,
            conflicts: state === "conflict" ? 1 : 0,
            errors: state === "error" ? 1 : 0,
          },
          ops: [
            {
              mutationId: "bundle",
              action: "bundle",
              state,
              collection: "policies",
              id: "p",
              bundle: { members: [{}, {}, {}] },
            },
          ],
          states: [],
          collections: [],
          conflicts: [],
        }),
        subscribeSyncStatus: () => () => {},
        acceptMaster: vi.fn(),
        retryWithLocal: vi.fn(),
        discardMutation: vi.fn(),
        retryMutation: vi.fn(),
      },
      resolveBundle,
      requestSync: vi.fn(),
      syncNow: vi.fn(),
    } as unknown as LocalWorkspace;
    render(<LocalSyncStatus workspace={workspace} />);
    await screen.findByText(/Formulario completo \(3 registros\)/);
    expect(screen.queryByText("Descartar cambio")).not.toBeInTheDocument();
    expect(screen.queryByText("Reintentar")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Usar versión del servidor"));
    await waitFor(() =>
      expect(resolveBundle).toHaveBeenCalledWith("bundle", "server"),
    );
    await waitFor(() =>
      expect(screen.getByText("Conservar mis cambios")).toBeEnabled(),
    );
    fireEvent.click(screen.getByText("Conservar mis cambios"));
    await waitFor(() =>
      expect(resolveBundle).toHaveBeenCalledWith("bundle", "local"),
    );
    expect(workspace.store.acceptMaster).not.toHaveBeenCalled();
    expect(workspace.store.retryWithLocal).not.toHaveBeenCalled();
    simulateOfflineBrowser();
    fireEvent(window, new Event("offline"));
    await waitFor(() =>
      expect(screen.getByText("Conservar mis cambios")).toBeDisabled(),
    );
    expect(screen.getByText("Usar versión del servidor")).toBeDisabled();
  });
}

it("hides quarantined bundles from recovery and exported changes", async () => {
  const hidden = {
    mutationId: "secret-bundle",
    action: "bundle",
    state: "conflict",
    collection: "revoked-policies",
    id: "secret-parent",
    quarantined: true,
    bundle: { members: [{ document: { confidential: "secret-child" } }] },
  };
  const visible = {
    mutationId: "visible",
    action: "update",
    state: "error",
    collection: "people",
    id: "public",
  };
  const workspace = {
    store: {
      syncSnapshot: async () => ({
        status: { pending: 0, conflicts: 1, errors: 1 },
        ops: [hidden, visible],
        states: [],
        collections: [],
        conflicts: [],
      }),
      subscribeSyncStatus: () => () => {},
    },
    resolveBundle: vi.fn(),
    requestSync: vi.fn(),
    syncNow: vi.fn(),
  } as unknown as LocalWorkspace;
  const originalBlob = Blob;
  let exported = "";
  vi.spyOn(globalThis, "Blob").mockImplementation(function (parts, options) {
    exported = String(parts?.[0]);
    return new originalBlob(parts, options);
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:test");
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    render(<LocalSyncStatus workspace={workspace} />);
    await screen.findByText(/people: public/);
    expect(screen.queryByText(/secret-parent/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Usar versión del servidor"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Conservar mis cambios")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Descargar cambios pendientes"));
    expect(JSON.parse(exported)).toEqual([visible]);
    expect(exported).not.toContain("secret");
    expect(workspace.resolveBundle).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("keeps pending work visible offline and shows the last successful check", async () => {
  simulateOfflineBrowser();
  const workspace = statusWorkspace({
    pending: 3,
    lastSyncedAt: 1789812000000,
  });
  render(<LocalSyncStatus workspace={workspace} />);
  await screen.findByText("3 cambios pendientes");
  const control = screen.getByRole("button", { name: /Sin conexión/ });
  expect(control).toHaveAttribute(
    "title",
    expect.stringContaining("Sin conexión"),
  );
  expect(control).toHaveAttribute(
    "title",
    expect.stringContaining("Última comprobación"),
  );
  expect(control).toBeDisabled();
});
it("shows background activity and avoids starting a duplicate manual pass", async () => {
  render(<LocalSyncStatus workspace={statusWorkspace({ syncing: true })} />);
  await screen.findByRole("button", { name: "Sincronizando…" });
  expect(screen.getByRole("button", { name: "Sincronizando…" })).toBeDisabled();
});
it("retries a synchronization failure once without scheduling a second pass", async () => {
  const workspace = statusWorkspace({ syncError: "No se pudo conectar" });
  render(<LocalSyncStatus workspace={workspace} />);
  const retry = await screen.findByRole("button", {
    name: /Reintentar sincronización/,
  });
  fireEvent.click(retry);
  await waitFor(() => expect(workspace.syncNow).toHaveBeenCalledOnce());
  expect(workspace.requestSync).not.toHaveBeenCalled();
});
it("renders a green icon-only status when local data is available", async () => {
  render(<LocalSyncStatus workspace={statusWorkspace({})} />);
  await screen.findByRole("status", {
    name: "Datos locales disponibles",
  });
  const sync = screen.getByRole("button", { name: /Sincronizar/ });
  expect(sync.className).toContain("border-emerald-500/30");
  expect(sync.getAttribute("title")).toContain("Datos locales disponibles");
  expect(sync.textContent).toBe("");
});
it("renders a red icon-only status on synchronization failure", async () => {
  render(<LocalSyncStatus workspace={statusWorkspace({ syncError: "x" })} />);
  await screen.findByRole("status", {
    name: /Sincronización interrumpida/,
  });
  const retry = screen.getByRole("button", {
    name: /Reintentar sincronización/,
  });
  expect(retry.className).toContain("border-red-500/30");
  expect(retry).toBeEnabled();
});
function statusWorkspace(extra: Record<string, unknown>) {
  return {
    store: {
      syncSnapshot: async () => ({
        status: { pending: 0, errors: 0, conflicts: 0, ...extra },
        ops: [],
        states: [{ collection: "people", hydrated: true }],
        collections: [{ name: "people", capability: "read-write" }],
        conflicts: [],
      }),
      subscribeSyncStatus: () => () => {},
    },
    syncNow: vi.fn().mockResolvedValue(undefined),
    requestSync: vi.fn(),
  } as unknown as LocalWorkspace;
}

it("reports local status read failures instead of silently showing success", async () => {
  const workspace = statusWorkspace({});
  workspace.store.syncSnapshot = vi
    .fn()
    .mockRejectedValue(new Error("Storage unavailable"));
  render(<LocalSyncStatus workspace={workspace} />);
  await screen.findByRole("alert", {
    name: /No se pudo leer el estado local/,
  });
  expect(
    screen.queryByText("Datos locales disponibles"),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Reintentar sincronización/ }),
  ).toBeEnabled();
});

it("collapses a burst of commits into one follow-up read and ignores stale errors", async () => {
  const workspace = statusWorkspace({ pending: 2 });
  let refresh!: () => void;
  workspace.store.subscribeSyncStatus = (listener) => {
    refresh = listener;
    return () => {};
  };
  let fail!: (reason: Error) => void;
  const read = vi.spyOn(workspace.store, "syncSnapshot").mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const view = render(<LocalSyncStatus workspace={workspace} />);
  for (let n = 0; n < 20; n++) refresh();
  expect(read).toHaveBeenCalledTimes(1);
  fail(new Error("stale"));
  await screen.findByText("2 cambios pendientes");
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
  view.unmount();
});

const rejectedEdit = {
  mutationId: "edit",
  collection: "people",
  id: "one",
  action: "update" as const,
  state: "error" as const,
  sequence: 1,
};

function detail(workspace: LocalWorkspace) {
  return (
    <LocalSyncStatus workspace={workspace}>
      <RecordSyncRetry
        collection="people"
        id="one"
        notice="Saved locally"
        failedNotice="Retry failed"
        label="Retry edit"
      />
    </LocalSyncStatus>
  );
}

it("retries the visible record using the existing snapshot and clears it on workspace change", async () => {
  const workspace = statusWorkspace({ errors: 1 });
  const snapshot = await workspace.store.syncSnapshot();
  workspace.store.syncSnapshot = vi
    .fn()
    .mockResolvedValue({ ...snapshot, ops: [rejectedEdit] });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  workspace.store.retryMutation = vi.fn(() => pending);
  const view = render(detail(workspace));
  const retry = await screen.findByRole("button", { name: "Retry edit" });
  expect(screen.getByRole("alert")).toHaveTextContent("Saved locally");
  fireEvent.click(retry);
  expect(retry).toBeDisabled();
  expect(workspace.store.retryMutation).toHaveBeenCalledExactlyOnceWith("edit");
  expect(workspace.requestSync).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(workspace.requestSync).toHaveBeenCalledOnce());
  expect(workspace.store.syncSnapshot).toHaveBeenCalledOnce();
  const next = statusWorkspace({});
  next.store.syncSnapshot = vi.fn(() => new Promise<never>(() => {}));
  view.rerender(detail(next));
  expect(screen.queryByText("Retry edit")).toBeNull();
});

it.each([
  { id: "two" },
  { collection: "other" },
  { quarantined: true },
  { state: "conflict" },
  { action: "bundle" },
  { action: "delete" },
  { action: "create" },
  { state: "pending" },
  { revoked: true },
])("does not offer a record retry for %j", async (change) => {
  const workspace = statusWorkspace({
    errors: 1,
    ...("revoked" in change ? { authorizationError: "Revoked" } : {}),
  });
  const snapshot = await workspace.store.syncSnapshot();
  workspace.store.syncSnapshot = vi
    .fn()
    .mockResolvedValue({ ...snapshot, ops: [{ ...rejectedEdit, ...change }] });
  render(detail(workspace));
  await screen.findByText("1 requieren atención");
  expect(screen.queryByText("Retry edit")).toBeNull();
});

it("keeps a failed local retry actionable without sending another request", async () => {
  const workspace = statusWorkspace({ errors: 1 });
  const snapshot = await workspace.store.syncSnapshot();
  workspace.store.syncSnapshot = vi
    .fn()
    .mockResolvedValue({ ...snapshot, ops: [rejectedEdit] });
  workspace.store.retryMutation = vi
    .fn()
    .mockRejectedValueOnce(new Error("Local write failed"));
  render(detail(workspace));
  const retry = await screen.findByRole("button", { name: "Retry edit" });
  fireEvent.click(retry);
  expect(await screen.findByText("Retry failed")).toBeVisible();
  expect(retry).toBeEnabled();
  expect(workspace.requestSync).not.toHaveBeenCalled();
});

it("keeps mobile workspace tools accessible without a second toolbar", async () => {
  const header = document.body.appendChild(document.createElement("div"));
  header.id = "header-actions";
  try {
    const workspace = statusWorkspace({});
    render(<LocalSyncStatus workspace={workspace} actions={<a href="#boards">Tableros</a>} />);
    const trigger = await screen.findByRole("button", { name: "Más opciones del espacio" });
    expect(header.contains(trigger)).toBe(true);
    expect(screen.queryByText("Tableros")).toBeNull();
    fireEvent.click(trigger);
    expect(await screen.findByText("Tableros")).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: /Sincronizar/ }));
    await waitFor(() => expect(workspace.syncNow).toHaveBeenCalledOnce());
  } finally {
    header.remove();
  }
});
