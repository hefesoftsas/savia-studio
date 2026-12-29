import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { myDayAgendaTool } from "../src/tenant-mcp/my-day-agenda";
import { prepareOperation } from "../src/tenant-mcp/prepare-operation";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const entry of sql.split("--> statement-breakpoint")) {
      const statement = entry
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
});

let sequence = 729100;
const now = "2026-10-01T00:00:00.000Z";
const window = {
  from: "2026-10-04T09:00:00-05:00",
  to: "2026-10-04T16:00:00Z",
};

async function tenant(kind = "commercial", active = 1) {
  const id = ++sequence;
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,kind,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(id, "my-day-" + id, "Workspace", active, kind, now, now)
    .run();
  return id;
}

async function principal(tenantId: number) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES(?,'savia:test',?,?,?,1,?,?)",
  )
    .bind(id, id, id + "@example.test", "Professional", now, now)
    .run();
  await env.DB.prepare(
    "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'operator',1,?,?)",
  )
    .bind(crypto.randomUUID(), id, tenantId, now, now)
    .run();
  return id;
}

function bookingStatement(
  tenantId: number,
  principalId: string,
  service: string,
  start = "2026-10-04T14:30:00.000Z",
  end = "2026-10-04T15:00:00.000Z",
  status = "confirmed",
) {
  return env.DB.prepare(
    `INSERT INTO tenant_bookings
      (id,tenant_id,professional_id,principal_id,service_id,service_name,professional_name,
       starts_at,ends_at,buffer_minutes,customer_name,customer_email,manage_token,
       request_key,request_hash,status,created_at,conference_url)
      VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?)`,
  ).bind(
    crypto.randomUUID(),
    tenantId,
    crypto.randomUUID(),
    principalId,
    crypto.randomUUID(),
    service,
    "Private professional",
    start,
    end,
    "Private customer",
    "private@example.test",
    crypto.randomUUID(),
    crypto.randomUUID(),
    "private-hash",
    status,
    now,
    "https://example.test/private",
  );
}

it("returns only overlapping confirmed appointments for the bound user and workspace", async () => {
  const workspace = await tenant();
  const otherWorkspace = await tenant();
  const user = await principal(workspace);
  const otherUser = await principal(workspace);
  await bookingStatement(workspace, user, "Visible").run();
  await bookingStatement(workspace, otherUser, "Other user").run();
  await bookingStatement(otherWorkspace, user, "Other workspace").run();
  await bookingStatement(
    workspace,
    user,
    "Cancelled",
    undefined,
    undefined,
    "cancelled",
  ).run();
  await bookingStatement(
    workspace,
    user,
    "Ends at boundary",
    "2026-10-04T13:30:00.000Z",
    "2026-10-04T14:00:00.000Z",
  ).run();
  await bookingStatement(
    workspace,
    user,
    "Starts at boundary",
    "2026-10-04T16:00:00.000Z",
    "2026-10-04T17:00:00.000Z",
  ).run();

  const tool = myDayAgendaTool(env.DB, workspace, user);
  expect(tool.name).toBe("savia_list_my_day_bookings");
  expect(tool.write).toBe(false);
  const result = await tool.execute!(window);
  expect(result).toEqual({
    data: [
      {
        service: "Visible",
        startsAt: "2026-10-04T14:30:00.000Z",
        endsAt: "2026-10-04T15:00:00.000Z",
        status: "confirmed",
      },
    ],
    truncated: false,
  });
  expect(JSON.stringify(result)).not.toMatch(
    /private|https:|customer|principal/i,
  );
});

it("requires active membership, principal and commercial workspace at execution time", async () => {
  const workspace = await tenant();
  const user = await principal(workspace);
  await bookingStatement(workspace, user, "Visible").run();
  const tool = myDayAgendaTool(env.DB, workspace, user);
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=0 WHERE principal_id=? AND tenant_id=?",
  )
    .bind(user, workspace)
    .run();
  expect(await tool.execute!(window)).toEqual({ data: [], truncated: false });
  await env.DB.prepare(
    "UPDATE identity_tenant_membership SET is_active=1 WHERE principal_id=? AND tenant_id=?",
  )
    .bind(user, workspace)
    .run();
  await env.DB.prepare("UPDATE identity_principal SET is_active=0 WHERE id=?")
    .bind(user)
    .run();
  expect(await tool.execute!(window)).toEqual({ data: [], truncated: false });
  await env.DB.prepare("UPDATE identity_principal SET is_active=1 WHERE id=?")
    .bind(user)
    .run();
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
    .bind(workspace)
    .run();
  expect(await tool.execute!(window)).toEqual({ data: [], truncated: false });
  await env.DB.prepare(
    "UPDATE tenants SET is_active=1,kind='platform' WHERE id=?",
  )
    .bind(workspace)
    .run();
  expect(await tool.execute!(window)).toEqual({ data: [], truncated: false });
});

it("limits results and explicitly reports truncation", async () => {
  const workspace = await tenant();
  const user = await principal(workspace);
  for (let i = 0; i < 101; i++)
    await bookingStatement(workspace, user, "Service " + i).run();
  const result = (await myDayAgendaTool(env.DB, workspace, user).execute!(
    window,
  )) as {
    data: unknown[];
    truncated: boolean;
  };
  expect(result.data).toHaveLength(100);
  expect(result.truncated).toBe(true);
});

it("rejects extra fields, invalid timestamps and invalid ranges", async () => {
  const tool = myDayAgendaTool(env.DB, await tenant(), "unused");
  expect(prepareOperation(tool, window).ok).toBe(true);
  expect(prepareOperation(tool, { ...window, tenantId: 123 }).ok).toBe(false);
  for (const invalid of [
    { ...window, principalId: "other" },
    { ...window, from: "2026-10-04T09:00:00" },
    { ...window, from: "2026-02-30T09:00:00Z" },
    { ...window, from: "not a date" },
    { ...window, to: window.from },
    { ...window, to: "2026-10-04T13:00:00Z" },
    { ...window, to: "2027-01-01T00:00:00Z" },
    { ...window, from: "2026-10-04T09:00:00.1234Z" },
  ])
    await expect(tool.execute!(invalid)).rejects.toMatchObject({ status: 422 });
});
