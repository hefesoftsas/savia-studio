// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import userEvent from "@testing-library/user-event";
import SolutionManager from "../solution-manager";
import { api } from "../api";
import { setStudioRuntime } from "../runtime";
vi.mock("../api", () => ({ api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  setStudioRuntime({ embedded: false });
});
const manifest = {
  format: "savia.solution",
  formatVersion: 1,
  id: "service",
  version: "1.0.0",
  label: "Servicios",
  description: "Modelos de servicios",
  requires: [],
  objects: [],
};
const preview = {
  id: "service",
  version: "1.0.0",
  objects: [{ name: "clientes", label: "Clientes", action: "create" }],
  conflicts: [],
  canInstall: true,
};
function setup(installed: null | { enabled: boolean; version: string } = null) {
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/solutions") return { data: [{ manifest, installed }] };
    if (url === "/solutions/activation-preview") return { data: preview };
    return { data: {} };
  });
  const changed = vi.fn();
  render(<SolutionManager onChanged={changed} />);
  return changed;
}
it("keeps package details and secondary actions in contextual tooltips", async () => {
  const user = userEvent.setup();
  setup();

  expect(await screen.findByText("Servicios")).toBeInTheDocument();
  expect(screen.queryByText("Modelos de servicios")).not.toBeInTheDocument();
  const details = screen.getByRole("button", {
    name: "Más información sobre Servicios",
  });
  await user.hover(details);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Modelos de servicios",
  );

  const download = screen.getByRole("button", { name: "Descargar Servicios" });
  expect(download).toHaveTextContent("");
  await user.hover(download);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(
    "Descargar Servicios",
  );
});
it("requires a preview and explicit installation, then refreshes objects", async () => {
  const changed = setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Habilitar Servicios" }),
  );
  await screen.findByText("Clientes");
  expect(api).not.toHaveBeenCalledWith(
    "/solutions/activate",
    expect.anything(),
    expect.anything(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar habilitación" }),
  );
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledWith("/solutions/activate", "POST", manifest);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Paquete instalado",
  );
});

it.each([
  {
    operation: "installation",
    before: "Habilitar Servicios",
    after: "Desactivar Servicios",
    write: "/solutions/activate",
    installed: false,
    success: "Paquete instalado",
  },
  {
    operation: "deactivation",
    before: "Desactivar Servicios",
    after: "Activar Servicios",
    write: "/solutions/service",
    installed: true,
    success: "Paquete desactivado",
  },
])(
  "recovers the catalog without repeating a confirmed $operation",
  async ({ before, after, write, installed, success }) => {
    let committed = false;
    let catalogAvailable = false;
    let installation = installed ? { version: "1.0.0", enabled: true } : null;
    vi.mocked(api).mockImplementation(async (url) => {
      if (url === "/solutions") {
        if (committed && !catalogAvailable)
          throw new Error("Catalog unavailable");
        return { data: [{ manifest, installed: installation }] };
      }
      if (url === "/solutions/activation-preview") return { data: preview };
      if (url === write) {
        committed = true;
        installation = { version: "1.0.0", enabled: !installed };
        return { data: {} };
      }
      throw new Error(`Unexpected API request: ${url}`);
    });
    const changed = vi.fn();
    if (installed)
      changed.mockRejectedValueOnce(new Error("Screens unavailable"));
    render(<SolutionManager onChanged={changed} />);
    fireEvent.click(await screen.findByRole("button", { name: before }));
    if (!installed) {
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirmar habilitación" }),
      );
    }

    const status = "El cambio se guardó. No pudimos actualizar el catálogo.";
    expect(await screen.findByText(status)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: before })).toBeDisabled();
    expect(screen.getByLabelText("Importar JSON")).toBeDisabled();

    const refresh = screen.getByRole("button", { name: "Actualizar catálogo" });
    fireEvent.click(refresh);
    await waitFor(() => expect(refresh).toBeEnabled());
    expect(screen.getByText(status)).toBeVisible();
    expect(screen.getByRole("button", { name: before })).toBeDisabled();

    catalogAvailable = true;
    fireEvent.click(refresh);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(success),
    );
    expect(screen.queryByText(status)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: after })).toBeEnabled();
    expect(screen.getByLabelText("Importar JSON")).toBeEnabled();
    expect(
      vi.mocked(api).mock.calls.filter(([url]) => url === write),
    ).toHaveLength(1);
  },
);
it("drops an imported manifest if the tenant changes while its file is being read", async () => {
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/solutions") return { data: [{ manifest, installed: null }] };
    return { data: preview };
  });
  setStudioRuntime({ embedded: true, tenantId: 1 });
  const before = render(<SolutionManager onChanged={vi.fn()} />);
  await screen.findByRole("button", { name: "Habilitar Servicios" });

  const read = Promise.withResolvers<string>();
  const file = new File([], "package.json", { type: "application/json" });
  const text = vi.fn(() => read.promise);
  Object.defineProperty(file, "text", { value: text });
  fireEvent.change(screen.getByLabelText("Importar JSON"), {
    target: { files: [file] },
  });
  expect(text).toHaveBeenCalledOnce();

  before.unmount();
  setStudioRuntime({ embedded: true, tenantId: 2 });
  render(<SolutionManager onChanged={vi.fn()} />);
  await screen.findByRole("button", { name: "Habilitar Servicios" });
  await act(async () => read.resolve(JSON.stringify(manifest)));

  expect(api).not.toHaveBeenCalledWith(
    "/solutions/activation-preview",
    "POST",
    manifest,
  );
  expect(
    screen.queryByRole("button", { name: "Confirmar habilitación" }),
  ).not.toBeInTheDocument();
});

it.each([
  { leaveFor: "another Studio tab", switchTenant: false, refreshes: 1 },
  { leaveFor: "another tenant", switchTenant: true, refreshes: 0 },
])(
  "refreshes the original workspace $refreshes time(s) when activation finishes after opening $leaveFor",
  async ({ switchTenant, refreshes }) => {
    const activation = Promise.withResolvers<{ data: object }>();
    vi.mocked(api).mockImplementation(async (url) => {
      if (url === "/solutions")
        return { data: [{ manifest, installed: null }] };
      if (url === "/solutions/activation-preview") return { data: preview };
      if (url === "/solutions/activate") return activation.promise;
      throw new Error(`Unexpected API request: ${url}`);
    });
    const changed = vi.fn();
    setStudioRuntime({ embedded: true, tenantId: 1 });
    const before = render(<SolutionManager onChanged={changed} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Habilitar Servicios" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmar habilitación" }),
    );
    expect(api).toHaveBeenCalledWith("/solutions/activate", "POST", manifest);

    before.unmount();
    if (switchTenant) setStudioRuntime({ embedded: true, tenantId: 2 });
    render(<SolutionManager onChanged={vi.fn()} />);
    await screen.findByRole("button", { name: "Habilitar Servicios" });
    await act(async () => activation.resolve({ data: {} }));

    expect(changed).toHaveBeenCalledTimes(refreshes);
    expect(
      vi.mocked(api).mock.calls.filter(([url]) => url === "/solutions"),
    ).toHaveLength(2);
  },
);

it("reviews and explicitly applies a newer catalog package", async () => {
  const nextManifest = { ...manifest, version: "1.1.0" };
  const nextPreview = {
    ...preview,
    version: "1.1.0",
    objects: [{ name: "cotizador", label: "Cotizador", action: "create" }],
  };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/solutions")
      return {
        data: [
          {
            manifest: nextManifest,
            installed: { enabled: true, version: "1.0.0" },
          },
        ],
      };
    if (url === "/solutions/activation-preview") return { data: nextPreview };
    return { data: {} };
  });
  render(<SolutionManager onChanged={vi.fn()} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Actualizar Servicios" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/solutions/activation-preview",
      "POST",
      nextManifest,
    ),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Actualizar paquete" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/solutions/activate",
      "POST",
      nextManifest,
    ),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Paquete actualizado",
  );
});
it("imports the actual JSON, blocks conflicting packages and clears stale previews after invalid input", async () => {
  setup();
  await screen.findByRole("button", { name: "Habilitar Servicios" });
  vi.mocked(api).mockResolvedValueOnce({
    data: {
      ...preview,
      canInstall: false,
      conflicts: ["El objeto clientes pertenece a otro paquete"],
    },
  });
  const file = new File(["{}"], "paquete.json", { type: "application/json" });
  Object.defineProperty(file, "text", {
    value: async () => JSON.stringify(manifest),
  });
  fireEvent.change(screen.getByLabelText("Importar JSON"), {
    target: { files: [file] },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "pertenece a otro paquete",
  );
  expect(
    screen.getByRole("button", { name: "Confirmar habilitación" }),
  ).toBeDisabled();
  expect(api).toHaveBeenCalledWith(
    "/solutions/activation-preview",
    "POST",
    manifest,
  );
  const bad = new File(["bad"], "bad.json");
  Object.defineProperty(bad, "text", { value: async () => "bad" });
  await waitFor(() =>
    expect(screen.getByLabelText("Importar JSON")).not.toBeDisabled(),
  );
  fireEvent.change(screen.getByLabelText("Importar JSON"), {
    target: { files: [bad] },
  });
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("JSON válido"),
  );
  expect(
    screen.queryByRole("button", { name: "Confirmar habilitación" }),
  ).toBeNull();
});
it("rejects oversized uploads before reading or sending them", async () => {
  setup();
  await screen.findByRole("button", { name: "Habilitar Servicios" });
  const text = vi.fn();
  const file = new File([], "large.json");
  Object.defineProperties(file, {
    size: { value: 2 * 1024 * 1024 + 1 },
    text: { value: text },
  });
  fireEvent.change(screen.getByLabelText("Importar JSON"), {
    target: { files: [file] },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("supera 2 MB");
  expect(text).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});
it.each([true, false])(
  "changes enabled=%s while explaining retained data",
  async (enabled) => {
    const user = userEvent.setup();
    const changed = setup({ enabled, version: "1.0.0" });
    await user.hover(
      await screen.findByRole("button", {
        name: "Qué ocurre al activar o desactivar Servicios",
      }),
    );
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "conserva los datos",
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: `${enabled ? "Desactivar" : "Activar"} Servicios`,
      }),
    );
    if (!enabled) {
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirmar habilitación" }),
      );
      expect(api).toHaveBeenCalledWith("/solutions/activate", "POST", manifest);
    } else {
      expect(api).toHaveBeenCalledWith("/solutions/service", "PATCH", {
        enabled: false,
      });
    }
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  },
);
it("keeps a failed installation review available for retry", async () => {
  setup();
  fireEvent.click(
    await screen.findByRole("button", { name: "Habilitar Servicios" }),
  );
  await screen.findByText("Clientes");
  vi.mocked(api).mockRejectedValueOnce(new Error("Permisos insuficientes"));
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar habilitación" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Permisos insuficientes",
  );
  expect(
    screen.getByRole("button", { name: "Confirmar habilitación" }),
  ).not.toBeDisabled();
});
it.each([false, true])(
  "downloads the catalog manifest even when installed=%s",
  async (installed) => {
    const user = userEvent.setup();
    setup(installed ? { enabled: true, version: "0.0.0" } : null);
    const blobs: Blob[] = [];
    const create = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation((blob) => {
        blobs.push(blob as Blob);
        return "blob:test";
      });
    const revoke = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    try {
      await screen.findByRole("button", { name: "Descargar Servicios" });
      fireEvent.click(
        screen.getByRole("button", { name: "Descargar Servicios" }),
      );
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      expect(blobs[0].type).toBe("application/json");
      expect(api).toHaveBeenCalledTimes(1);
      if (installed) {
        await user.hover(
          screen.getByRole("button", {
            name: "Más información sobre Servicios",
          }),
        );
        expect(await screen.findByRole("tooltip")).toHaveTextContent(
          "Configuración existente",
        );
        expect(screen.queryByText(/0\.0\.0/)).toBeNull();
        vi.mocked(api).mockResolvedValueOnce({ ...manifest, version: "0.0.0" });
        await waitFor(() =>
          expect(
            screen.getByRole("button", {
              name: "Exportar instalado Servicios",
            }),
          ).not.toBeDisabled(),
        );
        fireEvent.click(
          screen.getByRole("button", { name: "Exportar instalado Servicios" }),
        );
        await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
        expect(api).toHaveBeenCalledWith("/solutions/service/export");
      } else {
        expect(
          screen.queryByRole("button", {
            name: "Exportar instalado Servicios",
          }),
        ).toBeNull();
      }
    } finally {
      create.mockRestore();
      revoke.mockRestore();
      click.mockRestore();
    }
  },
);

it("previews automatic dependencies without installing until confirmation", async () => {
  const dependent = { ...manifest, requires: ["service.quotes"] };
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === "/solutions")
      return { data: [{ manifest: dependent, installed: null }] };
    if (url === "/solutions/activation-preview")
      return {
        data: {
          ...preview,
          canActivate: true,
          dependencies: [
            {
              id: "service.quotes",
              label: "Cotizaciones de servicios",
              action: "install",
            },
          ],
        },
      };
    return { data: {} };
  });
  render(<SolutionManager onChanged={vi.fn()} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Habilitar Servicios" }),
  );
  expect(
    await screen.findByText("Cotizaciones de servicios"),
  ).toBeInTheDocument();
  expect(api).not.toHaveBeenCalledWith(
    "/solutions/activate",
    "POST",
    dependent,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar habilitación" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/solutions/activate", "POST", dependent),
  );
});
