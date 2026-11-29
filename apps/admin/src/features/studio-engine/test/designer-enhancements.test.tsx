// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  act,
  cleanup,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { render } from "./studio-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import DynamicForm from "../dynamic-form";
import { RelationField } from "../fields";
import { CollectionRelationPicker } from "../collection-relation-picker";
import { createStudioQueryClient } from "../studio-query-cache";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount(child: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {child}
    </QueryClientProvider>,
  );
}
it("calculates chained values live and validates conditional required fields before submit", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const object: StudioObject = {
    name: "estimates",
    label: "Estimaciones",
    description: "",
    config: makeConfig({
      quantity: { type: "Number", label: "Cantidad", defaultValue: 2 },
      price: { type: "Number", label: "Precio", defaultValue: 5 },
      total: {
        type: "Number",
        label: "Total",
        config: { formula: { op: "product", fields: ["quantity", "price"] } },
      },
      approved: { type: "Toggle", label: "Aprobado" },
      reason: {
        type: "Textbox",
        label: "Motivo",
        config: {
          visibleWhen: { field: "approved", op: "eq", value: true },
          requiredWhen: { field: "approved", op: "eq", value: true },
        },
      },
    }),
  };
  mount(<DynamicForm object={object} onSave={save} />);
  const quantity = await screen.findByRole("spinbutton", { name: "Cantidad" });
  expect(
    (screen.getByRole("spinbutton", { name: "Total" }) as HTMLInputElement)
      .value,
  ).toBe("10");
  fireEvent.change(quantity, { target: { value: "4" } });
  await waitFor(() =>
    expect(
      (screen.getByRole("spinbutton", { name: "Total" }) as HTMLInputElement)
        .value,
    ).toBe("20"),
  );
  fireEvent.click(screen.getByRole("switch", { name: "Aprobado" }));
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await screen.findByText("Motivo: obligatorio");
  expect(save).not.toHaveBeenCalled();
  fireEvent.input(screen.getByRole("textbox", { name: "Motivo" }), {
    target: { value: "Aceptado" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        quantity: 4,
        total: 20,
        approved: true,
        reason: "Aceptado",
      }),
    ),
  );
});
it("relation selector requests later pages and preserves multiple choices while searching", async () => {
  const fetcher = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/chosen"))
      return new Response(
        JSON.stringify({ data: { id: "chosen", name: "Empresa elegida" } }),
        { status: 200 },
      );
    const page = Number(url.searchParams.get("page") ?? 1);
    const data =
      page === 1
        ? Array.from({ length: 20 }, (_, i) => ({
            id: `id_${i}`,
            name: `Empresa ${i}`,
          }))
        : [{ id: "later", name: "Empresa posterior" }];
    return new Response(JSON.stringify({ data, total: 21 }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  const setFieldValue = vi.fn();
  mount(
    <>
      <label id="accounts_label">Empresas</label>
      <RelationField
        fieldName="accounts"
        config={{ relation: "accounts", multiple: true }}
        value={["chosen"]}
        setFieldValue={setFieldValue}
      />
    </>,
  );
  await screen.findByRole("button", { name: "Empresa 0" });
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await screen.findByRole("button", { name: "Empresa posterior" });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(
    screen.getByRole("button", { name: "Empresa posterior" }),
  ).toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: "Empresa posterior" }),
  );
  expect(setFieldValue).toHaveBeenCalledWith("accounts", ["chosen", "later"]);
  fireEvent.change(screen.getByRole("textbox", { name: "Empresas" }), {
    target: { value: "Nueva" },
  });
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url]) => url.includes("q=Nueva") && url.includes("page=1"),
      ),
    ).toBe(true),
  );
});
it.each([
  { Picker: RelationField, popover: false, optionRole: "button" },
  { Picker: CollectionRelationPicker, popover: true, optionRole: "option" },
])(
  "discards unavailable relationship options (popover: $popover)",
  async ({ Picker, popover, optionRole }) => {
    const client = createStudioQueryClient();
    const target = "hubspot_contacts";
    const previous = {
      data: [{ id: "41", firstname: "Previous contact" }],
      total: 21,
    };
    const current = {
      data: [{ id: "42", firstname: "Current contact" }],
      total: 1,
    };
    const reads = vi
      .fn()
      .mockImplementationOnce(() => Response.json(previous))
      .mockImplementationOnce(() =>
        Response.json({ error: "Temporary failure" }, { status: 503 }),
      )
      .mockImplementationOnce(() =>
        Response.json(
          {
            error: {
              code: "HUBSPOT_CONNECTION_UNAVAILABLE",
              message: "Connection unavailable",
            },
          },
          { status: 409 },
        ),
      )
      .mockImplementationOnce(() =>
        Response.json({ error: "Temporary failure" }, { status: 503 }),
      )
      .mockImplementationOnce(() => Response.json(current));
    vi.stubGlobal("fetch", reads);
    const setFieldValue = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <label id="contact_label" htmlFor="contact">
          Contacto
        </label>
        <Picker
          fieldName="contact"
          config={{ relation: target, collectionRelationTarget: target }}
          setFieldValue={setFieldValue}
        />
      </QueryClientProvider>,
    );
    if (popover)
      fireEvent.click(screen.getByRole("combobox", { name: "Contacto" }));
    expect(
      await screen.findByRole(optionRole, { name: "Previous contact" }),
    ).toBeVisible();
    const { queryKey } = client
      .getQueryCache()
      .find({ queryKey: ["relation-options"], exact: false })!;
    const savedPage = [...queryKey.slice(0, -1), 2];
    client.setQueryData(savedPage, previous);
    const refresh = () =>
      act(async () => client.invalidateQueries({ queryKey }));
    await refresh();
    expect(await screen.findByText("Temporary failure")).toBeVisible();
    expect(
      screen.getByRole(optionRole, { name: "Previous contact" }),
    ).toBeVisible();
    await refresh();
    expect(await screen.findByText("Connection unavailable")).toBeVisible();
    expect(
      screen.queryByRole(optionRole, { name: "Previous contact" }),
    ).not.toBeInTheDocument();
    expect(client.getQueryData(savedPage)).toBeUndefined();
    await refresh();
    expect(await screen.findByText("Temporary failure")).toBeVisible();
    expect(
      screen.queryByRole(optionRole, { name: "Previous contact" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    fireEvent.click(
      await screen.findByRole(optionRole, { name: "Current contact" }),
    );
    expect(setFieldValue).toHaveBeenCalledExactlyOnceWith("contact", "42");
  },
);

it("clears other active searches when HubSpot disconnects", async () => {
  const client = createStudioQueryClient();
  const target = "hubspot_contacts";
  const previous = {
    data: [{ id: "41", firstname: "Previous contact" }],
    total: 1,
  };
  const other = {
    data: [{ id: "7", firstname: "Unrelated record" }],
    total: 1,
  };
  const pending = Promise.withResolvers<Response>();
  let unfilteredReads = 0;
  let pendingSignal: AbortSignal | null | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: string, init?: RequestInit) => {
      const url = new URL(request, "http://localhost");
      if (!url.pathname.endsWith(`/${target}`)) return Response.json(other);
      if (!url.searchParams.get("q") && ++unfilteredReads === 2) {
        pendingSignal = init?.signal;
        return pending.promise;
      }
      return url.searchParams.get("q")
        ? Response.json(
            {
              error: {
                code: "HUBSPOT_CONNECTION_UNAVAILABLE",
                message: "Connection unavailable",
              },
            },
            { status: 409 },
          )
        : Response.json(previous);
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <label id="first_label" htmlFor="first">
        Primer contacto
      </label>
      <RelationField fieldName="first" config={{ relation: target }} />
      <label id="second_label" htmlFor="second">
        Segundo contacto
      </label>
      <RelationField fieldName="second" config={{ relation: target }} />
      <label id="other_label" htmlFor="other">
        Otro registro
      </label>
      <RelationField
        fieldName="other"
        config={{ relation: "other_collection" }}
      />
    </QueryClientProvider>,
  );
  expect(
    await screen.findAllByRole("button", { name: "Previous contact" }),
  ).toHaveLength(2);
  const { queryKey } = client.getQueryCache().find({
    queryKey: ["relation-options", undefined, undefined, target],
    exact: false,
  })!;
  try {
    await act(async () => {
      void client.invalidateQueries({ queryKey });
    });
    await waitFor(() => expect(pendingSignal?.aborted).toBe(false));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Segundo contacto" }),
      {
        target: { value: "Ana" },
      },
    );
    await waitFor(() =>
      expect(screen.getAllByText("Connection unavailable")).toHaveLength(2),
    );
    expect(pendingSignal?.aborted).toBe(true);
  } finally {
    await act(async () => pending.resolve(Response.json(previous)));
  }
  expect(
    screen.queryByRole("button", { name: "Previous contact" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Unrelated record" }),
  ).toBeVisible();
});

it("closes an open relationship picker when the field becomes read-only", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        data: [{ id: "42", name: "Current contact" }],
        total: 1,
      }),
    ),
  );
  const client = createStudioQueryClient();
  const setFieldValue = vi.fn();
  const field = (readOnly: boolean) => (
    <QueryClientProvider client={client}>
      <label id="contact_label" htmlFor="contact">
        Contacto
      </label>
      <CollectionRelationPicker
        fieldName="contact"
        readOnly={readOnly}
        config={{ collectionRelationTarget: "hubspot_contacts" }}
        setFieldValue={setFieldValue}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(field(false));
  fireEvent.click(screen.getByRole("combobox", { name: "Contacto" }));
  expect(
    await screen.findByRole("option", { name: "Current contact" }),
  ).toBeVisible();
  rerender(field(true));
  expect(screen.getByRole("combobox", { name: "Contacto" })).toBeDisabled();
  expect(
    screen.queryByRole("option", { name: "Current contact" }),
  ).not.toBeInTheDocument();
  expect(setFieldValue).not.toHaveBeenCalled();
  rerender(field(false));
  expect(screen.getByRole("combobox", { name: "Contacto" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

it.each([
  { Picker: RelationField, popover: false, optionRole: "button", status: 404 },
  {
    Picker: CollectionRelationPicker,
    popover: true,
    optionRole: "option",
    status: 403,
  },
  {
    Picker: CollectionRelationPicker,
    popover: true,
    optionRole: "option",
    status: 409,
  },
])(
  "keeps the selected relationship and updates its label after HTTP $status",
  async ({ Picker, popover, optionRole, status }) => {
    const client = createStudioQueryClient();
    const target = "contacts";
    const first = { id: "41", name: "Previous contact" };
    const second = { id: "42", name: "Other contact" };
    const setFieldValue = vi.fn();
    const readFirst = vi
      .fn()
      .mockImplementationOnce(() => Response.json({ data: first }))
      .mockImplementationOnce(() =>
        Response.json({ error: "Temporary failure" }, { status: 503 }),
      )
      .mockImplementationOnce(() =>
        Response.json(
          {
            error:
              status === 409
                ? {
                    code: "HUBSPOT_CONNECTION_UNAVAILABLE",
                    message: "Record unavailable",
                  }
                : "Record unavailable",
          },
          { status },
        ),
      )
      .mockImplementationOnce(() =>
        Response.json({ error: "Temporary failure" }, { status: 503 }),
      )
      .mockImplementationOnce(() =>
        Response.json({ data: { ...first, name: "Restored contact" } }),
      );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: string) => {
        const url = new URL(request, "http://localhost");
        if (url.pathname.endsWith(`/${target}/${first.id}`)) return readFirst();
        if (url.pathname.endsWith(`/${target}/${second.id}`))
          return Response.json({ data: second });
        return Response.json({ data: [first, second], total: 2 });
      }),
    );
    function Field() {
      const [value, setValue] = React.useState<string[]>([second.id]);
      return (
        <>
          <label id="contacts_label" htmlFor="contacts">
            Contactos
          </label>
          <Picker
            fieldName="contacts"
            value={value}
            config={{
              relation: target,
              collectionRelationTarget: target,
              multiple: true,
            }}
            setFieldValue={(field, next) => {
              setFieldValue(field, next);
              setValue(next as string[]);
            }}
          />
        </>
      );
    }
    render(
      <QueryClientProvider client={client}>
        <Field />
      </QueryClientProvider>,
    );
    if (popover)
      fireEvent.click(screen.getByRole("combobox", { name: "Contactos" }));
    fireEvent.click(await screen.findByRole(optionRole, { name: first.name }));
    if (popover)
      fireEvent.click(screen.getByRole("combobox", { name: "Contactos" }));
    await screen.findByRole("button", { name: `Quitar ${first.name}` });
    await waitFor(() => expect(readFirst).toHaveBeenCalledTimes(1));
    const refresh = () =>
      act(async () =>
        client.invalidateQueries({ queryKey: ["relation-selected"] }),
      );
    await refresh();
    expect(
      screen.getByRole("button", { name: `Quitar ${first.name}` }),
    ).toBeVisible();
    await refresh();
    expect(readFirst).toHaveBeenCalledTimes(3);
    const unavailable = () =>
      screen.findByRole("button", { name: /Quitar Registro no disponible/ });
    expect(await unavailable()).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: `Quitar ${first.name}` }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Quitar ${second.name}` }),
    ).toBeVisible();
    await refresh();
    expect(readFirst).toHaveBeenCalledTimes(4);
    expect(await unavailable()).toBeVisible();
    await refresh();
    expect(
      await screen.findByRole("button", { name: "Quitar Restored contact" }),
    ).toBeVisible();
    expect(setFieldValue).toHaveBeenCalledExactlyOnceWith("contacts", [
      second.id,
      first.id,
    ]);
  },
);

it("preserves untouched single and multiple relationships when editing another field", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://localhost").pathname;
      const id = path.split("/").at(-1)!;
      return Response.json(
        id === "accounts"
          ? { data: [{ id: "a3", name: "Otra empresa" }], total: 1 }
          : { data: { id, name: `Empresa ${id}` } },
      );
    }),
  );
  const save = vi.fn().mockResolvedValue(undefined);
  const object: StudioObject = {
    name: "related_edit",
    label: "Edición",
    description: "",
    config: makeConfig({
      name: { type: "Textbox", label: "Nombre" },
      account: {
        type: "Dropdown",
        label: "Empresa",
        options: [],
        config: { relation: "accounts" },
      },
      partners: {
        type: "Dropdown",
        label: "Aliados",
        options: [{ value: "opcion_1", label: "Opción inicial" }],
        config: { relation: "accounts", multiple: true },
      },
    }),
  };
  mount(
    <DynamicForm
      object={object}
      values={{
        id: "record_1",
        name: "Anterior",
        account: "a1",
        partners: ["a1", "a2"],
      }}
      onSave={save}
    />,
  );
  await screen.findByRole("button", { name: "Quitar Empresa a2" });
  expect(
    screen.getAllByRole("button", { name: "Quitar Empresa a1" }),
  ).toHaveLength(2);
  fireEvent.input(screen.getByRole("textbox", { name: "Nombre" }), {
    target: { value: "Actualizado" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      name: "Actualizado",
      account: "a1",
      partners: ["a1", "a2"],
    }),
  );
  fireEvent.click(
    screen.getAllByRole("button", { name: "Quitar Empresa a1" })[0],
  );
  fireEvent.click(screen.getByRole("button", { name: "Quitar Empresa a2" }));
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({
      name: "Actualizado",
      account: null,
      partners: ["a1"],
    }),
  );
});
