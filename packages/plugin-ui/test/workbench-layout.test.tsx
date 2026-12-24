// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginApi } from "@savia/studio-shared/plugin-api";
import { Workbench } from "../src/workbench";
import { minimumTableWidth } from "../src/workbench-layout";
import type { WorkbenchConfig } from "../src/types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("reserves room for each column and the record action", () => {
  expect(minimumTableWidth(1)).toBe(240);
  expect(minimumTableWidth(6)).toBeGreaterThan(minimumTableWidth(5));
  expect(minimumTableWidth(12)).toBeGreaterThan(1120);
});

it("switches between labeled cards and a table as the workbench pane resizes", async () => {
  let resize: ((entries: ResizeObserverEntry[]) => void) | undefined;
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      resize = (entries) =>
        callback(entries, this as unknown as ResizeObserver);
    }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  const columns = ["name", "stage", "owner", "date", "status", "priority"].map(
    (key) => ({
      key,
      label: key,
      render: (r: Record<string, unknown>) => String(r[key] ?? ""),
    }),
  );
  const config: WorkbenchConfig = {
    object: "tasks",
    title: "Tasks",
    singular: "Task",
    description: "Manage tasks",
    createLabel: "New task",
    fields: [],
    defaults: {},
    stages: [],
    columns,
    filters: [{ value: "all", label: "All" }],
    matches: () => true,
    metrics: () => [],
    validate: () => null,
    exportHeaders: [],
    exportRow: () => [],
  };
  const collection = {
    describe: async () => ({}),
    list: async () => ({
      total: 1,
      data: [{ id: "1", name: "First", stage: "Open" }],
    }),
  };
  const savia = {
    collections: { collection: () => collection },
  } as unknown as PluginApi;
  render(<Workbench savia={savia} config={config} />);
  const resizeTo = (width: number) =>
    act(() => resize?.([{ contentRect: { width } } as ResizeObserverEntry]));
  resizeTo(700);
  const list = await screen.findByRole("list", { name: /Lista de registros/ });
  expect(within(list).getByText("First")).toBeTruthy();
  expect(within(list).getByText("stage")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  resizeTo(950);
  expect(screen.getByRole("table")).toBeTruthy();
  expect(screen.queryByRole("list", { name: /Lista de registros/ })).toBeNull();
});
