import { expect, it, vi } from "vitest";

const nativeWorkflowRequest = vi.hoisted(() => vi.fn());
vi.mock("@/services/native-workflow-service", () => ({
  nativeWorkflowRequest,
}));

import { loadRequestWorkflowCatalog } from "./request-workflow-catalog";

it("loads the catalog through the host bridge path for the active organization", async () => {
  const actions = [
    {
      flowId: "quote",
      name: "Quote",
      versionId: "published-3",
      inputs: ["plate"],
    },
  ];
  nativeWorkflowRequest.mockResolvedValue({ actions });

  await expect(loadRequestWorkflowCatalog("tenant:101")).resolves.toEqual({
    actions,
  });
  expect(nativeWorkflowRequest).toHaveBeenCalledWith(
    "tenant:101",
    "/request-catalog",
  );
});
