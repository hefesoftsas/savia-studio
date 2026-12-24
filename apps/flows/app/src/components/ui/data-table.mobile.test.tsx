// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DataTable } from "./data-table";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

it("uses labeled records on phones and returns to the table after resizing", async () => {
  const media = new EventTarget() as EventTarget & { matches: boolean };
  media.matches = true;
  vi.stubGlobal("matchMedia", () => media);
  vi.stubGlobal("innerWidth", 390);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <DataTable
          data={[
            { type: "Manual", name: "Customer update", status: "Completed" },
          ]}
          columns={[
            {
              accessorKey: "type",
              header: "Type",
              cell: ({ getValue }) => String(getValue()),
            },
            {
              accessorKey: "name",
              header: "Workflow",
              cell: ({ getValue }) => <a href="/run">{String(getValue())}</a>,
            },
            {
              accessorKey: "status",
              header: "Status",
              cell: ({ getValue }) => String(getValue()),
            },
          ]}
        />,
      ),
    );
    expect(host.querySelector("article [role=heading]")?.textContent).toBe(
      "Customer update",
    );
    expect(
      [...host.querySelectorAll("dt")].map((el) => el.textContent),
    ).toEqual(["Type", "Status"]);
    expect(
      [...host.querySelectorAll("dd")].map((el) => el.textContent),
    ).toEqual(["Manual", "Completed"]);
    expect(host.querySelector("table")).toBeNull();
    await act(async () => {
      vi.stubGlobal("innerWidth", 1024);
      media.matches = false;
      media.dispatchEvent(new Event("change"));
    });
    expect(host.querySelector("table")).not.toBeNull();
    expect(host.querySelector("article")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
