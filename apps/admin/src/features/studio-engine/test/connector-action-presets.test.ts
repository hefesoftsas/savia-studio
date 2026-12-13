import { expect, it, vi } from "vitest";
import {
  loadConnectorActionConfiguration,
  writeConnectorActionPresets,
} from "../connector-action-presets";
import type { StudioRuntime } from "../runtime";
import { apiFetch } from "../api";
vi.mock("../api", () => ({ apiFetch: vi.fn() }));
it("coalesces row reads only within the same session, tenant and collection", async () => {
  const runtime: StudioRuntime = {
    embedded: true,
    sessionGeneration: 1,
    connectorTransport: vi.fn(),
    connectorPresetTransport: vi.fn(),
  };
  const fetch = vi
    .mocked(apiFetch)
    .mockImplementation(async (path) =>
      path.startsWith("/workspace/") ? { value: [] } : [],
    );
  const load = (object = "claims", tenant = 101) =>
    loadConnectorActionConfiguration(runtime, object, tenant);
  await Promise.all([load(), load(), load()]);
  expect(fetch).toHaveBeenCalledTimes(2);
  await load("other");
  await load("claims", 202);
  runtime.sessionGeneration = 2;
  await load();
  expect(fetch).toHaveBeenCalledTimes(8);
  await writeConnectorActionPresets(runtime, "claims", 101, []);
  await load();
  expect(fetch).toHaveBeenCalledTimes(11);
});

it("keeps shared shortcuts out of personal storage and changes catalog scope by application", async () => {
  const runtime: StudioRuntime = {
    embedded: true,
    connectorApp: "studio",
    connectorTransport: vi.fn(),
    connectorPresetTransport: vi.fn(),
  };
  const preset = {
    name: "Verify",
    connectorId: "crm",
    connectorRevision: "r",
    actionId: "verify",
    actionVersionId: "v1",
    mode: "mock",
    inputMappings: [],
    outputMappings: [],
  };
  const fetch = vi
    .mocked(apiFetch)
    .mockReset()
    .mockImplementation(async (path, init) => {
      if (init?.method === "PUT") return {};
      if (path.startsWith("/workspace/")) return { value: [] };
      return [
        {
          id: "crm",
          permission: "execute",
          actions: [{ flowId: "verify" }],
          sharedButtons: path.includes("app=studio&collection=cases")
            ? [preset]
            : [],
        },
      ];
    });
  const config = await loadConnectorActionConfiguration(runtime, "cases", 101);
  expect(config.presets).toMatchObject([{ sharedName: "Verify" }]);
  runtime.connectorApp = "plugins";
  expect(
    (await loadConnectorActionConfiguration(runtime, "cases", 101)).presets,
  ).toEqual([]);
  await writeConnectorActionPresets(runtime, "cases", 101, config.presets);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.any(String),
    { method: "PUT", body: "[]" },
    runtime.connectorPresetTransport,
  );
});
