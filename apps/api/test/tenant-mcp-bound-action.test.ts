import { describe, expect, it, vi } from "vitest";
import {
  bindSolutionAction,
  bindSolutionTargets,
  executeSolutionOperation,
} from "../src/tenant-mcp/solutions";
import type { SolutionOperation } from "../src/solutions/mcp/types";
import { invokeOperation } from "../src/tenant-mcp/invoke";

const actor = {
  db: {} as D1Database,
  manager: true,
  tenant: "tenant:72",
  principal: "current-user",
};
const release = {
  extensionId: "example.quotes",
  actionId: "quote",
  connectionId: "configured",
  executor: {
    execute: vi.fn(async () => ({ status: "succeeded" as const, output: {} })),
  },
};
const operation: SolutionOperation = {
  id: "request",
  description: "Request",
  write: true,
  externalAction: "quote",
  inputSchema: {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  },
  execute: vi.fn(async () => "unused"),
};

describe("bound solution actions", () => {
  it("pins the action and principal without accepting routing overrides from the input", async () => {
    const run = bindSolutionAction(
      actor,
      release.extensionId,
      operation,
      release,
    )!;
    const input = {
      tenantId: "tenant:other",
      principalId: "another",
      flowId: "allowed",
    };
    await run("our-run", input);
    expect(release.executor.execute).toHaveBeenCalledWith(
      {
        tenantId: actor.tenant,
        principalId: actor.principal,
        actionId: release.actionId,
        extensionId: release.extensionId,
        connectionId: release.connectionId,
        runId: "our-run",
      },
      input,
    );
  });
  it("only reports configured targets for the selected write and its tenant", async () => {
    const availableTargets = vi.fn(async () => ["configured"]);
    const service = {
      ...release,
      executor: { ...release.executor, availableTargets },
    };
    const solution = {
      plugin: release.extensionId,
      version: "1.0.0",
      group: "Test",
      operations: [operation],
    };
    const selected = new Set([operation.id]);
    expect(
      bindSolutionTargets(actor, solution, new Set(), service),
    ).toBeUndefined();
    expect(
      bindSolutionTargets(
        actor,
        { ...solution, plugin: "other" },
        selected,
        service,
      ),
    ).toBeUndefined();
    expect(
      bindSolutionTargets(actor, solution, selected, release),
    ).toBeUndefined();
    expect(
      bindSolutionTargets(
        actor,
        { ...solution, operations: [{ ...operation, write: false }] },
        selected,
        service,
      ),
    ).toBeUndefined();
    const targets = bindSolutionTargets(actor, solution, selected, service)!;
    await expect(targets()).resolves.toEqual(["configured"]);
    expect(availableTargets).toHaveBeenCalledWith({
      tenantId: actor.tenant,
      principalId: actor.principal,
    });
  });
  it("reports invalid field names only when declared and never includes their values", async () => {
    for (const inputField of ["email", "privateMessage", "__proto__"]) {
      const invalid = await invokeOperation(
        {
          id: "solution:sample.test:1:save:write",
          name: "save",
          group: "Demo",
          description: "Save",
          method: "POST",
          path: "",
          wrap: "plugin",
          write: true,
          inputSchema: {
            type: "object",
            properties: { email: { type: "string" } },
            required: ["email"],
            additionalProperties: false,
          },
          execute: async () => {
            throw Object.assign(new Error("private-exception"), {
              status: 422,
              inputField,
            });
          },
        },
        { email: "private-value" },
        72,
        new Request("https://savia.test/mcp/sample"),
      );
      expect(invalid.ok).toBe(false);
      if (!invalid.ok) {
        expect(invalid.status).toBe(422);
        expect(invalid.message.includes(inputField)).toBe(
          inputField === "email",
        );
        expect(invalid.message).not.toContain("private-");
      }
    }
  });
  it("cannot bind an unrelated plugin, operation, read or absent service", async () => {
    expect(
      bindSolutionAction(actor, "other.plugin", operation, release),
    ).toBeUndefined();
    for (const op of [
      { ...operation, write: false },
      { ...operation, externalAction: "buy" },
      { ...operation, externalAction: undefined },
    ])
      expect(
        bindSolutionAction(actor, release.extensionId, op, release),
      ).toBeUndefined();
    expect(
      bindSolutionAction(actor, release.extensionId, operation),
    ).toBeUndefined();
    await expect(
      executeSolutionOperation(actor, operation, {}),
    ).rejects.toMatchObject({ status: 403 });
    expect(operation.execute).not.toHaveBeenCalled();
  });
});
