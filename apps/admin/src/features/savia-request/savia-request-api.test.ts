import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { scopeForTenantId } from "./savia-request-scope";
import { createSaviaRequestApi } from "./savia-request-api";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createClient(fetcher: typeof fetch) {
  return new ApiClient({
    baseUrl: "https://admin.test",
    tokenSource: { getAccessToken: async () => "access-token" },
    fetcher,
  });
}

describe("createSaviaRequestApi", () => {
  it("loads flow summaries through the authenticated Savia Request proxy", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse([{ id: "autos", name: "Autos", steps: [] }]),
      );
    const api = createSaviaRequestApi(createClient(fetcher));

    await expect(api.listFlows()).resolves.toEqual([
      { id: "autos", name: "Autos", steps: [] },
    ]);

    expect(fetcher).toHaveBeenCalledWith(
      "https://admin.test/v1/savia-request/api/flows",
      expect.objectContaining({ method: "GET" }),
    );
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("Authorization"),
    ).toBe("Bearer access-token");
  });

  it("requests the initial detail only on the scoped opening call", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ flows: [], first: null }));
    const api = createSaviaRequestApi(createClient(fetcher), {
      tenant: "tenant:101",
    });
    await expect(api.openFlows()).resolves.toEqual({ flows: [], first: null });
    expect(fetcher).toHaveBeenCalledWith(
      "https://admin.test/v1/savia-request/api/flows?include=first&tenant=tenant%3A101",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("sends every write operation to its matching proxy endpoint", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ path: "Cotizaciones" }, 201))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(
        jsonResponse({ id: "copia", name: "Autos (copia)" }, 201),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(jsonResponse({ id: "version" }))
      .mockResolvedValueOnce(jsonResponse({ value: "secret" }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, reverted: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, reverted: false }))
      .mockResolvedValueOnce(jsonResponse({ version: 1, flows: [] }))
      .mockResolvedValueOnce(jsonResponse({ results: [] }));
    const api = createSaviaRequestApi(createClient(fetcher));

    await api.createFolder("Cotizaciones");
    await api.removeFolder("Cotizaciones");
    await api.duplicateFlow("autos");
    await api.removeFlow("autos");
    await api.saveVariables("autos", [
      { key: "token", value: "masked", secret: true },
    ]);
    await api.publish("autos");
    await api.revealVariable("autos", "token");
    await api.resetVariable("autos", "token");
    await api.resetFlow("autos");
    await api.exportSecrets();
    await api.importSecrets({ version: 1, exportedAt: "hoy", flows: [] });

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.toString(),
        init?.method,
        init?.body,
      ]),
    ).toEqual([
      [
        "https://admin.test/v1/savia-request/api/folders",
        "POST",
        '{"path":"Cotizaciones"}',
      ],
      [
        "https://admin.test/v1/savia-request/api/folders",
        "DELETE",
        '{"path":"Cotizaciones"}',
      ],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/duplicate",
        "POST",
        undefined,
      ],
      ["https://admin.test/v1/savia-request/api/flows/autos", "DELETE", "{}"],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/variables",
        "PUT",
        '[{"key":"token","value":"masked","secret":true}]',
      ],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/publish",
        "POST",
        undefined,
      ],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/variables/reveal",
        "POST",
        '{"key":"token"}',
      ],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/variables/token?requirePlatformDefault=true",
        "DELETE",
        "{}",
      ],
      [
        "https://admin.test/v1/savia-request/api/flows/autos/reset?requirePlatformDefault=true",
        "POST",
        undefined,
      ],
      [
        "https://admin.test/v1/savia-request/api/variables/export",
        "GET",
        undefined,
      ],
      [
        "https://admin.test/v1/savia-request/api/variables/import",
        "POST",
        '{"version":1,"exportedAt":"hoy","flows":[]}',
      ],
    ]);
    expect(
      new Headers(fetcher.mock.calls[3]?.[1]?.headers).get("Content-Type"),
    ).toBe("application/json");
  });

  it("scopes every endpoint to the selected tenant", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => jsonResponse([]));
    const api = createSaviaRequestApi(createClient(fetcher), {
      tenant: scopeForTenantId(101),
    });

    await api.listFlows();
    await api.readFlow("autos");
    await api.exportSecrets();
    await api.importSecrets({ version: 1, exportedAt: "test", flows: [] });

    expect(fetcher.mock.calls.map(([url]) => url.toString())).toEqual([
      "https://admin.test/v1/savia-request/api/flows?tenant=tenant%3A101",
      "https://admin.test/v1/savia-request/api/flows/autos?tenant=tenant%3A101",
      "https://admin.test/v1/savia-request/api/variables/export?tenant=tenant%3A101",
      "https://admin.test/v1/savia-request/api/variables/import?tenant=tenant%3A101",
    ]);
  });

  it("fetches bundle status and syncs through the scoped endpoints", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => jsonResponse({ ok: true }));
    const api = createSaviaRequestApi(createClient(fetcher), {
      tenant: scopeForTenantId(101),
    });

    await api.bundleStatus();
    await api.syncBundle({ force: true });

    expect(
      fetcher.mock.calls.map(([url, init]) => [
        url.toString(),
        init?.method,
        init?.body,
      ]),
    ).toEqual([
      [
        "https://admin.test/v1/savia-request/api/bundles/example-request-bundle/status?tenant=tenant%3A101",
        "GET",
        undefined,
      ],
      [
        "https://admin.test/v1/savia-request/api/bundles/example-request-bundle/sync?tenant=tenant%3A101",
        "POST",
        '{"force":true}',
      ],
    ]);
  });
});

it("passes only selected run metadata to a manual tenant workflow", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(jsonResponse({ data: { id: "started" } }));
  const api = createSaviaRequestApi(createClient(fetcher), {
    tenant: "tenant:101",
  });
  await api.startWorkflow("manual-1", {
    flowId: "flow",
    id: "r1",
    mode: "mock",
    status: "success",
    versionId: null,
    createdAt: "now",
    result: { internal: "excluded" },
    steps: [],
  });
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe(
    "https://admin.test/v1/studio/101/api/workflows/manual-1/start",
  );
  expect(JSON.parse(String(init?.body))).toEqual({
    key: "request-r1",
    data: {
      flowId: "flow",
      runId: "r1",
      status: "success",
      mode: "mock",
      environment: "base",
    },
  });
});
it("lists only enabled published manual workflows without record context", async () => {
  const current = {
    id: "manual",
    name: "Process",
    enabled: 1,
    published_version: "v1",
    published_trigger: { type: "manual" },
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      jsonResponse({
        data: [
          current,
          { ...current, enabled: 0 },
          {
            ...current,
            published_trigger: { type: "manual", collection: "orders" },
          },
          { ...current, published_trigger: { type: "webhook" } },
          { ...current, published_version: null },
        ],
        nextCursor: "next",
      }),
    );
  const api = createSaviaRequestApi(createClient(fetcher), {
    tenant: "tenant:101",
  });
  expect(await api.listManualWorkflows("a+b")).toEqual({
    items: [{ id: "manual", name: "Process", version: "v1" }],
    cursor: "next",
  });
  expect(String(fetcher.mock.calls[0]![0])).toContain(
    "/v1/studio/101/api/workflows?cursor=a%2Bb",
  );
});
