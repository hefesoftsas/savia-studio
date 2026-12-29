// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
import Designer from "../designer";
import { setStudioRuntime } from "../runtime";
import { render } from "./studio-test-render";

const object: StudioObject = {
  name: "estimates",
  label: "Estimaciones",
  description: "",
  version: 1,
  created_at: "2026-01-01T00:00:00.000Z",
  config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
};
const versionConflict = () =>
  Response.json(
    {
      code: "SCHEMA_VERSION_CONFLICT",
      error: "Otra persona cambió la estructura. Recarga el diseñador.",
    },
    { status: 409 },
  );

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
});

function mountDesigner(
  initial = object,
  firstPublication?: Promise<void>,
  presentationOnly?: boolean,
  reviewDetails?: () => object,
) {
  let stored = initial;
  const stale = (candidate: StudioObject) =>
    candidate.version !== stored.version ||
    (candidate.created_at !== undefined &&
      candidate.created_at !== stored.created_at);
  const catalogReload = vi.fn(async () => Response.json({ data: [stored] }));
  const previewVersions: number[] = [];
  const publications: (StudioObject & {
    migration: { rename: Record<string, string>; drop: string[] };
  })[] = [];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects/estimates/preview") {
      const { migration, object: candidate } = JSON.parse(String(init?.body));
      previewVersions.push(candidate.version);
      if (stale(candidate)) return versionConflict();
      if (
        Object.keys(migration.rename).some(
          (field) => !stored.config.fields[field],
        )
      ) {
        return Response.json(
          { error: "Mapeo de renombrado inválido." },
          { status: 422 },
        );
      }
      return Response.json({
        data: {
          valid: true,
          changed: 0,
          total: 250,
          presentationOnly,
          ...reviewDetails?.(),
        },
      });
    }
    if (path === "/api/objects/estimates" && init?.method === "PUT") {
      const { migration, ...body } = JSON.parse(String(init.body));
      publications.push({ ...body, migration });
      if (publications.length === 1) await firstPublication;
      if (stale(body)) return versionConflict();
      stored = { ...body, version: (stored.version ?? 1) + 1 };
      return Response.json({ data: stored });
    }
    if (path === "/api/objects/estimates/versions") {
      return Response.json({
        data: [stored, object].map((version) => ({
          ...version,
          created_at: "2026-01-01T00:00:00.000Z",
        })),
      });
    }
    if (path === "/api/objects/estimates/restore") {
      const body = JSON.parse(String(init?.body));
      if (stale(body) || body.targetVersion !== 1) return versionConflict();
      stored = { ...object, version: body.version + 1 };
      return Response.json({ data: stored });
    }
    if (path === "/api/objects" && init?.cache === "no-store") {
      return catalogReload();
    }
    return Response.json({ data: [stored] });
  });
  const saved = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const editor = (value: StudioObject) => (
    <QueryClientProvider client={client}>
      <Designer object={value} onSaved={saved} />
    </QueryClientProvider>
  );
  setStudioRuntime({ embedded: true, tenantId: 1, transport });
  const { rerender } = render(editor(initial));
  return {
    catalogReload,
    previewVersions,
    saved,
    publications,
    changeOnServer(value: StudioObject, syncCatalog = false) {
      stored = value;
      if (syncCatalog) rerender(editor(value));
    },
  };
}

function addField(label: string, id: string) {
  fireEvent.change(screen.getByPlaceholderText("mi_campo"), {
    target: { value: id },
  });
  fireEvent.click(screen.getByRole("button", { name: label, exact: true }));
}

function publish() {
  fireEvent.click(screen.getByRole("button", { name: "Publicar formulario" }));
}

it.each([true, false, undefined])(
  "shows the presentation notice only for the reviewed draft when the server reports %s",
  async (presentationOnly) => {
    mountDesigner(object, undefined, presentationOnly);
    fireEvent.click(screen.getByRole("button", { name: "Revisar impacto" }));
    await screen.findByText(/Configuración válida/);
    const notice = () => screen.queryByText(/Solo cambia la presentación/);
    expect(Boolean(notice())).toBe(Boolean(presentationOnly));
    expect(
      Boolean(screen.queryByText(/0 de 250 registros. La migración/)),
    ).toBe(presentationOnly === false);
    expect(Boolean(screen.queryByText(/0 registros cambiarán/))).toBe(
      presentationOnly === undefined,
    );
    addField("Número", "quantity");
    expect(notice()).not.toBeInTheDocument();
    expect(
      screen.queryByText(/La migración actualizará/),
    ).not.toBeInTheDocument();
  },
);

it("publishes successive designs and keeps edits made during a save", async () => {
  const firstPublication = Promise.withResolvers<void>();
  const { saved, publications } = mountDesigner(
    object,
    firstPublication.promise,
  );
  addField("Número", "quantity");
  publish();
  await waitFor(() => expect(publications).toHaveLength(1));

  addField("Moneda", "price");
  firstPublication.resolve();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  publish();
  await waitFor(() => expect(publications).toHaveLength(2));
  expect(publications[1].version).toBe(2);
  expect(Object.keys(publications[1].config.fields)).toEqual([
    "name",
    "quantity",
    "price",
  ]);
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
  expect(screen.getByText("3 campos · v 3")).toBeInTheDocument();
});

it("does not replay a field migration after it has published", async () => {
  const { saved, publications } = mountDesigner();
  addField("Número", "quantity");
  fireEvent.click(screen.getByRole("button", { name: "Eliminar Nombre" }));
  fireEvent.change(screen.getByLabelText("Migrar name a"), {
    target: { value: "quantity" },
  });
  publish();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(publications[0].migration.rename).toEqual({ name: "quantity" });

  addField("Moneda", "price");
  publish();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
  expect(publications[1].migration).toEqual({ rename: {}, drop: [] });
});

it("keeps the draft on its own baseline when the catalog refreshes in the background", async () => {
  const { saved, publications, previewVersions, changeOnServer } =
    mountDesigner();
  addField("Número", "quantity");
  changeOnServer({ ...object, version: 2 }, true);
  publish();

  await screen.findByRole("button", { name: "Recargar y descartar borrador" });
  expect(previewVersions).toEqual([1]);
  expect(publications).toHaveLength(0);
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByText("2 campos · v 1")).toBeInTheDocument();
});

it("reloads the current server design after a write conflict, preserving the draft when reload fails", async () => {
  const firstPublication = Promise.withResolvers<void>();
  const { publications, saved, catalogReload, changeOnServer } = mountDesigner(
    object,
    firstPublication.promise,
  );
  addField("Número", "quantity");
  publish();
  await waitFor(() => expect(publications).toHaveLength(1));
  changeOnServer({
    ...object,
    version: 2,
    config: makeConfig({
      ...object.config.fields,
      reference: { type: "Textbox", label: "Referencia publicada" },
    }),
  });
  firstPublication.resolve();

  const reload = await screen.findByRole("button", {
    name: "Recargar y descartar borrador",
  });
  expect(screen.getByText("2 campos · v 1")).toBeInTheDocument();
  catalogReload.mockResolvedValueOnce(
    Response.json({ error: "Temporary failure" }, { status: 503 }),
  );
  fireEvent.click(reload);
  await screen.findByText(
    "No se pudo recargar el formulario. Tu borrador se conserva.",
  );
  expect(screen.getByText("2 campos · v 1")).toBeInTheDocument();

  fireEvent.click(reload);
  await screen.findByText("Referencia publicada");
  expect(screen.getByText("2 campos · v 2")).toBeInTheDocument();
  expect(publications).toHaveLength(1);
  expect(saved).not.toHaveBeenCalled();
  expect(catalogReload).toHaveBeenCalledTimes(2);

  addField("Moneda", "price");
  publish();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(publications[1].version).toBe(2);
  expect(Object.keys(publications[1].config.fields)).toEqual([
    "name",
    "reference",
    "price",
  ]);
});

it("opens the restored configuration and uses its committed version for the next edit", async () => {
  const initial = {
    ...object,
    version: 2,
    config: makeConfig({
      ...object.config.fields,
      price: { type: "Currency", label: "Precio publicado" },
    }),
  };
  const { saved, publications } = mountDesigner(initial);
  fireEvent.click(screen.getByRole("button", { name: "Versiones" }));
  const restore = await screen.findAllByRole("button", { name: "Restaurar" });
  fireEvent.click(restore[1]);
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole("button", { name: "Diseñar" }));
  addField("Número", "quantity");
  publish();
  await waitFor(() => expect(publications).toHaveLength(1));
  expect(publications[0].version).toBe(3);
  expect(Object.keys(publications[0].config.fields)).toEqual([
    "name",
    "quantity",
  ]);
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
});

it("keeps a restore tied to the original screen and reloads replacement history on request", async () => {
  const initial = { ...object, label: "Diseño original", version: 2 };
  const { saved, changeOnServer } = mountDesigner(initial);
  fireEvent.click(screen.getByRole("button", { name: "Versiones" }));
  await screen.findByText("Versión 2 · Diseño original");

  changeOnServer({
    ...initial,
    label: "Diseño de reemplazo",
    created_at: "2026-02-01T00:00:00.000Z",
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Restaurar" })[1]);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Recargar y descartar borrador",
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Diseñar" })).toHaveAttribute(
      "aria-current",
      "page",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Versiones" }));
  expect(
    await screen.findByText("Versión 2 · Diseño de reemplazo"),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("Versión 2 · Diseño original"),
  ).not.toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
});

it("reviews watched fields before publication and repeats the review if the impact has changed", async () => {
  let count = 250;
  const { saved, publications } = mountDesigner(
    object,
    undefined,
    false,
    () => ({
      changed: count,
      total: count,
      syncRecords: count,
      changedFields: ["name", "quantity"],
      nativeWorkflows: {
        total: 1,
        items: [
          {
            name: "Notify owner",
            watchedFields: ["name"],
            removedFields: ["name"],
          },
        ],
      },
    }),
  );
  addField("Número", "quantity");
  fireEvent.click(screen.getByRole("button", { name: "Eliminar Nombre" }));
  fireEvent.change(screen.getByLabelText("Migrar name a"), {
    target: { value: "quantity" },
  });
  publish();
  const dialog = await screen.findByRole("dialog", {
    name: "Revisar flujos antes de publicar",
  });
  expect(dialog).toHaveTextContent(
    "Registros que se volverán a sincronizar · 250",
  );
  expect(dialog).toHaveTextContent(
    "Campos con nuevos valores · name, quantity",
  );
  expect(dialog).toHaveTextContent("Notify owner · name");
  expect(dialog).toHaveTextContent("campos ausentes en el nuevo diseño · name");
  expect(publications).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(saved).not.toHaveBeenCalled();
  publish();
  const approve = () =>
    screen.findByRole("button", { name: "Publicar sin ejecutar flujos" });
  await approve();
  count++;
  fireEvent.click(await approve());
  await waitFor(() =>
    expect(screen.getByRole("dialog")).toHaveTextContent("sincronizar · 251"),
  );
  expect(publications).toHaveLength(0);
  fireEvent.click(await approve());
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  expect(publications).toHaveLength(1);
});

it.each(["disabled", "restricted"] as const)(
  "asks again when the last visible listener is %s during confirmation",
  async (reason) => {
    let changed = false;
    const { saved, publications } = mountDesigner(
      object,
      undefined,
      false,
      () => ({
        total: changed ? 275 : 250,
        syncRecords: changed ? 275 : 250,
        nativeWorkflows: changed
          ? reason === "disabled"
            ? { total: 0, items: [] }
            : undefined
          : {
              total: 1,
              items: [
                { name: "Notify owner", watchedFields: [], removedFields: [] },
              ],
            },
      }),
    );
    addField("Número", "quantity");
    publish();
    const approve = await screen.findByRole("button", {
      name: "Publicar sin ejecutar flujos",
    });
    changed = true;
    fireEvent.click(approve);
    const dialog = await screen.findByRole("dialog", {
      name: "Revisar cambios antes de publicar",
    });
    expect(dialog).toHaveTextContent("sincronizar · 275");
    expect(dialog).not.toHaveTextContent("Notify owner");
    expect(publications).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publicar" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(publications).toHaveLength(1);
  },
);
