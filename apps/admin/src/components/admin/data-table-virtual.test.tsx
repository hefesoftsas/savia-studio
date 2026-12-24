import userEvent from "@testing-library/user-event";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CoreAdminContext, ListContextProvider, memoryStore } from "ra-core";
import { MemoryRouter, useLocation } from "react-router-dom";
import { DataTable } from "./data-table";
const rows = Array.from({ length: 200 }, (_, i) => ({
  id: i,
  name: `Person ${i}`,
}));
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return {
        width: 800,
        height: this.tagName === "TR" ? 40 : 400,
        top: 0,
        left: 0,
        right: 800,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON() {},
      };
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.tagName === "TR" ? 40 : 400;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("bounds mounted rows and renders distant rows after scrolling", async () => {
  const opened = vi.fn(() => false as const);
  const { container } = render(
    <CoreAdminContext>
      <ListContextProvider
        value={
          {
            data: rows,
            total: 200,
            isPending: false,
            isLoading: false,
            selectedIds: [],
            onSelect: () => {},
            onToggleItem: () => {},
            sort: { field: "id", order: "ASC" },
            setSort: () => {},
            resource: "people",
          } as never
        }
      >
        <DataTable
          resource="people"
          virtualize
          bulkActionButtons={false}
          rowClick={opened}
        >
          <DataTable.Col source="name" />
        </DataTable>
      </ListContextProvider>
    </CoreAdminContext>,
  );
  await screen.findByText("Person 0");
  expect(
    container.querySelectorAll("tbody tr[data-index]").length,
  ).toBeGreaterThan(0);
  expect(
    container.querySelectorAll("tbody tr[data-index]").length,
  ).toBeLessThan(35);
  expect(screen.queryByText("Person 199")).not.toBeInTheDocument();
  const viewport = container.querySelector('[data-slot="table-container"]')!;
  fireEvent.scroll(viewport, { target: { scrollTop: 7000 } });
  await waitFor(() =>
    expect(screen.queryByText("Person 175")).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByText("Person 175"));
  await waitFor(() =>
    expect(opened).toHaveBeenCalledWith(175, "people", rows[175]),
  );
});
it("keeps all rows in the default non-virtual table", () => {
  const { container } = render(
    <CoreAdminContext>
      <DataTable
        resource="people"
        data={rows}
        total={200}
        isPending={false}
        bulkActionButtons={false}
      >
        <DataTable.Col source="name" />
      </DataTable>
    </CoreAdminContext>,
  );
  expect(container.querySelectorAll("tbody tr")).toHaveLength(200);
});

it.each([false, true])(
  "stacks labeled record fields on mobile only without bulk actions (%s)",
  (bulkActions) => {
    const { container } = render(
      <CoreAdminContext>
        <ListContextProvider
          value={
            {
              data: rows.slice(0, 1),
              total: 1,
              isPending: false,
              isLoading: false,
              selectedIds: [],
              onSelect: () => {},
              onToggleItem: () => {},
              sort: { field: "id", order: "ASC" },
              setSort: () => {},
              resource: "people",
            } as never
          }
        >
          <DataTable
            resource="people"
            stackOnMobile
            bulkActionButtons={
              bulkActions ? <button>Bulk action</button> : false
            }
          >
            <DataTable.Col source="name" label="Full name" />
          </DataTable>
        </ListContextProvider>
      </CoreAdminContext>,
    );
    const table = screen.getByRole("table");
    const mobileLabel = container.querySelector("tbody .stacked-table-label");
    if (bulkActions) {
      expect(table).not.toHaveAttribute("data-stack-on-mobile");
      expect(mobileLabel).toBeNull();
    } else {
      expect(table).toHaveAttribute("data-stack-on-mobile", "true");
      expect(mobileLabel).toHaveTextContent("Full name");
    }
    expect(screen.getByText("Person 0")).toBeInTheDocument();
  },
);

it("keeps a focused record mounted when an update moves it outside the viewport", async () => {
  const table = (data: typeof rows) => (
    <CoreAdminContext>
      <DataTable
        resource="people"
        data={data}
        total={200}
        isPending={false}
        virtualize
        bulkActionButtons={false}
      >
        <DataTable.Col source="name" />
      </DataTable>
    </CoreAdminContext>
  );
  const { rerender } = render(table(rows));
  const row = (await screen.findByText("Person 2")).closest("tr")!;
  fireEvent.focus(row);
  rerender(table([...rows.filter((r) => r.id !== 2), rows[2]]));
  await waitFor(() =>
    expect(screen.getByText("Person 2").closest("tr")).toHaveAttribute(
      "data-index",
      "199",
    ),
  );
});

it("updates changed records in place while preserving row identity and selection", async () => {
  const table = (data: typeof rows) => (
    <CoreAdminContext>
      <ListContextProvider
        value={
          {
            data,
            total: data.length,
            isPending: false,
            isLoading: false,
            selectedIds: [2],
            onSelect: () => {},
            onToggleItem: () => {},
            sort: { field: "id", order: "ASC" },
            setSort: () => {},
            resource: "people",
          } as never
        }
      >
        <DataTable resource="people" bulkActionButtons>
          <DataTable.Col source="name" />
        </DataTable>
      </ListContextProvider>
    </CoreAdminContext>
  );
  const initialRows = rows.slice(0, 3);
  const { rerender } = render(table(initialRows));
  const changedRow = (await screen.findByText("Person 2")).closest("tr")!;
  const unchangedRow = screen.getByText("Person 1").closest("tr")!;
  const selected = screen.getAllByRole("checkbox")[3];
  expect(selected).toBeChecked();

  rerender(
    table([
      initialRows[0],
      initialRows[1],
      { ...initialRows[2], name: "Updated Person 2" },
    ]),
  );

  expect(await screen.findByText("Updated Person 2")).toBeInTheDocument();
  expect(screen.getByText("Updated Person 2").closest("tr")).toBe(changedRow);
  expect(screen.getByText("Person 1").closest("tr")).toBe(unchangedRow);
  expect(screen.getAllByRole("checkbox")[3]).toBeChecked();
});

it("renders the default page without virtual scroll updates and virtualizes larger pages", async () => {
  const table = (size: number) => (
    <CoreAdminContext>
      <DataTable
        resource="people"
        data={rows.slice(0, size)}
        total={100000}
        isPending={false}
        virtualize
        bulkActionButtons={false}
      >
        <DataTable.Col source="name" />
      </DataTable>
    </CoreAdminContext>
  );
  const { container, rerender } = render(table(25));
  await screen.findByText("Person 24");
  expect(container.querySelectorAll("tbody tr[aria-rowindex]")).toHaveLength(
    25,
  );
  expect(container.querySelector("tbody tr[data-index]")).toBeNull();
  rerender(table(50));
  await waitFor(() =>
    expect(container.querySelector("tbody tr[data-index]")).not.toBeNull(),
  );
  expect(screen.queryByText("Person 49")).not.toBeInTheDocument();
});

it.each([false, true])(
  "updates all visible cells and the header from one table preference (virtualize=%s)",
  async (virtualize) => {
    const store = memoryStore();
    const { container } = render(
      <CoreAdminContext store={store}>
        <DataTable
          storeKey="people-columns"
          virtualize={virtualize}
          resource="people"
          data={rows.slice(0, 3)}
          total={3}
          isPending={false}
          bulkActionButtons={false}
        >
          <DataTable.Col source="id" />
          <DataTable.Col source="name" />
        </DataTable>
      </CoreAdminContext>,
    );
    await screen.findByText("Person 2");
    expect(container.querySelectorAll("thead th")).toHaveLength(2);
    store.setItem("people-columns", ["name"]);
    await waitFor(() =>
      expect(container.querySelectorAll("tbody td")).toHaveLength(3),
    );
    expect(container.querySelectorAll("thead th")).toHaveLength(1);
    expect(screen.queryByText("Person 0")).toBeNull();
    store.setItem("people-columns", []);
    await screen.findByText("Person 0");
    expect(container.querySelectorAll("tbody td")).toHaveLength(6);
  },
);

it("selects rows by keyboard and shift-click without opening the record", async () => {
  const onToggleItem = vi.fn();
  const onSelect = vi.fn();
  const rowClick = vi.fn(() => false as const);
  const { container } = render(
    <CoreAdminContext>
      <ListContextProvider
        value={
          {
            data: rows.slice(0, 4),
            total: 4,
            isPending: false,
            isLoading: false,
            selectedIds: [],
            onToggleItem,
            onSelect,
            resource: "people",
            sort: { field: "id", order: "ASC" },
            setSort: vi.fn(),
          } as never
        }
      >
        <DataTable resource="people" bulkActionButtons rowClick={rowClick}>
          <DataTable.Col source="name" />
        </DataTable>
      </ListContextProvider>
    </CoreAdminContext>,
  );
  const items = container.querySelectorAll<HTMLInputElement>(
    'tbody input[type="checkbox"]',
  );
  items[1].focus();
  await userEvent.setup().keyboard(" ");
  expect(onToggleItem).toHaveBeenCalledExactlyOnceWith(1);
  fireEvent.click(items[3], { shiftKey: true });
  expect(onSelect).toHaveBeenCalledWith([1, 2, 3]);
  expect(rowClick).not.toHaveBeenCalled();
});

it("resolves asynchronous row links against the activated record", async () => {
  function Path() {
    return <output>{useLocation().pathname}</output>;
  }
  const rowClick = vi.fn(async () => "show" as const);
  render(
    <MemoryRouter>
      <CoreAdminContext>
        <Path />
        <DataTable
          resource="people"
          data={rows.slice(0, 3)}
          rowClick={rowClick}
          bulkActionButtons={false}
        >
          <DataTable.Col source="name" />
        </DataTable>
      </CoreAdminContext>
    </MemoryRouter>,
  );
  fireEvent.keyDown(screen.getByText("Person 2").closest("tr")!, {
    key: "Enter",
  });
  expect(await screen.findByText("/people/2/show")).toBeVisible();
  expect(rowClick).toHaveBeenCalledExactlyOnceWith(2, "people", rows[2]);
});

it("keeps off-page IDs when toggling a page within a 100,000-record selection", () => {
  const selectedIds = Array.from({ length: 100000 }, (_, i) => String(i));
  const onSelect = vi.fn();
  const data = [
    { id: "99999", name: "Last" },
    { id: 0, name: "Numeric" },
  ];
  const renderTable = (ids: (string | number)[]) => (
    <CoreAdminContext>
      <ListContextProvider
        value={
          {
            data,
            total: 100001,
            isPending: false,
            isLoading: false,
            selectedIds: ids,
            onToggleItem: vi.fn(),
            onSelect,
            resource: "people",
            sort: { field: "id", order: "ASC" },
            setSort: vi.fn(),
          } as never
        }
      >
        <DataTable resource="people" bulkActionButtons>
          <DataTable.Col source="name" />
        </DataTable>
      </ListContextProvider>
    </CoreAdminContext>
  );
  const scans = vi.spyOn(selectedIds, "includes");
  const { rerender } = render(renderTable(selectedIds));
  const [all, last, numeric] = screen.getAllByRole("checkbox");
  expect(all).not.toBeChecked();
  expect(last).toBeChecked();
  expect(numeric).not.toBeChecked();
  fireEvent.click(all);
  const extended = onSelect.mock.calls[0][0];
  expect(extended.length).toBe(100001);
  expect(extended.at(-1)).toBe(0);
  expect(scans).not.toHaveBeenCalled();
  rerender(renderTable(extended));
  expect(all).toBeChecked();
  fireEvent.click(all);
  const remaining = onSelect.mock.calls[1][0];
  expect(remaining.length).toBe(99999);
  expect(remaining[0]).toBe("0");
  expect(remaining.at(-1)).toBe("99998");
});

it.each([3, 200])(
  "keeps row context, custom columns and focus when fixed columns change (%i rows)",
  async (size) => {
    const store = memoryStore();
    function ExtraColumn() {
      return (
        <DataTable.Col
          source="id"
          label="Identity"
          render={(record) => <button>Inspect {record.id}</button>}
        />
      );
    }
    const table = (name: string) => (
      <CoreAdminContext store={store}>
        <DataTable
          resource="people"
          storeKey="fixed-columns"
          virtualize
          data={[{ id: 0, name }, ...rows.slice(1, size)]}
          total={size}
          isPending={false}
          bulkActionButtons={false}
        >
          <DataTable.Col
            key="name"
            source="name"
            conditionalClassName={(record) => record.id === 0 && "first-person"}
          />
          <ExtraColumn key="inspect" />
          <DataTable.Col
            key="actions"
            label="Actions"
            render={(record) => <button>Edit {record.id}</button>}
          />
        </DataTable>
      </CoreAdminContext>
    );
    const { rerender } = render(table("Original"));
    expect((await screen.findByText("Original")).closest("td")).toHaveClass(
      "first-person",
    );
    const button = screen.getByText("Edit 0");
    button.focus();
    rerender(table("Revised"));
    expect(await screen.findByText("Revised")).toBeVisible();
    expect(button).toHaveFocus();
    store.setItem("fixed-columns", ["name"]);
    await waitFor(() => expect(screen.queryByText("Revised")).toBeNull());
    expect(button).toHaveFocus();
    expect(screen.getByText("Inspect 1")).toBeVisible();
  },
);

it("updates only changed checkbox cells when a selection spans pages", async () => {
  const ui = await import("@/components/ui/table");
  const cell = vi.spyOn(ui, "TableCell");
  const data = rows.slice(0, 25);
  const table = (
    <DataTable
      resource="people"
      virtualize
      hasBulkActions
      bulkActionButtons={false}
    >
      <DataTable.Col source="name" />
    </DataTable>
  );
  const list = {
    data,
    resource: "people",
    total: 100000,
    isPending: false,
    isLoading: false,
    onSelect: vi.fn(),
    onToggleItem: vi.fn(),
    setSort: vi.fn(),
    sort: { field: "id", order: "ASC" },
  };
  const view = (selectedIds: number[]) => (
    <CoreAdminContext>
      <ListContextProvider value={{ ...list, selectedIds } as never}>
        {table}
      </ListContextProvider>
    </CoreAdminContext>
  );
  const { rerender } = render(view([800]));
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes).toHaveLength(26);
  expect(boxes[0]).toHaveAccessibleName(
    /all records on this page|todos los registros de esta página/i,
  );
  expect(boxes[1]).toHaveAccessibleName(/Person 0/);
  boxes[1].focus();
  cell.mockClear();
  rerender(view([800, 0]));
  expect(boxes[1]).toHaveFocus();
  expect(boxes[1]).toBeChecked();
  expect(boxes[0]).toBePartiallyChecked();
  expect(cell).toHaveBeenCalledTimes(1);
  cell.mockClear();
  rerender(view([800, 0, 902]));
  expect(cell).not.toHaveBeenCalled();
  rerender(view([800, 2, 902]));
  expect(boxes[1]).not.toBeChecked();
  expect(boxes[3]).toBeChecked();
  expect(cell).toHaveBeenCalledTimes(2);
});

it("skips the columns portal lookup when the screen supplies its own picker", () => {
  const lookup = vi.spyOn(document, "getElementById");
  const table = (columnSelector?: boolean) => (
    <CoreAdminContext>
      <DataTable
        resource="people"
        columnSelector={columnSelector}
        data={rows.slice(0, 1)}
        total={1}
        isPending={false}
        virtualize
        bulkActionButtons={false}
      >
        <DataTable.Col source="name" />
      </DataTable>
    </CoreAdminContext>
  );
  const { rerender } = render(table(false));
  expect(screen.getByText("Person 0")).toBeInTheDocument();
  expect(lookup).not.toHaveBeenCalledWith("people.datatable-columnsSelector");
  rerender(table());
  expect(lookup).toHaveBeenCalledWith("people.datatable-columnsSelector");
});

it("lets the generic column picker hide and restore a grid column", async () => {
  const portal = document.createElement("div");
  portal.id = "people.datatable-columnsSelector";
  document.body.append(portal);
  try {
    render(
      <CoreAdminContext store={memoryStore()}>
        <DataTable
          resource="people"
          data={rows.slice(0, 1)}
          total={1}
          isPending={false}
          bulkActionButtons={false}
        >
          <DataTable.Col source="name" label="Person name" />
          <DataTable.NumberCol source="id" label="Person ID" />
        </DataTable>
      </CoreAdminContext>,
    );
    const toggles = portal.querySelectorAll('[role="switch"]');
    expect(toggles).toHaveLength(2);
    expect(screen.getByText("Person 0")).toBeVisible();
    fireEvent.click(toggles[0]!);
    await waitFor(() => expect(screen.queryByText("Person 0")).toBeNull());
    fireEvent.click(toggles[0]!);
    expect(await screen.findByText("Person 0")).toBeVisible();
  } finally {
    portal.remove();
  }
});
