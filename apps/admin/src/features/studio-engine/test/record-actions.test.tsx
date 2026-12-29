// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { render } from "./locale-test-render";
import { RecordActions } from "../record-actions";
import { RecordActionButtons } from "../record-action-buttons";
import { clearConnectorActionConfigurationCache } from "../connector-action-presets";
import type { FormActionTools } from "../dynamic-form";
import { apiFetch } from "../api";

vi.mock("../api", () => ({ apiFetch: vi.fn() }));
const runtime = {
  tenantId: 17,
  connectorTransport: vi.fn(),
  connectorPresetTransport: vi.fn(),
  transport: vi.fn(),
};
vi.mock("../runtime", () => ({ getStudioRuntime: () => runtime }));
const connector = {
  id: "address",
  name: "Direcciones",
  revision: "r1",
  allowLive: true,
  permission: "execute",
  actions: [
    { flowId: "lookup", name: "Buscar", versionId: "v1", inputs: ["query"] },
  ],
};
const tools: FormActionTools = {
  values: { id: "rec-1", _version: 3, city: "Bogotá", address: "" },
  setValue: vi.fn(),
};
function mount() {
  render(
    <RecordActions
      object="places"
      version={3}
      fields={["city", "address"]}
      tools={tools}
    />,
  );
}
afterEach(() => {
  cleanup();
  clearConnectorActionConfigurationCache(runtime);
  tools.values.city = "Bogotá";
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
it("runs a tenant scoped action, reviews outputs, and only applies them on request", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [] })
    .mockResolvedValueOnce([connector])
    .mockResolvedValueOnce({
      status: "success",
      result: { normalized: "Bogotá D.C." },
    })
    .mockResolvedValueOnce({ data: { _version: 3 } });
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByText("Acciones de registro y completar formulario"),
  );
  await user.selectOptions(screen.getByLabelText("Conector"), "address");
  await user.selectOptions(screen.getByLabelText("Acción"), "lookup");
  await user.selectOptions(screen.getByLabelText("query"), "city");
  await user.type(screen.getByLabelText("address"), "normalized");
  await user.click(screen.getByRole("button", { name: "Probar y revisar" }));
  expect(
    await screen.findByText('address: "Bogotá D.C."', { exact: true }),
  ).toBeInTheDocument();
  expect(apiFetch).toHaveBeenNthCalledWith(
    3,
    "/address/actions/lookup?tenant=tenant%3A17",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        revision: "r1",
        mode: "mock",
        input: { query: "Bogotá" },
      }),
    }),
    runtime.connectorTransport,
  );
  expect(tools.setValue).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Aplicar al formulario" }),
  );
  expect(tools.setValue).toHaveBeenCalledWith("address", "Bogotá D.C.");
  expect(apiFetch).toHaveBeenNthCalledWith(
    4,
    "/api/records/places/rec-1",
    { method: "GET" },
    runtime.transport,
  );
  expect(apiFetch).toHaveBeenCalledWith(
    expect.stringContaining("tenant=tenant%3A17"),
    expect.anything(),
    runtime.connectorTransport,
  );
});
it("blocks applying an action result when the record revision changed", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [] })
    .mockResolvedValueOnce([connector])
    .mockResolvedValueOnce({ status: "success", result: { normalized: "A" } })
    .mockResolvedValueOnce({ data: { _version: 4 } });
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByText("Acciones de registro y completar formulario"),
  );
  await user.selectOptions(screen.getByLabelText("Conector"), "address");
  await user.selectOptions(screen.getByLabelText("Acción"), "lookup");
  await user.type(screen.getByLabelText("address"), "normalized");
  await user.click(screen.getByRole("button", { name: "Probar y revisar" }));
  await user.click(
    await screen.findByRole("button", { name: "Aplicar al formulario" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "El registro cambió",
  );
  expect(tools.setValue).not.toHaveBeenCalled();
});

it("blocks applying results when a mapped source field changed after execution", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [] })
    .mockResolvedValueOnce([connector])
    .mockResolvedValueOnce({ status: "success", result: { normalized: "A" } });
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByText("Acciones de registro y completar formulario"),
  );
  await user.selectOptions(screen.getByLabelText("Conector"), "address");
  await user.selectOptions(screen.getByLabelText("Acción"), "lookup");
  await user.selectOptions(screen.getByLabelText("query"), "city");
  await user.type(screen.getByLabelText("address"), "normalized");
  await user.click(screen.getByRole("button", { name: "Probar y revisar" }));
  await screen.findByRole("button", { name: "Aplicar al formulario" });
  tools.values.city = "Medellín";
  await user.click(
    screen.getByRole("button", { name: "Aplicar al formulario" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "campos cambiaron desde la ejecución",
  );
  expect(tools.setValue).not.toHaveBeenCalled();
});

it("saves only connector mappings as a tenant and collection scoped button", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [] })
    .mockResolvedValueOnce([connector])
    .mockResolvedValueOnce(undefined);
  vi.spyOn(window, "prompt").mockReturnValue("Buscar ciudad");
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByText("Acciones de registro y completar formulario"),
  );
  await user.selectOptions(screen.getByLabelText("Conector"), "address");
  await user.selectOptions(screen.getByLabelText("Acción"), "lookup");
  await user.selectOptions(screen.getByLabelText("query"), "city");
  await user.type(screen.getByLabelText("address"), "normalized");
  await user.click(screen.getByRole("button", { name: "Guardar como botón" }));

  expect(apiFetch).toHaveBeenNthCalledWith(
    1,
    "/workspace/buttons%3Aplaces?tenant=tenant%3A17",
    { method: "GET" },
    runtime.connectorPresetTransport,
  );
  expect(apiFetch).toHaveBeenNthCalledWith(
    3,
    "/workspace/buttons%3Aplaces?tenant=tenant%3A17",
    {
      method: "PUT",
      body: JSON.stringify([
        {
          name: "Buscar ciudad",
          connectorId: "address",
          connectorRevision: "r1",
          actionId: "lookup",
          actionVersionId: "v1",
          inputMappings: [{ input: "query", field: "city" }],
          outputMappings: [{ path: "normalized", field: "address" }],
          mode: "mock",
        },
      ]),
    },
    runtime.connectorPresetTransport,
  );
  expect(JSON.stringify(vi.mocked(apiFetch).mock.calls[2]?.[1])).not.toContain(
    "Bogotá",
  );
});

const preset = {
  name: "Buscar ciudad",
  connectorId: "address",
  connectorRevision: "r1",
  actionId: "lookup",
  actionVersionId: "v1",
  inputMappings: [{ input: "query", field: "city" }],
  outputMappings: [],
  mode: "mock" as const,
};
const tableRecord = {
  id: "rec-1",
  _version: 3,
  city: "Bogotá",
} as never;

it("runs a saved table button using the current row after checking its revision", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [preset] })
    .mockResolvedValueOnce([connector])
    .mockResolvedValueOnce({ data: { _version: 3 } })
    .mockResolvedValueOnce({ status: "success", result: {} });
  render(
    <RecordActionButtons
      object="places"
      record={tableRecord}
      fields={["city"]}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Buscar ciudad" }),
  );
  expect(apiFetch).toHaveBeenNthCalledWith(
    3,
    "/api/records/places/rec-1",
    { method: "GET", cache: "no-store" },
    runtime.transport,
  );
  expect(apiFetch).toHaveBeenNthCalledWith(
    4,
    "/address/actions/lookup?tenant=tenant%3A17",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        revision: "r1",
        mode: "mock",
        input: { query: "Bogotá" },
      }),
    }),
    runtime.connectorTransport,
  );
  expect(await screen.findByRole("status")).toHaveTextContent("Se ejecutó");
});

it("blocks a table button when its connector revision is stale", async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [preset] })
    .mockResolvedValueOnce([{ ...connector, revision: "r2" }]);
  render(
    <RecordActionButtons
      object="places"
      record={tableRecord}
      fields={["city"]}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Buscar ciudad" }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "configuración del conector cambió",
  );
  expect(apiFetch).toHaveBeenCalledTimes(2);
});
it("publishes the saved mapping to an authorized audience without row values", async () => {
  const admin = { ...connector, permission: "manage" };
  vi.mocked(apiFetch)
    .mockResolvedValueOnce({ value: [preset] })
    .mockResolvedValueOnce([admin])
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ value: [preset] })
    .mockResolvedValueOnce([{ ...admin, sharedButtons: [preset] }]);
  const user = userEvent.setup();
  mount();
  await screen.findByText("Buscar ciudad");
  await user.click(
    screen.getByText("Acciones de registro y completar formulario"),
  );
  await user.selectOptions(
    screen.getByLabelText("Botón guardado"),
    preset.name,
  );
  await user.click(screen.getByText("Compartir el botón guardado"));
  await user.type(screen.getByLabelText("Roles"), "operator");
  await user.click(screen.getByText("Compartir botón"));
  await screen.findByText("Equipo · address · Buscar ciudad");
  const call = vi.mocked(apiFetch).mock.calls[2];
  expect(call[0]).toBe("/address/buttons?tenant=tenant%3A17");
  expect(JSON.parse(String(call[1]?.body))).toMatchObject({
    roles: ["operator"],
    apps: ["studio"],
    collection: "places",
    connectorRevision: "r1",
  });
  expect(call[1]?.body).not.toContain("Bogotá");
});
