// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/components/auth-context", () => ({
  useAuth: () => ({ organization: { id: "org-a" } }),
}));
vi.mock("@/config/api", () => ({ getApiBaseUrl: () => "/api" }));
vi.mock("@xyflow/react", () => ({
  Background: () => null,
  Controls: () => null,
  Handle: () => null,
  Position: { Top: "top", Bottom: "bottom" },
  ReactFlow: ({
    nodes,
    onNodeClick,
  }: {
    nodes: { id: string }[];
    onNodeClick: (event: unknown, node: { id: string }) => void;
  }) => (
    <div aria-label="Workflow graph mock">
      {nodes.map((node) => (
        <button key={node.id} onClick={(event) => onNodeClick(event, node)}>
          Select {node.id}
        </button>
      ))}
    </div>
  ),
  applyNodeChanges: (_changes: unknown, nodes: unknown) => nodes,
}));

import { NativeWorkflowEditorPage } from "./native-workflow-editor-page";

describe("NativeWorkflowEditorPage published trigger", () => {
  let container: HTMLDivElement;
  let root: Root | undefined;
  let router: ReturnType<typeof createMemoryRouter> | undefined;

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = undefined;
    router?.dispose();
    router = undefined;
    container?.remove();
    vi.unstubAllGlobals();
  });

  async function render(
    workflow: Record<string, unknown>,
    { revalidateOnFocus = false }: { revalidateOnFocus?: boolean } = {},
  ) {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/workflows/flow-1"))
          return jsonResponse({ data: workflow });
        if (url.endsWith("/objects"))
          return jsonResponse({ data: [requestObject] });
        if (url.endsWith("/workflows"))
          return jsonResponse({ data: [workflow] });
        if (url.endsWith("/executions")) return jsonResponse({ data: [] });
        if (url.endsWith("/workflow-inbox")) return jsonResponse({ data: [] });
        if (url.endsWith("/workflow-bundles"))
          return jsonResponse({ data: [] });
        if (url.endsWith("/webhook")) return jsonResponse({ data: null });
        if (url.endsWith("/start") && init?.method === "POST")
          return jsonResponse({
            data: {
              id: "run-1",
              status: "queued",
              created_at: "2026-12-01T00:00:00.000Z",
              version_id: "published-17",
              node_id: null,
            },
          });
        return jsonResponse({ data: [] });
      },
    );

    router = createMemoryRouter(
      [
        {
          path: "/org/:organizationId/native-flows/:id",
          element: <NativeWorkflowEditorPage />,
        },
      ],
      { initialEntries: ["/org/org-a/native-flows/flow-1"] },
    );
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <SWRConfig
          value={{
            provider: () => new Map(),
            dedupingInterval: 0,
            focusThrottleInterval: 0,
            shouldRetryOnError: false,
            revalidateOnFocus,
          }}
        >
          <RouterProvider router={router!} />
        </SWRConfig>,
      );
    });
    await settle();
  }

  async function click(label: string) {
    const button = [...container.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.includes(label),
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await settle();
  }

  it("runs the published manual trigger with its collection inputs and version", async () => {
    await render(
      workflow({ type: "webhook" }, { type: "manual", collection: "requests" }),
    );

    expect(container.textContent).toContain("Manual run");
    expect(container.textContent).toContain("Run published version");
    expect(container.textContent).toContain("Request code");

    const requestCodeInput = [...container.querySelectorAll("input")].find(
      (input) =>
        [...container.querySelectorAll("label")].some(
          (label) =>
            label.htmlFor === input.id &&
            label.textContent?.includes("Request code"),
        ),
    );
    expect(requestCodeInput).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(requestCodeInput, "REQ-42");
      requestCodeInput?.dispatchEvent(new Event("input", { bubbles: true }));
      requestCodeInput?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(requestCodeInput?.value).toBe("REQ-42");

    await click("Run published version");

    const startCall = fetchMock.mock.calls.find(
      ([url, options]) =>
        String(url).endsWith("/workflows/flow-1/start") &&
        options?.method === "POST",
    );
    expect(startCall).toBeDefined();
    expect(JSON.parse(startCall?.[1]?.body as string)).toMatchObject({
      expectedVersion: "published-17",
      data: { request_code: "REQ-42" },
    });
  });

  it.each([
    {
      action: "Cancel run",
      operation: "cancel",
      initial: "queued",
      next: "cancelled",
    },
    {
      action: "Retry failed step",
      operation: "retry",
      initial: "failed",
      next: "queued",
    },
  ])("updates the open run details after $action", async (scenario) => {
    await render(workflow({ type: "manual" }, { type: "manual" }));
    const fetchDefault = fetchMock.getMockImplementation();
    const run = {
      id: "run-1",
      created_at: "2026-12-01T00:00:00.000Z",
      version_id: "published-17",
      node_id: null,
    };
    let status = scenario.initial;
    fetchMock.mockImplementation((input, init) => {
      const path = String(input);
      if (path.endsWith("/workflow-executions/run-1")) {
        return Promise.resolve(jsonResponse({ data: { ...run, status } }));
      }
      if (
        path.endsWith(`/workflow-executions/run-1/${scenario.operation}`) &&
        init?.method === "POST"
      ) {
        status = scenario.next;
        return Promise.resolve(jsonResponse({ data: { ...run, status } }));
      }
      return fetchDefault!(input, init);
    });

    await click("Run published version");
    const details = container.querySelector('[aria-label="Run details"]');
    expect(details?.querySelector("strong")?.textContent).toBe(
      scenario.initial,
    );
    await click(scenario.action);
    expect(details?.querySelector("strong")?.textContent).toBe(scenario.next);
    expect(details?.textContent).not.toContain(scenario.action);
  });

  it("keeps a pending cancellation scoped to its run after selecting another", async () => {
    await render(workflow({ type: "manual" }, { type: "manual" }));
    const fetchDefault = fetchMock.getMockImplementation();
    const pendingCancel = deferred<Response>();
    const pendingRefresh = deferred<Response>();
    const first = {
      id: "run-1",
      status: "queued",
      created_at: "2026-12-01T00:00:00.000Z",
      version_id: "published-17",
      node_id: null,
    };
    const second = { ...first, id: "run-2", status: "waiting" };
    const cancelled = { ...first, status: "cancelled" };
    let firstStatus = first;
    let firstReads = 0;
    fetchMock.mockImplementation((input, init) => {
      const path = String(input);
      if (path.endsWith("/executions"))
        return Promise.resolve(jsonResponse({ data: [firstStatus, second] }));
      if (path.endsWith("/workflow-executions/run-1"))
        return ++firstReads === 1
          ? Promise.resolve(jsonResponse({ data: first }))
          : pendingRefresh.promise;
      if (path.endsWith("/workflow-executions/run-2"))
        return Promise.resolve(jsonResponse({ data: second }));
      if (path.endsWith("/workflow-executions/run-1/cancel"))
        return pendingCancel.promise;
      return fetchDefault!(input, init);
    });
    const detailStatus = () =>
      container.querySelector('[aria-label="Run details"] strong')?.textContent;

    await click("Run published version");
    expect(detailStatus()).toBe("queued");
    await click("Cancel run");
    await click("waiting");
    expect(detailStatus()).toBe("waiting");
    firstStatus = cancelled;
    await act(async () =>
      pendingCancel.resolve(jsonResponse({ data: cancelled })),
    );
    await settle();
    expect(detailStatus()).toBe("waiting");

    try {
      await click("cancelled");
      expect(detailStatus()).toBe("cancelled");
    } finally {
      await act(async () =>
        pendingRefresh.resolve(jsonResponse({ data: cancelled })),
      );
    }
  });

  it("shows inbound webhook settings instead of a manual form for a published webhook", async () => {
    await render(workflow({ type: "manual" }, { type: "webhook" }));

    expect(container.textContent).toContain("Receive external events");
    expect(container.textContent).not.toContain("Run published version");
    expect(container.textContent).not.toContain("Manual run");
  });

  it("opens a fresh destination form when selecting another webhook step", async () => {
    const trigger = { type: "manual" };
    const webhook = {
      type: "webhook",
      destinationId: "",
      destinationRevision: 1,
      values: {},
    };
    await render(
      workflow(trigger, trigger, {
        definition: {
          trigger,
          nodes: [
            { ...webhook, id: "first" },
            { ...webhook, id: "second" },
          ],
        },
      }),
    );
    const destinationName = () =>
      [...container.querySelectorAll("label")]
        .find((label) => label.textContent?.trim() === "Destination name")
        ?.querySelector("input");

    await click("New destination");
    const firstName = destinationName();
    if (!firstName) throw new Error("Missing destination name field");
    await changeInputValue(firstName, "First draft");
    expect(destinationName()?.value).toBe("First draft");

    await click("Select second");
    expect(destinationName()).toBeUndefined();
    await click("New destination");
    expect(destinationName()?.value).toBe("");
  });

  it("keeps a cleared schedule date blank and saves a replacement UTC date", async () => {
    const scheduled = workflow(
      {
        type: "schedule",
        intervalMinutes: 60,
        startAt: "2030-05-06T07:08:00.000Z",
      },
      { type: "schedule" },
    );
    await render(scheduled);
    const fetchDefault = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((input, init) => {
      if (
        String(input).endsWith("/workflows/flow-1") &&
        init?.method === "PUT"
      ) {
        return Promise.resolve(
          jsonResponse({
            data: workflow(
              {
                type: "schedule",
                intervalMinutes: 60,
                startAt: "2032-11-06T04:25:00.000Z",
              },
              { type: "schedule" },
              { revision: 5 },
            ),
          }),
        );
      }
      return fetchDefault!(input, init);
    });

    await click("Trigger");
    const startAtInput = container.querySelector<HTMLInputElement>(
      'input[type="datetime-local"]',
    );
    expect(startAtInput?.value).toBe("2030-05-06T07:08");

    await changeInputValue(startAtInput!, "");
    expect(startAtInput?.value).toBe("");
    expect(startAtInput?.getAttribute("aria-invalid")).toBe("true");
    await click("Save draft");
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          String(url).endsWith("/workflows/flow-1") &&
          options?.method === "PUT",
      ),
    ).toBe(false);

    await changeInputValue(startAtInput!, "2032-11-06T04:25");
    expect(startAtInput?.value).toBe("2032-11-06T04:25");
    expect(saveDraftButton().disabled).toBe(false);
    await click("Save draft");

    const putCall = fetchMock.mock.calls.find(
      ([url, options]) =>
        String(url).endsWith("/workflows/flow-1") && options?.method === "PUT",
    );
    expect(putCall).toBeDefined();
    expect(
      JSON.parse(putCall?.[1]?.body as string).definition.trigger.startAt,
    ).toBe("2032-11-06T04:25:00.000Z");
  });

  it("keeps a conflicting draft until reload and then saves at the remote revision", async () => {
    const initial = workflow({ type: "manual" }, { type: "manual" });
    const remote = workflow(
      { type: "manual" },
      { type: "manual" },
      {
        name: "Remote title",
        revision: 5,
      },
    );
    await render(initial);
    const fetchDefault = fetchMock.getMockImplementation();
    let workflowGets = 0;
    let puts = 0;
    fetchMock.mockImplementation((input, init) => {
      if (String(input).endsWith("/workflows/flow-1")) {
        if (init?.method === "PUT") {
          puts += 1;
          if (puts === 1)
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  error: {
                    code: "REVISION_CONFLICT",
                    message: "Draft changed. Reload before saving.",
                  },
                }),
                { status: 409 },
              ),
            );
          return Promise.resolve(jsonResponse({ data: remote }));
        }
        workflowGets += 1;
        return Promise.resolve(jsonResponse({ data: remote }));
      }
      return fetchDefault!(input, init);
    });

    await changeWorkflowName("Local conflicting title");
    await click("Save draft");

    expect(workflowNameInput().value).toBe("Local conflicting title");
    expect(container.textContent).toContain(
      "Draft changed. Reload before saving.",
    );
    expect(workflowGets).toBe(1);
    await click("Reload and discard draft");
    expect(workflowNameInput().value).toBe("Remote title");

    await changeWorkflowName("Remote title edited");
    await click("Save draft");
    const putCalls = fetchMock.mock.calls.filter(
      ([url, options]) =>
        String(url).endsWith("/workflows/flow-1") && options?.method === "PUT",
    );
    expect(JSON.parse(putCalls[1]?.[1]?.body as string)).toMatchObject({
      name: "Remote title edited",
      revision: 5,
    });
  });

  it("uses a newer remote revision after revalidation of a clean saved snapshot", async () => {
    const initial = workflow({ type: "manual" }, { type: "manual" });
    const refreshed = workflow(
      { type: "manual" },
      { type: "manual" },
      {
        name: "Remote revision six",
        revision: 6,
      },
    );
    await render(initial, { revalidateOnFocus: true });
    const fetchDefault = fetchMock.getMockImplementation();
    let puts = 0;
    let workflowGets = 0;
    fetchMock.mockImplementation((input, init) => {
      if (String(input).endsWith("/workflows/flow-1")) {
        if (init?.method === "PUT") {
          puts += 1;
          return Promise.resolve(
            jsonResponse({
              data:
                puts === 1
                  ? workflow(
                      { type: "manual" },
                      { type: "manual" },
                      { name: "First saved title", revision: 5 },
                    )
                  : refreshed,
            }),
          );
        }
        workflowGets += 1;
        return Promise.resolve(jsonResponse({ data: refreshed }));
      }
      return fetchDefault!(input, init);
    });

    await changeWorkflowName("First saved title");
    await click("Save draft");
    expect(workflowNameInput().value).toBe("First saved title");

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await settle();
    expect(workflowGets).toBe(1);
    expect(workflowNameInput().value).toBe("Remote revision six");

    await changeWorkflowName("Built from revision six");
    await click("Save draft");
    const putCalls = fetchMock.mock.calls.filter(
      ([url, options]) =>
        String(url).endsWith("/workflows/flow-1") && options?.method === "PUT",
    );
    expect(JSON.parse(putCalls[1]?.[1]?.body as string)).toMatchObject({
      name: "Built from revision six",
      revision: 6,
    });
  });

  it("preserves a dirty editor after a temporary focus refresh failure and retries", async () => {
    const initial = workflow({ type: "manual" }, { type: "manual" });
    await render(initial, { revalidateOnFocus: true });
    const fetchDefault = fetchMock.getMockImplementation();
    let workflowGets = 0;
    fetchMock.mockImplementation((input, init) => {
      if (String(input).endsWith("/workflows/flow-1")) {
        if (init?.method === "PUT") return fetchDefault!(input, init);
        workflowGets += 1;
        return Promise.resolve(
          workflowGets === 1
            ? errorResponse(503, "Temporary workflow refresh failed")
            : jsonResponse({ data: initial }),
        );
      }
      return fetchDefault!(input, init);
    });

    await changeWorkflowName("Unsaved local title");
    await focusWindow();

    expect(container.textContent).toContain(
      "Temporary workflow refresh failed",
    );
    expect(workflowNameInput().value).toBe("Unsaved local title");
    await click("Retry refresh");

    expect(workflowGets).toBe(2);
    expect(container.textContent).not.toContain(
      "Temporary workflow refresh failed",
    );
    expect(workflowNameInput().value).toBe("Unsaved local title");
  });

  it("hides stale editor data after a forbidden focus refresh", async () => {
    const initial = workflow({ type: "manual" }, { type: "manual" });
    await render(initial, { revalidateOnFocus: true });
    const fetchDefault = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((input, init) => {
      if (
        String(input).endsWith("/workflows/flow-1") &&
        init?.method !== "PUT"
      ) {
        return Promise.resolve(errorResponse(403, "Access denied"));
      }
      return fetchDefault!(input, init);
    });

    await changeWorkflowName("Unsaved local title");
    await focusWindow();

    expect(container.querySelector('input[aria-label="Workflow name"]')).toBe(
      null,
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Access denied",
    );
  });

  it("keeps a newer title edit while a save response advances the revision", async () => {
    const pending = deferred<Response>();
    await render(workflow({ type: "manual" }, { type: "manual" }));
    const fetchDefault = fetchMock.getMockImplementation();
    let putCount = 0;
    fetchMock.mockImplementation((input, init) => {
      if (
        String(input).endsWith("/workflows/flow-1") &&
        init?.method === "PUT"
      ) {
        putCount += 1;
        return putCount === 1
          ? pending.promise
          : Promise.resolve(
              jsonResponse({
                data: workflow(
                  { type: "manual" },
                  { type: "manual" },
                  {
                    name: "Second edit",
                    revision: 6,
                  },
                ),
              }),
            );
      }
      return fetchDefault!(input, init);
    });

    await changeWorkflowName("First edit");
    expect(workflowNameInput().value).toBe("First edit");
    expect(saveDraftButton().disabled).toBe(false);
    await click("Save draft");
    await changeWorkflowName("Second edit");
    expect(workflowNameInput().value).toBe("Second edit");

    await act(async () => {
      pending.resolve(
        jsonResponse({
          data: workflow(
            { type: "manual" },
            { type: "manual" },
            {
              name: "First edit",
              revision: 5,
            },
          ),
        }),
      );
      await pending.promise;
    });
    await settle();

    expect(workflowNameInput().value).toBe("Second edit");
    expect(saveDraftButton().disabled).toBe(false);
    await click("Save draft");

    const puts = fetchMock.mock.calls.filter(
      ([url, options]) =>
        String(url).endsWith("/workflows/flow-1") && options?.method === "PUT",
    );
    expect(JSON.parse(puts[1]?.[1]?.body as string)).toMatchObject({
      name: "Second edit",
      revision: 5,
    });
  });

  it.each([
    {
      action: "Publish",
      path: "/workflows/flow-1/publish",
      enabled: 1,
      response: { published_version: "published-18", revision: 5 },
    },
    {
      action: "Activate",
      path: "/workflows/flow-1/enabled",
      enabled: 0,
      response: { enabled: 1 },
    },
  ])("keeps title edits made while $action is pending", async (scenario) => {
    const pending = deferred<Response>();
    await render(
      workflow(
        { type: "manual" },
        { type: "manual" },
        {
          enabled: scenario.enabled,
        },
      ),
    );
    const fetchDefault = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((input, init) => {
      if (String(input).endsWith(scenario.path) && init?.method === "POST") {
        return pending.promise;
      }
      return fetchDefault!(input, init);
    });

    await click(scenario.action);
    await changeWorkflowName(`${scenario.action} response arrived late`);
    expect(workflowNameInput().value).toBe(
      `${scenario.action} response arrived late`,
    );
    await act(async () => {
      pending.resolve(
        jsonResponse({
          data: workflow(
            { type: "manual" },
            { type: "manual" },
            {
              ...scenario.response,
            },
          ),
        }),
      );
      await pending.promise;
    });
    await settle();

    expect(workflowNameInput().value).toBe(
      `${scenario.action} response arrived late`,
    );
  });
});

async function changeWorkflowName(value: string) {
  const input = workflowNameInput();
  await changeInputValue(input, value);
}

async function changeInputValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function focusWindow() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await settle();
}

function workflowNameInput() {
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Workflow name"]',
  );
  if (!input) throw new Error("Missing workflow name input");
  return input;
}

function saveDraftButton() {
  const button = [...document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes("Save draft"),
  );
  if (!button) throw new Error("Missing Save draft button");
  return button;
}

function workflow(
  draftTrigger: Record<string, unknown>,
  publishedTrigger: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: "flow-1",
    name: "Request workflow",
    revision: 4,
    enabled: 1,
    published_version: "published-17",
    published_trigger: publishedTrigger,
    definition: {
      trigger: draftTrigger,
      nodes: [{ id: "step_1", type: "transform", values: {} }],
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const requestObject = {
  name: "requests",
  label: "Requests",
  config: {
    fieldOrder: ["request_code"],
    fields: { request_code: { label: "Request code", type: "string" } },
  },
};

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}

function errorResponse(status: number, message: string) {
  return new Response(JSON.stringify({ error: { message } }), { status });
}
