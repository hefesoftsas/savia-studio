import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { find, run } from "./agent-fixture";
import { fixture } from "./tenant-mcp-fixture";

const extension = "custom.package-review";
const solution = "example.package-review";
const extensionManifest = {
  format: "savia.extension",
  formatVersion: 1,
  id: extension,
  version: "1.0.0",
  label: "Review extension",
  description: "PRIVATE EXTENSION DESCRIPTION",
  apiVersion: 1,
};
const solutionManifest = {
  format: "savia.solution",
  formatVersion: 1,
  id: solution,
  version: "1.0.0",
  label: "Review solution",
  description: "PRIVATE SOLUTION DESCRIPTION",
  requires: [],
  objects: [],
};

it("lists projected workspace packages and controls only installed packages for current managers", async () => {
  const manifest = JSON.stringify(extensionManifest);
  const store = JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    screens: [],
    actions: [
      { id: "example", kind: "simulation", output: { answer: "Example" } },
    ],
    mcpServers: [
      {
        id: "queries",
        label: "Review tools",
        description: "Example queries",
        tools: [
          {
            name: "example",
            actionId: "example",
            description: "Read example",
            write: false,
            inputSchema: {
              type: "object",
              properties: {},
              additionalProperties: false,
            },
          },
        ],
      },
    ],
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471',?,'1.0.0',?,?,'export default {}','test',17)",
    ).bind(extension, manifest, store),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471',?,'1.0.0',?,1)",
    ).bind(extension, manifest),
    env.DB.prepare(
      "INSERT INTO studio_solution_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471',?,'1.0.0',?,1)",
    ).bind(solution, JSON.stringify(solutionManifest)),
    env.DB.prepare(
      "INSERT INTO studio_solution_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9472','example.other','1.0.0',?,1)",
    ).bind(JSON.stringify({ ...solutionManifest, id: "example.other" })),
  ]);
  const { app } = fixture("admin", true);
  const screen = "?screen=domain-packages&limit=25";
  const operations = await find(app, screen);
  expect(operations.total).toBe(4);
  const tool = (prefix: string) => {
    const result = operations.operations.find((item) =>
      item.name.startsWith(`savia_${prefix}_`),
    );
    expect(result, prefix).toBeDefined();
    return result!.name;
  };
  const listSolutions = tool("list_domain_solutions");
  const listExtensions = tool("list_domain_extensions");
  const setSolution = tool("set_domain_solution_enabled");
  const setExtension = tool("set_domain_extension_enabled");
  expect((await find(fixture("viewer", true).app, screen)).total).toBe(0);
  const readOnly = await find(fixture("admin").app, screen);
  expect(readOnly.operations).toHaveLength(2);
  expect(readOnly.operations.every((operation) => !operation.write)).toBe(true);
  expect(
    (
      await run(fixture("admin").app, "write", setExtension, {
        path: { id: extension },
        body: { enabled: false },
      })
    ).status,
  ).toBe(403);
  const solutions = await (await run(app, "read", listSolutions)).text();
  expect(solutions).toContain(solution);
  expect(solutions).not.toContain("example.other");
  expect(solutions).not.toContain("PRIVATE SOLUTION DESCRIPTION");
  const extensions = await (await run(app, "read", listExtensions)).text();
  expect(extensions).toContain(extension);
  expect(extensions).not.toContain("PRIVATE EXTENSION DESCRIPTION");
  expect(extensions).not.toContain("entry_js");
  expect(
    (
      await run(app, "write", setExtension, {
        path: { id: "../solutions" },
        body: { enabled: false },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await run(app, "write", setExtension, {
        path: { id: extension },
        body: { enabled: false, settings: {} },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await run(app, "write", setSolution, {
        path: { id: "example.other" },
        body: { enabled: false },
      })
    ).status,
  ).toBe(404);
  const plugin = await find(app, `?plugin=${extension}&limit=25`);
  expect(plugin.total).toBeGreaterThan(0);
  const operation = plugin.operations[0];
  const disabled = await run(app, "write", setExtension, {
    path: { id: extension },
    body: { enabled: false },
  });
  expect(disabled.status, await disabled.clone().text()).toBe(200);
  expect(await disabled.json()).toEqual({
    data: {
      data: { id: extension, version: "1.0.0", enabled: false, builtIn: false },
    },
  });
  expect((await find(app, `?plugin=${extension}`)).total).toBe(0);
  expect(
    (await run(app, operation.write ? "write" : "read", operation.name)).status,
  ).toBe(404);
  expect(
    (
      await run(app, "write", setExtension, {
        path: { id: extension },
        body: { enabled: true },
      })
    ).status,
  ).toBe(200);
  expect((await find(app, `?plugin=${extension}`)).total).toBeGreaterThan(0);
  // The enabled solution prevents disabling the extension it depends on.
  await env.DB.prepare(
    "UPDATE studio_solution_installations SET manifest=? WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(
      JSON.stringify({ ...solutionManifest, requires: [extension] }),
      solution,
    )
    .run();
  expect(
    (
      await run(app, "write", setExtension, {
        path: { id: extension },
        body: { enabled: false },
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await run(app, "write", setSolution, {
        path: { id: solution },
        body: { enabled: false },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await run(app, "write", setExtension, {
        path: { id: extension },
        body: { enabled: false },
      })
    ).status,
  ).toBe(200);
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET role='viewer' WHERE principal_id='admin' AND tenant_id=9471",
  ).run();
  expect((await find(app, screen)).total).toBe(0);
  expect(
    (
      await run(app, "write", setSolution, {
        path: { id: solution },
        body: { enabled: true },
      })
    ).status,
  ).toBe(404);
  expect(
    await env.DB.prepare(
      "SELECT enabled FROM studio_solution_installations WHERE tenant_id='tenant:9472' AND id='example.other'",
    ).first(),
  ).toEqual({ enabled: 1 });
});
