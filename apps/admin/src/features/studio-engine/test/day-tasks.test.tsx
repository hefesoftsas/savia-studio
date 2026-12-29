import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeConfig } from "@savia/studio-shared/metadata";
import { afterEach, expect, it, vi } from "vitest";
import { DayTasks } from "../day-tasks";
import { setStudioRuntime } from "../runtime";
import { render } from "./locale-test-render";

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
});

function mount(
  visible = true,
  pluginId = "procurement.licitaciones",
  conflict = false,
) {
  let completed = false;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      if (conflict)
        return Response.json({ error: "Conflict" }, { status: 409 });
      completed = JSON.parse(String(init.body)).completed;
      return Response.json({
        data: { id: "a", completed, _version: completed ? 2 : 3 },
      });
    }
    expect(init?.method).toBe("GET");
    if (path === "/api/extensions")
      return Response.json({
        data: [
          {
            manifest: { id: pluginId },
            store: true,
            builtIn: false,
            installed: { enabled: true },
            screens: [
              {
                object:
                  pluginId === "procurement.licitaciones"
                    ? "procurement_project_tasks"
                    : "example_tasks",
                view: "records",
              },
            ],
          },
        ],
      });
    if (path.startsWith("/api/tasks?"))
      return Response.json({ data: [], total: 0, overdue: 0 });
    return Response.json({
      data: [
        {
          id: "a",
          project_id: "aa84062a-6e35-4631-8305-b26e73b31709",
          title: "Check bid",
          due_date: "2020-01-01",
          completed,
          _version: completed ? 2 : 1,
        },
      ],
      total: 1,
    });
  });
  setStudioRuntime({ embedded: true, tenantId: 24, transport });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DayTasks
        objects={
          visible
            ? [
                {
                  pluginId,
                  name:
                    pluginId === "procurement.licitaciones"
                      ? "procurement_project_tasks"
                      : "example_tasks",
                  label: "Tender tasks",
                  description: "",
                  config: makeConfig({
                    due_date: { type: "DateControl", label: "Due" },
                    completed: { type: "Toggle", label: "Completed" },
                    title: { type: "Textbox", label: "Task" },
                  }),
                },
                ...(pluginId === "procurement.licitaciones"
                  ? [
                      {
                        pluginId,
                        name: "procurement_projects",
                        label: "Projects",
                        description: "",
                        config: makeConfig({
                          name: { type: "Textbox", label: "Name" },
                        }),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />
    </QueryClientProvider>,
  );
  return transport;
}

it("links to the source project and shares the status filter without writing records", async () => {
  const transport = mount();
  const link = await screen.findByRole("link", { name: /Check bid/ });
  expect(link.getAttribute("href")).toBe(
    "#/studio?tenantId=24&object=procurement_project_tasks&plugin.procurement.licitaciones.section=tasks&plugin.procurement.licitaciones.projectId=aa84062a-6e35-4631-8305-b26e73b31709",
  );
  expect(screen.getByRole("link", { name: "Abrir proyecto" })).toHaveAttribute(
    "href",
    "#/studio?tenantId=24&object=procurement_projects&plugin.procurement.licitaciones.section=project&plugin.procurement.licitaciones.projectId=aa84062a-6e35-4631-8305-b26e73b31709",
  );
  expect(link.textContent).toContain("Vencida");
  fireEvent.change(screen.getByLabelText("Mostrar"), {
    target: { value: "done" },
  });
  await waitFor(() =>
    expect(
      transport.mock.calls.some(([path]) => path.includes("status=done")),
    ).toBe(true),
  );
  const filters = transport.mock.calls
    .filter(([path]) => path.startsWith("/api/records/"))
    .map(
      ([path]) =>
        JSON.parse(
          new URL(path, "https://example.com").searchParams.get("filters")!,
        ).conditions[0].value,
    );
  expect(filters).toEqual([false, true]);
});
it("does not query a task collection outside the visible workspace", async () => {
  const transport = mount(false);
  await screen.findByText("No hay tareas en esta vista.");
  expect(
    transport.mock.calls.every(([path]) => path.startsWith("/api/tasks?")),
  ).toBe(true);
});

it("opens other compatible plugins without sending project state", async () => {
  mount(true, "example.service");
  expect(
    await screen.findByRole("link", { name: /Check bid/ }),
  ).toHaveAttribute("href", "#/studio?tenantId=24&object=example_tasks");
  expect(screen.queryByRole("link", { name: "Abrir proyecto" })).toBeNull();
});

it("persists only the versioned task status and can reopen it", async () => {
  const transport = mount();
  fireEvent.click(
    await screen.findByRole("checkbox", { name: /Marcar como completada/ }),
  );
  await screen.findByText("Completada");
  fireEvent.click(
    await screen.findByRole("checkbox", { name: /Volver a pendiente/ }),
  );
  await screen.findByText("Vencida");
  expect(
    transport.mock.calls
      .filter(([, opts]) => opts?.method === "PATCH")
      .map(([path, opts]) => [path, JSON.parse(String(opts?.body))]),
  ).toEqual([
    [
      "/api/records/procurement_project_tasks/a",
      { completed: true, _version: 1 },
    ],
    [
      "/api/records/procurement_project_tasks/a",
      { completed: false, _version: 2 },
    ],
  ]);
});
it("does not mark a conflicting edit as saved", async () => {
  const transport = mount(true, "procurement.licitaciones", true);
  fireEvent.click(await screen.findByRole("checkbox"));
  await waitFor(() =>
    expect(
      transport.mock.calls.filter(
        ([path, opts]) =>
          path.startsWith("/api/records/") && opts?.method === "GET",
      ),
    ).toHaveLength(2),
  );
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});
