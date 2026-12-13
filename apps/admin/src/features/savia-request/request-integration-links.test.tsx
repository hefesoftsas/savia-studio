import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { RunTrace } from "./run-trace";
import { RequestDependencies } from "./request-dependencies";
afterEach(cleanup);
it("shows published and draft dependencies on demand with a tenant-bound editor link", async () => {
  const get = vi.fn(async () => ({
    workflows: [{ id: "wf", name: "Orders", draft: true, published: true }],
    forms: ["order_form"],
    connectors: [
      {
        id: "crm",
        name: "CRM",
        versionId: "v1",
        employees: ["operator"],
        buttons: [{ name: "Sync", collection: "orders", apps: ["studio"] }],
      },
    ],
    truncated: true,
  }));
  render(
    <RequestDependencies
      tenant="tenant:101"
      flowId="lookup"
      client={{ get } as unknown as ApiClient}
    />,
  );
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button"));
  expect(
    await screen.findByRole("link", { name: /Orders.*borrador y publicado/ }),
  ).toHaveAttribute("href", "#/savia-flows?tenantId=101&workflowId=wf");
  expect(get).toHaveBeenCalledWith(
    "/v1/savia-request/api/connectors/dependencies/lookup?tenant=tenant%3A101",
  );
  expect(screen.getByText(/orders \/ Sync/)).toBeVisible();
  expect(screen.getByText(/operator/)).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("parcial");
});
it("only displays timing and HTTP metadata when inspecting a correlated run", async () => {
  const get = vi.fn(async () => ({
    run: {
      id: "r1",
      flowId: "lookup",
      steps: [
        {
          name: "Search",
          status: "success",
          httpStatus: 200,
          durationMs: 42,
          responseJson: { secret: "PRIVATE" },
        },
      ],
    },
  }));
  render(
    <RunTrace
      client={{ get } as unknown as ApiClient}
      tenant="tenant:101"
      flow="lookup"
      id="r1"
      label="Lookup"
    />,
  );
  fireEvent.click(screen.getByText(/Ver pasos/));
  expect(await screen.findByText(/HTTP 200.*42 ms/)).toBeVisible();
  expect(screen.queryByText(/PRIVATE/)).toBeNull();
  expect(get).toHaveBeenCalledWith(
    "/v1/savia-request/api/flows/lookup/runs/r1?tenant=tenant%3A101",
  );
});
