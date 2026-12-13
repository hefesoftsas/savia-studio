import { createAppI18nProvider } from "@/lib/i18nProvider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CoreAdminContext, ListContextProvider } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { SelectionToolbar } from "./selection-toolbar";

const imports = vi.hoisted(() => vi.fn());
vi.mock("./bulk-delete-button", () => {
  imports("delete");
  return { BulkDeleteButton: () => <button>Remove</button> };
});
vi.mock("./bulk-export-button", () => {
  imports("export");
  return { BulkExportButton: () => <button>Export</button> };
});
vi.mock("./select-all-button", () => {
  imports("select");
  return { SelectAllButton: () => <button>All</button> };
});
vi.mock("@/i18n/locales/ui", () => {
  throw new Error("The records grid must not load the full UI message catalog");
});

afterEach(cleanup);

it("keeps the Studio selection independent of generic actions and retains admin defaults", async () => {
  await import("@/features/studio-engine/records");
  const clear = vi.fn();
  const view = (selectedIds: number[], toolbar: React.ReactNode) => (
    <CoreAdminContext i18nProvider={createAppI18nProvider("en")}>
      <ListContextProvider
        value={{ selectedIds, onUnselectItems: clear } as never}
      >
        {toolbar}
      </ListContextProvider>
    </CoreAdminContext>
  );
  const custom = (
    <SelectionToolbar>
      <button>Studio action</button>
    </SelectionToolbar>
  );
  const { rerender } = render(view([], custom));
  expect(screen.queryByRole("button")).toBeNull();
  rerender(view([1, 2], custom));
  expect(screen.getByText("Studio action")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Unselect" }));
  expect(clear).toHaveBeenCalledOnce();
  expect(imports).not.toHaveBeenCalled();
  const { BulkActionsToolbar } = await import("./bulk-actions-toolbar");
  rerender(view([1], <BulkActionsToolbar />));
  for (const name of ["All", "Export", "Remove"])
    expect(screen.getByRole("button", { name })).toBeVisible();
  rerender(
    view(
      [1],
      <BulkActionsToolbar>
        <button>Custom action</button>
      </BulkActionsToolbar>,
    ),
  );
  expect(screen.getByText("Custom action")).toBeVisible();
  expect(screen.queryByText("Remove")).toBeNull();
});
