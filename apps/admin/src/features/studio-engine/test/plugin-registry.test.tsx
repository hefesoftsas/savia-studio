// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./locale-test-render";
import { PluginRegistry } from "../plugin-registry";
import { api } from "../api";
vi.mock("../api", () => ({ api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const release = {
  id: "custom.demo",
  version: "1.2.0",
  label: "Shared demo",
  sha256: "a".repeat(64),
  sizeBytes: 1200,
  createdAt: "2026-09-30T00:00:00Z",
};
it("hides the shared registry when the tenant is not configured", async () => {
  vi.mocked(api).mockResolvedValue({
    configured: false,
    data: [],
    cursor: null,
  });
  render(<PluginRegistry onImported={vi.fn()} />);
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(screen.queryByText("Catálogo compartido")).not.toBeInTheDocument();
});
it("imports the selected immutable version without activating it", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/plugin-store/registry"
      ? { configured: true, data: [release], cursor: null }
      : { data: { id: release.id } },
  );
  const imported = vi.fn();
  render(<PluginRegistry onImported={imported} />);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Añadir al espacio Shared demo 1.2.0",
    }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/plugin-store/registry/import", "POST", {
      id: release.id,
      version: release.version,
      sha256: release.sha256,
    }),
  );
  await waitFor(() => expect(imported).toHaveBeenCalledOnce());
  expect(api).not.toHaveBeenCalledWith(
    expect.stringContaining("/install"),
    expect.anything(),
  );
  expect(await screen.findByText("Añadido al espacio")).toBeInTheDocument();
});
it("reports a conflicting workspace copy without marking the release as added", async () => {
  const message =
    "El espacio ya tiene esta versión con otro archivo. Revisa la copia en Mis plugins.";
  vi.mocked(api)
    .mockResolvedValueOnce({ configured: true, data: [release], cursor: null })
    .mockRejectedValueOnce(Object.assign(new Error(message), { status: 409 }));
  const refresh = vi.fn();
  render(<PluginRegistry onImported={refresh} />);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Añadir al espacio Shared demo 1.2.0",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(screen.queryByText("Añadido al espacio")).not.toBeInTheDocument();
  expect(refresh).not.toHaveBeenCalled();
});
it("provides retry without replacing the local store on a registry outage", async () => {
  vi.mocked(api)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ configured: true, data: [], cursor: null });
  render(<PluginRegistry onImported={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
  expect(
    await screen.findByText("No hay versiones publicadas."),
  ).toBeInTheDocument();
});

it("keeps a confirmed import when the workspace refresh fails and retries only the refresh", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/plugin-store/registry"
      ? { configured: true, data: [release], cursor: null }
      : { data: { id: release.id } },
  );
  const refresh = vi
    .fn()
    .mockRejectedValueOnce(new Error("revalidation failed"))
    .mockResolvedValue(undefined);
  render(<PluginRegistry onImported={refresh} />);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Añadir al espacio Shared demo 1.2.0",
    }),
  );
  expect(await screen.findByText("Añadido al espacio")).toBeVisible();
  expect(screen.queryByText(/No se pudo añadir/)).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Actualizar lista de plugins" }),
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(
    vi.mocked(api).mock.calls.filter(([, method]) => method === "POST"),
  ).toHaveLength(1);
});

it("installs the imported pinned version explicitly", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/plugin-store/registry"
      ? { configured: true, data: [release], cursor: null }
      : { data: { id: release.id } },
  );
  render(<PluginRegistry onImported={vi.fn()} />);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Añadir al espacio Shared demo 1.2.0",
    }),
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Instalar versión Shared demo 1.2.0",
    }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "/extensions/custom.demo/install",
      "POST",
      { version: release.version, sha256: release.sha256 },
    ),
  );
  expect(await screen.findByText("Versión instalada")).toBeInTheDocument();
});

it.each(["workspace inventory", "confirmed installation"])(
  "blocks installing an older copy based on the %s",
  async (source) => {
    const newer = { ...release, version: "1.3.0", sha256: "b".repeat(64) };
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/plugin-store/registry"
        ? { configured: true, data: [release, newer], cursor: null }
        : { data: { id: release.id, version: newer.version, enabled: true } },
    );
    const onImported = vi.fn().mockRejectedValue(new Error("Offline"));
    render(
      <PluginRegistry
        onImported={onImported}
        workspaceVersions={[release, newer].map(({ id, version, sha256 }) => ({
          manifest: { id },
          version,
          sha256,
          installed:
            source === "workspace inventory"
              ? { version: newer.version, enabled: false }
              : null,
        }))}
      />,
    );

    const olderButton = await screen.findByRole("button", {
      name: "Instalar versión Shared demo 1.2.0",
    });
    if (source === "confirmed installation") {
      expect(olderButton).toBeEnabled();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Instalar versión Shared demo 1.3.0",
        }),
      );
      await screen.findByText("Versión instalada");
    }

    expect(olderButton).toBeDisabled();
    expect(
      screen.getByText("Ya tienes instalada la versión 1.3.0."),
    ).toBeVisible();
  },
);
