import { afterEach, expect, it, vi } from "vitest";
import { loadRequestWorkflowCatalog } from "../request-workflow-catalog";
import { setStudioRuntime } from "../runtime";

afterEach(() => setStudioRuntime({ embedded: false }));

it("loads the request workflow catalog with the active tenant scope", async () => {
  const transport = vi.fn(async () =>
    Response.json({
      actions: [
        {
          flowId: "quote",
          name: "Quote",
          versionId: "version-2",
          inputs: ["plate"],
        },
      ],
    }),
  );
  setStudioRuntime({
    embedded: true,
    tenantId: 101,
    connectorTransport: transport,
  });
  await expect(loadRequestWorkflowCatalog(101)).resolves.toEqual([
    {
      flowId: "quote",
      name: "Quote",
      versionId: "version-2",
      inputs: ["plate"],
    },
  ]);
  expect(transport).toHaveBeenCalledWith(
    "/catalog?tenant=tenant%3A101",
    expect.objectContaining({ method: "GET" }),
  );
});
