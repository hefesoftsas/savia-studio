import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { base, fixture } from "./tenant-mcp-fixture";

const pages = "custom.personal-pages";
const bookings = "custom.personal-bookings";
const office = "custom.personal-office-suite";
const myDay = "custom.personal-my-day";
const plugins = [pages, bookings, office, myDay];

async function install(id: string) {
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(id),
    env.DB.prepare(
      "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) SELECT 'tenant:9471',id,version,manifest,store_json,entry_js,sha256,size_bytes FROM personal_screen_defaults WHERE id=?",
    ).bind(id),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) SELECT 'tenant:9471',id,version,manifest,1 FROM personal_screen_defaults WHERE id=?",
    ).bind(id),
  ]);
}

beforeEach(async () => {
  for (const plugin of plugins) await install(plugin);
  await env.DB.exec(
    "DELETE FROM workspace_options WHERE tenant_id=9471 AND option_id IN ('pages','bookings','my-day')",
  );
  await env.DB.exec("DELETE FROM office_settings WHERE tenant_id=9471");
});

type Operation = {
  id: string;
  name: string;
  plugin?: string;
  write: boolean;
  public: boolean;
};
type Preset = { plugin: string; operations: string[] };
const admin = () => fixture("admin", true);
async function catalog(client = admin()) {
  const response = await client.admin();
  expect(response.status, await response.clone().text()).toBe(200);
  return (
    (await response.json()) as {
      data: { operations: Operation[]; presets: Preset[] };
    }
  ).data;
}
function result(text: string) {
  const message = JSON.parse(text.match(/^data: (.+)$/m)?.[1] ?? text);
  expect(message.error).toBeUndefined();
  return message.result;
}
function operation(ops: Operation[], plugin: string, suffix: string) {
  const found = ops.find(
    (op) => op.plugin === plugin && op.id.endsWith(suffix),
  );
  expect(found, plugin + " " + suffix).toBeTruthy();
  return found!;
}
async function createServer(operations: string[]) {
  const response = await admin().admin("POST", {
    name: "Workspace plugins",
    handle: "workspace-plugins",
    enabled: true,
    operations,
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const { data } = (await response.json()) as { data: { id: string } };
  return base + "/mcp/workspace-plugins/" + data.id;
}

it("publishes version-pinned OAuth operations and read-only presets for installed personal plugins", async () => {
  const client = admin();
  const data = await catalog(client);
  for (const plugin of plugins) {
    const ops = data.operations.filter((op) => op.plugin === plugin);
    expect(ops.length, plugin).toBeGreaterThan(0);
    const installed = await env.DB.prepare(
      "SELECT version FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id=?",
    )
      .bind(plugin)
      .first<{ version: string }>();
    expect(installed).toBeTruthy();
    for (const op of ops) {
      expect(op.id).toContain(
        "personal:" + plugin + ":" + installed!.version + ":",
      );
      expect(op.public).toBe(false);
    }
    expect(data.presets).toContainEqual(
      expect.objectContaining({
        plugin,
        operations: ops.filter((op) => !op.write).map((op) => op.id),
      }),
    );
  }
  const page = operation(data.operations, pages, "GET /v1/pages");
  const pageWrite = operation(data.operations, pages, "POST /v1/pages");
  const document = operation(
    data.operations,
    office,
    "GET /v1/office-documents",
  );
  const booking = operation(
    data.operations,
    bookings,
    "GET /v1/tenants/9471/booking",
  );
  const agenda = operation(data.operations, myDay, "my-day:bookings:read");
  expect(agenda.name).toBe("savia_list_my_day_bookings");
  for (const op of [page, document, booking, agenda])
    expect(op.write).toBe(false);
  expect(pageWrite.write).toBe(true);
  const denied = await client.admin("POST", {
    name: "Public denied",
    access: "public",
    enabled: true,
    operations: [page.id],
  });
  expect(denied.status).toBe(400);
  const url = await createServer([
    page.id,
    pageWrite.id,
    document.id,
    booking.id,
    agenda.id,
  ]);
  const listed = result((await client.mcp(url, "tools/list", {}, true)).text)
    .tools as { name: string }[];
  expect(listed.map((tool) => tool.name).sort()).toEqual(
    [
      page.name,
      pageWrite.name,
      document.name,
      booking.name,
      agenda.name,
    ].sort(),
  );
  const readOnly = fixture("admin", false);
  const readOnlyTools = result((await readOnly.mcp(url, "tools/list")).text)
    .tools as { name: string }[];
  expect(readOnlyTools.map((tool) => tool.name)).not.toContain(pageWrite.name);
  expect(
    (await readOnly.mcp(url, "tools/call", { name: pageWrite.name })).text,
  ).toContain("Tool unavailable");
  for (const op of [page, document, booking]) {
    const call = result(
      (await client.mcp(url, "tools/call", { name: op.name })).text,
    );
    expect(call.isError, op.id).not.toBe(true);
  }
  for (const [tenantId, principalId, service] of [
    [9471, "admin", "My appointment"],
    [9471, "viewer", "Another person's appointment"],
    [9472, "admin", "Another workspace"],
  ] as const) {
    await env.DB.prepare(
      `INSERT INTO tenant_bookings
        (id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,
         starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,
         request_key,request_hash,status,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,'confirmed',?)`,
    )
      .bind(
        crypto.randomUUID(),
        tenantId,
        crypto.randomUUID(),
        principalId,
        crypto.randomUUID(),
        service,
        "Private professional",
        "2026-10-04T14:30:00.000Z",
        "2026-10-04T15:00:00.000Z",
        "Private customer",
        "private@example.test",
        crypto.randomUUID(),
        crypto.randomUUID(),
        "private-hash",
        "2026-10-01T00:00:00.000Z",
      )
      .run();
  }
  const call = result(
    (
      await client.mcp(url, "tools/call", {
        name: agenda.name,
        arguments: {
          from: "2026-10-04T09:00:00-05:00",
          to: "2026-10-04T16:00:00Z",
        },
      })
    ).text,
  );
  expect(call.isError).not.toBe(true);
  expect(JSON.parse(call.content[0].text)).toEqual({
    data: [
      {
        service: "My appointment",
        startsAt: "2026-10-04T14:30:00.000Z",
        endsAt: "2026-10-04T15:00:00.000Z",
        status: "confirmed",
      },
    ],
    truncated: false,
  });
  for (const args of [
    { from: "2026-10-04T09:00:00", to: "2026-10-04T16:00:00Z" },
    { from: "2026-10-04T09:00:00Z", to: "2026-10-04T08:00:00Z" },
    {
      from: "2026-10-04T09:00:00Z",
      to: "2026-10-04T16:00:00Z",
      tenantId: 9472,
    },
  ]) {
    expect(
      result(
        (
          await client.mcp(url, "tools/call", {
            name: agenda.name,
            arguments: args,
          })
        ).text,
      ).isError,
    ).toBe(true);
  }
  expect((await fixture("other", true).mcp(url, "tools/list")).status).toBe(
    403,
  );
});

it("rechecks workspace options, role restrictions and office settings on each call", async () => {
  const client = admin();
  const data = await catalog(client);
  const page = operation(data.operations, pages, "GET /v1/pages");
  const document = operation(
    data.operations,
    office,
    "GET /v1/office-documents",
  );
  const booking = operation(
    data.operations,
    bookings,
    "GET /v1/tenants/9471/booking",
  );
  const url = await createServer([page.id, document.id, booking.id]);
  await env.DB.exec(
    "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'bookings',0,NULL)",
  );
  await env.DB.exec(
    "INSERT OR REPLACE INTO workspace_options(tenant_id,option_id,enabled,role_ids) VALUES (9471,'pages',1,'[\"builtin:tenant:9471:tenant_admin\"]')",
  );
  await env.DB.exec(
    "INSERT OR REPLACE INTO office_settings(tenant_id,platform_allowed,tenant_enabled,updated_at) VALUES (9471,0,1,'2026-10-01')",
  );
  for (const op of [document, booking]) {
    expect(
      (await client.mcp(url, "tools/call", { name: op.name })).text,
    ).toContain("Tool unavailable");
  }
  const viewer = fixture("viewer", true);
  expect(
    (await viewer.mcp(url, "tools/call", { name: page.name })).text,
  ).toContain("Tool unavailable");
  const pageCall = result(
    (await client.mcp(url, "tools/call", { name: page.name })).text,
  );
  expect(pageCall.isError).not.toBe(true);
  const hidden = await catalog(client);
  expect(
    hidden.operations.some((op) =>
      [bookings, office].includes(op.plugin ?? ""),
    ),
  ).toBe(false);
  const viewerTools = result((await viewer.mcp(url, "tools/list")).text)
    .tools as { name: string }[];
  expect(viewerTools.map((tool) => tool.name)).not.toContain(page.name);
  await env.DB.exec(
    "UPDATE office_settings SET platform_allowed=1,tenant_enabled=0 WHERE tenant_id=9471",
  );
  expect(
    (await client.mcp(url, "tools/call", { name: document.name })).text,
  ).toContain("Tool unavailable");
});

it("invalidates pinned operations on disable or release change and keeps legacy core IDs usable", async () => {
  const client = admin();
  const data = await catalog(client);
  const page = operation(data.operations, pages, "GET /v1/pages");
  const document = operation(
    data.operations,
    office,
    "GET /v1/office-documents",
  );
  const booking = operation(
    data.operations,
    bookings,
    "GET /v1/tenants/9471/booking",
  );
  const legacy = data.operations.find(
    (op) => !op.plugin && op.id === "GET /v1/pages",
  );
  expect(legacy).toBeTruthy();
  const url = await createServer([
    page.id,
    document.id,
    booking.id,
    legacy!.id,
  ]);
  const call = result(
    (await client.mcp(url, "tools/call", { name: legacy!.name })).text,
  );
  expect(call.isError).not.toBe(true);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id=?",
  )
    .bind(bookings)
    .run();
  expect(
    (await client.mcp(url, "tools/call", { name: booking.name })).text,
  ).toContain("Tool unavailable");
  const row = await env.DB.prepare(
    "SELECT manifest,store_json FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id=? ORDER BY version DESC LIMIT 1",
  )
    .bind(pages)
    .first<{ manifest: string; store_json: string }>();
  const manifest = JSON.stringify({
    ...JSON.parse(row!.manifest),
    version: "9.9.9",
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) VALUES ('tenant:9471',?,'9.9.9',?,?,'export default {}','test',17)",
    ).bind(pages, manifest, row!.store_json),
    env.DB.prepare(
      "UPDATE studio_extension_installations SET version='9.9.9',manifest=? WHERE tenant_id='tenant:9471' AND id=?",
    ).bind(manifest, pages),
  ]);
  expect(
    (await client.mcp(url, "tools/call", { name: page.name })).text,
  ).toContain("Tool unavailable");
  const updated = (await catalog(client)).operations.filter(
    (op) => op.plugin === pages,
  );
  expect(updated.length).toBeGreaterThan(0);
  expect(updated.every((op) => op.id.includes(":9.9.9:"))).toBe(true);
});
