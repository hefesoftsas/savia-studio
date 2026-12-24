// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useRecordContext } from "ra-core";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import { MobileRecordList } from "../mobile-record-list";
import { render } from "./locale-test-render";

afterEach(cleanup);

const records: StudioRecord[] = [
  { id: "1", name: "Ana", created_at: "", updated_at: "" },
  { id: "2", name: "Luis", created_at: "", updated_at: "" },
];

function RecordAction() {
  const record = useRecordContext<StudioRecord>();
  return <button type="button">Edit {record?.name}</button>;
}

function setup() {
  const onOpen = vi.fn();
  const onToggleItem = vi.fn();
  const onSort = vi.fn();
  render(
    <MobileRecordList
      records={records}
      columns={["name", "email", "phone", "status", "notes"]}
      primaryColumn="name"
      columnLabel={(key) => key}
      recordTitle={(record) => String(record.name)}
      renderValue={(_, key) => <span>{key} value</span>}
      renderActions={() => <RecordAction />}
      onOpen={onOpen}
      selectable
      selectedIds={["2"]}
      onToggleItem={onToggleItem}
      sort={{ field: "name", order: "ASC" }}
      onSort={onSort}
      sortable
    />,
    { locale: "en" },
  );
  return { onOpen, onToggleItem, onSort };
}

it("opens and selects records without changing the selected record context", async () => {
  const { onOpen, onToggleItem } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Open Ana" }));
  expect(onOpen).toHaveBeenCalledWith(records[0]);
  expect(screen.getByRole("checkbox", { name: "Select Luis" })).toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select Ana" }));
  expect(onToggleItem).toHaveBeenCalledWith("1");
  const card = screen.getByRole("button", { name: "Open Ana" }).closest("li")!;
  fireEvent.click(within(card).getByText("Actions"));
  expect(
    await within(card).findByRole("button", { name: "Edit Ana" }),
  ).toBeInTheDocument();
});

it("keeps additional fields and actions available and supports sorting", () => {
  const { onSort } = setup();
  const card = screen.getByRole("button", { name: "Open Ana" }).closest("li")!;
  expect(within(card).getByText("email value")).toBeInTheDocument();
  const disclosure = within(card).getByText("More fields").closest("details")!;
  expect(disclosure).not.toHaveAttribute("open");
  fireEvent.click(within(card).getByText("More fields"));
  expect(disclosure).toHaveAttribute("open");
  const sort = screen.getByText("Sort records", { selector: "summary" });
  expect(sort.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(sort);
  expect(sort.closest("details")).toHaveAttribute("open");
  fireEvent.change(screen.getByRole("combobox", { name: "Sort records" }), {
    target: { value: "email" },
  });
  expect(onSort).toHaveBeenCalledWith({ field: "email", order: "ASC" });
  fireEvent.click(
    screen.getByRole("button", { name: "Change sort direction" }),
  );
  expect(onSort).toHaveBeenLastCalledWith({ field: "name", order: "DESC" });
});
