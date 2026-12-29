import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import type { CompanionOptions } from "../src/companion/routes";
import {
  base,
  catalog,
  fixture,
  installPersonal,
  mcpResult,
} from "./tenant-mcp-fixture";

const companion = {
  enabled: true,
  storage: env.DOCUMENTS,
  configuration: {
    activeTenantFor: async () => 9471,
    effectiveConfigurationFor: vi.fn(),
  },
} as unknown as CompanionOptions;

it("requires the workspace account for personal tools while preserving authorized core tools", async () => {
  await installPersonal("custom.personal-companion-recordings");
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES ('platform-nonmember','savia:test','platform-nonmember','platform-nonmember@example.test','Platform',1,'2026-09-05','2026-09-05')",
    ),
    env.DB.prepare(
      "INSERT INTO identity_global_role(principal_id,role,created_at) VALUES ('platform-nonmember','platform_admin','2026-09-05')",
    ),
  ]);

  const member = fixture("admin", true, undefined, companion);
  const platform = fixture("platform-nonmember", true, undefined, companion, {
    platform: true,
  });
  const ui = fixture("admin", false, undefined, companion, {
    interactive: true,
  });
  const peer = fixture("viewer", false, undefined, companion, {
    interactive: true,
  });
  const operations = (await catalog(member)).operations;
  const personal = (name: string) => {
    const operation = operations.find(
      (op) =>
        op.plugin === "custom.personal-companion-recordings" &&
        op.name === name,
    );
    expect(operation).toBeDefined();
    return operation!;
  };
  const list = personal("listar_mis_reuniones_grabadas");
  const read = personal("consultar_reunion_grabada");
  const rename = personal("renombrar_reunion_grabada");
  const created = await member.admin("POST", {
    name: "Personal and forms",
    handle: "personal-and-forms",
    enabled: true,
    operations: [list.id, read.id, rename.id, "GET /v1/public-forms"],
  });
  expect(created.status, await created.clone().text()).toBe(200);
  const { data: server } = (await created.json()) as { data: { id: string } };
  const url = base + "/mcp/personal-and-forms/" + server.id;
  const call = async (
    client: typeof member,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const response = await client.mcp(url, "tools/call", {
      name,
      arguments: args,
    });
    expect(response.status).toBe(200);
    return mcpResult(response.text);
  };
  const page = async () => {
    const result = await call(member, list.name);
    expect(result.isError).not.toBe(true);
    return JSON.parse(result.content[0].text) as {
      sessions: { id: string; name: string }[];
      cursor: string | null;
    };
  };
  const createSession = async (client: typeof ui, id: string, name: string) => {
    const response = await client.app.request(base + "/v1/companion/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        name,
        sources: ["microphone"],
        consent: true,
      }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
  };

  expect(await page()).toEqual({ sessions: [], cursor: null });
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const foreign = crypto.randomUUID();
  await createSession(ui, first, "First private session");
  await createSession(ui, second, "Second private session");
  await createSession(peer, foreign, "Peer private session");
  const sessions = (await page()).sessions;
  expect(sessions.map((session) => session.id).sort()).toEqual(
    [first, second].sort(),
  );
  expect(sessions.map((session) => session.id)).not.toContain(foreign);
  const interactiveList = await ui.app.request(base + "/v1/companion/sessions");
  const interactivePage = (await interactiveList.json()) as {
    sessions: { id: string }[];
  };
  expect(interactivePage.sessions.map((session) => session.id).sort()).toEqual(
    [first, second].sort(),
  );
  const memberDetail = await call(member, read.name, { path: { id: first } });
  expect(memberDetail.isError).not.toBe(true);
  expect(JSON.parse(memberDetail.content[0].text).id).toBe(first);
  expect(
    (await call(member, read.name, { path: { id: foreign } })).isError,
  ).toBe(true);

  const metadata =
    base +
    "/.well-known/oauth-protected-resource/mcp/personal-and-forms/" +
    server.id;
  for (const [name, args] of [
    [list.name, {}],
    ["savia_list_companion_sessions", {}],
    [read.name, { path: { id: first } }],
    [rename.name, { path: { id: first }, body: { name: "Forbidden" } }],
    [
      "savia_rename_companion_session",
      { path: { id: first }, body: { name: "Forbidden" } },
    ],
  ] as const) {
    const result = await call(platform, name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Reconnect");
    const challenges = result._meta?.["mcp/www_authenticate"];
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toContain(`resource_metadata="${metadata}"`);
    expect(challenges[0]).toContain('error="invalid_token"');
    expect(challenges[0]).toContain(
      'error_description="Reconnect with your Savia workspace account."',
    );
    expect(JSON.stringify(result)).not.toMatch(
      /platform-nonmember|example\.test|First private session|Second private session|Peer private session/,
    );
  }
  expect(
    (await page()).sessions.find((session) => session.id === first)?.name,
  ).toBe("First private session");

  const forms = operations.find((op) => op.id === "GET /v1/public-forms")!;
  const core = await call(platform, forms.name, {
    query: { objectName: "tickets" },
  });
  expect(core.isError).not.toBe(true);
  expect(JSON.parse(core.content[0].text).data).toEqual([]);
  const unselected = operations.find(
    (op) => op.id === "POST /v1/public-forms",
  )!;
  expect((await call(platform, unselected.name)).content[0].text).toContain(
    "Tool unavailable",
  );
});
