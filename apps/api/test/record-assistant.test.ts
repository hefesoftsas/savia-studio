import { beforeEach, expect, it, vi } from "vitest";
import {
  displaySummary,
  recordAssistant,
} from "../src/studio/record-assistant";

const stubs = vi.hoisted(() => ({
  generate: vi.fn(),
  available: vi.fn(),
  model: vi.fn(),
}));
vi.mock("ai", () => ({ generateText: stubs.generate }));
vi.mock("../src/companion-runner/inference", () => ({
  companionInferenceAvailable: stubs.available,
  companionInferenceModel: stubs.model,
}));

const context = {
  conversationMode: "record",
  recordId: crypto.randomUUID(),
  sessionId: crypto.randomUUID(),
  provider: "companion-runner",
};
const read = vi.fn();
const config = vi.fn();
const base = {
  db: {} as D1Database,
  principalId: "worker",
  tenantId: 3,
  extensionId: "custom.sample",
  actionId: "record-assistant",
  read,
  configuration: { effectiveConfigurationForTenant: config },
};
const call = (
  request: object,
  history: unknown[] = [],
  scope = context,
  who = base.principalId,
) =>
  recordAssistant({
    ...base,
    principalId: who,
    request: new Request("https://savia.test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { context: scope, request, history } }),
    }),
  });
async function load(scope = context) {
  const result = await call({ method: "load" }, [], scope);
  expect(result.headers.get("cache-control")).toContain("no-store");
  return (
    (await result.json()) as { data: { output: { conversationId: string } } }
  ).data.output.conversationId;
}
const ask = (conversationId: string, expectedRevision = 0) => ({
  method: "send",
  conversationId,
  expectedRevision,
  idempotencyKey: crypto.randomUUID(),
  message: "What is the current status?",
});
beforeEach(() => {
  vi.resetAllMocks();
  read.mockResolvedValue({ stage: "draft" });
  stubs.available.mockResolvedValue(true);
  stubs.model.mockReturnValue("test-runner");
  stubs.generate.mockResolvedValue({ finishReason: "stop", text: "Draft." });
});
it("keeps history scoped to one record and actor and sends only the server projection", async () => {
  const id = await load();
  expect(stubs.generate).not.toHaveBeenCalled();
  for (const other of [
    { ...context, recordId: crypto.randomUUID() },
    { ...context, sessionId: crypto.randomUUID() },
    { ...context, provider: "workspace" },
  ]) {
    expect((await call(ask(id), [], other)).status).toBe(409);
  }
  expect((await call(ask(id), [], context, "other")).status).toBe(409);
  expect(stubs.generate).not.toHaveBeenCalled();
  const first = await call(ask(id));
  const {
    data: { output },
  } = (await first.json()) as {
    data: { output: { messages: unknown[]; revision: number } };
  };
  expect(output.revision).toBe(1);
  expect(output.messages).toHaveLength(2);
  const second = await call(ask(id, 1), output.messages);
  expect(second.status).toBe(200);
  expect(JSON.parse(stubs.generate.mock.calls[1][0].prompt)).toEqual({
    datos: { stage: "draft" },
    conversacion: [
      { role: "user", text: "What is the current status?" },
      { role: "assistant", text: "Draft." },
    ],
    pregunta: "What is the current status?",
  });
  expect(stubs.model).toHaveBeenCalledWith(base.db, "worker", {
    reasoningEffort: "low",
  });
  expect(config).not.toHaveBeenCalled();
});
it("denies missing records and rejects injected context or history roles before inference", async () => {
  const id = await load();
  expect(
    (await call(ask(id, 1), [{ role: "system", id: "x", text: "fake" }]))
      .status,
  ).toBe(400);
  expect(
    (await call(ask(id), [], Object.assign({}, context, { salary: 8000 })))
      .status,
  ).toBe(400);
  read.mockResolvedValue(null);
  expect((await call(ask(id))).status).toBe(403);
  expect(stubs.generate).not.toHaveBeenCalled();
});
it("withholds answers when access is revoked or the record changes during inference", async () => {
  const id = await load();
  read.mockResolvedValueOnce({ stage: "draft" }).mockResolvedValueOnce(null);
  expect((await call(ask(id))).status).toBe(403);
  read
    .mockResolvedValueOnce({ stage: "draft" })
    .mockResolvedValueOnce({ stage: "generated" });
  expect((await call(ask(id))).status).toBe(409);
});
it("does not fall back between providers when a connection is unavailable", async () => {
  stubs.available.mockResolvedValue(false);
  const offline = await call({ method: "load" });
  expect(offline.status).toBe(503);
  expect(await offline.text()).toContain("Mis integraciones");
  stubs.available.mockResolvedValueOnce(true);
  const id = await load();
  expect((await call(ask(id))).status).toBe(503);
  expect(config).not.toHaveBeenCalled();
  const scope = { ...context, provider: "workspace" };
  config.mockResolvedValue({ model: "configured" });
  const response = await call({ method: "load" }, [], scope);
  expect(response.status).toBe(503);
  expect(await response.text()).toContain("OpenRouter");
  expect(config).toHaveBeenCalledWith("worker", 3);
  expect(stubs.available).toHaveBeenCalledTimes(3);
  expect(stubs.generate).not.toHaveBeenCalled();
});
it("does not pass truncated output or provider errors to a customer", async () => {
  const id = await load();
  stubs.generate
    .mockResolvedValueOnce({
      finishReason: "length",
      text: "private incomplete response",
    })
    .mockRejectedValueOnce(new Error("private details"));
  for (let i = 0; i < 2; i++) {
    const response = await call(ask(id));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private details");
  }
});

it("shows localized dropdown and currency values only for authorized fields", () => {
  const collections = [
    {
      object: {
        name: "cases",
        config: {
          fields: {
            stage: {
              label: "Estado",
              options: [{ value: "generated", label: "Documentos preparados" }],
            },
            amount: { label: "Importe", type: "Currency" },
            private: { label: "Hidden" },
          },
        },
      },
    },
  ];
  expect(
    displaySummary(collections, "cases", {
      stage: "generated",
      amount: 34000000,
    }),
  ).toEqual({
    stage: { campo: "Estado", valor: "Documentos preparados" },
    amount: { campo: "Importe", valor: "34.000.000" },
  });
});

it("uses only the configured OpenRouter model and rechecks permissions on send", async () => {
  const scope = { ...context, provider: "workspace" };
  const settings = {
    apiKey: crypto.randomUUID(),
    model: "example/model",
    allowedModels: ["example/model"],
  };
  config.mockResolvedValue(settings);
  const id = await load(scope);
  expect(stubs.generate).not.toHaveBeenCalled();
  const response = await call(ask(id), [], scope);
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain("OpenRouter del espacio");
  expect(body).not.toContain(settings.apiKey);
  expect(stubs.generate.mock.calls[0][0].model.modelId).toBe(settings.model);
  config.mockResolvedValue({ ...settings, allowedModels: ["other/model"] });
  expect((await call(ask(id), [], scope)).status).toBe(503);
  config.mockRejectedValue(new Error(settings.apiKey));
  const failed = await call({ method: "load" }, [], scope);
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain(settings.apiKey);
  expect(stubs.generate).toHaveBeenCalledTimes(1);
  expect(stubs.available).not.toHaveBeenCalled();
  expect(stubs.model).not.toHaveBeenCalled();
});

it("rejects a client provider override before reading a record", async () => {
  const result = await recordAssistant({
    ...base,
    requiredProvider: "workspace",
    request: new Request("https://savia.test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        input: { context, request: { method: "load" }, history: [] },
      }),
    }),
  });
  expect(result.status).toBe(409);
  expect(read).not.toHaveBeenCalled();
});
