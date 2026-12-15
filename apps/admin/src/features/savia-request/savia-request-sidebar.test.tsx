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
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { AppServices } from "@/app-services";
import { rotateSessionScope } from "@/auth/session-scope";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import { SaviaRequestProvider } from "./savia-request-provider";
import { SaviaRequestSidebar } from "./savia-request-sidebar";
import type { RequestFlow } from "./types";

import {
  requestClientFixture,
  requestFixturePermissions,
} from "./test/request-client-fixture";

vi.mock("ra-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ra-core")>()),
  useCanAccess: () => ({ canAccess: true, isPending: false }),
  usePermissions: () => ({ permissions: requestFixturePermissions }),
}));

const autos: RequestFlow = {
  id: "autos",
  name: "Autos",
  folderPath: "Cotizaciones/Autos",
  description: "Cotiza autos.",
  input: {},
  variables: [],
  versions: [],
  steps: [
    {
      id: "cotizar",
      name: "Cotizar auto",
      url: "https://provider.test/autos",
      method: "POST",
      headers: {},
      body: "{}",
      pre: "",
      post: "",
    },
  ],
};

const hogar: RequestFlow = {
  ...autos,
  id: "hogar",
  name: "Hogar",
  folderPath: "Cotizaciones/Propiedades",
  steps: [{ ...autos.steps[0], id: "cotizar-hogar", name: "Cotizar hogar" }],
};

function Selection() {
  const location = useLocation();
  return <output data-testid="selection">{location.search}</output>;
}

function renderSidebar({
  initialFlows = [autos, hogar],
  initialFolders = [
    "Cotizaciones",
    "Cotizaciones/Autos",
    "Cotizaciones/Propiedades",
  ],
  flowReadError,
  flowDetailReadError,
}: {
  initialFlows?: RequestFlow[];
  initialFolders?: string[];
  flowReadError?: Error;
  flowDetailReadError?: { id: string; error: Error };
} = {}) {
  let flows = [...initialFlows];
  let folders = [...initialFolders];
  const get = vi.fn(async (path: string) => {
    if (path.endsWith("/flows")) {
      if (flowReadError) throw flowReadError;
      return flows.map(({ id, name, folderPath, steps }) => ({
        id,
        name,
        folderPath,
        steps,
      }));
    }
    if (path.endsWith("/folders")) {
      return folders;
    }
    if (
      flowDetailReadError &&
      path.endsWith(`/flows/${flowDetailReadError.id}`)
    )
      throw flowDetailReadError.error;
    const created = flows.find(
      (item) =>
        item.id.startsWith("request-") && path.endsWith("/flows/" + item.id),
    );
    if (created) return created;
    if (path.endsWith("/flows/autos")) return autos;
    if (path.endsWith("/flows/hogar")) return hogar;
    throw new Error(`Ruta inesperada: ${path}`);
  });
  const post = vi.fn(async (_path: string, body: { path: string }) => {
    const path = body.path
      .split("/")
      .map((part) => part.trim())
      .join("/");
    folders = [...folders, path];
    return { path };
  });
  const request = vi.fn(async (_path: string, options: { body?: string }) => {
    const { path } = JSON.parse(options.body ?? "{}") as { path: string };
    folders = folders.filter(
      (candidate) => candidate !== path && !candidate.startsWith(`${path}/`),
    );
    return { ok: true };
  });
  const put = vi.fn(async (_path: string, draft: RequestFlow) => {
    if (draft.id?.startsWith("request-")) flows.push(draft);
    return { ok: true };
  });
  render(
    <SidebarProvider>
      <MemoryRouter initialEntries={["/savia-request?flow=autos&step=0"]}>
        <AppServicesProvider
          services={
            {
              apiClient: requestClientFixture({
                get,
                post,
                put,
                request,
              }),
            } as unknown as AppServices
          }
        >
          <SaviaRequestProvider>
            <SaviaRequestSidebar />
            <Selection />
          </SaviaRequestProvider>
        </AppServicesProvider>
      </MemoryRouter>
    </SidebarProvider>,
  );
  return { get, post, put, request };
}

function transferData(flowId: string) {
  return {
    effectAllowed: "move",
    dropEffect: "move",
    setData: vi.fn(),
    getData: (type: string) =>
      type === "application/x-savia-request-flow" ? flowId : "",
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SaviaRequestSidebar", () => {
  it("targets the clicked nested folder without opening it or changing the selected flow", async () => {
    const user = userEvent.setup();
    const { put } = renderSidebar();
    const folder = await screen.findByRole("button", { name: "Propiedades" });
    expect(folder).toHaveAttribute("aria-expanded", "false");
    await user.click(
      screen.getByRole("button", {
        name: "Nuevo request en Cotizaciones/Propiedades",
      }),
    );
    expect(screen.getByLabelText("Carpeta")).toHaveValue(
      "Cotizaciones/Propiedades",
    );
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(folder).toHaveAttribute("aria-expanded", "false");
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByTestId("selection")).toHaveTextContent("flow=autos");
  });

  it("creates an independent blank request in the selected folder without running it", async () => {
    const user = userEvent.setup();
    const { put, post } = renderSidebar();
    await screen.findAllByRole("button", { name: "Autos" });
    const create = screen.getByRole("button", { name: "Nuevo request" });
    await user.click(create);
    expect(
      screen.getByRole("button", { name: "Crear request" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(put).not.toHaveBeenCalled();
    await user.click(create);
    await user.type(
      screen.getByLabelText("Nombre del request"),
      "Consultar ciudades",
    );
    await user.selectOptions(
      screen.getByLabelText("Carpeta"),
      "Cotizaciones/Propiedades",
    );
    await user.click(screen.getByRole("button", { name: "Crear request" }));
    await waitFor(() =>
      expect(screen.getByTestId("selection")).toHaveTextContent(
        "flow=request-",
      ),
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][1]).toMatchObject({
      name: "Consultar ciudades",
      folderPath: "Cotizaciones/Propiedades",
      variables: [],
      steps: [
        {
          name: "Consultar ciudades",
          method: "GET",
          url: "https://",
          body: "",
        },
      ],
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("filters the contextual tree and updates the shared flow selection", async () => {
    const user = userEvent.setup();
    renderSidebar();

    expect(
      await screen.findByRole("navigation", { name: "Flows de Savia Request" }),
    ).toBeVisible();
    await user.type(
      screen.getByRole("searchbox", { name: "Buscar flows" }),
      "hog",
    );
    expect(
      screen.queryByRole("button", { name: "Autos" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hogar" }));

    await waitFor(() =>
      expect(screen.getByTestId("selection")).toHaveTextContent(
        "?flow=hogar&step=0",
      ),
    );
  });

  it("matches search terms in any order and offers keyboard clearing and empty feedback", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const search = await screen.findByRole("searchbox", {
      name: "Buscar flows",
    });

    await user.type(search, "auto cotizar post");
    expect(
      screen.getAllByRole("button", { name: "Autos" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Hogar" }),
    ).not.toBeInTheDocument();
    expect(
      within(
        screen.getByRole("navigation", { name: "Flows de Savia Request" }),
      ).getByRole("status"),
    ).toHaveTextContent("1 flow, 2 carpetas");

    await user.clear(search);
    await user.type(search, "no existe");
    expect(
      screen.getByText("No encontramos resultados. Prueba con otras palabras."),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("navigation", { name: "Flows de Savia Request" }),
      ).getByRole("status"),
    ).toHaveTextContent("0 flows, 0 carpetas");

    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(
      screen.queryByText(
        "No encontramos resultados. Prueba con otras palabras.",
      ),
    ).not.toBeInTheDocument();
  });

  it("clears search with its labeled button", async () => {
    const user = userEvent.setup();
    renderSidebar();
    const search = await screen.findByRole("searchbox", {
      name: "Buscar flows",
    });
    await user.type(search, "hogar");
    await user.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));

    expect(search).toHaveValue("");
    expect(
      screen.getAllByRole("button", { name: "Autos" }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Propiedades" })).toBeVisible();
  });

  it("keeps folder expansion out of browser storage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const user = userEvent.setup();
    renderSidebar();

    await screen.findByRole("button", { name: "Cotizaciones" });
    await user.click(screen.getByRole("button", { name: "Cotizaciones" }));

    expect(setItem).not.toHaveBeenCalled();
  });

  it("creates a folder from the contextual tree", async () => {
    const user = userEvent.setup();
    const { post } = renderSidebar();

    await user.click(
      await screen.findByRole("button", { name: "Crear carpeta" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
      "Cotizaciones/Nuevos",
    );
    await user.click(screen.getByRole("button", { name: "Crear" }));

    expect(post).toHaveBeenCalledWith("/v1/savia-request/api/folders", {
      path: "Cotizaciones/Nuevos",
    });
    expect(await screen.findByRole("button", { name: "Nuevos" })).toBeVisible();
  });

  it("moves the selected flow into a folder as a draft and explains that it needs saving", async () => {
    renderSidebar();
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Autos" })
          .some((button) => button.getAttribute("aria-current") === "page"),
      ).toBe(true),
    );
    const dataTransfer = transferData("autos");
    const autosFlow = screen
      .getAllByRole("button", { name: "Autos" })
      .find((button) => button.getAttribute("aria-current") === "page")!;
    fireEvent.dragStart(autosFlow, { dataTransfer });
    fireEvent.dragOver(screen.getByRole("button", { name: "Propiedades" }), {
      dataTransfer,
    });
    fireEvent.drop(screen.getByRole("button", { name: "Propiedades" }), {
      dataTransfer,
    });

    expect(
      await screen.findByText(
        "Se movió «Autos» a «Cotizaciones/Propiedades». Guarda los cambios del flow para conservarlo.",
      ),
    ).toBeVisible();
  });

  it("selects a dragged nonselected flow before applying its folder draft", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Autos" })
          .some((button) => button.getAttribute("aria-current") === "page"),
      ).toBe(true),
    );
    await user.click(
      await screen.findByRole("button", { name: "Propiedades" }),
    );
    const hogarButton = await screen.findByRole("button", { name: "Hogar" });
    const dataTransfer = transferData("hogar");
    fireEvent.dragStart(hogarButton, { dataTransfer });
    const autosFolder = screen
      .getAllByRole("button", { name: "Autos" })
      .find((button) => button.hasAttribute("aria-expanded"))!;
    fireEvent.drop(autosFolder, {
      dataTransfer,
    });

    await waitFor(() => {
      expect(screen.getByTestId("selection")).toHaveTextContent(
        "?flow=hogar&step=0",
      );
    });
    expect(
      await screen.findByText(
        "Se movió «Hogar» a «Cotizaciones/Autos». Guarda los cambios del flow para conservarlo.",
      ),
    ).toBeVisible();
  });

  it("does not apply a move when loading the dragged flow fails", async () => {
    const user = userEvent.setup();
    const { get } = renderSidebar({
      flowDetailReadError: {
        id: "hogar",
        error: new Error("Flow read interrupted"),
      },
    });
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: "Autos" })
          .some((button) => button.getAttribute("aria-current") === "page"),
      ).toBe(true),
    );
    await user.click(
      await screen.findByRole("button", { name: "Propiedades" }),
    );
    const dataTransfer = transferData("hogar");
    fireEvent.dragStart(await screen.findByRole("button", { name: "Hogar" }), {
      dataTransfer,
    });
    const autosFolder = screen
      .getAllByRole("button", { name: "Autos" })
      .find((button) => button.hasAttribute("aria-expanded"))!;
    fireEvent.drop(autosFolder, { dataTransfer });

    await waitFor(() =>
      expect(screen.getByTestId("selection")).toHaveTextContent(
        "?flow=hogar&step=0",
      ),
    );
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/v1/savia-request/api/flows/hogar"),
    );
    expect(screen.queryByText(/Se movió «Hogar»/)).not.toBeInTheDocument();
  });

  it("expands a new nested folder using the path returned by the server", async () => {
    const user = userEvent.setup();
    renderSidebar();
    await screen.findByRole("button", { name: "Cotizaciones" });
    await user.click(screen.getByRole("button", { name: "Crear carpeta" }));
    await user.type(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
      "Nuevas / Procesos",
    );
    await user.click(screen.getByRole("button", { name: "Crear" }));

    expect(
      await screen.findByRole("button", { name: "Procesos" }),
    ).toBeVisible();
  });

  it("retries the list read after folder creation succeeds without creating it again", async () => {
    const user = userEvent.setup();
    const { get, post } = renderSidebar();
    const create = post.getMockImplementation()!;
    post.mockImplementationOnce(async (path, body) => {
      const result = await create(path, body);
      get.mockRejectedValueOnce(new Error("Navigation interrupted"));
      return result;
    });
    await screen.findByRole("button", { name: "Cotizaciones" });
    await user.click(screen.getByRole("button", { name: "Crear carpeta" }));
    await user.type(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
      "Nuevas",
    );
    await user.click(screen.getByRole("button", { name: "Crear" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La carpeta se creó, pero no pudimos actualizar la lista.",
    );
    await user.click(screen.getByRole("button", { name: "Actualizar lista" }));
    expect(await screen.findByRole("button", { name: "Nuevas" })).toBeVisible();
    expect(post).toHaveBeenCalledOnce();
  });

  it("drops the previous principal's folder draft and ignores its late save error", async () => {
    const user = userEvent.setup();
    const { post } = renderSidebar();
    let rejectSave!: (cause: Error) => void;
    post.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectSave = reject;
      }),
    );
    await screen.findByRole("button", { name: "Cotizaciones" });
    await user.click(screen.getByRole("button", { name: "Crear carpeta" }));
    await user.type(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
      "Carpeta de prueba",
    );
    await user.click(screen.getByRole("button", { name: "Crear" }));
    expect(post).toHaveBeenCalledOnce();

    await act(async () => rotateSessionScope("principal-change"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Crear carpeta" }),
      ).toBeEnabled(),
    );
    expect(
      screen.queryByRole("textbox", { name: "Ruta de la carpeta" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Crear carpeta" }));
    await user.type(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
      "Carpeta nueva",
    );
    await act(async () => rejectSave(new Error("Save interrupted")));

    expect(
      screen.getByRole("textbox", { name: "Ruta de la carpeta" }),
    ).toHaveValue("Carpeta nueva");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows folders created by the API even when they have no flows", async () => {
    renderSidebar({ initialFlows: [], initialFolders: ["Vacías"] });

    expect(await screen.findByRole("button", { name: "Vacías" })).toBeVisible();
  });

  it("shows a failed catalog read without announcing an empty sidebar", async () => {
    renderSidebar({
      initialFolders: [],
      flowReadError: new Error("Navigation interrupted"),
    });
    expect(
      await screen.findByText("No pudimos cargar los flows."),
    ).toBeVisible();
    expect(screen.queryByText("No hay flows todavía.")).not.toBeInTheDocument();
  });

  it("opens the secretos screen from the sidebar", async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(await screen.findByRole("button", { name: "Secretos" }));

    expect(await screen.findByTestId("selection")).toHaveTextContent(
      "?view=secretos",
    );
    expect(screen.getByRole("button", { name: "Secretos" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("deletes an empty folder after confirmation", async () => {
    const user = userEvent.setup();
    const { request } = renderSidebar({
      initialFlows: [],
      initialFolders: ["Vacías"],
    });

    await screen.findByRole("button", { name: "Vacías" });
    await user.click(
      screen.getByRole("button", { name: "Eliminar carpeta Vacías" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Eliminar" }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/v1/savia-request/api/folders", {
        method: "DELETE",
        body: JSON.stringify({ path: "Vacías" }),
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(
      screen.queryByRole("button", { name: "Vacías" }),
    ).not.toBeInTheDocument();
  });

  it("closes a folder deletion awaiting confirmation after a principal change", async () => {
    const user = userEvent.setup();
    const { request } = renderSidebar({ initialFolders: ["Vacías"] });
    await user.click(
      await screen.findByRole("button", { name: "Eliminar carpeta Vacías" }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /Eliminar la carpeta «Vacías»/,
    );

    await act(async () => rotateSessionScope("principal-change"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
});
