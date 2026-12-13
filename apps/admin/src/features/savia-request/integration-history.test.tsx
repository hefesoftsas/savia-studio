import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { IntegrationHistory } from "./integration-history";
import type { ApiClient } from "@/api/api-client";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("paginates timings, changes thresholds and only resumes inspected receipts after confirmation", async () => {
  const get = vi.fn(async (path: string) => {
    if (path.endsWith("/event"))
      return {
        data: {
          id: "event",
          allowed: true,
          version: "v1",
          fields: [{ path: "trigger.title", type: "string" }],
        },
      };
    if (path.includes("workflow-receipts"))
      return {
        data: { items: [{ id: "event", name: "Inbound", status: "failed" }] },
      };
    if (path.includes("cursor=")) return { items: [] };
    return {
      items: [
        { id: "request", flow_id: "quotes", status: "success", duration: 3500 },
      ],
      nextCursor: "a+b",
    };
  });
  const post = vi.fn(async () => ({})),
    reload = vi.fn();
  render(
    <IntegrationHistory
      client={{ get, post } as unknown as ApiClient}
      tenant="tenant:101"
      mode="mock"
      hours="24"
      refresh={0}
      disabled={false}
      onRefresh={reload}
    />,
  );
  await screen.findByText(/Media 3500 ms/);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Alerta de lentitud/), {
    target: { value: "3000" },
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    /Ejecuciones lentas \(1\)/,
  );
  fireEvent.click(screen.getByText("Siguiente"));
  await screen.findByText("Sin eventos.");
  expect(get).toHaveBeenLastCalledWith(
    expect.stringContaining("cursor=a%2Bb"),
    expect.anything(),
  );
  fireEvent.click(screen.getByText("Webhooks entrantes"));
  fireEvent.click(await screen.findByText("Inspeccionar"));
  await screen.findByText("trigger.title · string");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(screen.getByText("Reanudar desde el fallo"));
  expect(post).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByText("Reanudar desde el fallo"));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledExactlyOnceWith(
    "/v1/studio/101/api/workflow-receipts/event/resume",
    {},
  );
});
