// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { render } from "./locale-test-render";
import PluginStoreManager from "../plugin-store";
import { api } from "../api";

vi.mock("@/realtime/use-realtime-refresh", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/realtime/use-realtime-refresh")>();
  return {
    ...actual,
    useRealtimeRefresh: () => ({ changed: false, reload: vi.fn() }),
  };
});

vi.mock("../api", () => ({ api: vi.fn(), apiFetch: vi.fn() }));
vi.mock("../custom-plugin-frame", () => ({
  CustomPluginFrame: ({ title }: { title: string }) => <div>{title}</div>,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function makeItem(
  id: string,
  label: string,
  installed: { enabled: boolean; version: string } | null,
) {
  return {
    manifest: {
      id,
      version: "1.0.0",
      label,
      description: `${label} description`,
      requires: [],
    },
    version: "1.0.0",
    sha256: "a".repeat(64),
    sizeBytes: 1024,
    createdAt: "2026-01-01",
    installed,
  };
}

function renderStore(onChanged = vi.fn()) {
  return render(
    <MemoryRouter>
      <PluginStoreManager onChanged={onChanged} />
    </MemoryRouter>,
  );
}

it("selects multiple plugins, disables selected active ones, and deletes selected ones without removing R2 by default", async () => {
  let inventory = [
    makeItem("custom.alpha", "Alpha", { enabled: true, version: "1.0.0" }),
    makeItem("custom.beta", "Beta", { enabled: true, version: "1.0.0" }),
    makeItem("custom.gamma", "Gamma", null),
  ];

  vi.mocked(api).mockImplementation(async (path, method, body) => {
    if (path === "/plugin-store/registry")
      return { configured: true, data: [], cursor: null };
    if (path === "/plugin-store")
      return { data: inventory, canDeleteFromRegistry: true };
    if (path === "/plugin-store/bulk" && method === "POST") {
      const payload = body as {
        action: "disable" | "delete";
        ids: string[];
        deleteFromRegistry?: boolean;
      };
      if (payload.action === "disable") {
        inventory = inventory.map((entry) =>
          payload.ids.includes(entry.manifest.id) && entry.installed
            ? { ...entry, installed: { ...entry.installed, enabled: false } }
            : entry,
        );
        return {
          data: { action: "disable", disabled: payload.ids, skipped: [] },
        };
      }
      inventory = inventory.filter(
        (entry) => !payload.ids.includes(entry.manifest.id),
      );
      return {
        data: { action: "delete", deleted: payload.ids, deletedObjects: [] },
      };
    }
    throw new Error(`Unexpected API request: ${method} ${path}`);
  });

  const onChanged = vi.fn();
  renderStore(onChanged);

  await screen.findByText("Alpha");
  expect(screen.getByRole("button", { name: "Eliminar todos" })).toBeEnabled();

  fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar Alpha" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar Gamma" }));
  expect(screen.getByText("2 seleccionados")).toBeVisible();

  fireEvent.click(
    screen.getByRole("button", { name: "Desactivar seleccionados" }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/plugin-store/bulk", "POST", {
      action: "disable",
      ids: ["custom.alpha"],
    }),
  );
  expect(onChanged).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todos" }));
  fireEvent.click(screen.getByRole("button", { name: "Eliminar del espacio" }));

  const registryCheckbox = screen.getByRole("checkbox", {
    name: "Eliminar también del catálogo compartido (R2)",
  });
  expect(registryCheckbox).not.toBeChecked();

  const confirmButtons = screen.getAllByRole("button", {
    name: "Eliminar del espacio",
  });
  fireEvent.click(confirmButtons[confirmButtons.length - 1]);

  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/plugin-store/bulk", "POST", {
      action: "delete",
      ids: ["custom.alpha", "custom.beta", "custom.gamma"],
    }),
  );
  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(
    await screen.findByText("Aún no subiste plugins a este espacio."),
  ).toBeVisible();
});

it("deletes all tenant plugins cleanly with Eliminar todos and can opt in to R2 deletion", async () => {
  let inventory = [
    makeItem("custom.one", "One", { enabled: true, version: "1.0.0" }),
    makeItem("custom.two", "Two", { enabled: false, version: "1.0.0" }),
  ];

  vi.mocked(api).mockImplementation(async (path, method, body) => {
    if (path === "/plugin-store/registry")
      return { configured: true, data: [], cursor: null };
    if (path === "/plugin-store")
      return { data: inventory, canDeleteFromRegistry: true };
    if (path === "/plugin-store/bulk" && method === "POST") {
      const payload = body as { ids: string[] };
      inventory = inventory.filter(
        (entry) => !payload.ids.includes(entry.manifest.id),
      );
      return {
        data: { action: "delete", deleted: payload.ids, deletedObjects: [] },
      };
    }
    throw new Error(`Unexpected API request: ${method} ${path}`);
  });

  renderStore();
  await screen.findByText("One");

  fireEvent.click(screen.getByRole("button", { name: "Eliminar todos" }));
  fireEvent.click(
    screen.getByRole("checkbox", {
      name: "Eliminar también del catálogo compartido (R2)",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Eliminar del espacio" }));

  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/plugin-store/bulk", "POST", {
      action: "delete",
      ids: ["custom.one", "custom.two"],
      deleteFromRegistry: true,
    }),
  );
});

it("keeps a large plugin selection within the server limit", async () => {
  const batch = Array.from({ length: 200 }, (_, index) => {
    const suffix = String(index + 1).padStart(3, "0");
    return makeItem(`custom.batch-${suffix}`, `Batch ${suffix}`, null);
  });
  let inventory = [...batch, makeItem("custom.extra", "Extra 001", null)];
  vi.mocked(api).mockImplementation(async (path, method, body) => {
    if (path === "/plugin-store/registry")
      return { configured: true, data: [], cursor: null };
    if (path === "/plugin-store") return { data: inventory };
    if (path === "/plugin-store/bulk" && method === "POST") {
      const { ids } = body as { ids: string[] };
      inventory = inventory.filter((item) => !ids.includes(item.manifest.id));
      return { data: { action: "delete", deleted: ids, deletedObjects: [] } };
    }
    throw new Error(`Unexpected API request: ${method} ${path}`);
  });

  renderStore();
  await screen.findByText("Extra 001");
  expect(
    screen.getByText("Eliminar todos", { selector: "button" }),
  ).toBeDisabled();
  expect(screen.getByLabelText("Seleccionar todos")).toBeDisabled();
  expect(screen.getByText(/hasta 200 plugins por operación/)).toBeVisible();

  const search = screen.getByLabelText("Buscar plugins");
  fireEvent.change(search, { target: { value: "Batch" } });
  const selectVisible = screen.getByLabelText("Seleccionar visibles");
  expect(selectVisible).toBeEnabled();
  fireEvent.click(selectVisible);
  expect(screen.getByText("200 seleccionados")).toBeVisible();

  // Keep the full selection while rendering only the two rows being swapped.
  fireEvent.change(search, { target: { value: "001" } });
  const extra = screen.getByLabelText("Seleccionar Extra 001");
  expect(extra).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Seleccionar Batch 001"));
  expect(extra).toBeEnabled();
  fireEvent.click(extra);
  fireEvent.click(
    screen.getByText("Eliminar del espacio", { selector: "button" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Eliminar 200 plugins del espacio",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Eliminar del espacio" }),
  );

  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/plugin-store/bulk", "POST", {
      action: "delete",
      ids: [...batch.slice(1).map((item) => item.manifest.id), "custom.extra"],
    }),
  );
  await waitFor(() =>
    expect(screen.queryByText("Extra 001")).not.toBeInTheDocument(),
  );
  fireEvent.change(screen.getByLabelText("Buscar plugins"), {
    target: { value: "" },
  });
  expect(await screen.findByText("Batch 001")).toBeVisible();
  expect(
    screen.getByText("Eliminar todos", { selector: "button" }),
  ).toBeEnabled();
});
