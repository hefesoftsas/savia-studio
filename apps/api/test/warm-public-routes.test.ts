import { env } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { signPluginEntryGrant } from "@savia/studio-shared/plugin-entry-grant";
import { makeConfig } from "@savia/studio-shared/metadata";
import worker from "../src/index";
import type { RuntimeEnvironment } from "../src/runtime";

const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).sort(([a], [b]) => a.localeCompare(b));

const users = {
  alice: { id: "warm-alice", email: "warm-alice@example.test", name: "Alice" },
  bob: { id: "warm-bob", email: "warm-bob@example.test", name: "Bob" },
};
const secret = "warm-test-plugin-secret";
const workspaceOrigins = {
  alice: "https://warm-0.warm.example",
  bob: "https://warm-1.warm.example",
};
const environment = {
  SAVIA_PUBLIC_ORIGIN: "https://warm.example",
  DB: env.DB,
  DOCUMENTS: env.DOCUMENTS,
  STUDIO_INTEGRATION_KEY: secret,
  AUTH: {
    async fetch(request: Request) {
      if (new URL(request.url).pathname !== "/_internal/session")
        throw new Error("Unexpected authentication request");
      const cookie = request.headers.get("cookie");
      const user =
        cookie === "session=alice"
          ? users.alice
          : cookie === "session=bob"
            ? users.bob
            : null;
      return Response.json({
        user: user && { ...user, role: "user", twoFactorEnabled: false },
      });
    },
  },
} as unknown as RuntimeEnvironment;

async function request(
  path: string,
  options: {
    origin?: string;
    user?: keyof typeof users;
    method?: string;
    body?: unknown;
    etag?: string;
    bindings?: RuntimeEnvironment;
  } = {},
) {
  const headers = new Headers();
  if (options.user) headers.set("cookie", `session=${options.user}`);
  if (options.etag) headers.set("if-none-match", options.etag);
  if (options.body !== undefined)
    headers.set("content-type", "application/json");
  const origin =
    options.origin ??
    (options.user ? workspaceOrigins[options.user] : "https://warm.example");
  return worker.fetch(
    new Request(`${origin}${path}`, {
      method: options.method ?? "GET",
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    options.bindings ?? environment,
  );
}

beforeAll(async () => {
  for (const [, sql] of migrations)
    for (const part of sql.split("--> statement-breakpoint")) {
      const statement = part
        .replace(/^--.*$/gm, "")
        .replace(/\s+/g, " ")
        .trim();
      if (statement) await env.DB.exec(statement);
    }
  for (const [index, user] of Object.values(users).entries()) {
    const tenantId = 9781 + index;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO tenants(id,id_slug,name,is_active,kind,created_at,updated_at) VALUES (?,?,?,1,'commercial','2026-01-01','2026-01-01')",
      ).bind(tenantId, `warm-${index}`, `Warm ${index}`),
      env.DB.prepare(
        "INSERT INTO identity_principal(id,issuer,subject,email,display_name,is_active,created_at,updated_at) VALUES (?,'savia:better-auth',?,?,?,1,'2026-01-01','2026-01-01')",
      ).bind(user.id, user.id, user.email, user.name),
      env.DB.prepare(
        "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES (?,?,?,?,1,'2026-01-01','2026-01-01')",
      ).bind(
        `membership-${user.id}`,
        user.id,
        tenantId,
        index === 0 ? "tenant_admin" : "viewer",
      ),
      env.DB.prepare(
        "INSERT INTO pages(id,tenant_id,owner_id,root_id,title,kind,content_json,search_text,created_at,updated_at) VALUES (?,?,?,?,?,'page',?,'','2026-01-01','2026-01-01')",
      ).bind(
        `page-${user.id}`,
        tenantId,
        user.id,
        `page-${user.id}`,
        `${user.name} private page`,
        JSON.stringify([
          { type: "p", children: [{ text: `${user.name} original` }] },
        ]),
      ),
    ]);
  }
});

async function pluginPath(tenantId: string, expiresAt: number) {
  const grant = {
    tenantId,
    pluginId: "custom.warm",
    version: "1.0.0",
    expiresAt,
  };
  const query = new URLSearchParams({
    tenant: tenantId,
    version: grant.version,
    expires: String(expiresAt),
    signature: await signPluginEntryGrant(secret, grant),
  });
  return `/api/public/plugin-store/${grant.pluginId}/entry?${query}`;
}

it("revalidates installed plugin code and grants across warm requests", async () => {
  const tenant = "tenant:9781";
  const otherTenant = "tenant:9782";
  const id = "custom.warm";
  const version = "1.0.0";
  const firstTag = "a".repeat(64);
  for (const [workspace, code, digest] of [
    [tenant, "export const name = 'Alice';", firstTag],
    [otherTenant, "export const name = 'Bob';", "c".repeat(64)],
  ]) {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,sha256,size_bytes) VALUES (?,?,?,'{}',?,?,?)",
      ).bind(workspace, id, version, code, digest, code.length),
      env.DB.prepare(
        "INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest) VALUES (?,?,?,1,'{}')",
      ).bind(workspace, id, version),
    ]);
  }
  const path = await pluginPath(tenant, Date.now() + 60_000);
  const initial = await request(path);
  expect(initial.status).toBe(200);
  expect(await initial.text()).toContain("Alice");
  expect(initial.headers.get("etag")).toBe(`"${firstTag}"`);
  const cached = await request(path, { etag: `W/"${firstTag}"` });
  expect(cached.status).toBe(304);
  expect(await cached.text()).toBe("");

  const otherPath = await pluginPath(otherTenant, Date.now() + 60_000);
  const other = await request(otherPath, { etag: `"${firstTag}"` });
  expect(other.status).toBe(200);
  expect(await other.text()).toContain("Bob");
  const crossOrigin = await request(path, { origin: "https://other.example" });
  expect(crossOrigin.status).toBe(200);
  expect(await crossOrigin.text()).toContain("Alice");
  await env.DB.prepare(
    "UPDATE plugin_store_artifacts SET entry_js=?,sha256=? WHERE tenant_id=? AND id=? AND version=?",
  )
    .bind("export const name = 'Updated';", "b".repeat(64), tenant, id, version)
    .run();
  const updated = await request(path, { etag: `"${firstTag}"` });
  expect(updated.status).toBe(200);
  expect(await updated.text()).toContain("Updated");
  const updatedTag = updated.headers.get("etag")!;
  expect(
    (
      await request(await pluginPath(tenant, Date.now() - 1), {
        etag: updatedTag,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await request(path.replace(/signature=[^&]+/, "signature=invalid"), {
        etag: updatedTag,
      })
    ).status,
  ).toBe(404);
  await env.DB.prepare(
    "UPDATE studio_extension_installations SET enabled=0 WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, id)
    .run();
  expect((await request(path, { etag: updatedTag })).status).toBe(404);
  expect(
    (await request(await pluginPath(otherTenant, Date.now() + 60_000))).status,
  ).toBe(200);
});

it("publishes, updates and revokes a page without sharing owners or workspaces", async () => {
  const pageId = "page-warm-alice";
  const endpoint = `/v1/pages/${pageId}/public-links`;
  const denied = await request(endpoint, {
    user: "bob",
    method: "POST",
    body: {},
  });
  expect(denied.status).toBe(404);
  const published = await request(endpoint, {
    user: "alice",
    method: "POST",
    body: {},
  });
  expect(published.status).toBe(201);
  const { data: link } = (await published.json()) as {
    data: { id: string; path: string };
  };
  const publicPath = `/api${link.path}`;
  const initial = await request(publicPath);
  expect(initial.status).toBe(200);
  expect(initial.headers.get("cache-control")).toContain("no-store");
  expect(initial.headers.get("referrer-policy")).toBe("no-referrer");
  const initialBody = await initial.text();
  expect(initialBody).toContain("Alice original");
  expect(initialBody).not.toContain("Bob original");
  expect(
    (
      await request(`${publicPath}/pages/page-warm-bob`, {
        user: "bob",
        origin: "https://other.example",
      })
    ).status,
  ).toBe(404);

  const saved = await request(`/v1/pages/${pageId}`, {
    user: "alice",
    method: "PUT",
    body: {
      title: "Updated public page",
      version: 1,
      content: [{ type: "p", children: [{ text: "Alice updated" }] }],
    },
  });
  expect(saved.status).toBe(200);
  const updated = await request(publicPath);
  expect(updated.status).toBe(200);
  const updatedBody = await updated.text();
  expect(updatedBody).toContain("Alice updated");
  expect(updatedBody).not.toContain("Alice original");
  const crossOrigin = await request(publicPath, {
    origin: "https://other.example",
  });
  expect(crossOrigin.status).toBe(200);
  expect(await crossOrigin.text()).toContain("Alice updated");
  expect(
    (await request(`${endpoint}/${link.id}`, { user: "bob", method: "DELETE" }))
      .status,
  ).toBe(404);
  const revoked = await request(`${endpoint}/${link.id}`, {
    user: "alice",
    method: "DELETE",
  });
  expect(revoked.status).toBe(200);
  expect((await request(publicPath)).status).toBe(404);
});

it("rechecks public form availability and revocation after repeated reads", async () => {
  const bindings = {
    ...environment,
    SAVIA_PUBLIC_ORIGIN: "https://warm.example",
    TURNSTILE_SITE_KEY: "test-site-key",
    TURNSTILE_SECRET_KEY: "test-secret-key",
  };
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES (?,?,?,?,?)",
  )
    .bind(
      "tenant:9781",
      "warm_contacts",
      "Warm contacts",
      "Public contact form",
      JSON.stringify(
        makeConfig({
          name: { type: "Textbox", label: "Name", required: true },
        } as never),
      ),
    )
    .run();
  const published = await request("/v1/public-forms", {
    bindings,
    user: "alice",
    method: "POST",
    body: { tenantId: 9781, objectName: "warm_contacts", kind: "record" },
  });
  expect(published.status, await published.clone().text()).toBe(201);
  const { data } = (await published.json()) as {
    data: { id: string; token: string };
  };
  const path = `/api/public/forms/${data.token}`;
  const first = await request(path, { bindings });
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect(first.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await first.json()).toMatchObject({
    title: "Warm contacts",
    fields: [{ name: "name", label: "Name", type: "text", required: true }],
  });
  expect(
    (await request(path, { bindings, origin: "https://other.example" })).status,
  ).toBe(200);
  expect(
    (
      await request(`/v1/public-forms/${data.id}`, {
        bindings,
        user: "bob",
        method: "DELETE",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await request(`/v1/public-forms/${data.id}`, {
        bindings,
        user: "alice",
        method: "DELETE",
      })
    ).status,
  ).toBe(200);
  expect((await request(path, { bindings })).status).toBe(404);
});

it("reflects extension installation and named routes in the warm Studio catalog", async () => {
  const id = "custom.registered-warm";
  const manifest = JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id,
    version: "1.0.0",
    label: "Warm extension",
    description: "Warm extension fixture",
    labels: { en: "Warm extension" },
    descriptions: { en: "Warm extension fixture" },
    requires: [],
    apiVersion: 1,
  });
  const store = (path: string) =>
    JSON.stringify({
      format: "savia.store",
      formatVersion: 1,
      actions: [],
      connectors: [],
      collections: [],
      monitors: [],
      bundles: [],
      widgets: [],
      screens: [
        {
          id: "route_one",
          path,
          label: "Warm route",
          object: "warm_route_records",
          hidden: false,
        },
      ],
    });
  await env.DB.prepare(
    "INSERT INTO studio_objects(tenant_id,name,label,description,config) VALUES (?,?,?,?,?)",
  )
    .bind(
      "tenant:9781",
      "warm_route_records",
      "Warm records",
      "Named route fixture",
      JSON.stringify(
        makeConfig({ name: { type: "Textbox", label: "Name" } } as never),
      ),
    )
    .run();
  const routes = async () => {
    const response = await request("/v1/studio/9781/api/objects", {
      user: "alice",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = (await response.json()) as {
      pluginNavigation?: {
        routeScreens?: Array<{
          pluginId: string;
          id: string;
          path: string;
          version: string;
          object: string;
        }>;
      };
    };
    return (body.pluginNavigation?.routeScreens ?? []).filter(
      (screen) => screen.pluginId === id,
    );
  };
  expect(await routes()).toEqual([]);
  const code = "export function render() {}";
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,sha256,size_bytes,store_json) VALUES (?,?,'1.0.0',?,?,?,?,?)",
    ).bind(
      "tenant:9781",
      id,
      manifest,
      code,
      "d".repeat(64),
      code.length,
      store("routes/route-one"),
    ),
    env.DB.prepare(
      "INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest) VALUES (?,?,'1.0.0',1,?)",
    ).bind("tenant:9781", id, manifest),
  ]);
  const catalog = async () => {
    const response = await request("/v1/studio/9781/api/extensions", {
      user: "alice",
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return (
      (await response.json()) as {
        data: Array<{
          manifest: { id: string };
          installed: { enabled: boolean } | null;
        }>;
      }
    ).data.find((entry) => entry.manifest.id === id);
  };
  expect((await catalog())?.installed?.enabled).toBe(true);
  expect(await routes()).toEqual([
    expect.objectContaining({
      pluginId: id,
      id: "route_one",
      path: "routes/route-one",
      version: "1.0.0",
      object: "warm_route_records",
    }),
  ]);
  const foreign = await request("/v1/studio/9781/api/objects", { user: "bob" });
  expect(foreign.status).toBe(403);
  const disabled = await request(`/v1/studio/9781/api/extensions/${id}`, {
    user: "alice",
    method: "PATCH",
    body: { enabled: false },
  });
  expect(disabled.status, await disabled.clone().text()).toBe(200);
  expect((await catalog())?.installed?.enabled).toBe(false);
  expect(await routes()).toEqual([]);
  const enabled = await request(`/v1/studio/9781/api/extensions/${id}`, {
    user: "alice",
    method: "PATCH",
    body: { enabled: true },
  });
  expect(enabled.status, await enabled.clone().text()).toBe(200);
  expect((await catalog())?.installed?.enabled).toBe(true);
  expect(await routes()).toEqual([
    expect.objectContaining({
      id: "route_one",
      path: "routes/route-one",
      version: "1.0.0",
    }),
  ]);
  const updatedManifest = JSON.stringify({
    ...JSON.parse(manifest),
    version: "2.0.0",
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plugin_store_artifacts(tenant_id,id,version,manifest,entry_js,sha256,size_bytes,store_json) VALUES (?,?,'2.0.0',?,?,?,?,?)",
    ).bind(
      "tenant:9781",
      id,
      updatedManifest,
      code,
      "e".repeat(64),
      code.length,
      store("routes/route-two"),
    ),
    env.DB.prepare(
      "UPDATE studio_extension_installations SET version='2.0.0',manifest=? WHERE tenant_id=? AND id=?",
    ).bind(updatedManifest, "tenant:9781", id),
  ]);
  expect(await routes()).toEqual([
    expect.objectContaining({
      pluginId: id,
      id: "route_one",
      path: "routes/route-two",
      version: "2.0.0",
    }),
  ]);
});

it("isolates concurrent sessions and honors maintenance and authentication changes on a warm Worker", async () => {
  const bindings: RuntimeEnvironment = {
    ...environment,
    SAVIA_PUBLIC_ORIGIN: "https://warm.example",
  };
  const path = "/v1/identity/me";
  const read = (user?: keyof typeof users) => request(path, { user, bindings });
  expect((await read("alice")).status).toBe(200);
  for (const origin of ["https://warm.example", workspaceOrigins.bob]) {
    const response = await request(path, { user: "alice", bindings, origin });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "TENANT_HOST_MISMATCH" },
      expectedHost: "warm-0.warm.example",
    });
  }
  await Promise.all(
    (["bob", "alice", undefined, "alice", "bob", undefined] as const).map(
      async (user) => {
        const response = await read(user);
        expect(response.status).toBe(user ? 200 : 401);
        const body = await response.text();
        if (user) expect(body).toContain(users[user].email);
        for (const [name, account] of Object.entries(users)) {
          if (name !== user) expect(body).not.toContain(account.email);
        }
      },
    ),
  );
  bindings.SAVIA_MAINTENANCE = "true";
  expect((await read("alice")).status).toBe(503);
  expect(await (await request("/health", { bindings })).json()).toEqual({
    status: "maintenance",
  });
  delete bindings.SAVIA_MAINTENANCE;
  expect((await read("bob")).status).toBe(200);
  bindings.AUTH = { fetch: async () => Response.json({ user: null }) };
  expect((await read("bob")).status).toBe(401);
  bindings.AUTH = environment.AUTH;
  expect((await read("bob")).status).toBe(200);
});
