// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { render } from "./studio-test-render";
import ScreenAdministration from "../screen-administration";
import { getStudioRuntime, setStudioRuntime } from "../runtime";
import { api } from "../api";

vi.mock("../api", () => ({ api: vi.fn() }));

const release = {
  id: "custom.demo",
  version: "1.0.0",
  label: "Shared demo",
  sha256: "a".repeat(64),
  sizeBytes: 1200,
  createdAt: "2026-09-30T00:00:00Z",
};

function screenAdministration() {
  return (
    <ScreenAdministration
      objects={[]}
      selected="screen_a"
      detail={false}
      tenantTools
      defaultTab="extensions"
      onNavigate={vi.fn()}
      onVisibilityChange={vi.fn(async () => undefined)}
      onMenuLayoutChange={vi.fn(async () => undefined)}
      onDeletePermanent={vi.fn(async () => undefined)}
      onLoadDeletionPreview={vi.fn(async () => ({
        root: "screen_a",
        screens: [],
        totalRecords: 0,
        token: "test-token",
      }))}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  setStudioRuntime({ embedded: false });
});

it("reloads the plugin inventory when the same admin view switches tenants", async () => {
  setStudioRuntime({ embedded: true, tenantId: 1 });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/plugin-store/registry")
      return { configured: true, data: [release], cursor: null };
    if (path === "/solutions") return { data: [] };
    if (path === "/plugin-store")
      return {
        data: [
          {
            manifest: { id: release.id, requires: [] },
            version: release.version,
            sha256: release.sha256,
            installed:
              getStudioRuntime().tenantId === 1
                ? { version: release.version, enabled: true }
                : null,
          },
        ],
      };
    throw new Error(`Unexpected API request: ${path}`);
  });

  const view = render(<MemoryRouter>{screenAdministration()}</MemoryRouter>);
  expect(await screen.findByText("Versión instalada")).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "Instalar versión Shared demo 1.0.0",
    }),
  ).toBeDisabled();

  setStudioRuntime({ embedded: true, tenantId: 2 });
  view.rerender(<MemoryRouter>{screenAdministration()}</MemoryRouter>);

  await waitFor(() =>
    expect(
      vi.mocked(api).mock.calls.filter(([path]) => path === "/plugin-store"),
    ).toHaveLength(2),
  );
  expect(screen.queryByText("Versión instalada")).not.toBeInTheDocument();
  expect(screen.getByText("Añadido al espacio")).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "Instalar versión Shared demo 1.0.0",
    }),
  ).toBeEnabled();
});

it("keeps Add disabled until the current tenant inventory has loaded", async () => {
  setStudioRuntime({ embedded: true, tenantId: 2 });
  let resolveInventory!: (value: { data: [] }) => void;
  const inventory = new Promise<{ data: [] }>((resolve) => {
    resolveInventory = resolve;
  });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/plugin-store/registry")
      return { configured: true, data: [release], cursor: null };
    if (path === "/solutions") return { data: [] };
    if (path === "/plugin-store") return inventory;
    throw new Error(`Unexpected API request: ${path}`);
  });

  render(<MemoryRouter>{screenAdministration()}</MemoryRouter>);
  const add = await screen.findByRole("button", {
    name: "Añadir al espacio Shared demo 1.0.0",
  });
  expect(add).toBeDisabled();

  await act(async () => {
    resolveInventory({ data: [] });
  });
  await waitFor(() => expect(add).toBeEnabled());
});
