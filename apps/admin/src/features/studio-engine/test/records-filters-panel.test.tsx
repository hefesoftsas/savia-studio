// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { makeConfig } from "@savia/studio-shared/metadata";
import { render } from "./studio-test-render";
import { RecordsCommandToolbar } from "../records-command-toolbar";
import { collectionCapabilities } from "../collection-capabilities";
import {
  restoreRecordFilters,
  type RecordsFilters,
} from "../records-filters-panel";

afterEach(cleanup);

const text = { type: "Textbox" as const, label: "Title" };
const toggle = { type: "Toggle" as const, label: "Active" };
const number = { type: "Number" as const, label: "Amount" };
const object = {
  name: "flags",
  label: "Flags",
  description: "",
  config: makeConfig({ title: text, active: toggle, amount: number }),
};

async function openToolbar(config = object.config, saved?: RecordsFilters) {
  const apply = vi.fn();
  render(
    <RecordsCommandToolbar
      object={{ ...object, config }}
      capabilities={{
        ...collectionCapabilities(object),
        search: false,
        filter: true,
      }}
      searchField=""
      searchQuery=""
      onSearchFieldChange={vi.fn()}
      onSearchQueryChange={vi.fn()}
      searchOptions={[]}
      canImportCsv={false}
      canExportCsv={false}
      csvExportBlocked={false}
      exportingCsv={false}
      onExportCsv={vi.fn()}
      trash={false}
      onTrashToggle={vi.fn()}
      showPipelineToggle={false}
      onModeChange={vi.fn()}
      stage=""
      onStageChange={vi.fn()}
      showTrash={false}
      stageOptions={[]}
      filters={saved ?? { logic: "and", conditions: [] }}
      onFiltersChange={apply}
      mode="table"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Filtros/ }));
  const add = await screen.findByRole("button", { name: /Añadir filtro/i });
  if (!saved) fireEvent.click(add);
  return apply;
}

const field = () => screen.getByLabelText("Campo del filtro 1");
const operator = () => screen.getByLabelText("Operador del filtro 1");
const value = () => screen.getByLabelText("Valor del filtro 1");
const submit = () => screen.getByRole("button", { name: "Aplicar" });
const select = (element: HTMLElement, choice: string) =>
  fireEvent.change(element, { target: { value: choice } });

it("applies the displayed No as false when switching from text to a toggle", async () => {
  const apply = await openToolbar();
  expect(operator()).toHaveValue("contains");
  select(field(), "active");
  expect(operator()).toHaveValue("eq");
  expect(screen.queryByRole("option", { name: "Contiene" })).toBeNull();
  expect(value()).toHaveDisplayValue("No");
  fireEvent.click(submit());
  expect(apply).toHaveBeenCalledWith({
    logic: "and",
    conditions: [{ field: "active", op: "eq", value: false }],
  });
});

it("initializes a first-field toggle and preserves an explicit true across operator changes", async () => {
  const apply = await openToolbar(makeConfig({ active: toggle, title: text }));
  expect(operator()).toHaveValue("eq");
  expect(value()).toHaveDisplayValue("No");
  select(value(), "true");
  select(operator(), "empty");
  expect(screen.queryByLabelText("Valor del filtro 1")).toBeNull();
  select(operator(), "ne");
  expect(value()).toHaveDisplayValue("Sí");
  fireEvent.click(submit());
  expect(apply.mock.calls[0][0].conditions).toEqual([
    { field: "active", op: "ne", value: true },
  ]);
});

it("retains numeric zero and prevents applying a blank numeric comparison", async () => {
  const apply = await openToolbar();
  select(field(), "amount");
  expect(operator()).toHaveValue("eq");
  expect(submit()).toBeDisabled();
  select(operator(), "empty");
  expect(submit()).toBeEnabled();
  select(operator(), "gte");
  select(value(), "0");
  fireEvent.click(submit());
  expect(apply.mock.calls[0][0].conditions).toEqual([
    { field: "amount", op: "gte", value: 0 },
  ]);
});

it("repairs the old empty-string toggle on view load without rewriting unrelated values", async () => {
  const legacy: RecordsFilters = {
    logic: "or",
    conditions: [
      { field: "active", op: "eq", value: "" },
      { field: "title", op: "eq", value: "" },
      { field: "active", op: "ne", value: true },
    ],
  };
  const restored = restoreRecordFilters(object, legacy);
  expect(restored.conditions.map((c) => c.value)).toEqual([false, "", true]);
  expect(legacy.conditions[0].value).toBe("");
  const apply = await openToolbar(object.config, restored);
  expect(value()).toHaveDisplayValue("No");
  fireEvent.click(submit());
  expect(apply).toHaveBeenCalledWith(restored);
});
