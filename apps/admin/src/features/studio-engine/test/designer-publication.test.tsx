// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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
  config: makeConfig({ name: { type: "Textbox", label: "Nombre" } }),
};

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
});

function mountDesigner(initial = object, firstPublication?: Promise<void>) {
  let stored = initial;
  const publications: (StudioObject & {
    migration: { rename: Record<string, string>; drop: string[] };
  })[] = [];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/objects/estimates/preview") {
      const { migration } = JSON.parse(String(init?.body));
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
      return Response.json({ data: { valid: true, changed: 0, total: 0 } });
    }
    if (path === "/api/objects/estimates" && init?.method === "PUT") {
      const { migration, ...body } = JSON.parse(String(init.body));
      publications.push({ ...body, migration });
      if (publications.length === 1) await firstPublication;
      if (body.version !== stored.version) {
        return Response.json(
          { error: "Otra persona cambió la estructura. Recarga el diseñador." },
          { status: 409 },
        );
      }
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
      if (body.version !== stored.version || body.targetVersion !== 1) {
        return Response.json({ error: "Version conflict" }, { status: 409 });
      }
      stored = { ...object, version: body.version + 1 };
      return Response.json({ data: stored });
    }
    return Response.json({ data: [stored] });
  });
  const saved = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const editor = (value: StudioObject) => (
    <QueryClientProvider client={client}>
      <Designer object={value} onSaved={saved} />
    </QueryClientProvider>
  );
  setStudioRuntime({ embedded: true, tenantId: 1, transport });
  const { rerender } = render(editor(initial));
  return {
    saved,
    publications,
    updateFromCatalog(value: StudioObject) {
      stored = value;
      rerender(editor(value));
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
  const { saved, publications, updateFromCatalog } = mountDesigner();
  addField("Número", "quantity");
  updateFromCatalog({ ...object, version: 2 });
  publish();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Recarga el diseñador",
  );
  expect(publications[0].version).toBe(1);
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByText("2 campos · v 1")).toBeInTheDocument();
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
