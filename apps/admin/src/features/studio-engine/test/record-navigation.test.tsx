// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  within,
  waitFor,
  act,
} from "@testing-library/react";
import { makeConfig } from "@savia/studio-shared/metadata";
import { render } from "./locale-test-render";
import Root from "../app";
import { setStudioRuntime } from "../runtime";
import { createStudioQueryClient } from "../studio-query-cache";
import { openLocalStore } from "@/local-data/store";
import { createLocalTransport } from "@/local-data/transport";

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
});

it("opens a bookmarked plugin editor without mounting the generic collection while metadata is pending", async () => {
  const object = {
    name: "proposals",
    label: "Proposals",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Title" } }),
  };
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  let loads = 0;
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects")
      return Response.json({
        data: [object],
        pluginNavigation: {
          sections: [],
          pluginGroups: [],
          recordScreens: [object.name],
        },
      });
    if (path === "/api/extensions") {
      if (!loads++) {
        await pending;
        return Response.json({ data: [] });
      }
      return Response.json({
        data: [
          {
            manifest: { id: "custom.bids" },
            installed: { enabled: true, version: "1.0.2" },
            store: true,
            builtIn: false,
            screens: [{ object: object.name, view: "records", fallback: true }],
          },
        ],
      });
    }
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 9,
    businessSetupEnabled: false,
    transport,
    navigate: vi.fn(),
  });
  render(<Root embedded search="view=records&object=proposals" />);
  await screen.findByRole(
    "status",
    { name: "Cargando espacio de trabajo…" },
    { timeout: 5000 },
  );
  const genericReads = () =>
    transport.mock.calls.filter(([path]) =>
      path.startsWith("/api/records/proposals"),
    );
  expect(genericReads()).toHaveLength(0);
  await act(async () => resolve());
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
  const frame = (await screen.findByTitle(
    "Proposals",
    {},
    { timeout: 5000 },
  )) as HTMLIFrameElement;
  const url = new URL(frame.src);
  expect(url.pathname).toContain("/plugin-store/custom.bids/shell");
  expect(url.searchParams.get("screen")).toBe(object.name);
  expect(url.searchParams.get("view")).toBe("records");
  expect(genericReads()).toHaveLength(0);
});

it("responds before the record read, then restores a warm list after a page edit", async () => {
  const object = {
    name: "projects",
    label: "Projects",
    description: "",
    config: {
      ...makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
      studio: { screen: { editMode: "page" } },
    },
  };
  const record = { id: "p1", name: "North project", _version: 1 };
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (path === "/api/records/projects/p1") {
      await pending;
      return Response.json({ data: record });
    }
    if (path.startsWith("/api/records/projects?"))
      return Response.json({ data: [record], total: 1 });
    if (path.startsWith("/api/record-detail/"))
      return Response.json({ data: { record, relations: [] } });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 9,
    businessSetupEnabled: false,
    transport,
    navigate: vi.fn(),
  });
  const client = createStudioQueryClient();
  render(
    <Root
      embedded
      queryClient={client}
      search="object=projects&view=records"
    />,
  );
  const row = await screen.findByText(record.name, {}, { timeout: 5000 });
  const search = screen.getByRole("textbox", { name: /Buscar en/ });
  fireEvent.change(search, { target: { value: "North" } });
  await waitFor(() =>
    expect(transport.mock.calls.some(([path]) => path.includes("North"))).toBe(
      true,
    ),
  );
  const selection = within(screen.getByRole("table")).getAllByRole(
    "checkbox",
  )[1];
  fireEvent.click(selection);
  expect(selection).toBeChecked();
  const viewport = row.closest('[data-slot="table-container"]')!;
  viewport.scrollTop = 135;
  const start = performance.now();
  fireEvent.click(row);
  const feedback = screen.getByText("Cargando registros…");
  const feedbackMs = performance.now() - start;
  expect(feedback).toBeVisible();
  expect(row).toBeVisible();
  await act(async () => resolve());
  const detail = await screen.findByRole("dialog", {}, { timeout: 5000 });
  fireEvent.click(within(detail).getByRole("button", { name: "Editar" }));
  await screen.findByLabelText("Nombre", {}, { timeout: 5000 });
  expect(row).not.toBeVisible();
  const back = screen.getByRole("button", { name: /Volver a/ });
  const returnStart = performance.now();
  fireEvent.click(back);
  expect(screen.getByText(record.name)).toBe(row);
  const returnMs = performance.now() - returnStart;
  expect(row).toBeVisible();
  expect(search).toHaveValue("North");
  expect(selection).toBeChecked();
  expect(viewport.scrollTop).toBe(135);
  if (process.env.SAVIA_MEASURE_NAVIGATION)
    process.stdout.write(JSON.stringify({ feedbackMs, returnMs }) + "\n");
}, 15000);

it("rolls back only the preview after a rejected edit, preserving the draft for retry", async () => {
  const object = {
    name: "projects",
    label: "Projects",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  const record = { id: "p1", name: "North project", _version: 1 };
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects") return Response.json({ data: [object] });
    if (path === "/api/records/projects/p1") {
      if (init?.method === "PATCH") return pending;
      return Response.json({ data: record });
    }
    if (path.startsWith("/api/records/projects?"))
      return Response.json({ data: [record], total: 1 });
    if (path.startsWith("/api/record-detail/"))
      return Response.json({ data: { record, relations: [] } });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 9,
    businessSetupEnabled: false,
    transport,
    navigate: vi.fn(),
  });
  const client = createStudioQueryClient();
  render(
    <Root
      embedded
      queryClient={client}
      search="object=projects&view=records&record=p1"
    />,
  );
  const detail = await screen.findByRole("dialog", {}, { timeout: 5000 });
  fireEvent.click(within(detail).getByRole("button", { name: "Editar" }));
  const field = await screen.findByLabelText("Nombre", {}, { timeout: 5000 });
  fireEvent.change(field, { target: { value: "My draft" } });
  const submit = screen.getByRole("button", { name: "Guardar registro" });
  fireEvent.click(submit);
  const table = screen.getByRole("table", { hidden: true });
  await within(table).findByText("My draft");
  const close = within(
    field.closest<HTMLElement>('[role="dialog"]')!,
  ).getByRole("button", {
    name: /^(Cerrar|Close)$/,
  });
  expect(close).toBeDisabled();
  expect(submit).toBeDisabled();
  expect(client.getQueryData(["open-record", "projects", "p1"])).toEqual({
    data: record,
  });
  await act(async () =>
    respond(Response.json({ error: "Check name" }, { status: 422 })),
  );
  expect(await screen.findByText("Check name")).toBeVisible();
  expect(within(table).getByText(record.name)).toBeInTheDocument();
  expect(field).toHaveValue("My draft");
  expect(close).toBeEnabled();
  expect(submit).toBeEnabled();
}, 15000);

it("keeps a committed offline edit visible while the list refresh is still pending", async () => {
  const object = {
    name: "projects",
    label: "Projects",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  const record = {
    id: "p1",
    name: "Old name",
    _version: 1,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
  };
  const store = await openLocalStore(crypto.randomUUID());
  const client = createStudioQueryClient();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await store.refreshManifest([
      { name: object.name, object, capability: "read-write", schemaVersion: 1 },
    ]);
    await store.applyPull(object.name, {
      documents: [record],
      cursor: "seed",
      hasMore: false,
    });
    const network = vi.fn();
    const syncNow = vi.fn();
    const local = createLocalTransport(store, network, syncNow);
    let saving = false;
    let waiting = false;
    const transport = async (path: string, init?: RequestInit) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path === "/api/collection-relations") return local(path, init);
      if (
        !path.startsWith("/api/records/") &&
        !path.startsWith("/api/record-detail/")
      )
        return Response.json({ data: [], total: 0 });
      if (init?.method === "PATCH") saving = true;
      else if (saving) {
        if (path.startsWith("/api/records/projects?")) waiting = true;
        await pending;
      }
      return local(path, init);
    };
    setStudioRuntime({
      embedded: true,
      tenantId: 9,
      apiBasePath: "/v1/studio/9",
      businessSetupEnabled: false,
      transport,
      navigate: vi.fn(),
      localWorkspace: {
        store,
        scope: store.scope,
        transport,
        syncNow,
        requestSync: vi.fn(),
        close: vi.fn(),
        resolveBundle: vi.fn(),
      },
    });
    render(
      <Root
        embedded
        queryClient={client}
        search="object=projects&view=records&record=p1"
      />,
    );
    const detail = await screen.findByRole("dialog", {}, { timeout: 5000 });
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { hidden: true })).getByText(
          "Old name",
        ),
      ).toBeInTheDocument(),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "Editar" }));
    const field = await screen.findByLabelText("Nombre", {}, { timeout: 5000 });
    fireEvent.change(field, { target: { value: "Offline name" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
    await waitFor(() => {
      expect(waiting).toBe(true);
      expect(field).not.toBeInTheDocument();
    });
    expect(
      within(screen.getByRole("table", { hidden: true })).getByText(
        "Offline name",
      ),
    ).toBeInTheDocument();
    expect((await store.get("projects", "p1"))?.name).toBe("Offline name");
    expect(await store.db.outbox.count()).toBe(1);
    expect(network).not.toHaveBeenCalled();
    expect(syncNow).not.toHaveBeenCalled();
    await act(async () => release());
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(
      within(screen.getByRole("table", { hidden: true })).getByText(
        "Offline name",
      ),
    ).toBeInTheDocument();
  } finally {
    release();
    cleanup();
    client.clear();
    online.mockRestore();
    await store.destroy();
  }
}, 15000);

it("keeps one usable detail on a transient failure and removes it on denial", async () => {
  const object = {
    name: "projects",
    label: "Projects",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
  };
  const record = { id: "p1", name: "North project", _version: 1 };
  const client = createStudioQueryClient();
  const key = ["open-record", "projects", "p1"];
  client.setQueryData(key, { data: record });
  let status = 503;
  setStudioRuntime({
    embedded: true,
    tenantId: 9,
    businessSetupEnabled: false,
    navigate: vi.fn(),
    transport: async (path) => {
      if (path === "/api/objects") return Response.json({ data: [object] });
      if (path === "/api/records/projects/p1")
        return Response.json(
          { error: status === 403 ? "Access denied" : "Temporary failure" },
          { status },
        );
      if (path.startsWith("/api/record-detail/"))
        return Response.json({ data: { record, relations: [] } });
      return Response.json({ data: [], total: 0 });
    },
  });
  render(
    <Root
      embedded
      queryClient={client}
      search="object=projects&view=records&record=p1"
    />,
  );
  await screen.findByText(
    "Temporary failure",
    { exact: false },
    { timeout: 5000 },
  );
  const detail = screen.getByRole("dialog");
  expect(
    within(detail).getByRole("heading", { name: record.name }),
  ).toBeVisible();
  status = 403;
  fireEvent.click(within(detail).getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Access denied")).toBeVisible();
  expect(screen.queryByText(record.name)).toBeNull();
  expect(client.getQueryData(key)).toBeUndefined();
});
