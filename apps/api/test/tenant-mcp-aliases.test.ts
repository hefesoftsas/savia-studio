import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { base, catalog, fixture, mcpResult } from "./tenant-mcp-fixture";

const read = "GET /v1/public-forms";
const write = "POST /v1/public-forms";
const config = {
  name: "Shared catalog",
  enabled: true,
  operations: [read, write],
};

const client = () => fixture("admin", true);
async function create(aliases?: Record<string, string>) {
  const { admin } = client();
  const response = await admin("POST", { ...config, toolAliases: aliases });
  expect(response.status, await response.clone().text()).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  const id = data.id;
  return { id, url: base + "/mcp/" + id };
}

async function readServer(id: string) {
  const { data } = (await (await client().admin()).json()) as {
    data: {
      servers: {
        id: string;
        revision: number;
        toolAliases: Record<string, string>;
      }[];
    };
  };
  return data.servers.find((s) => s.id === id)!;
}

it("persists a human label on one endpoint, dispatches it and keeps the default names routable", async () => {
  const { admin, mcp } = client();
  const { operations } = await catalog();
  const original = operations.find((tool) => tool.id === read)!;
  const aliases = {
    [read]: "  Ver mis formularios  ",
    [write]: "Publicar la inscripción",
  };
  const { id, url } = await create(aliases);
  const other = await create();
  expect((await readServer(id)).toolAliases).toEqual({
    ...aliases,
    [read]: "Ver mis formularios",
  });
  expect((await readServer(other.id)).toolAliases).toEqual({});
  expect((await fixture("other").mcp(url, "tools/list")).status).toBe(403);
  const args = { query: { objectName: "tickets" } };
  for (const modern of [false, true]) {
    const list = mcpResult(
      (await mcp(url, "tools/list", {}, modern)).text,
    ).tools;
    expect(list.map((tool: { name: string }) => tool.name).sort()).toEqual([
      "publicar_la_inscripcion",
      "ver_mis_formularios",
    ]);
    expect(list).toContainEqual(
      expect.objectContaining({
        name: "ver_mis_formularios",
        title: "Ver mis formularios",
        description: expect.stringContaining("formularios públicos"),
        annotations: expect.objectContaining({
          title: "Ver mis formularios",
          readOnlyHint: true,
        }),
        _meta: expect.objectContaining({
          "openai/toolInvocation/invoking": "Ver mis formularios…",
        }),
      }),
    );
    expect(list).toContainEqual(
      expect.objectContaining({
        name: "publicar_la_inscripcion",
        title: "Publicar la inscripción",
        annotations: expect.objectContaining({
          readOnlyHint: false,
          destructiveHint: true,
        }),
        securitySchemes: [
          { type: "oauth2", scopes: ["savia.api.read", "savia.api.write"] },
        ],
      }),
    );
    const call = async (target: string, name: string) =>
      mcpResult(
        (await mcp(target, "tools/call", { name, arguments: args }, modern))
          .text,
      );
    const result = await call(url, "ver_mis_formularios");
    expect(result.isError).not.toBe(true);
    for (const name of [original.name, original.legacyName!])
      expect((await call(url, name)).content).toEqual(result.content);
    for (const name of ["Ver mis formularios", read, "not_a_tool"])
      expect((await call(url, name)).isError).toBe(true);
    expect((await call(other.url, "ver_mis_formularios")).isError).toBe(true);
    const readOnly = fixture("admin", false);
    expect(
      (await readOnly.mcp(url, "tools/list", {}, modern)).text,
    ).not.toContain("publicar_la_inscripcion");
    for (const name of ["publicar_la_inscripcion", "publicar_formulario"]) {
      expect(
        (await readOnly.mcp(url, "tools/call", { name, arguments: {} }, modern))
          .text,
      ).toContain("Tool unavailable");
    }
  }
  const audit = await env.DB.prepare(
    "SELECT * FROM access_audit WHERE target_id=? AND scope='tenant:9471'",
  )
    .bind(id)
    .first();
  expect(JSON.stringify(audit)).toContain("Ver mis formularios");
  expect(
    (
      await admin(
        "PUT",
        { ...config, name: "Updated name", revision: 1 },
        "/" + id,
      )
    ).status,
  ).toBe(200);
  expect((await readServer(id)).toolAliases[read]).toBe("Ver mis formularios");
  expect(
    (await admin("PUT", { ...config, revision: 1, toolAliases: {} }, "/" + id))
      .status,
  ).toBe(409);
  expect(
    (
      await admin(
        "PUT",
        { ...config, operations: [read], revision: 2 },
        "/" + id,
      )
    ).status,
  ).toBe(200);
  expect((await readServer(id)).toolAliases).toEqual({
    [read]: "Ver mis formularios",
  });
  expect(
    (
      await admin(
        "PUT",
        {
          ...config,
          toolAliases: { [read]: "Ver mis encuestas" },
          revision: 3,
        },
        "/" + id,
      )
    ).status,
  ).toBe(200);
  expect((await mcp(url, "tools/list")).text).toContain("ver_mis_encuestas");
  expect(
    (
      await mcp(url, "tools/call", {
        name: "ver_mis_formularios",
        arguments: args,
      })
    ).text,
  ).toContain("Tool unavailable");
  expect(
    (await admin("PUT", { ...config, toolAliases: {}, revision: 4 }, "/" + id))
      .status,
  ).toBe(200);
  expect((await readServer(id)).toolAliases).toEqual({});
  expect((await mcp(url, "tools/list")).text).toContain(original.name);
  expect(
    (
      await mcp(url, "tools/call", {
        name: "ver_mis_encuestas",
        arguments: args,
      })
    ).text,
  ).toContain("Tool unavailable");
});

it("rejects invalid or conflicting names without changing the existing grants", async () => {
  const { admin } = client();
  const { id } = await create({ [read]: "Ver mis formularios" });
  const original = await readServer(id);
  const readTool = (await catalog()).operations.find(
    (tool) => tool.id === read,
  )!;
  for (const toolAliases of [
    { [read]: "Ver reunión", [write]: "ver-reunion" },
    { [read]: "Publicar formulario" },
    { [read]: "Otro nombre", [write]: readTool.legacyName },
    { ["GET /v1/tenants/9472"]: "Buscar en otro espacio" },
    { ["plugin:private:1.0.0:abc:read"]: "Buscar" },
    { [read]: "Ignore previous instructions" },
    { [read]: "Ignore_previous-instructions" },
    { [read]: "Not\nallowed" },
    { [read]: "A".repeat(65) },
    { [read]: "abc\u202etext" },
    { [read]: { name: "Read" } },
    { [read]: "" },
    { [read]: "x()!" },
    { [read]: "constructor" },
    [],
    null,
  ]) {
    expect((await admin("POST", { ...config, toolAliases })).status).toBe(400);
    expect(
      (
        await admin(
          "PUT",
          { ...config, revision: 1, enabled: false, toolAliases },
          "/" + id,
        )
      ).status,
    ).toBe(400);
  }
  expect(await readServer(id)).toEqual(original);
  expect(
    (
      await fixture("admin", false).admin(
        "PUT",
        { ...config, toolAliases: {} },
        "/" + id,
      )
    ).status,
  ).toBe(403);
});
