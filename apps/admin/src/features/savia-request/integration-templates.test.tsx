import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { IntegrationLibrary } from "./integration-library";
import {
  portableTemplate,
  readTemplate,
  sourceOperations,
  configureStep,
} from "./integration-templates";
import { RequestDiagnostics } from "./request-diagnostics";
import type { RequestFlow, RequestRun, RequestStep } from "./types";
const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock("@/features/assistant/assistant-context", () => ({
  useAppServices: () => ({ apiClient: {} }),
}));
vi.mock("@/features/pages/selection-ai-request", () => ({
  requestSelectionAI: chat,
}));
afterEach(cleanup);
const step = {
  id: "a",
  name: "Private",
  url: "https://private.test/a?city=private&token=private",
  headers: { Authorization: "private" },
  method: "POST",
  body: '{"name":"private","password":"private"}',
  pre: "private",
  post: "private",
  connectionId: "private",
} as RequestStep;
it("moves only a portable field schema across tenants", () => {
  const source = portableTemplate([step]);
  expect(source).not.toMatch(
    /private|token|password|authorization|connection/i,
  );
  const t = readTemplate(source)[0];
  expect(t).toEqual({
    method: "POST",
    query: ["city"],
    body: ["name"],
    status: "200",
  });
  expect(configureStep(t, "https://new.test/orders", 0).step).toMatchObject({
    url: "https://new.test/orders?city={{step1_city}}",
    body: '{"name":"{{step1_name}}"}',
    pre: "",
    post: "",
  });
  expect(() => configureStep(t, "https://user:pass@new.test/", 0)).toThrow();
  expect(() => readTemplate(source.replace("POST", "TRACE"))).toThrow();
  expect(() => readTemplate(source.replace("city", "secret"))).toThrow();
});
it("rejects duplicate fields and exports that exceed import limits", () => {
  const duplicate = JSON.stringify({
    format: "savia-request/1",
    steps: [
      { method: "GET", query: ["page", "page"], body: [], status: "200" },
    ],
  });
  expect(() => readTemplate(duplicate)).toThrow(/repetidos/);
  expect(() =>
    portableTemplate(Array.from({ length: 31 }, () => step)),
  ).toThrow(/1 a 30 pasos/);
});
it.each([
  [
    "cURL",
    "curl 'https://api.test/orders?city=private' -H 'Authorization: Bearer private'",
  ],
  [
    "Postman",
    JSON.stringify({
      info: {
        schema:
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: [
        {
          name: "private",
          request: {
            method: "GET",
            url: "https://api.test/orders?city=private",
          },
        },
      ],
    }),
  ],
  [
    "Documentación",
    "Read orders with GET https://api.test/orders?city=private",
  ],
] as const)("turns %s examples into local placeholders", (format, source) => {
  const operations = sourceOperations(format, source);
  expect(operations[0].inputs).toEqual(["step1_city"]);
  expect(JSON.stringify(operations)).not.toContain("private");
});
it("requires review before appending a template", () => {
  const onAdd = vi.fn();
  render(
    <IntegrationLibrary
      working={false}
      onAdd={onAdd}
      flow={
        { steps: [step], input: {}, variables: [] } as unknown as RequestFlow
      }
    />,
  );
  fireEvent.click(screen.getByText("Continuar"));
  fireEvent.change(screen.getByLabelText(/Destino del paso/), {
    target: { value: "https://orders.test/orders" },
  });
  fireEvent.click(screen.getByText("Continuar"));
  expect(onAdd).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Añadir al borrador"));
  expect(onAdd).toHaveBeenCalledOnce();
});
it("imports an exported JSON file and keeps destinations when returning to configure", async () => {
  const onAdd = vi.fn();
  const source = portableTemplate([step]);
  render(
    <IntegrationLibrary
      working={false}
      onAdd={onAdd}
      flow={{ steps: [], input: {}, variables: [] } as unknown as RequestFlow}
    />,
  );
  fireEvent.change(screen.getByLabelText("Plantilla"), {
    target: { value: "custom" },
  });
  fireEvent.change(screen.getByLabelText("Archivo JSON de plantilla"), {
    target: {
      files: [
        new File([source], "savia-request.json", { type: "application/json" }),
      ],
    },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("JSON de la plantilla")).toHaveValue(source),
  );
  fireEvent.click(screen.getByText("Continuar"));
  const destination = screen.getByLabelText(/Destino del paso/);
  fireEvent.change(destination, {
    target: { value: "https://orders.test/orders" },
  });
  fireEvent.click(screen.getByText("Continuar"));
  fireEvent.click(screen.getByText("Atrás"));
  fireEvent.click(screen.getByText("Atrás"));
  fireEvent.click(screen.getByText("Continuar"));
  expect(screen.getByLabelText(/Destino del paso/)).toHaveValue(
    "https://orders.test/orders",
  );
  fireEvent.click(screen.getByText("Continuar"));
  fireEvent.click(screen.getByText("Añadir al borrador"));
  expect(onAdd).toHaveBeenCalledOnce();
});
it("diagnoses a failure with normalized evidence only on demand", async () => {
  const inspect = vi.fn();
  chat.mockResolvedValue("Comprueba tu conexión.");
  render(
    <RequestDiagnostics
      disabled={false}
      onInspect={inspect}
      run={
        {
          mode: "mock",
          steps: [
            {
              name: "private",
              error: "private",
              status: "failed",
              httpStatus: 403,
              durationMs: 42,
            },
          ],
        } as RequestRun
      }
    />,
  );
  expect(screen.getByText(/Verifica las credenciales/)).toBeVisible();
  expect(chat).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Revisar paso"));
  expect(inspect).toHaveBeenCalledWith(0);
  fireEvent.click(screen.getByText("Sugerir corrección con IA"));
  expect(await screen.findByText("Comprueba tu conexión.")).toBeVisible();
  expect(chat.mock.calls[0][1].text).not.toContain("private");
});
it("previews an allowlisted mock correction and never applies model-supplied fields", async () => {
  const repair = vi.fn();
  const current = {
    ...step,
    mock: { status: 400, body: "private", contentType: "text/plain" as const },
    checks: [{ kind: "status" as const, path: "", expected: "201" }],
  };
  chat.mockResolvedValue(
    JSON.stringify({
      explanation: "Alinea la simulación",
      repair: "mock-status-to-check",
      url: "https://unexpected.test",
      status: 299,
    }),
  );
  render(
    <RequestDiagnostics
      disabled={false}
      steps={[current]}
      onRepair={repair}
      onInspect={vi.fn()}
      run={
        {
          mode: "mock",
          steps: [
            {
              stepId: "a",
              status: "failed",
              httpStatus: 400,
              error: "private",
            },
          ],
        } as RequestRun
      }
    />,
  );
  fireEvent.click(screen.getByText("Sugerir corrección con IA"));
  expect(await screen.findByText(/HTTP 400 → 201/)).toBeVisible();
  expect(chat.mock.calls.at(-1)?.[1].text).not.toContain("private");
  expect(repair).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Descartar cambio"));
  expect(screen.queryByText("Aplicar al borrador")).toBeNull();
  fireEvent.click(screen.getByText("Sugerir corrección con IA"));
  fireEvent.click(await screen.findByText("Aplicar al borrador"));
  expect(repair).toHaveBeenCalledWith(0, {
    mock: { ...current.mock, status: 201 },
  });
});
it("stages the two-step reusable template with distinct inputs", () => {
  const onAdd = vi.fn();
  render(
    <IntegrationLibrary
      flow={{ steps: [], variables: [], input: {} } as unknown as RequestFlow}
      working={false}
      onAdd={onAdd}
    />,
  );
  fireEvent.change(screen.getByLabelText("Plantilla"), {
    target: { value: "sequence" },
  });
  fireEvent.click(screen.getByText("Continuar"));
  screen.getAllByLabelText(/Destino del paso/).forEach((field, i) =>
    fireEvent.change(field, {
      target: { value: "https://example.test/" + i },
    }),
  );
  fireEvent.click(screen.getByText("Continuar"));
  fireEvent.click(screen.getByText("Añadir al borrador"));
  expect(onAdd.mock.calls[0][0].map((s: RequestStep) => s.method)).toEqual([
    "GET",
    "PATCH",
  ]);
  expect(onAdd.mock.calls[0][1]).toEqual([
    "step1_page",
    "step1_limit",
    "step2_status",
  ]);
});
