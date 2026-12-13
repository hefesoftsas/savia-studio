import { render, screen, waitFor } from "@testing-library/react";
import { CoreAdminContext } from "ra-core";
import { expect, it, vi } from "vitest";
import {
  DataTableGrid as DataTable,
  prepareTableRows,
} from "./data-table-grid";

vi.mock("./columns-button", () => {
  throw new Error("The bare grid imported the column picker");
});
vi.mock("./bulk-actions-toolbar", () => {
  throw new Error("The bare grid imported the bulk toolbar");
});

const imported = vi.hoisted(() => vi.fn());
vi.mock("./windowed-rows", () => {
  imported();
  return {
    default: () => (
      <tbody>
        <tr>
          <td>Large page</td>
        </tr>
      </tbody>
    ),
  };
});

it("prepares only large pages and displays a preloaded body on the first commit", async () => {
  const table = (size: number) => (
    <CoreAdminContext>
      <DataTable
        resource="people"
        virtualize
        data={Array.from({ length: size }, (_, id) => ({
          id,
          name: "Person " + id,
        }))}
        total={100000}
        isPending={false}
      >
        <DataTable.Col source="name" />
      </DataTable>
    </CoreAdminContext>
  );
  prepareTableRows(25);
  const { rerender } = render(table(25));
  expect(screen.getByText("Person 24")).toBeVisible();
  expect(imported).not.toHaveBeenCalled();
  prepareTableRows(50);
  await waitFor(() => expect(imported).toHaveBeenCalledOnce());
  rerender(table(50));
  expect(screen.getByText("Large page")).toBeVisible();
  rerender(table(25));
  expect(screen.getByText("Person 24")).toBeVisible();
});
