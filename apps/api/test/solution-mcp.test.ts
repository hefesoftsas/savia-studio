import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import { recordReadMcpInputSchema } from "@savia/studio-shared/plugin-mcp";
import type {
  SolutionContext,
  SolutionOperation,
} from "../src/solutions/mcp/types";
import {
  canDiscoverOperation,
  executeSolutionOperation,
  installedSolution,
  solutionMcp,
} from "../src/tenant-mcp/solutions";
import "./tenant-mcp-fixture";

it("keeps only explicitly bundled earlier installations available with distinct grants", () => {
  const plugin = "demo.proposals";
  const current = { plugin, version: "1.0.2", group: "Bids", operations: [] };
  const previous = { ...current, version: "1.0.1" };
  const foreign = { ...previous, plugin: "demo.other" };
  const release = { default: current, previousVersions: [previous, foreign] };
  expect(installedSolution(plugin, current.version, release)).toBe(current);
  expect(installedSolution(plugin, previous.version, release)).toBe(previous);
  for (const version of ["", "*", "1.0", "1.0.0", "1.0.3"])
    expect(installedSolution(plugin, version, release)).toBeUndefined();
  expect(
    installedSolution(foreign.plugin, foreign.version, release),
  ).toBeUndefined();
  for (const previousVersions of [undefined, [foreign], [previous, previous]])
    expect(
      installedSolution(plugin, previous.version, {
        default: current,
        previousVersions,
      }),
    ).toBeUndefined();
  expect(
    installedSolution(plugin, previous.version, {
      previousVersions: [previous],
    }),
  ).toBeUndefined();
});

it("never loads absent plugins or path-like identifiers", async () => {
  for (const id of [
    "custom.not-installed",
    "../other",
    "tenant:9471",
    "constructor/../x",
  ])
    expect(await solutionMcp(id, "1.0.0")).toBeUndefined();
});

it("checks the actual record owner and all required fields before handing a projection to a solution", async () => {
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,config) VALUES ('tenant:9471','reports','Reports',?)",
  )
    .bind(
      JSON.stringify(
        makeConfig({
          amount: { type: "Textbox", label: "Amount" },
          note: { type: "Textbox", label: "Note" },
        }),
      ),
    )
    .run();
  for (const id of ["viewer", "admin"])
    await env.DB.prepare(
      "INSERT INTO studio_records(tenant_id,object_name,id,created_by,data) VALUES ('tenant:9471','reports',?,?,?)",
    )
      .bind(id, id, JSON.stringify({ amount: "10", note: "private" }))
      .run();
  const context: SolutionContext = {
    db: env.DB,
    tenant: "tenant:9471",
    principal: "viewer",
    manager: false,
    policy: {
      scope: "tenant:9471",
      principalId: "viewer",
      revision: 0,
      grants: [
        {
          roleId: "reader",
          id: "mine",
          resource: "collection:reports",
          action: "read",
          fields: ["amount"],
          predicate: {
            field: "$createdBy",
            op: "eq",
            value: { variable: "principalId" },
          },
        },
      ],
    },
  };
  const execute = vi.fn(async (_context, _input, record) => record);
  const op: SolutionOperation = {
    id: "total",
    description: "Read a total",
    inputSchema: recordReadMcpInputSchema,
    write: false,
    record: { collection: "reports", fields: ["id", "amount"] },
    execute,
  };
  expect(canDiscoverOperation(context, op)).toBe(true);
  await expect(
    executeSolutionOperation(context, op, { recordId: "viewer" }),
  ).resolves.toEqual({ id: "viewer", amount: "10" });
  await expect(
    executeSolutionOperation(context, op, { recordId: "admin" }),
  ).rejects.toThrow();
  const restricted = {
    ...op,
    record: { collection: "reports", fields: ["amount", "note"] },
  };
  expect(canDiscoverOperation(context, restricted)).toBe(false);
  await expect(
    executeSolutionOperation(context, restricted, { recordId: "viewer" }),
  ).rejects.toThrow();
  expect(execute).toHaveBeenCalledTimes(1);
});
