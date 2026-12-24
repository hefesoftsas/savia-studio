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
      fields={{ name: { type: "Textbox", label: "Name" } }}
      rowOffset={0}
      columnLabel={(key) => key}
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

it.each([
  { type: "Toggle", value: false, shown: "No" },
  { type: "MultiSelect", value: ["a", "b"], shown: "Gold and Silver" },
  { type: "RichText", value: "<p>Agenda</p>", shown: "Agenda" },
  {
    type: "Textbox",
    value: "rel-882",
    shown: "Andes",
    config: { relation: "clients" },
  },
  { type: "Dropdown", value: "internal-status", shown: "Accepted" },
  { type: "Currency", value: 920, shown: "$920.00" },
])(
  "preserves a formatted $type value when it is the first column",
  ({ type, value, shown, config }) => {
    const row = { ...records[0], first: value };
    const renderValue = vi.fn((_record: StudioRecord, key: string) =>
      key === "first" ? <span>{shown}</span> : null,
    );
    render(
      <MobileRecordList
        records={[row]}
        columns={["first", "name"]}
        fields={{
          first: { type, label: "First field", config },
          name: { type: "Textbox", label: "Name" },
        }}
        rowOffset={0}
        columnLabel={(key) => (key === "first" ? "First field" : "Name")}
        renderValue={renderValue}
        selectable={false}
        selectedIds={[]}
        onToggleItem={vi.fn()}
        sort={{ field: "first", order: "ASC" }}
        onSort={vi.fn()}
        sortable={false}
        onOpen={vi.fn()}
      />,
      { locale: "en" },
    );
    const card = screen.getByRole("listitem");
    expect(
      within(card).getByRole("button", { name: "Open Ana" }),
    ).toBeInTheDocument();
    expect(within(card).getByText("First field")).toBeInTheDocument();
    expect(within(card).getByText(shown).closest("dd")).not.toBeNull();
    expect(renderValue).toHaveBeenCalledWith(row, "first");
    expect(renderValue).not.toHaveBeenCalledWith(row, "name");
    expect(card.textContent).not.toContain("rel-882");
  },
);

it("uses each row's visible value or position without leaking a hidden title", () => {
  render(
    <MobileRecordList
      records={[
        { ...records[0], _version: 2, code: "before" },
        { ...records[1], code: "" },
      ]}
      columns={["code"]}
      fields={{
        code: { type: "Textbox", label: "Code" },
        name: { type: "Textbox", label: "Hidden name" },
      }}
      rowOffset={20}
      preview={{ id: "1", version: 2, fields: { code: "After save" } }}
      columnLabel={() => "Code"}
      renderValue={() => <span>Empty value</span>}
      selectable
      selectedIds={[]}
      onToggleItem={vi.fn()}
      sort={{ field: "code", order: "ASC" }}
      onSort={vi.fn()}
      sortable={false}
      onOpen={vi.fn()}
    />,
    { locale: "en" },
  );
  expect(
    screen.getByRole("button", { name: "Open After save" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Open Record 22" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("checkbox", { name: "Select Record 22" }),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Empty value")).toHaveLength(1);
  expect(screen.queryByText("Luis")).not.toBeInTheDocument();
});
