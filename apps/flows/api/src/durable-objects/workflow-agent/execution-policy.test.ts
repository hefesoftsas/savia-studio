import { flowPolicyRequest } from "../../../../../../scripts/bun-tests/workers/flow-storage-test";
import type { RuntimeParams } from "@savia/flows-runtime";
import { beforeAll, describe, expect, it } from "vitest";

import type { Bindings } from "../../context";
import { getAgentByName } from "../agent-utils";
import { applyMigrations, testEnv } from "./test-helpers";

const NAMESPACE = testEnv.WORKFLOW_AGENT;

beforeAll(async () => {
  await applyMigrations();
});

function params(nodeCount = 1) {
  return {
    organizationId: "quota-test-org",
    workflow: {
      id: "quota-test-workflow",
      nodes: Array.from({ length: nodeCount }, (_, index) => ({
        id: `n${index}`,
      })),
    },
  } as RuntimeParams;
}

const quotaConfig = {
  SAVIA_FLOWS_POLICY_GENERATION: "10",
  SAVIA_FLOWS_EXECUTION_ENABLED: "true",
  SAVIA_FLOWS_MAINTENANCE: "false",
  SAVIA_FLOWS_QUOTAS_ENABLED: "true",
  SAVIA_FLOWS_MAX_DAILY_RUNS: "10",
  SAVIA_FLOWS_MAX_MONTHLY_RUNS: "20",
  SAVIA_FLOWS_MAX_CONCURRENT_RUNS: "2",
  SAVIA_FLOWS_MAX_NODES_PER_RUN: "1",
  SAVIA_FLOWS_MAX_STEPS_PER_RUN: "10",
};

function flowPolicy(stub: DurableObjectStub, input: object) {
  // The control runs the real agent with test-specific workflow dependencies.
  return flowPolicyRequest(stub, input);
}

describe("WorkflowAgent execution policy boundary", () => {
  it("blocks paused and over-node-limit runs before creating a workflow instance", async () => {
    for (const [suffix, values, input] of [
      [
        "paused",
        { ...quotaConfig, SAVIA_FLOWS_EXECUTION_ENABLED: "false" },
        params(),
      ],
      ["nodes", quotaConfig, params(2)],
    ] as const) {
      const id = `quota-boundary-${suffix}-${crypto.randomUUID()}`;
      const stub = await getAgentByName(NAMESPACE, id);
      const result = await flowPolicy(stub, { scenario: "execute", id, config: values, params: input });
      expect(result.error).toMatch(suffix === "paused" ? /paused/i : /node limit/i);
      expect(result.creates).toBe(0);
    }
  });

  it("releases an admitted reservation after workflow cancellation succeeds", async () => {
    const id = `quota-cancel-${crypto.randomUUID()}`;
    const stub = await getAgentByName(NAMESPACE, id);
    const result = await flowPolicy(stub, { scenario: "cancel", id, config: quotaConfig });
    expect(result.row).toEqual({ state: "completed", active: 0 });
  });

  it("does not create another instance for an active reservation whose instance is pending", async () => {
    const id = `quota-pending-${crypto.randomUUID()}`;
    const stub = await getAgentByName(NAMESPACE, id);
    const result = await flowPolicy(stub, { scenario: "pending", id, config: quotaConfig, params: params() });
    expect(result.error).toMatch(/already being created/i);
    expect(result.creates).toBe(0);
  });

  it("acknowledges terminal redelivery only when the Cloudflare instance exists", async () => {
    for (const instanceExists of [true, false]) {
      const id = `quota-terminal-${instanceExists}-${crypto.randomUUID()}`;
      const stub = await getAgentByName(NAMESPACE, id);
      const result = await flowPolicy(stub, {
        scenario: "terminal", id, config: quotaConfig, params: params(), instanceExists,
      });
      if (instanceExists) expect(result.result).toBe(id);
      else expect(result.error).toMatch(/already finished/i);
      expect(result.creates).toBe(0);
    }
  });
});
