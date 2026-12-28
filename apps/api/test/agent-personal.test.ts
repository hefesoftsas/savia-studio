import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";
import { agentOperationPage } from "@savia/release-catalog/agent-tools";
import { fixture, base } from "./tenant-mcp-fixture";
import {
  MyDayWidgetsConflictError,
  myDayRevision,
  saveScopedMyDayWidgets,
} from "../src/user-preferences/scoped-my-day";
import { defaultMyDayWidgets } from "@savia/studio-shared/my-day-widgets";

const root = `${base}/v1/tenants/9471/agent-tools`;
const headers = {
  authorization: "Bearer user",
  "content-type": "application/json",
};
type App = ReturnType<typeof fixture>["app"];
async function find(app: App, name: string) {
  const response = await app.request(`${root}?name=${name}`, { headers });
  expect(response.status, await response.clone().text()).toBe(200);
  return agentOperationPage.parse(
    ((await response.json()) as { data: unknown }).data,
  );
}
function run(
  app: App,
  effect: "read" | "write",
  name: string,
  args: unknown = {},
) {
  return app.request(
    `${root}/${effect}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ name, arguments: args }),
    },
    { DB: env.DB } as never,
  );
}
const ownId = "00000000-0000-4000-8000-000000000001";
const peerId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";
const widgets = "savia_save_my_day_widgets";
async function revision(app: App) {
  const response = await run(app, "read", "savia_read_my_day_widgets");
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: { revision: string | null } }).data
    .revision!;
}
const collectionWidget = (tenant: number) => ({
  id: "tickets",
  kind: "summary",
  collection: "tickets",
  apiBasePath: `/v1/studio/${tenant}`,
});

beforeEach(async () => {
  await env.DB.exec(
    "DELETE FROM user_my_day_widgets WHERE principal_id IN ('admin','viewer')",
  );
  await env.DB.exec(
    "DELETE FROM connected_office_document_operations WHERE tenant_id IN (9471,9472)",
  );
  await env.DB.exec(
    "DELETE FROM office_settings WHERE tenant_id IN (9471,9472)",
  );
  await env.DB.exec(
    "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id='custom.personal-office-suite'",
  );
  await env.DB.prepare(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) VALUES ('tenant:9471','custom.personal-office-suite','1.0.0','{}',1)",
  ).run();
  await env.DB.exec(
    "DELETE FROM studio_extension_installations WHERE tenant_id='tenant:9471' AND id='custom.personal-my-day'",
  );
  await env.DB.exec(
    "DELETE FROM plugin_store_artifacts WHERE tenant_id='tenant:9471' AND id='custom.personal-my-day'",
  );
  await env.DB.exec(
    "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,store_json,entry_js,sha256,size_bytes) SELECT 'tenant:9471',id,version,manifest,store_json,entry_js,sha256,size_bytes FROM personal_screen_defaults WHERE id='custom.personal-my-day'",
  );
  await env.DB.exec(
    "INSERT INTO studio_extension_installations(tenant_id,id,version,manifest,enabled) SELECT 'tenant:9471',id,version,manifest,1 FROM personal_screen_defaults WHERE id='custom.personal-my-day'",
  );
  for (const [id, tenant, owner, name] of [
    [ownId, 9471, "admin", "Own document"],
    [peerId, 9471, "viewer", "Peer document"],
    [otherId, 9472, "other", "Other workspace"],
  ] as const) {
    await env.DB.prepare(
      `INSERT INTO connected_office_document_operations
      (id,tenant_id,owner_id,request_id,request_hash,provider,format,name,nango_connection_id,url,state,created_at)
      VALUES (?,?,?,?,'hash','google_drive','docx',?,'secret-connection',?,'ready','2026-01-01')`,
    )
      .bind(id, tenant, owner, id, name, "https://example.test/private/" + id)
      .run();
  }
});

it("reads and saves only the signed-in user's typed My Day layout", async () => {
  const { app } = fixture("viewer", true);
  expect((await find(app, widgets)).total).toBe(1);
  expect((await find(fixture("viewer").app, widgets)).total).toBe(0);
  expect(
    (
      await run(fixture("viewer").app, "write", widgets, {
        body: { version: 1, widgets: [] },
      })
    ).status,
  ).toBe(403);
  const currentRevision = await revision(app);
  expect(
    (
      await run(app, "write", widgets, {
        body: {
          revision: currentRevision,
          layout: { version: 1, widgets: [collectionWidget(9472)] },
        },
      })
    ).status,
  ).toBe(422);
  const body = {
    version: 1,
    widgets: [{ id: "agenda", kind: "agenda" }, collectionWidget(9471)],
  };
  expect(
    (
      await run(app, "write", widgets, {
        body: { layout: body, revision: currentRevision },
      })
    ).status,
  ).toBe(200);
  const read = await run(app, "read", "savia_read_my_day_widgets");
  expect(await read.json()).toMatchObject({
    data: {
      data: {
        version: 1,
        widgets: body.widgets.map((w) => ({ ...w, size: "md" })),
      },
    },
  });
  const admin = await run(
    fixture("admin").app,
    "read",
    "savia_read_my_day_widgets",
  );
  expect(await admin.text()).not.toContain("tickets");
  expect(
    (
      await run(app, "write", widgets, {
        body: {
          layout: { version: 1, widgets: [] },
          revision: currentRevision,
        },
      })
    ).status,
  ).toBe(409);
});

it("hides foreign workspace widgets and rejects stale replacement after a foreign layout appears", async () => {
  const { app } = fixture("viewer", true);
  expect((await find(app, widgets)).total).toBe(1);
  const oldRevision = await revision(app);
  await env.DB.prepare(
    "INSERT INTO user_my_day_widgets(principal_id,layout,updated_at) VALUES ('viewer',?,'2026-01-01')",
  )
    .bind(
      JSON.stringify({
        version: 1,
        widgets: [collectionWidget(9472), { id: "mail", kind: "mail" }],
      }),
    )
    .run();
  expect((await find(app, widgets)).total).toBe(0);
  const read = await run(app, "read", "savia_read_my_day_widgets");
  const text = await read.text();
  expect(text).toContain("mail");
  expect(text).not.toContain("9472");
  expect(text).not.toContain("tickets");
  expect(
    (
      await run(app, "write", widgets, {
        body: { layout: { version: 1, widgets: [] }, revision: oldRevision },
      })
    ).status,
  ).toBe(404);
  const stored = await env.DB.prepare(
    "SELECT layout FROM user_my_day_widgets WHERE principal_id='viewer'",
  ).first<{ layout: string }>();
  expect(stored?.layout).toContain("9472");
});

it("rejects stale revisions after a normal settings update and honors disabled My Day", async () => {
  const { app } = fixture("viewer", true);
  const oldRevision = await revision(app);
  const layout = { version: 1, widgets: [{ id: "mail", kind: "mail" }] };
  const ui = await app.request(`${base}/v1/user-preferences/my-day-widgets`, {
    method: "PUT",
    headers,
    body: JSON.stringify(layout),
  });
  expect(ui.status).toBe(200);
  const rejected = await run(app, "write", widgets, {
    body: { layout: { version: 1, widgets: [] }, revision: oldRevision },
  });
  expect(rejected.status).toBe(409);
  const saved = await env.DB.prepare(
    "SELECT layout FROM user_my_day_widgets WHERE principal_id='viewer'",
  ).first<{ layout: string }>();
  expect(saved?.layout).toContain('"mail"');
  await env.DB.exec(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id='tenant:9471' AND id='custom.personal-my-day'",
  );
  expect((await find(app, "savia_read_my_day_widgets")).total).toBe(0);
  expect((await find(app, widgets)).total).toBe(0);
});

it("uses a conditional write if the stored layout changes after the revision check", async () => {
  const initial = defaultMyDayWidgets();
  await env.DB.prepare(
    "INSERT INTO user_my_day_widgets(principal_id,layout,updated_at) VALUES ('viewer',?,'2026-01-01')",
  )
    .bind(JSON.stringify(initial))
    .run();
  const foreign = JSON.stringify({
    version: 1,
    widgets: [collectionWidget(9472)],
  });
  const racingDb = {
    prepare(sql: string) {
      const statement = env.DB.prepare(sql);
      if (!sql.startsWith("UPDATE user_my_day_widgets")) return statement;
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              await env.DB.prepare(
                "UPDATE user_my_day_widgets SET layout=? WHERE principal_id='viewer'",
              )
                .bind(foreign)
                .run();
              return statement.bind(...args).run();
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  await expect(
    saveScopedMyDayWidgets(racingDb, "viewer", 9471, myDayRevision(initial), {
      version: 1,
      widgets: [],
    }),
  ).rejects.toBeInstanceOf(MyDayWidgetsConflictError);
  const saved = await env.DB.prepare(
    "SELECT layout FROM user_my_day_widgets WHERE principal_id='viewer'",
  ).first<{ layout: string }>();
  expect(saved?.layout).toBe(foreign);
});

it("lists and removes only the caller's connected references without exposing links", async () => {
  const { app } = fixture("admin", true);
  const list = "savia_list_connected_office_documents";
  const remove = "savia_remove_connected_office_reference";
  expect((await find(app, list)).total).toBe(1);
  const response = await run(app, "read", list);
  expect(response.status, await response.clone().text()).toBe(200);
  const text = await response.text();
  expect(text).toContain(ownId);
  for (const hidden of [peerId, otherId, "https://", "secret-connection"])
    expect(text).not.toContain(hidden);
  const providers = await run(
    app,
    "read",
    "savia_list_connected_office_providers",
  );
  expect(providers.status).toBe(200);
  expect(await providers.json()).toEqual({ data: { data: [] } });
  expect(
    (await run(fixture("admin").app, "write", remove, { path: { id: ownId } }))
      .status,
  ).toBe(403);
  expect(
    (await run(app, "write", remove, { path: { id: peerId } })).status,
  ).toBe(404);
  expect(
    (await run(app, "write", remove, { path: { id: otherId } })).status,
  ).toBe(404);
  expect(
    (await run(app, "write", remove, { path: { id: ownId } })).status,
  ).toBe(200);
  await env.DB.exec(
    "INSERT INTO office_settings(tenant_id,platform_allowed,tenant_enabled,updated_at) VALUES (9471,1,0,'2026-01-01')",
  );
  expect((await find(app, list)).total).toBe(0);
  expect((await run(app, "read", list)).status).toBe(404);
});
