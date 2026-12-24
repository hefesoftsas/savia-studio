// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginApi } from "@savia/studio-shared/plugin-api";
import { Workbench } from "../src/workbench";
import { ChatComposer } from "../src/chat";
import type { WorkbenchConfig } from "../src/types";

class PhoneMedia extends EventTarget {
  matches = true;
  setMatches(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}

function phoneMedia() {
  const media = new PhoneMedia();
  vi.stubGlobal("matchMedia", () => media);
  return media;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const config: WorkbenchConfig = {
  object: "tasks",
  title: "Tasks",
  singular: "Task",
  description: "Manage tasks",
  createLabel: "New task",
  fields: [{ key: "name", label: "Name", required: true }],
  defaults: { name: "" },
  stages: [{ value: "open", label: "Open" }],
  columns: [
    { key: "name", label: "Name", render: (r) => String(r.name) },
    { key: "stage", label: "Stage", render: (r) => String(r.stage) },
  ],
  filters: [
    { value: "all", label: "All" },
    { value: "urgent", label: "Urgent" },
  ],
  matches: (r, filter) => filter === "all" || r.urgent === true,
  metrics: (rows) => [
    { label: "Tasks", value: rows.length, detail: "All tasks" },
  ],
  validate: () => null,
  exportHeaders: ["Name"],
  exportRow: (r) => [r.name],
};

function api() {
  const collection = {
    describe: async () => ({ config: { fields: {} } }),
    list: async () => ({
      total: 2,
      data: [
        { id: "1", name: "First", stage: "open", urgent: true },
        { id: "2", name: "Second", stage: "open" },
      ],
    }),
  };
  return {
    collections: { collection: () => collection },
  } as unknown as PluginApi;
}

it("shows labeled phone entries and filters, then restores the table on resize", async () => {
  const media = phoneMedia();
  render(<Workbench savia={api()} config={config} />);
  const list = await screen.findByRole("list", { name: /Lista de registros/ });
  expect(within(list).getByText("First")).toBeInTheDocument();
  expect(within(list).getAllByText("Stage")).toHaveLength(2);
  expect(screen.queryByRole("table")).toBeNull();
  const filters = screen.getByText("Filtros");
  fireEvent.click(filters);
  fireEvent.change(screen.getByRole("combobox", { name: "Mostrar" }), {
    target: { value: "urgent" },
  });
  expect(screen.queryByText("Second")).toBeNull();
  expect(screen.getByText("Activos")).toBeInTheDocument();
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Buscar registros" }),
    {
      target: { value: "missing" },
    },
  );
  expect(screen.getByText("No hay coincidencias")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Limpiar filtros/ }));
  expect(await screen.findByText("Second")).toBeInTheDocument();
  act(() => media.setMatches(false));
  expect(screen.getByRole("table")).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: /Lista de registros/ })).toBeNull();
});

it("starts at the top of the new page of phone cards", async () => {
  phoneMedia();
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: String(index + 1),
    name: `Task ${index + 1}`,
    stage: "open",
  }));
  const collection = {
    describe: async () => ({ config: { fields: {} } }),
    list: async () => ({ total: rows.length, data: rows }),
  };
  const savia = {
    collections: { collection: () => collection },
  } as unknown as PluginApi;
  render(<Workbench savia={savia} config={config} />);
  const list = await screen.findByRole("list", { name: /Lista de registros/ });
  list.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
  expect(within(list).getByText("Task 21")).toBeVisible();
  expect(list).toHaveFocus();
  expect(list.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
});

it("opens the phone editor without focusing an input and triggering the keyboard", async () => {
  phoneMedia();
  render(<Workbench savia={api()} config={config} />);
  const manage = await screen.findByRole("button", { name: /Gestionar First/ });
  fireEvent.click(manage);
  const dialog = screen.getByRole("dialog");
  await waitFor(() =>
    expect(within(dialog).getByLabelText(/Name/)).toBeInTheDocument(),
  );
  expect(document.activeElement).not.toBe(
    within(dialog).getByLabelText(/Name/),
  );
  expect(
    within(dialog).getByRole("button", { name: /Guardar cambios/ }),
  ).toBeInTheDocument();
});

it("allows a newline from the phone chat keyboard", () => {
  phoneMedia();
  const send = vi.fn();
  render(
    <ChatComposer
      label="Message"
      sendLabel="Send"
      value="Hello"
      onChange={() => {}}
      onSend={send}
    />,
  );
  const field = screen.getByRole("textbox");
  expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).toHaveBeenCalledWith("Hello");
});
