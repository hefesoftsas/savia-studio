import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { IntegrationDashboard } from "./integration-dashboard";
import type { ApiClient } from "@/api/api-client";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function mount() {
  const get = vi.fn(async (path: string) =>
    path.includes("metrics")
      ? {
          groups: [
            {
              flow: "sales",
              status: "failed",
              mode: "live",
              total: 1,
              latest: "2026-01-01 13:00:00",
            },
            {
              flow: "sales",
              status: "success",
              mode: "mock",
              total: 3,
              latest: "2026-01-01 14:00:00",
            },
          ],
        }
      : {
          data: {
            items: [
              {
                id: "a:1",
                name: "Sync",
                created_at: "2026-01-01 13:00:00",
                status: "failed",
                delivery: "unconfirmed",
              },
              {
                id: "b",
                name: "Query",
                created_at: "2026-01-01 14:00:00",
                status: "failed",
                recoverable: true,
              },
            ],
          },
        },
  );
  const post = vi.fn(async () => ({}));
  render(
    <IntegrationDashboard
      apiClient={{ get, post } as unknown as ApiClient}
      working={false}
      tenant="tenant:101"
    />,
  );
  return { get, post };
}
it("filters modes and requests scoped date ranges", async () => {
  const { get, post } = mount();
  await screen.findByText("75%");
  fireEvent.change(screen.getByLabelText("Modo"), {
    target: { value: "live" },
  });
  expect(screen.getByText("0%")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Periodo de solicitudes"), {
    target: { value: "168" },
  });
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      "/v1/savia-request/api/connectors/metrics?tenant=tenant%3A101&hours=168",
      expect.anything(),
    ),
  );
  expect(post).not.toHaveBeenCalled();
});
it("requires confirmation and never offers replay for uncertain deliveries", async () => {
  const { post } = mount();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const review = await screen.findByRole("button", {
    name: "Marcar como revisada",
  });
  fireEvent.click(review);
  expect(post).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(review);
  await screen.findByText(/Revisión registrada/);
  expect(post).toHaveBeenCalledExactlyOnceWith(
    "/v1/studio/101/api/workflow-executions/a%3A1/request-review",
    {},
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Reintentar simulación" }),
  );
  await screen.findByText("Simulación en cola.");
  expect(post).toHaveBeenLastCalledWith(
    "/v1/studio/101/api/workflow-executions/b/request-retry",
    {},
  );
});

it("keeps request metrics visible when workflow history has no items array", async () => {
  const get = vi.fn(async (path: string) =>
    path.includes("/metrics")
      ? {
          groups: [
            {
              flow: "orders",
              mode: "mock",
              status: "success",
              total: 1,
              latest: "2026-01-01 14:00:00",
            },
          ],
        }
      : path.includes("/history")
        ? { items: [] }
        : { data: [] },
  );
  render(
    <IntegrationDashboard
      apiClient={{ get } as unknown as ApiClient}
      tenant="tenant:101"
      working={false}
    />,
  );
  expect(
    await screen.findByText("Historial de workflows no disponible."),
  ).toBeVisible();
  expect(screen.getByText("100%")).toBeVisible();
});
it("shows measured latency and narrows the list to affected requests", async () => {
  const get = vi.fn(async (path: string) =>
    path.includes("metrics")
      ? {
          groups: [
            {
              flow: "orders",
              mode: "mock",
              status: "failed",
              total: 2,
              timed: 2,
              averageMs: 12,
              peakMs: 20,
              latest: "2026-12-12",
            },
            {
              flow: "invoices",
              mode: "mock",
              status: "success",
              total: 3,
              latest: "2026-12-12",
            },
          ],
        }
      : { data: { items: [] } },
  );
  render(
    <IntegrationDashboard
      apiClient={{ get } as unknown as ApiClient}
      working={false}
      tenant="tenant:101"
    />,
  );
  expect(await screen.findByText(/12 ms \/ 20 ms/)).toBeVisible();
  fireEvent.click(screen.getByLabelText(/Solicitudes afectadas: 1/));
  expect(screen.queryByText("invoices")).toBeNull();
  expect(screen.getByText("orders")).toBeVisible();
});
it("surfaces recurrent failures, slower runs and scoped expiring credentials", async () => {
  const get = vi.fn(async (path: string) =>
    path.includes("/metrics")
      ? {
          groups: [
            {
              flow: "orders",
              mode: "live",
              status: "failed",
              total: 3,
              degraded: true,
              latest: "2026-01-01",
            },
          ],
          expiring: [
            {
              name: "Demo",
              environment: "test",
              expiresAt: "2020-01-01T00:00:00Z",
            },
          ],
        }
      : { data: { items: [] } },
  );
  render(
    <IntegrationDashboard
      apiClient={{ get } as unknown as ApiClient}
      tenant="tenant:101"
      working={false}
    />,
  );
  const alerts = await screen.findByRole("region", {
    name: "Alertas de integración",
  });
  expect(alerts).toHaveTextContent("3 fallos recurrentes");
  expect(alerts).toHaveTextContent("Duración media duplicada");
  expect(screen.getByRole("link", { name: "Demo · test" })).toHaveAttribute(
    "href",
    "#/savia-request?view=secretos&tenantId=101&environment=test",
  );
});

it("shows the saved provider contract alert and impacted connector consumers", async () => {
  const post = vi.fn(async () => ({}));
  const get = vi.fn(async (path: string) => {
    if (path.includes("/monitoring"))
      return {
        snapshot: {
          checkedAt: "2026-12-12T10:00:00.000Z",
          groups: [],
          expiring: [],
          contracts: [],
          providers: [{ providerId: "orders-api", ok: true }],
          providerContracts: [
            {
              providerId: "orders-api",
              eventId: "2026-12-12T10:00:00.000Z",
              flowIds: ["orders"],
              added: ["/paths/~1orders/post/requestBody/properties/quantity"],
              removed: [],
              changed: [],
              consumers: [
                {
                  connectorId: "order-sync",
                  connectorName: "Order sync",
                  actions: ["Create order"],
                },
              ],
            },
          ],
        },
      };
    if (path.includes("metrics")) return { groups: [] };
    return { data: { items: [] } };
  });
  render(
    <IntegrationDashboard
      apiClient={{ get, post } as unknown as ApiClient}
      working={false}
      tenant="tenant:101"
    />,
  );
  expect(
    await screen.findByText("OpenAPI del proveedor actualizado · orders-api"),
  ).toBeVisible();
  expect(screen.getByText("Consumidores afectados: Order sync")).toBeVisible();
  const review = screen.getByRole("button", {
    name: "Marcar OpenAPI como revisado",
  });
  expect(review).toBeVisible();
  fireEvent.click(review);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/v1/savia-request/api/connectors/monitoring/providers/orders-api/review?tenant=tenant%3A101",
      {},
    ),
  );
});
