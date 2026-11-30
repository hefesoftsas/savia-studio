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
