import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import type { AppServices } from "@/app-services";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import { SaviaRequestProvider } from "./savia-request-provider";
import { SaviaRequestWorkspace } from "./savia-request-workspace";
import type { FlowSummary, RequestFlow } from "./types";

vi.mock("ra-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ra-core")>()),
  useCanAccess: () => ({ canAccess: true, isPending: false }),
}));

const scopeState: {
  scope: string | undefined;
  label: string;
  ready: boolean;
  isPlatformAdmin: boolean;
  canOverride: boolean;
  options: string[];
  applyOverride: (scope: string | null) => void;
} = {
  scope: "tenant:101",
  label: "Tenant 101",
  ready: true,
  isPlatformAdmin: true,
  canOverride: true,
  options: [],
  applyOverride: () => undefined,
};

vi.mock("./savia-request-scope", () => ({
  clearCachedTenantOptions: vi.fn(),
  useSaviaRequestScope: () => scopeState,
  useTenantOptions: () => ({
    status: "ready",
    options: [{ id: 99, name: "Tenant 99", scope: "tenant:99" }],
  }),
}));

function flow(name: string, id = "autos"): RequestFlow {
  return {
    id,
    name,
    folderPath: "Requests",
    description: "",
    input: {},
    variables: [],
    versions: [],
    steps: [
      {
        id: "step-one",
        name: "Request",
        url: "https://provider.test/request",
        method: "GET",
        headers: {},
        body: "",
        pre: "",
        post: "",
      },
    ],
  };
}

function summary(current: RequestFlow): FlowSummary {
  return {
    id: current.id,
    name: current.name,
    steps: current.steps,
  } as FlowSummary;
}

function ScopeSwitchWorkspace({
  get,
  put,
}: {
  get: (path: string) => Promise<unknown>;
  put: (path: string, body: unknown) => Promise<unknown>;
}) {
  const [scope, setScope] = useState<string | undefined>("tenant:101");
  scopeState.scope = scope;
  scopeState.label = scope ?? "Plataforma";
  scopeState.applyOverride = (next) => setScope(next ?? undefined);
  const services = {
    apiClient: { get, put, post: vi.fn(), delete: vi.fn(), request: vi.fn() },
  } as unknown as AppServices;
  return (
    <MemoryRouter initialEntries={["/savia-request?flow=autos&step=0"]}>
      <AppServicesProvider services={services}>
        <SaviaRequestProvider>
          <SaviaRequestWorkspace />
          <Link to="/bookings">Leave Savia Request</Link>
        </SaviaRequestProvider>
      </AppServicesProvider>
    </MemoryRouter>
  );
}

afterEach(cleanup);
beforeEach(() => {
  scopeState.scope = "tenant:101";
  scopeState.label = "Tenant 101";
  scopeState.applyOverride = () => undefined;
});

it("waits for the current draft save before switching tenant scope", async () => {
  let finishSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const oldFlow = flow("Autos A");
  const newFlow = flow("Autos B");
  const get = vi.fn(async (raw: string) => {
    const path = raw.split("?")[0];
    const nextScope = raw.includes("tenant=tenant%3A99");
    const current = nextScope ? newFlow : oldFlow;
    if (path.endsWith("/flows")) return [summary(current)];
    if (path.endsWith("/folders")) return ["Requests"];
    if (path.endsWith("/flows/autos/runs")) return [];
    if (path.endsWith("/flows/autos")) return current;
    throw new Error(`Unexpected read: ${raw}`);
  });
  const put = vi.fn(async () => pendingSave);
  const user = userEvent.setup();
  render(<ScopeSwitchWorkspace get={get} put={put} />);

  const name = await screen.findByRole("textbox", { name: "Nombre del flow" });
  await user.clear(name);
  await user.type(name, "Edited A");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    "tenant:99",
  );

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      "/v1/savia-request/api/flows/autos?tenant=tenant%3A101",
      expect.objectContaining({ name: "Edited A" }),
    ),
  );
  expect(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
  ).toHaveValue("tenant:101");
  expect(screen.getByRole("textbox", { name: "Nombre del flow" })).toHaveValue(
    "Edited A",
  );

  await act(async () => finishSave());

  await waitFor(() =>
    expect(
      screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    ).toHaveValue("tenant:99"),
  );
  expect(
    await screen.findByRole("textbox", { name: "Nombre del flow" }),
  ).toHaveValue("Autos B");
  expect(put).toHaveBeenCalledOnce();
});

it("keeps the current scope and unsaved draft visible when its save fails", async () => {
  const oldFlow = flow("Autos A");
  const get = vi.fn(async (raw: string) => {
    const path = raw.split("?")[0];
    if (path.endsWith("/flows")) return [summary(oldFlow)];
    if (path.endsWith("/folders")) return [];
    if (path.endsWith("/flows/autos/runs")) return [];
    if (path.endsWith("/flows/autos")) return oldFlow;
    throw new Error(`Unexpected read: ${raw}`);
  });
  const put = vi.fn(async () => {
    throw new Error("Save interrupted.");
  });
  const user = userEvent.setup();
  render(<ScopeSwitchWorkspace get={get} put={put} />);

  const name = await screen.findByRole("textbox", { name: "Nombre del flow" });
  await user.clear(name);
  await user.type(name, "Unsaved A");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    "tenant:99",
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Save interrupted.",
  );
  expect(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
  ).toHaveValue("tenant:101");
  expect(screen.getByRole("textbox", { name: "Nombre del flow" })).toHaveValue(
    "Unsaved A",
  );
  expect(screen.getByText(/Cambios sin guardar/)).toBeVisible();
  expect(get).not.toHaveBeenCalledWith(
    expect.stringContaining("tenant=tenant%3A99"),
  );
});

it("does not apply a pending scope choice after navigation supersedes it", async () => {
  let finishSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const oldFlow = flow("Autos A");
  const get = vi.fn(async (raw: string) => {
    const path = raw.split("?")[0];
    if (path.endsWith("/flows")) return [summary(oldFlow)];
    if (path.endsWith("/folders")) return [];
    if (path.endsWith("/flows/autos/runs")) return [];
    if (path.endsWith("/flows/autos")) return oldFlow;
    throw new Error(`Unexpected read: ${raw}`);
  });
  const put = vi.fn(async () => pendingSave);
  const user = userEvent.setup();
  render(<ScopeSwitchWorkspace get={get} put={put} />);

  const name = await screen.findByRole("textbox", { name: "Nombre del flow" });
  await user.clear(name);
  await user.type(name, "Edited A");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    "tenant:99",
  );
  await waitFor(() => expect(put).toHaveBeenCalledOnce());

  await user.click(screen.getByRole("link", { name: "Leave Savia Request" }));
  await act(async () => finishSave());

  await waitFor(() =>
    expect(
      screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    ).toHaveValue("tenant:101"),
  );
  expect(get).not.toHaveBeenCalledWith(
    expect.stringContaining("tenant=tenant%3A99"),
  );
  expect(
    screen.getByRole("link", { name: "Leave Savia Request" }),
  ).toHaveAttribute("href", "/bookings");
});

it("drops the prior tenant's history search even when the flow ID matches", async () => {
  const get = vi.fn(async (raw: string) => {
    const path = raw.split("?")[0];
    const current = flow(
      raw.includes("tenant=tenant%3A99") ? "Autos B" : "Autos A",
    );
    if (path.endsWith("/flows")) return [summary(current)];
    if (path.endsWith("/folders") || path.endsWith("/runs")) return [];
    if (path.endsWith("/flows/autos")) return current;
    throw Error("Unexpected read");
  });
  const user = userEvent.setup();
  render(<ScopeSwitchWorkspace get={get} put={vi.fn()} />);
  await user.click(await screen.findByRole("tab", { name: "Historial" }));
  await user.type(screen.getByRole("searchbox"), "scope-A");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Inspeccionar tenant" }),
    "tenant:99",
  );
  await screen.findByRole("heading", { name: "Autos B" });
  await user.click(screen.getByRole("tab", { name: "Historial" }));
  expect(screen.getByRole("searchbox")).toHaveValue("");
});
