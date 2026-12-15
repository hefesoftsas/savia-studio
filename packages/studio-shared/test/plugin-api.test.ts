import { describe, expect, it } from "vitest";
import { createPluginApi } from "../src/plugin-api";

type Policy = {
  id: string;
  _version: number;
  name: string;
};

const policyObject = {
  name: "contracts",
  label: "Contratos",
  description: "Vigencias de servicios.",
  config: {
    version: 2,
    fields: {
      name: { type: "Textbox", label: "Contrato", labels: {} },
    },
    fieldOrder: ["name"],
  },
};

describe("plugin collection API", () => {
  it("opens the native assistant through the owning extension host route", async () => {
    const calls: unknown[][] = [];
    const savia = createPluginApi({
      extensionId: "sample.plugin",
      request: async (...args) => {
        calls.push(args);
        return { data: null };
      },
    });

    await savia.assistant?.setLauncherVisible?.(false);
    await savia.assistant?.open({
      title: "Sample dossier",
      actionId: "dossier-call",
      connectionId: "private-service",
      context: { dossierId: "dossier-1", companyProfileId: "company-2" },
    });

    expect(calls).toEqual([
      [
        "/extensions/sample.plugin/assistant/launcher",
        "POST",
        { visible: false },
      ],
      [
        "/extensions/sample.plugin/assistant/open",
        "POST",
        {
          title: "Sample dossier",
          actionId: "dossier-call",
          connectionId: "private-service",
          context: { dossierId: "dossier-1", companyProfileId: "company-2" },
        },
      ],
    ]);
  });

  it("lists action runs only through the owning extension", async () => {
    const requests: Array<{ path: string; method?: string }> = [];
    const savia = createPluginApi({
      extensionId: "inventory.sync",
      request: async (path, method) => {
        requests.push({ path, method });
        return { data: [] };
      },
    });

    await expect(savia.actions.list()).resolves.toEqual([]);
    expect(requests).toEqual([
      {
        path: "/extensions/inventory.sync/actions/runs?limit=20",
        method: "GET",
      },
    ]);
  });

  it("normalizes an invalid action-run history limit", async () => {
    const paths: string[] = [];
    const savia = createPluginApi({
      extensionId: "inventory.sync",
      request: async (path) => {
        paths.push(path);
        return { data: [] };
      },
    });

    await savia.actions.list({ limit: Number.NaN });
    await savia.actions.list({ limit: 101 });
    await savia.actions.list({ limit: 0 });

    expect(paths).toEqual([
      "/extensions/inventory.sync/actions/runs?limit=20",
      "/extensions/inventory.sync/actions/runs?limit=100",
      "/extensions/inventory.sync/actions/runs?limit=1",
    ]);
  });

  it("scopes settings, connections and actions to the extension that owns the screen", async () => {
    const requests: Array<{ path: string; method?: string; data?: unknown }> =
      [];
    const savia = createPluginApi({
      extensionId: "inventory.sync",
      request: async (path, method, data) => {
        requests.push({ path, method, data });
        if (path === "/extensions/inventory.sync/settings" && method === "GET")
          return {
            data: { value: { enabled: true }, version: 3, updatedAt: null },
          };
        if (path === "/extensions/inventory.sync/settings" && method === "PUT")
          return {
            data: {
              value: { enabled: false },
              version: 4,
              updatedAt: "2026-09-16T00:00:00.000Z",
            },
          };
        if (
          path === "/extensions/inventory.sync/connections" &&
          method === "GET"
        )
          return { data: [] };
        if (
          path === "/extensions/inventory.sync/connections/warehouse" &&
          ["PUT", "DELETE"].includes(method ?? "")
        )
          return undefined;
        if (
          path === "/extensions/inventory.sync/actions/pull" &&
          method === "POST"
        )
          return {
            data: {
              run: { runId: "run-1", status: "succeeded" },
              output: { records: 3 },
            },
          };
        throw new Error(`Unexpected request: ${method} ${path}`);
      },
    });

    await savia.settings.get();
    await savia.settings.replace({ enabled: false }, 3);
    await savia.connections.list();
    await savia.connections.replace("warehouse", {
      connectorId: "warehouse",
      values: { apiKey: "secret" },
    });
    await savia.connections.remove("warehouse");
    await expect(
      savia.actions.execute("pull", {
        connectionId: "warehouse",
        input: { since: "2026-09-16T00:00:00.000Z" },
      }),
    ).resolves.toEqual({
      run: { runId: "run-1", status: "succeeded" },
      output: { records: 3 },
    });

    expect(requests).toEqual([
      {
        path: "/extensions/inventory.sync/settings",
        method: "GET",
        data: undefined,
      },
      {
        path: "/extensions/inventory.sync/settings",
        method: "PUT",
        data: { value: { enabled: false }, version: 3 },
      },
      {
        path: "/extensions/inventory.sync/connections",
        method: "GET",
        data: undefined,
      },
      {
        path: "/extensions/inventory.sync/connections/warehouse",
        method: "PUT",
        data: {
          connectorId: "warehouse",
          values: { apiKey: "secret" },
        },
      },
      {
        path: "/extensions/inventory.sync/connections/warehouse",
        method: "DELETE",
        data: undefined,
      },
      {
        path: "/extensions/inventory.sync/actions/pull",
        method: "POST",
        data: {
          connectionId: "warehouse",
          input: { since: "2026-09-16T00:00:00.000Z" },
        },
      },
    ]);
  });

  it("discovers the collections and schema exposed to the current tenant", async () => {
    const savia = createPluginApi({
      extensionId: "service.portfolio-dashboard",
      request: async (path) => {
        expect(path).toBe("/objects");
        return { data: [policyObject] };
      },
    });

    expect(await savia.collections.list()).toEqual([policyObject]);
    expect(await savia.collections.collection("contracts").describe()).toEqual(
      policyObject,
    );
  });

  it("translates collection CRUD to the host while preserving record versions", async () => {
    const requests: Array<{ path: string; method?: string; data?: unknown }> =
      [];
    const savia = createPluginApi({
      extensionId: "service.portfolio-dashboard",
      request: async (path, method, data) => {
        requests.push({ path, method, data });
        if (path.startsWith("/records/contracts?") && method === "GET")
          return {
            data: [{ id: "policy-1", _version: 7, name: "Anual" }],
            total: 1,
            page: 2,
            perPage: 10,
          };
        if (path === "/records/contracts" && method === "POST")
          return { data: { id: "policy-2", _version: 1, ...data } };
        if (path === "/records/contracts/policy-1" && method === "PATCH")
          return { data: { id: "policy-1", ...data, _version: 8 } };
        if (
          path === "/records/contracts/policy-1?version=8" &&
          method === "DELETE"
        )
          return { data: { id: "policy-1" } };
        throw new Error(`Unexpected request: ${method} ${path}`);
      },
    });
    const contracts = savia.collections.collection<Policy>("contracts");

    expect(await contracts.list({ page: 2, perPage: 10 })).toEqual({
      data: [{ id: "policy-1", _version: 7, name: "Anual" }],
      total: 1,
      page: 2,
      perPage: 10,
    });
    expect(await contracts.create({ name: "Nueva" })).toEqual({
      id: "policy-2",
      _version: 1,
      name: "Nueva",
    });
    expect(
      await contracts.update("policy-1", { name: "Renovada" }, { version: 7 }),
    ).toEqual({ id: "policy-1", _version: 8, name: "Renovada" });
    await contracts.remove("policy-1", { version: 8 });

    expect(requests).toEqual([
      {
        path: "/records/contracts?page=2&perPage=10&sort=updated_at&order=DESC",
        method: "GET",
        data: undefined,
      },
      { path: "/records/contracts", method: "POST", data: { name: "Nueva" } },
      {
        path: "/records/contracts/policy-1",
        method: "PATCH",
        data: { name: "Renovada", _version: 7 },
      },
      {
        path: "/records/contracts/policy-1?version=8",
        method: "DELETE",
        data: undefined,
      },
    ]);
  });

  it("serializes structured filters and search queries to collection list requests", async () => {
    let capturedPath = "";
    const savia = createPluginApi({
      extensionId: "service.portfolio-dashboard",
      request: async (path) => {
        capturedPath = path;
        return { data: [], total: 0, page: 1, perPage: 25 };
      },
    });

    await savia.collections.collection("contracts").list({
      filters: {
        logic: "and",
        conditions: [{ field: "documento", op: "eq", value: "12345" }],
      },
      q: "búsqueda",
      searchFields: ["name", "email"],
      perPage: 5,
    });

    const url = new URL("https://host" + capturedPath);
    expect(url.pathname).toBe("/records/contracts");
    expect(url.searchParams.get("perPage")).toBe("5");
    expect(url.searchParams.get("q")).toBe("búsqueda");
    expect(url.searchParams.get("searchFields")).toBe("name,email");
    expect(JSON.parse(url.searchParams.get("filters") ?? "{}")).toEqual({
      logic: "and",
      conditions: [{ field: "documento", op: "eq", value: "12345" }],
    });
  });

  it("scopes extension services to the plugin that owns the screen", async () => {
    const savia = createPluginApi({
      extensionId: "service.portfolio-dashboard",
      request: async (path) => {
        expect(path).toBe("/extensions/service.portfolio-dashboard/summary");
        return { data: { total: 3 } };
      },
    });

    await expect(savia.services.get("summary")).resolves.toEqual({ total: 3 });
  });
});

it("routes files through authorized host APIs and preserves multipart bodies", async () => {
  const calls: unknown[][] = [];
  const request = async (...args: unknown[]) => {
    calls.push(args);
    return { data: [] } as any;
  };
  const api = createPluginApi({ extensionId: "example.files", request });
  const file = new File(["proof"], "proof.txt", { type: "text/plain" });
  await api.files!.list("cases", "case/1");
  await api.files!.upload("cases", "case/1", file);
  await api.files!.download("file/1");
  await api.files!.remove("file/1", 3);
  expect(calls[0][0]).toBe("/files/cases/case%2F1");
  expect(calls[1][2]).toBeInstanceOf(FormData);
  expect(calls[2]).toEqual([
    "/file/file%2F1/download",
    "GET",
    undefined,
    { responseType: "blob" },
  ]);
  expect(calls[3]).toEqual(["/file/file%2F1", "DELETE", { version: 3 }]);
});

it("sends a creation key outside the plugin's record fields", async () => {
  const key = "synthetic-request-0001";
  const input = { name: "Example" };
  const api = createPluginApi({
    extensionId: "service.create",
    request: async <T>(
      path: string,
      method?: string,
      data?: unknown,
      options?: unknown,
    ) => {
      expect([path, method, data]).toEqual([
        "/records/contracts",
        "POST",
        input,
      ]);
      expect(options).toEqual({ headers: { "Idempotency-Key": key } });
      return { data: { id: "new" } } as T;
    },
  });
  const created = await api.collections
    .collection<Policy>("contracts")
    .create(input, { idempotencyKey: key });
  expect(created.id).toBe("new");
});
