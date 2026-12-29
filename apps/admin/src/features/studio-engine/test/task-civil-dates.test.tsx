import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { TaskPanel } from "../operations";
import { DayTasks } from "../day-tasks";
import { makeConfig } from "@savia/studio-shared/metadata";
import { setStudioRuntime } from "../runtime";
import { render } from "./locale-test-render";

const zone = vi.hoisted(() => ({ value: "America/Bogota" }));
vi.mock("@savia/studio-shared/civil-date", async (original) => ({
  ...(await original<typeof import("@savia/studio-shared/civil-date")>()),
  localTimeZone: () => zone.value,
}));

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
  vi.useRealTimers();
});

it.each([
  ["America/Bogota", "2026-12-29T01:00:00Z", "2026-12-28"],
  ["Europe/Madrid", "2026-12-28T23:30:00Z", "2026-12-29"],
])(
  "uses the civil day in %s for defaults, styling and requests",
  async (timeZone, instant, today) => {
    zone.value = timeZone;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instant));
    const transport = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({
        data: [
          {
            id: "task",
            title: "Due today",
            owner: "",
            due_at: today,
            status: "pending",
            version: 1,
            object_name: "test",
            record_id: "record",
          },
        ],
        total: 1,
        overdue: 0,
      }),
    );
    setStudioRuntime({ embedded: true, transport });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <TaskPanel objectName="test" recordId="record" />
      </QueryClientProvider>,
    );
    const title = await screen.findByText("Due today");
    expect(title.parentElement?.querySelector(".op-overdue")).toBeNull();
    const url = new URL(
      transport.mock.calls[0][0] as string,
      "https://example.com",
    );
    expect(url.searchParams.get("timeZone")).toBe(timeZone);
    fireEvent.click(screen.getByRole("button", { name: "Tarea" }));
    expect(screen.getByLabelText("Vencimiento")).toHaveValue(today);
    fireEvent.change(screen.getByLabelText("Mostrar"), {
      target: { value: "overdue" },
    });
    await waitFor(() =>
      expect(
        transport.mock.calls.some(([path]) =>
          String(path).includes("status=overdue"),
        ),
      ).toBe(true),
    );
  },
);

it("keeps procurement business days in Bogotá while generic tasks use the user zone", async () => {
  zone.value = "Europe/Madrid";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T01:00:00Z"));
  const transport = vi.fn(async (path: string) => {
    if (path === "/api/extensions")
      return Response.json({
        data: [
          {
            manifest: { id: "procurement.licitaciones" },
            store: true,
            installed: { enabled: true },
            screens: [{ object: "procurement_project_tasks", view: "records" }],
          },
          {
            manifest: { id: "example.service" },
            store: true,
            installed: { enabled: true },
            screens: [{ object: "example_tasks", view: "records" }],
          },
        ],
      });
    return Response.json({ data: [], total: 0, overdue: 0 });
  });
  setStudioRuntime({ embedded: true, transport });
  const config = makeConfig({
    title: { type: "Textbox", label: "Title" },
    due_date: { type: "DateControl", label: "Due" },
    completed: { type: "Toggle", label: "Completed" },
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DayTasks
        objects={[
          {
            name: "procurement_project_tasks",
            pluginId: "procurement.licitaciones",
            label: "Tender",
            description: "",
            config,
          },
          {
            name: "example_tasks",
            pluginId: "example.service",
            label: "Generic",
            description: "",
            config,
          },
        ]}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Mostrar"), {
    target: { value: "overdue" },
  });
  await waitFor(() => {
    const requests = transport.mock.calls.map(
      ([path]) => new URL(path, "https://example.com"),
    );
    const due = (name: string) => {
      const request = [...requests]
        .reverse()
        .find(
          (url) =>
            url.pathname === "/api/records/" + name &&
            (url.searchParams.get("filters") ?? "").includes('"lt"'),
        );
      return JSON.parse(request!.searchParams.get("filters")!).conditions.find(
        (c: any) => c.op === "lt",
      ).value;
    };
    expect(due("procurement_project_tasks")).toBe("2026-12-28");
    expect(due("example_tasks")).toBe("2026-12-29");
  });
});
