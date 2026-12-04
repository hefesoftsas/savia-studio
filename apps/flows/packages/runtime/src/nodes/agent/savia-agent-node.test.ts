import { expect, it, vi } from "vitest";
import type { NodeContext } from "@savia/flows-runtime";
import { SaviaAgentNode } from "./savia-agent-node";

const node = new SaviaAgentNode({
  id: "step",
  type: "agent-savia",
  name: "Savia Agent",
} as never);

function context(provider: string, asyncSupported: boolean) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json(asyncSupported
      ? { status: "started" }
      : { text: "Handled by Savia", finishReason: "completed", totalInputTokens: 3, totalOutputTokens: 2 }),
  );
  return {
    fetch,
    context: {
      nodeId: "step",
      workflowId: "flow-1",
      organizationId: "tenant:9",
      userId: "verified-principal",
      executionId: "run-1",
      asyncSupported,
      inputs: {
        input: "Summarize.",
        inference_provider: provider,
        principalId: "forged-input-principal",
      },
      env: { AGENT_RUNNER: { idFromName: (name: string) => name, get: () => ({ fetch }) } },
    } as unknown as NodeContext,
  };
}

it.each([false, true])("sends the selected Savia provider and backend actor to the agent runtime (durable: %s)", async (asyncSupported) => {
  const fixture = context("companion-runner", asyncSupported);
  const result = await node.execute(fixture.context);
  expect(result.status).toBe(asyncSupported ? "pending" : "completed");
  const request = JSON.parse(String(fixture.fetch.mock.calls[0]?.[1]?.body));
  expect(request).toMatchObject({
    provider: "savia",
    organizationId: "tenant:9",
    saviaInference: { provider: "companion-runner", principalId: "verified-principal" },
  });
  expect(request.pricing).toBeUndefined();
});

it("rejects an unknown provider before contacting the agent runner", async () => {
  const fixture = context("unknown-provider", false);
  const result = await node.execute(fixture.context);
  expect(result.status).toBe("error");
  expect(fixture.fetch).not.toHaveBeenCalled();
});
