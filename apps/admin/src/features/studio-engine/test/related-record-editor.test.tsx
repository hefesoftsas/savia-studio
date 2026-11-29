// @vitest-environment jsdom
import React, { useState } from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { makeConfig } from "@savia/studio-shared/metadata";
import { RelatedRecordEditor } from "../related-record-editor";
import { api } from "../api";
import { createStudioQueryClient } from "../studio-query-cache";
import { invalidateStudioRealtimeEvent } from "../studio-realtime";
vi.mock("../api", () => ({ api: vi.fn() }));
vi.mock("../runtime", () => ({
  getStudioRuntime: () => ({
    apiBasePath: "/v1/studio/0",
    tenantId: 0,
  }),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const child = {
  name: "clients",
  label: "Clientes",
  description: "",
  config: makeConfig({
    name: { type: "Textbox", label: "Nombre", required: true },
    code: { type: "Textbox", label: "Código", readOnly: true },
  }),
};
function mount(
  initial: any[] = [],
  readOnly = false,
  config: Record<string, unknown> = {},
  parentSubmit = vi.fn(),
  client = createStudioQueryClient(),
) {
  const changed = vi.fn();
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/objects/clients"
      ? { data: child }
      : {
          data: {
            id: path.split("/").at(-1),
            name: "Ana",
            code: "fixed",
            _version: 3,
          },
        },
  );
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <form onSubmit={parentSubmit}>
        <label htmlFor="name">Parent name</label>
        <input id="name" />
        <RelatedRecordEditor
          fieldName="clients"
          value={value}
          readOnly={readOnly}
          config={{
            collectionRelationTarget: "clients",
            relationPresentation: "table",
            multiple: true,
            ...config,
          }}
          setFieldValue={(_name, next) => {
            setValue(next);
            changed(next);
          }}
        />
      </form>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
  return changed;
}
it("loads details on demand, validates and stages a new child without writing", async () => {
  const changed = mount();
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear relacionado" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Aplicar al formulario" }),
  );
  expect(await screen.findByText("Nombre: obligatorio")).toBeInTheDocument();
  expect(changed).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Nombre/), {
    target: { value: "Nueva" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith([
      { data: expect.objectContaining({ name: "Nueva" }) },
    ]),
  );
  expect(
    vi
      .mocked(api)
      .mock.calls.every(([, method]) => !method || method === "GET"),
  ).toBe(true);
});
it("stages edits with the existing version and preserves readonly values", async () => {
  const changed = mount([{ id: "c1" }]);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Editar Ana/ }));
  const input = await screen.findByLabelText(/Nombre/);
  fireEvent.change(input, { target: { value: "Editada" } });
  expect(screen.getByLabelText("Código")).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith([
      {
        id: "c1",
        version: 3,
        data: expect.objectContaining({ name: "Editada" }),
      },
    ]),
  );
});
it.each([false, true])(
  "keeps a delayed edit bound to its row when a record is unlinked (selected row: %s)",
  async (unlinkSelected) => {
    const selected = { id: "c2", name: "Second", _version: 3 };
    const pending = Promise.withResolvers<{ data: typeof selected }>();
    const selectedReads = vi
      .fn()
      .mockResolvedValueOnce({ data: selected })
      .mockReturnValueOnce(pending.promise);
    const changed = mount([{ id: "c1" }, { id: selected.id }, { id: "c3" }]);
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === "/objects/clients") return { data: child };
      if (path === "/records/clients/c2") return selectedReads();
      const id = path.split("/").at(-1);
      return {
        data: { id, name: id === "c1" ? "First" : "Third", _version: 3 },
      };
    });
    fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Editar Second" }),
    );
    expect(selectedReads).toHaveBeenCalledTimes(2);
    fireEvent.click(
      screen.getByRole("button", {
        name: unlinkSelected ? "Desvincular Second" : "Desvincular First",
      }),
    );
    await act(async () => pending.resolve({ data: selected }));

    if (unlinkSelected) {
      const editCall = vi
        .mocked(api)
        .mock.calls.findLast(([path]) => path === "/records/clients/c2");
      expect(editCall?.[3]?.signal?.aborted).toBe(true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(changed).toHaveBeenCalledExactlyOnceWith([
        { id: "c1" },
        { id: "c3" },
      ]);
      return;
    }
    fireEvent.change(await screen.findByLabelText(/Nombre/), {
      target: { value: "Updated" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Aplicar al formulario" }),
    );
    await waitFor(() =>
      expect(changed).toHaveBeenLastCalledWith([
        { id: selected.id, version: 3, data: { name: "Updated" } },
        { id: "c3" },
      ]),
    );
  },
);
it("applies a modal draft to the selected record after the relation order changes", async () => {
  const client = createStudioQueryClient();
  const changed = vi.fn();
  const first = { id: "c1", name: "First", _version: 3 };
  const second = { id: "c2", name: "Second", _version: 3 };
  vi.mocked(api).mockImplementation(async (path) => ({
    data:
      path === "/objects/clients"
        ? child
        : path === "/records/clients/c1"
          ? first
          : second,
  }));
  function form(value: Array<{ id: string }>) {
    return (
      <QueryClientProvider client={client}>
        <RelatedRecordEditor
          fieldName="clients"
          value={value}
          config={{
            collectionRelationTarget: "clients",
            relationPresentation: "table",
            multiple: true,
          }}
          setFieldValue={changed}
        />
      </QueryClientProvider>
    );
  }
  const view = render(form([{ id: "c1" }, { id: "c2" }]));
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Editar Second" }));
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Updated" },
  });
  view.rerender(form([{ id: "c2" }, { id: "c1" }]));
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Updated");

  fireEvent.click(
    screen.getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(changed).toHaveBeenCalledExactlyOnceWith("clients", [
      { id: "c2", version: 3, data: { name: "Updated" } },
      { id: "c1" },
    ]),
  );
});
it("loads related rows independently and preserves the draft when one becomes unavailable", async () => {
  const client = createStudioQueryClient();
  const firstRead = Promise.withResolvers<{
    data: { id: string; name: string; code: string };
  }>();
  const first = { id: "c1", name: "Original name", code: "Secret code" };
  const changed = mount(
    [{ id: first.id, version: 3, data: { name: "Staged name" } }, { id: "c2" }],
    false,
    {},
    vi.fn(),
    client,
  );
  const firstReads = vi
    .fn()
    .mockReturnValueOnce(firstRead.promise)
    .mockRejectedValueOnce(
      Object.assign(new Error("Temporary failure"), { status: 503 }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("Record not found"), { status: 404 }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("Temporary failure"), { status: 503 }),
    )
    .mockResolvedValueOnce({ data: { ...first, code: "Updated code" } });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/objects/clients") return { data: child };
    if (path === "/records/clients/c1") return firstReads();
    return { data: { id: "c2", name: "Available row", code: "Public code" } };
  });
  const refresh = () =>
    act(async () =>
      invalidateStudioRealtimeEvent(client, {
        topic: "records",
        collection: "clients",
        id: "c1",
      }),
    );
  const available = () =>
    within(screen.getByRole("table")).getByRole("button", {
      name: "Editar Available row",
    });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  try {
    expect(
      await screen.findByRole("button", { name: "Editar Available row" }),
    ).toBeEnabled();
  } finally {
    await act(async () => firstRead.resolve({ data: first }));
  }
  expect(await screen.findByText("Secret code")).toBeVisible();
  await refresh();
  expect(await screen.findByText("Temporary failure")).toBeVisible();
  expect(screen.getByText("Secret code")).toBeVisible();
  await refresh();
  const missing = { name: "Editar Registro no disponible (c1)" };
  expect(await screen.findByRole("button", missing)).toBeDisabled();
  expect(
    screen.getByRole("button", {
      name: "Desvincular Registro no disponible (c1)",
    }),
  ).toBeEnabled();
  expect(screen.queryByText("Secret code")).not.toBeInTheDocument();
  expect(screen.queryByText("Staged name")).not.toBeInTheDocument();
  expect(available()).toBeEnabled();
  await refresh();
  expect(await screen.findByText("Temporary failure")).toBeVisible();
  expect(screen.getByRole("button", missing)).toBeDisabled();
  await refresh();
  expect(await screen.findByText("Updated code")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Editar Staged name" }),
  ).toBeEnabled();
  expect(available()).toBeEnabled();
  expect(changed).not.toHaveBeenCalled();
});

it("keeps an open child draft while its record cannot be read", async () => {
  const client = createStudioQueryClient();
  const changed = mount([{ id: "c1" }], false, {}, vi.fn(), client);
  let denied = false;
  let version = 3;
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/objects/clients") return { data: child };
    if (denied)
      throw Object.assign(new Error("Access denied"), { status: 403 });
    return {
      data: { id: "c1", name: "Ana", code: "fixed", _version: version },
    };
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Editar Ana" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(await dialog.findByRole("textbox", { name: "Nombre" }), {
    target: { value: "Unsaved draft" },
  });

  denied = true;
  await act(async () =>
    invalidateStudioRealtimeEvent(client, {
      topic: "records",
      collection: "clients",
      id: "c1",
    }),
  );
  expect(await dialog.findByText("Registro no disponible")).toBeVisible();
  expect(
    dialog.queryByRole("textbox", { name: "Nombre" }),
  ).not.toBeInTheDocument();
  expect(
    dialog.queryByRole("button", { name: "Aplicar al formulario" }),
  ).not.toBeInTheDocument();
  expect(changed).not.toHaveBeenCalled();

  denied = false;
  version = 4;
  fireEvent.click(dialog.getByRole("button", { name: "Reintentar" }));
  expect(await dialog.findByRole("textbox", { name: "Nombre" })).toHaveValue(
    "Unsaved draft",
  );
  fireEvent.click(
    dialog.getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith([
      { id: "c1", version: 3, data: { name: "Unsaved draft" } },
    ]),
  );
});

it("unlinks explicitly without deleting and respects readonly", async () => {
  const changed = mount([{ id: "c1" }]);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: /Desvincular Ana/ }),
  );
  expect(changed).toHaveBeenCalledWith([]);
  expect(
    vi
      .mocked(api)
      .mock.calls.every(([, method]) => !method || method === "GET"),
  ).toBe(true);
  cleanup();
  mount([{ id: "c1" }], true);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  expect(
    await screen.findByRole("button", { name: /Desvincular Ana/ }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Crear relacionado" }),
  ).toBeDisabled();
});
it("loads one visible page and keeps unvisited rows when unlinking", async () => {
  const original = Array.from({ length: 21 }, (_, index) => ({
    id: `c${index + 1}`,
  }));
  const changed = mount(original);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await screen.findAllByRole("button", { name: /Desvincular Ana/ });
  expect(
    vi.mocked(api).mock.calls.filter(([path]) => path.startsWith("/records/")),
  ).toHaveLength(10);
  fireEvent.click(
    screen.getByRole("button", { name: "Siguiente", exact: true }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/records/clients/c20", "GET", undefined, {
      signal: expect.any(AbortSignal),
    }),
  );
  fireEvent.click(
    (await screen.findAllByRole("button", { name: /Desvincular Ana/ }))[0],
  );
  expect(changed).toHaveBeenLastCalledWith(
    original.filter((row) => row.id !== "c11"),
  );
});
it("edits a genuine inline subform without a nested native form and stages invalid fields", async () => {
  const changed = mount([], false, {
    relationPresentation: "subform",
    relationFields: [],
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear relacionado" }));
  const name = await screen.findByLabelText(/Nombre/);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.querySelectorAll("form")).toHaveLength(1);
  expect(name).not.toBe(screen.getByLabelText("Parent name"));
  expect(screen.queryByLabelText("Código")).not.toBeInTheDocument();
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith([
      expect.objectContaining({ __errors: ["Nombre: obligatorio"] }),
    ]),
  );
  fireEvent.change(name, { target: { value: "Inline" } });
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith([{ data: { name: "Inline" } }]),
  );
  expect(
    vi
      .mocked(api)
      .mock.calls.every(([, method]) => !method || method === "GET"),
  ).toBe(true);
});

it("allows editing an unsaved new row when only creation is enabled", async () => {
  mount([{ data: { name: "Draft" } }, { id: "c1" }], false, {
    relationAllowEdit: false,
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Editar Draft" })).toBeEnabled(),
  );
  expect(
    await screen.findByRole("button", { name: "Editar Ana" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Editar Draft" }));
  expect(await screen.findByLabelText(/Nombre/)).toHaveValue("Draft");
});
it("isolates child modal submission from the parent form", async () => {
  const parentSubmit = vi.fn();
  mount([], false, {}, parentSubmit);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear relacionado" }));
  const input = await screen.findByLabelText(/Nombre/);
  fireEvent.submit(input.closest("form")!);
  expect(parentSubmit).not.toHaveBeenCalled();
});

it("switches between unsaved inline rows without resetting the active draft", async () => {
  const changed = mount(
    [{ data: { name: "First" } }, { data: { name: "Second" } }],
    false,
    { relationPresentation: "subform" },
  );
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Editar First" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Editar First" }));
  expect(await screen.findByLabelText(/Nombre/)).toHaveValue("First");
  fireEvent.click(screen.getByRole("button", { name: "Editar Second" }));
  await waitFor(() =>
    expect(screen.getByLabelText(/Nombre/)).toHaveValue("Second"),
  );
  fireEvent.change(screen.getByLabelText(/Nombre/), {
    target: { value: "Updated" },
  });
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith([
      { data: { name: "First" } },
      { data: { name: "Updated" } },
    ]),
  );
});

it("closes an inline draft when its row is replaced by another draft", async () => {
  const client = createStudioQueryClient();
  const changed = vi.fn();
  let replaceRows!: (rows: Array<{ data?: Record<string, unknown> }>) => void;
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/objects/clients"
      ? { data: child }
      : { data: { id: path.split("/").at(-1), name: "Ana", _version: 3 } },
  );
  function Harness() {
    const [value, setValue] = useState([{ data: { name: "Draft" } }]);
    replaceRows = setValue;
    return (
      <QueryClientProvider client={client}>
        <RelatedRecordEditor
          fieldName="clients"
          value={value}
          config={{
            collectionRelationTarget: "clients",
            relationPresentation: "subform",
            multiple: true,
          }}
          setFieldValue={(_field, next) => {
            setValue(next as Array<{ data?: Record<string, unknown> }>);
            changed(next);
          }}
        />
      </QueryClientProvider>
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  const edit = await screen.findByRole("button", { name: "Editar Draft" });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  expect(await screen.findByLabelText(/Nombre/)).toHaveValue("Draft");

  act(() => replaceRows([{ data: { name: "Replacement" } }]));

  await waitFor(() =>
    expect(screen.queryByLabelText(/Nombre/)).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Replacement")).toBeInTheDocument();
});
