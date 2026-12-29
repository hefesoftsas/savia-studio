// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { makeConfig, type StudioObject } from "@savia/studio-shared/metadata";
import { DayTasks } from "../day-tasks";
import { setStudioRuntime } from "../runtime";
import { render } from "./locale-test-render";

const parentId = "aa84062a-6e35-4631-8305-b26e73b31709";
const taskId = "bb84062a-6e35-4631-8305-b26e73b31709";
const objects = [
  {
    pluginId: "custom.maintenance",
    name: "service_visits",
    label: "Visits",
    description: "",
    config: makeConfig({
      summary: { type: "Textbox", label: "Summary" },
      deadline: { type: "DateControl", label: "Deadline" },
      resolved: { type: "Toggle", label: "Resolved" },
      asset: {
        type: "Dropdown",
        label: "Asset",
        options: [],
        config: { relation: "assets" },
      },
    }),
  },
  {
    pluginId: "custom.maintenance",
    name: "assets",
    label: "Assets",
    description: "",
    config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
  },
  {
    pluginId: "custom.laboratory",
    name: "sample_runs",
    label: "Samples",
    description: "",
    config: makeConfig({
      caption: { type: "Textarea", label: "Caption" },
      due_on: { type: "DateControl", label: "Due" },
      verified: { type: "Toggle", label: "Verified" },
    }),
  },
] as Array<StudioObject & { pluginId: string }>;

const catalog = [
  {
    manifest: { id: "custom.maintenance" },
    store: true,
    installed: { enabled: true },
    screens: [
      {
        object: "service_visits",
        view: "records",
        dayTask: {
          titleField: "summary",
          dueField: "deadline",
          completedField: "resolved",
          timeZone: "America/Bogota",
          completion: "toggle",
          parent: { collection: "assets", field: "asset" },
        },
      },
      { object: "assets", view: "records" },
    ],
  },
  {
    manifest: { id: "custom.laboratory" },
    store: true,
    installed: { enabled: true },
    screens: [
      {
        object: "sample_runs",
        view: "records",
        dayTask: {
          titleField: "caption",
          dueField: "due_on",
          completedField: "verified",
          timeZone: "Europe/Madrid",
        },
      },
    ],
  },
];

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
  vi.useRealTimers();
});

function mount(
  options: {
    version?: number;
    deny?: boolean;
    conflict?: boolean;
    writable?: string[];
    wrongParent?: boolean;
  } = {},
) {
  const entries = structuredClone(catalog);
  if (options.writable)
    Object.assign(entries[0].screens[0], {
      dayTaskWritableFields: options.writable,
    });
  if (options.wrongParent)
    entries[0].screens[0].dayTask!.parent!.collection = "other_assets";
  let resolved = false;
  let version = options.version ?? 1;
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/extensions") return Response.json({ data: entries });
    if (path.startsWith("/api/tasks?"))
      return Response.json({ data: [], total: 0, overdue: 0 });
    if (init?.method === "PATCH") {
      if (options.conflict)
        return Response.json({ error: "Conflict" }, { status: 409 });
      const body = JSON.parse(String(init.body));
      if (body._version !== version)
        return Response.json({ error: "Conflict" }, { status: 409 });
      resolved = body.resolved;
      version++;
      return Response.json({
        data: { id: taskId, resolved, _version: version },
      });
    }
    if (path.startsWith("/api/records/service_visits?")) {
      if (options.deny)
        return Response.json({ error: "Forbidden" }, { status: 403 });
      return Response.json({
        data: [
          {
            id: taskId,
            summary: "Inspect pump",
            deadline: "2026-12-28",
            resolved,
            asset: parentId,
            _version: version || undefined,
          },
        ],
        total: 1,
      });
    }
    if (path.startsWith("/api/records/sample_runs?"))
      return Response.json({
        data: [
          {
            id: "sample",
            caption: "Analyze sample",
            due_on: "2026-12-29",
            verified: false,
          },
        ],
        total: 1,
      });
    return Response.json({ data: [], total: 0 });
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 9,
    sessionGeneration: 4,
    transport,
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DayTasks objects={objects} />
    </QueryClientProvider>,
  );
  return transport;
}

it("supports unrelated task fields, zones, a parent and versioned completion", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T01:00:00Z"));
  const transport = mount();
  expect(await screen.findByText("Inspect pump")).toBeInTheDocument();
  expect(await screen.findByText("Analyze sample")).toBeInTheDocument();
  expect(
    screen
      .getByRole("link", { name: "Abrir registro relacionado" })
      .getAttribute("href"),
  ).toContain("object=assets&view=records&record=" + parentId);
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  const patch = transport.mock.calls.find(
    ([, init]) => init?.method === "PATCH",
  );
  expect(patch?.[0]).toBe("/api/records/service_visits/" + taskId);
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
    resolved: true,
    _version: 1,
  });
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
  fireEvent.change(screen.getByLabelText("Mostrar"), {
    target: { value: "overdue" },
  });
  await waitFor(() => {
    const urls = transport.mock.calls.map(
      ([path]) => new URL(path, "https://example.com"),
    );
    const conditions = (name: string) => {
      const url = [...urls]
        .reverse()
        .find(
          (u) =>
            u.pathname === "/api/records/" + name &&
            (u.searchParams.get("filters") ?? "").includes('"lt"'),
        );
      return JSON.parse(url!.searchParams.get("filters")!).conditions;
    };
    expect(conditions("service_visits")).toContainEqual({
      field: "deadline",
      op: "lt",
      value: "2026-12-28",
    });
    expect(conditions("sample_runs")).toContainEqual({
      field: "due_on",
      op: "lt",
      value: "2026-12-29",
    });
  });
});

it.each([
  [{ version: 0 }, "missing version"],
  [{ writable: [] }, "read-only field"],
])("hides completion for %s", async (options) => {
  mount(options);
  await screen.findByText("Inspect pump");
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("hides denied collections and cross-plugin parent links", async () => {
  mount({ deny: true, wrongParent: true });
  await screen.findByText("Analyze sample");
  await waitFor(() => expect(screen.queryByText("Inspect pump")).toBeNull());
  expect(
    screen.queryByRole("link", { name: "Abrir registro relacionado" }),
  ).toBeNull();
});

it("does not overwrite a conflicting task and refreshes after rejection", async () => {
  const transport = mount({ conflict: true });
  await screen.findByText("Inspect pump");
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(
      transport.mock.calls.filter(([, init]) => init?.method === "PATCH"),
    ).toHaveLength(1),
  );
  await waitFor(() =>
    expect(
      transport.mock.calls.filter(([path]) =>
        path.startsWith("/api/records/service_visits?"),
      ).length,
    ).toBeGreaterThan(1),
  );
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});

it("never sends a stale task to a different workspace session", async () => {
  const transport = mount();
  await screen.findByText("Inspect pump");
  setStudioRuntime({
    embedded: true,
    tenantId: 10,
    sessionGeneration: 5,
    transport,
  });
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeDisabled());
  expect(
    transport.mock.calls.filter(([, init]) => init?.method === "PATCH"),
  ).toHaveLength(0);
});
