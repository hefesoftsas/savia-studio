import { mockPhoneViewport } from "@/test/phone-viewport";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AccessControlClient } from "@/api/access-control-client";
import { createAdminQueryClient } from "@/queries/query-policy";
import { EffectivePermissions } from "./effective-permissions";

afterEach(cleanup);

it.each(["initial load", "background refresh"] as const)(
  "recovers effective permissions after a failed %s",
  async (failure) => {
    const getEffective = vi.fn().mockResolvedValue({
      grants: [
        {
          id: "new",
          resource: "calendar",
          action: "read",
          fields: ["title"],
          predicate: { all: true },
        },
      ],
    });
    if (failure === "background refresh") {
      getEffective.mockResolvedValueOnce({
        grants: [
          {
            id: "previous",
            resource: "projects",
            action: "read",
            fields: ["title"],
            predicate: { all: true },
          },
        ],
      });
    }
    getEffective.mockRejectedValueOnce(new Error("Network interrupted"));
    const client = { getEffective } as unknown as AccessControlClient;
    const queryClient = createAdminQueryClient();
    queryClient.setQueryDefaults(["access-control", "effective"], {
      retry: false,
    });
    render(
      <QueryClientProvider client={queryClient}>
        <EffectivePermissions
          client={client}
          scope="tenant:101"
          principalId="member"
        />
      </QueryClientProvider>,
    );

    if (failure === "background refresh") {
      await screen.findByText("projects");
      await act(() =>
        queryClient.invalidateQueries({
          queryKey: ["access-control", "effective", "tenant:101"],
        }),
      );
      expect(screen.getByText("projects")).toBeVisible();
    }
    const retry = await screen.findByRole("button", { name: "Retry" });
    fireEvent.click(retry);

    await screen.findByText("calendar");
    expect(screen.queryByText("projects")).toBeNull();
    expect(screen.queryByText(/Network interrupted/)).toBeNull();
    expect(getEffective).toHaveBeenLastCalledWith("tenant:101", "member");
  },
);

it("pairs each phone permission with its fields and record scope", async () => {
  mockPhoneViewport();
  const client = {
    getEffective: async () => ({
      grants: [
        {
          id: "grant",
          resource: "calendar",
          action: "read",
          fields: ["title", "date"],
          predicate: { all: true },
        },
      ],
    }),
  } as unknown as AccessControlClient;
  render(
    <QueryClientProvider client={createAdminQueryClient()}>
      <EffectivePermissions
        client={client}
        scope="tenant:101"
        principalId="member"
      />
    </QueryClientProvider>,
  );
  const table = await screen.findByRole("table");
  expect(table).toHaveAttribute("data-stack-on-mobile");
  const labels = Array.from(
    table.querySelectorAll(".stacked-table-label"),
    (el) => el.textContent,
  );
  expect(labels).toEqual(["Resource", "Action", "Fields", "Record scope"]);
  expect(table).toHaveTextContent("title, date");
  expect(table).toHaveTextContent("All records");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "absent" },
  });
  expect(screen.queryByText("calendar")).toBeNull();
  expect(screen.getByText("No matching access")).toBeVisible();
});
