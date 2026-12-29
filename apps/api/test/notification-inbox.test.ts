import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationRepository } from "@savia/studio-server/notifications/repository";
import { WorkflowRepository } from "@savia/studio-server/workflows/repository";
import type { NoticeScope } from "@savia/studio-shared/notifications";
import { createApp } from "../src/app";
import { publicAuthUrls } from "../src/public-origin";
import {
  AuthenticationError,
  type AppActor,
  type Authenticator,
} from "../src/auth/types";
import { createTestApp } from "./test-app";

const migrationSqls = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([, sql]) => sql);

async function applyMigrations() {
  for (const migration of migrationSqls) {
    for (const statement of migration
      .split("--> statement-breakpoint")
      .map((value) =>
        value
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean)) {
      await env.DB.exec(statement);
    }
  }
}

async function seedPrincipal(id: string) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO identity_principal (
      id, issuer, subject, email, display_name, is_active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      "savia:test",
      id,
      `${id}@savia.test`,
      id,
      1,
      "2026-09-05T00:00:00.000Z",
      "2026-09-05T00:00:00.000Z",
    )
    .run();
}

function authenticator(
  principalId: string,
  tenantIds: number[] = [],
  globalRoles: AppActor["globalRoles"] = [],
): Authenticator {
  return {
    async authenticate() {
      return {
        principal: {
          id: principalId,
          issuer: "savia:test",
          subject: principalId,
          email: `${principalId}@savia.test`,
          displayName: principalId,
          isActive: true,
          createdAt: "2026-09-05T00:00:00.000Z",
          updatedAt: "2026-09-05T00:00:00.000Z",
        },
        globalRoles,
        memberships: tenantIds.map((tenantId) => ({
          id: `membership-${principalId}-${tenantId}`,
          principalId,
          agencyId: tenantId,
          tenantId,
          role: "operator",
          isActive: true,
          createdAt: "2026-09-05T00:00:00.000Z",
          updatedAt: "2026-09-05T00:00:00.000Z",
        })),
      };
    },
  };
}

function appFor(
  principalId: string,
  tenantIds: number[] = [],
  globalRoles: AppActor["globalRoles"] = [],
) {
  return createApp(
    env.DB,
    undefined,
    undefined,
    authenticator(principalId, tenantIds, globalRoles),
  );
}

function request(
  app: ReturnType<typeof createApp>,
  path: string,
  init?: RequestInit,
) {
  return app.request(path, init, { DB: env.DB } as never);
}

async function seedDelivery(
  principalId: string,
  title: string,
  kind:
    "admin-message" | "security-request" | "workflow-task" = "admin-message",
  scope: NoticeScope = { kind: "account", id: principalId },
  sourceId = "m1",
) {
  const repository = new NotificationRepository(env.DB);
  const { id: eventId } = await repository.accept({
    scope,
    key: `inbox-${principalId}-${title}`,
    actor: { kind: "user", id: "admin" },
    source: { kind, id: sourceId },
    title,
    body: "World",
    audience: { kind: "explicit", principals: [principalId] },
    createdAt: Date.now(),
    expiresAt: null,
  });
  await env.DB.prepare(
    `INSERT INTO notification_deliveries(
      id, event_id, scope_kind, scope_id, recipient_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      `delivery-${principalId}-${title}`,
      eventId,
      scope.kind,
      scope.id,
      principalId,
      Date.now(),
    )
    .run();
}

async function seedWorkspace(id: number, slug: string) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO tenants(id,id_slug,name,kind,is_active,created_at,updated_at) VALUES(?,?,?,'commercial',1,?,?)",
  )
    .bind(
      id,
      slug,
      slug,
      "2026-09-05T00:00:00.000Z",
      "2026-09-05T00:00:00.000Z",
    )
    .run();
}

describe("notification inbox routes", () => {
  beforeAll(applyMigrations);

  beforeEach(async () => {
    await env.DB.exec(`
      DELETE FROM notification_deliveries;
      DELETE FROM notification_events;
    `);
    const fixturePrincipals = [
      "principal-inbox",
      "principal-other",
      "principal-follow-multi",
      "principal-follow-outside",
      "principal-follow-platform",
    ];
    await env.DB.prepare(
      `DELETE FROM notification_subscriptions WHERE principal_id IN (${fixturePrincipals.map(() => "?").join(",")})`,
    )
      .bind(...fixturePrincipals)
      .run();
    await env.DB.prepare(
      `DELETE FROM identity_principal WHERE id IN (${fixturePrincipals.map(() => "?").join(",")})`,
    )
      .bind(...fixturePrincipals)
      .run();
    await seedPrincipal("principal-inbox");
    await seedPrincipal("principal-other");
  });

  it("returns an empty page when the principal has no deliveries", async () => {
    const app = appFor("principal-inbox");
    const response = await request(
      app,
      "https://savia.test/api/notifications?filter=all",
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: { items: [], nextCursor: null, cutoff: "" },
    });
  });

  it("lists account deliveries for the authenticated principal only", async () => {
    await seedDelivery("principal-inbox", "Hello");
    const app = appFor("principal-inbox");
    const response = await request(
      app,
      "https://savia.test/api/notifications?filter=all",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { items: Array<{ title: string }> };
    };
    expect(body.data.items.map((item) => item.title)).toEqual(["Hello"]);

    const other = appFor("principal-other");
    const otherResponse = await request(
      other,
      "https://savia.test/api/notifications?filter=all",
    );
    expect(otherResponse.status).toBe(200);
    await expect(otherResponse.json()).resolves.toEqual({
      data: { items: [], nextCursor: null, cutoff: "" },
    });
  });

  it("rejects unauthenticated inbox reads", async () => {
    const app = createApp(env.DB, undefined, undefined, {
      async authenticate() {
        throw new AuthenticationError(
          "AUTHENTICATION_REQUIRED",
          "Sign in to continue",
        );
      },
    });
    const response = await request(
      app,
      "https://savia.test/api/notifications?filter=all",
    );
    expect(response.status).toBe(401);
  });

  it("scopes the inbox, count, and bulk read to the active tenant host", async () => {
    const canonicalHost = "savia-preview.hefesoft.com";
    const principal = "principal-inbox";
    const first = 880041;
    const second = 880042;
    await seedWorkspace(first, "notice-first");
    await seedWorkspace(second, "notice-second");
    await env.DB.prepare(
      "INSERT OR IGNORE INTO tenant_slug_aliases(slug,tenant_id) VALUES(?,?)",
    )
      .bind("legacy-notice-second", second)
      .run();
    await seedDelivery(principal, "Account notice");
    await seedDelivery(principal, "First workspace notice", "admin-message", {
      kind: "workspace",
      id: `tenant:${first}`,
    });
    await seedDelivery(
      principal,
      "Another first workspace notice",
      "admin-message",
      {
        kind: "workspace",
        id: `tenant:${first}`,
      },
    );
    await seedDelivery(principal, "Second workspace notice", "admin-message", {
      kind: "workspace",
      id: `tenant:${second}`,
    });
    const app = createTestApp({
      auth: authenticator(principal, [second]),
      oauthUrls: publicAuthUrls(`https://${canonicalHost}`),
    });
    const inbox = `https://notice-second.${canonicalHost}/api/notifications`;
    const legacy = await request(
      app,
      `https://legacy-notice-second.${canonicalHost}/api/notifications`,
    );
    expect(legacy.status).toBe(403);
    expect(await legacy.json()).toMatchObject({
      expectedHost: `notice-second.${canonicalHost}`,
    });
    const gateway = `https://${canonicalHost}/api/notifications`;
    const tenantHeaders = { "x-savia-tenant-slug": "notice-second" };

    const inboxResponse = await request(app, inbox);
    expect(inboxResponse.status).toBe(200);
    const { data } = (await inboxResponse.json()) as {
      data: { items: Array<{ title: string }> };
    };
    expect(data.items.map(({ title }) => title).sort()).toEqual([
      "Account notice",
      "Second workspace notice",
    ]);
    await expect(
      (
        await request(app, `${gateway}/count?filter=unread`, {
          headers: tenantHeaders,
        })
      ).json(),
    ).resolves.toEqual({ data: { count: 2 } });
    expect((await request(app, `${gateway}/count?filter=unread`)).status).toBe(
      403,
    );

    await expect(
      (
        await request(app, `${gateway}/read-all`, {
          method: "POST",
          headers: tenantHeaders,
        })
      ).json(),
    ).resolves.toEqual({ data: { updated: 2, nextCursor: null } });
    await expect(
      (await request(app, `${inbox}/count?filter=unread`)).json(),
    ).resolves.toEqual({ data: { count: 0 } });
    // Reading this workspace did not mark the first tenant's notices as read.
    const other = appFor(principal, [first]);
    await expect(
      (
        await request(
          other,
          `https://notice-first.${canonicalHost}/api/notifications/count?filter=unread`,
        )
      ).json(),
    ).resolves.toEqual({ data: { count: 2 } });
  });

  it("keeps platform administrator notifications on the canonical host", async () => {
    const tenantId = 880043;
    const principal = "principal-inbox";
    const canonicalHost = "savia-preview.hefesoft.com";
    await seedWorkspace(tenantId, "notice-platform-test");
    await seedDelivery(principal, "Personal notice");
    await seedDelivery(principal, "Workspace notice", "admin-message", {
      kind: "workspace",
      id: `tenant:${tenantId}`,
    });
    const app = createTestApp({
      auth: authenticator(principal, [], ["platform_admin"]),
      oauthUrls: publicAuthUrls(`https://${canonicalHost}`),
    });

    const used = await request(
      app,
      `https://notice-platform-test.${canonicalHost}/api/notifications/count?filter=unread`,
    );
    const unknown = await request(
      app,
      `https://unresolved-workspace.${canonicalHost}/api/notifications/count?filter=unread`,
    );
    const platform = await request(
      app,
      `https://${canonicalHost}/api/notifications/count?filter=unread`,
    );
    for (const response of [used, unknown]) {
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "TENANT_HOST_MISMATCH" },
        expectedHost: canonicalHost,
      });
    }
    expect(platform.status).toBe(200);
    await expect(platform.json()).resolves.toEqual({ data: { count: 1 } });
  });

  it("scopes collection follows to an authorized explicit tenant", async () => {
    const firstTenant = 880051;
    const secondTenant = 880052;
    const collection = "shared_follows";
    const principal = "principal-follow-multi";
    for (const [tenantId, slug] of [
      [firstTenant, "follow-first"],
      [secondTenant, "follow-second"],
    ] as const) {
      await seedWorkspace(tenantId, slug);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO studio_objects(tenant_id,name,label,description,config) VALUES(?,?,?, '', '{}')",
      )
        .bind(`tenant:${tenantId}`, collection, collection)
        .run();
    }
    await seedPrincipal(principal);
    const multiTenantMember = appFor(principal, [firstTenant, secondTenant]);
    const crossHost = await request(
      multiTenantMember,
      `https://follow-first.savia.hefesoft.com/api/notifications/follow?tenantId=${secondTenant}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ collection }),
      },
    );
    expect(crossHost.status).toBe(403);
    const followSecond = await request(
      multiTenantMember,
      `https://savia.test/api/notifications/follow?tenantId=${secondTenant}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ collection }),
      },
    );
    expect(followSecond.status).toBe(200);
    await expect(
      (
        await request(
          multiTenantMember,
          `https://savia.test/api/notifications/follows?tenantId=${firstTenant}`,
        )
      ).json(),
    ).resolves.toEqual({ data: [] });
    await expect(
      (
        await request(
          multiTenantMember,
          `https://savia.test/api/notifications/follows?tenantId=${secondTenant}`,
        )
      ).json(),
    ).resolves.toEqual({ data: [collection] });

    const followFirst = await request(
      multiTenantMember,
      `https://savia.test/api/notifications/follow?tenantId=${firstTenant}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ collection }),
      },
    );
    expect(followFirst.status).toBe(200);
    const unfollowFirst = await request(
      multiTenantMember,
      `https://savia.test/api/notifications/follow/${collection}?tenantId=${firstTenant}`,
      { method: "DELETE" },
    );
    expect(unfollowFirst.status).toBe(200);
    await expect(
      (
        await request(
          multiTenantMember,
          `https://savia.test/api/notifications/follows?tenantId=${firstTenant}`,
        )
      ).json(),
    ).resolves.toEqual({ data: [] });
    await expect(
      (
        await request(
          multiTenantMember,
          `https://savia.test/api/notifications/follows?tenantId=${secondTenant}`,
        )
      ).json(),
    ).resolves.toEqual({ data: [collection] });

    const unauthorized = appFor("principal-follow-outside", [firstTenant]);
    await seedPrincipal("principal-follow-outside");
    expect(
      (
        await request(
          unauthorized,
          `https://savia.test/api/notifications/follows?tenantId=${secondTenant}`,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await request(
          unauthorized,
          `https://savia.test/api/notifications/follow?tenantId=${secondTenant}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ collection }),
          },
        )
      ).status,
    ).toBe(403);
    expect(
      await env.DB.prepare(
        "SELECT count(*) n FROM notification_subscriptions WHERE workspace_id=? AND principal_id=?",
      )
        .bind(`tenant:${secondTenant}`, "principal-follow-outside")
        .first("n"),
    ).toBe(0);

    for (const tenantId of ["01", "1.0", "-1", "9007199254740992"]) {
      expect(
        (
          await request(
            multiTenantMember,
            `https://savia.test/api/notifications/follows?tenantId=${tenantId}`,
          )
        ).status,
      ).toBe(400);
    }
    const platformAdmin = appFor(
      "principal-follow-platform",
      [],
      ["platform_admin"],
    );
    await seedPrincipal("principal-follow-platform");
    expect(
      (
        await request(
          platformAdmin,
          `https://savia.test/api/notifications/follows?tenantId=${secondTenant}`,
        )
      ).status,
    ).toBe(200);
  });

  it("refreshes the workflow inbox when its task is resolved in Notifications", async () => {
    const principal = "principal-inbox";
    const tenantId = 880091;
    const scope = { kind: "workspace", id: `tenant:${tenantId}` } as const;
    await seedWorkspace(tenantId, "notice-task-resolution");
    const repo = new WorkflowRepository(env.DB, scope.id);
    const draft = await repo.create(
      {
        name: "Task workflow",
        definition: {
          trigger: { type: "manual" },
          nodes: [{ id: "finish", type: "transform", values: {} }],
        },
      },
      principal,
    );
    await repo.publish(draft.id, draft.revision, principal);
    const run = await repo.start(draft.id, {}, principal, "notification-task");
    await env.DB.prepare(
      "INSERT INTO workflow_tasks(workspace_id,id,execution_id,node_id,kind,title,assignee) VALUES(?,'notice-task',?,'task','task','Task notice',?)",
    )
      .bind(scope.id, run.id, principal)
      .run();
    const title = "Linked workflow task";
    await seedDelivery(principal, title, "workflow-task", scope, "notice-task");
    const publish = vi.fn();
    const app = createTestApp({
      auth: authenticator(principal, [tenantId]),
      realtime: { publish, issue: vi.fn(), forward: vi.fn() },
    });
    const complete = (id: string) =>
      request(
        app,
        `https://savia.test/api/notifications/${encodeURIComponent(id)}/resolve`,
        { method: "POST" },
      );

    expect((await complete("missing")).status).toBe(404);
    expect(publish).not.toHaveBeenCalled();
    expect((await complete(`delivery-${principal}-${title}`)).status).toBe(200);
    expect(await repo.inbox(principal)).toMatchObject([
      { id: "notice-task", status: "done" },
    ]);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith(
      scope.id,
      expect.objectContaining({
        topic: "workflows",
        collection: "inbox",
        type: "updated",
      }),
    );
    expect(publish).toHaveBeenCalledWith(
      `principal:${principal}`,
      expect.objectContaining({ topic: "notifications", collection: "inbox" }),
    );
  });

  it("returns account navigation for the owner of a security notice", async () => {
    const principal = "principal-inbox";
    await seedDelivery(principal, "MFA enabled", "security-request");
    const id = encodeURIComponent(`delivery-${principal}-MFA enabled`);
    const path = `https://savia.test/api/notifications/action/${id}`;
    expect((await request(appFor("principal-other"), path)).status).toBe(404);

    const owner = appFor(principal);
    const response = await request(owner, path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { kind: "navigate", route: "/account" },
    });
    const resolve = await request(
      owner,
      `https://savia.test/api/notifications/${id}/resolve`,
      { method: "POST" },
    );
    expect(resolve.status).toBe(409);
  });

  it.each([
    ["read", "read_at", { read: true }],
    ["archive", "archived_at", undefined],
  ] as const)(
    "lets the account owner %s an individual notice",
    async (action, field, body) => {
      await seedDelivery("principal-inbox", "Account notice");
      const deliveryId = "delivery-principal-inbox-Account notice";
      const path =
        "https://savia.test/api/notifications/" +
        `${encodeURIComponent(deliveryId)}/${action}`;
      const init = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body && JSON.stringify(body),
      };
      expect(
        (await request(appFor("principal-other"), path, init)).status,
      ).toBe(404);

      const owner = appFor("principal-inbox");
      expect((await request(owner, path, init)).status).toBe(200);
      const timestamp = await env.DB.prepare(
        `SELECT ${field} AS stamp FROM notification_deliveries WHERE id=?`,
      )
        .bind(deliveryId)
        .first<number>("stamp");
      expect(timestamp).toBeGreaterThan(0);
    },
  );

  it("removes archived notices from the inbox, counts, and bulk reads", async () => {
    const principal = "principal-inbox";
    await seedDelivery(principal, "Keep in archive");
    const owner = appFor(principal);
    const inboxUrl = "https://savia.test/api/notifications";
    const archivedId = encodeURIComponent(
      `delivery-${principal}-Keep in archive`,
    );
    expect(
      (
        await request(owner, `${inboxUrl}/${archivedId}/archive`, {
          method: "POST",
        })
      ).status,
    ).toBe(200);

    const [inbox, count, readAll] = await Promise.all([
      request(owner, `${inboxUrl}?filter=all`),
      request(owner, `${inboxUrl}/count?filter=all`),
      request(owner, `${inboxUrl}/read-all`, { method: "POST" }),
    ]);
    expect(await inbox.json()).toMatchObject({ data: { items: [] } });
    expect(await count.json()).toEqual({ data: { count: 0 } });
    expect(await readAll.json()).toEqual({
      data: { updated: 0, nextCursor: null },
    });
  });
});
