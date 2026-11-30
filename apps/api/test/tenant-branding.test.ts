import { createTestApp } from "./test-app";
import { env } from "cloudflare:workers";
import { OpenAPIHono } from "@hono/zod-openapi";
import { beforeAll, expect, it, vi } from "vitest";
import { authenticationMiddleware } from "../src/auth/middleware";
import { platformAdministratorAuthenticator } from "./auth-fixtures";
import { registerTenantBrandingRoutes } from "../src/tenant-branding/routes";
import {
  tenantBrandingContextForRequest,
  type TenantBrandingConfig,
} from "../src/tenant-branding/service";
import type { Authenticator } from "../src/auth/types";
const migrations = Object.entries(
  import.meta.glob<string>("../../../packages/db/migrations/*.sql", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, s]) => s);
beforeAll(async () => {
  for (const sql of migrations)
    for (const statement of sql
      .split("--> statement-breakpoint")
      .map((s) =>
        s
          .replace(/^--.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean))
      await env.DB.exec(statement);
});
let counter = 990000;
async function tenant() {
  const id = ++counter,
    slug = "brand-" + id,
    now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?)",
  )
    .bind(id, slug, "Example agency", now, now)
    .run();
  return { id, slug };
}

it("resolves active tenant aliases and default branding in one query, and ignores inactive aliases", async () => {
  const active = await tenant();
  const customized = await tenant();
  const inactive = await tenant();
  await env.DB.prepare(
    "INSERT INTO tenant_slug_aliases(slug,tenant_id) VALUES(?,?),(?,?)",
  )
    .bind("legacy-brand", active.id, "inactive-brand", inactive.id)
    .run();
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
    .bind(inactive.id)
    .run();
  await env.DB.prepare(
    "INSERT INTO tenant_branding(tenant_id,config,version,updated_by,updated_at) VALUES(?,?,7,1,?)",
  )
    .bind(
      customized.id,
      JSON.stringify({
        displayName: "Custom agency",
        loginTitle: "Welcome",
        loginDescription: "Sign in to continue.",
        primaryColor: "#123456",
        accentColor: "#654321",
        logoUrl: null,
        coverUrl: null,
        loginAnimationUrl: null,
        loginAnimationRepeat: true,
      }),
      new Date().toISOString(),
    )
    .run();
  const prepare = vi.spyOn(env.DB, "prepare");

  try {
    const aliasContext = await tenantBrandingContextForRequest(
      env.DB,
      new Request("https://legacy-brand.savia.test/api/auth/login"),
      "savia.test",
    );
    expect(aliasContext?.tenant.id).toBe(active.id);
    expect(aliasContext?.branding).toMatchObject({
      displayName: "Example agency",
      version: 0,
    });
    expect(prepare).toHaveBeenCalledTimes(1);

    const customContext = await tenantBrandingContextForRequest(
      env.DB,
      new Request(`https://${customized.slug}.savia.test/api/auth/login`),
      "savia.test",
    );
    expect(customContext?.tenant.id).toBe(customized.id);
    expect(customContext?.branding).toMatchObject({
      displayName: "Custom agency",
      version: 7,
    });
    expect(prepare).toHaveBeenCalledTimes(2);

    const inactiveContext = await tenantBrandingContextForRequest(
      env.DB,
      new Request("https://inactive-brand.savia.test/api/auth/login"),
      "savia.test",
    );
    expect(inactiveContext).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(3);
  } finally {
    prepare.mockRestore();
  }
});

function member(
  id: number,
  role = "tenant_admin",
  active = true,
): Authenticator {
  return {
    async authenticate() {
      const actor = await platformAdministratorAuthenticator().authenticate(
        new Request("https://test"),
        env.DB,
      );
      return {
        ...actor,
        globalRoles: [],
        memberships: [
          {
            id: "test",
            principalId: actor.principal.id,
            agencyId: id,
            tenantId: id,
            role,
            isActive: active,
            createdAt: "",
            updatedAt: "",
          },
        ],
      };
    },
  };
}
function app(
  auth: Authenticator = platformAdministratorAuthenticator(),
  bucket?: R2Bucket,
) {
  const instance = new OpenAPIHono();
  instance.use("/v1/*", authenticationMiddleware(env.DB, auth));
  registerTenantBrandingRoutes(instance, env.DB, bucket, "savia.test");
  return instance;
}
async function read(instance: ReturnType<typeof app>, id: number) {
  const response = await instance.request(
    "https://api.test/v1/tenants/" + id + "/branding",
  );
  expect(response.status).toBe(200);
  return (await response.json()) as any;
}
const put = (instance: ReturnType<typeof app>, id: number, data: unknown) =>
  instance.request("https://api.test/v1/tenants/" + id + "/branding", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
it("saves own tenant branding with optimistic concurrency and safe host projection", async () => {
  const t = await tenant(),
    instance = app(member(t.id));
  const initial = await read(instance, t.id);
  expect(initial.canManage).toBe(true);
  expect(initial.data.version).toBe(0);
  expect(initial.data.displayName).toBe("Example agency");
  const next = {
    ...initial.data,
    displayName: "Custom identity",
    loginTitle: "Welcome",
    primaryColor: "#123abc",
    defaultColorTheme: "violet",
    defaultThemeMode: "dark",
  };
  const writes = await Promise.all([
    put(instance, t.id, next),
    put(instance, t.id, { ...next, displayName: "Other" }),
  ]);
  expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = await read(instance, t.id);
  expect(current.data.version).toBe(1);
  expect(current.data).toMatchObject({
    defaultColorTheme: "violet",
    defaultThemeMode: "dark",
  });
  const publicResponse = await instance.request(
    "https://" + t.slug + ".savia.test/api/public/tenant-branding",
  );
  expect(publicResponse.headers.get("cache-control")).toBe(
    "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
  );
  expect(await publicResponse.json()).toEqual({ data: current.data });
  expect(
    await (
      await instance.request("https://savia.test/api/public/tenant-branding")
    ).json(),
  ).toEqual({ data: null });
});
it("rejects unsupported workspace default appearance values", async () => {
  const t = await tenant();
  const instance = app(member(t.id));
  const initial = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...initial.data, defaultColorTheme: "coral" }))
      .status,
  ).toBe(400);
  expect(
    (await put(instance, t.id, { ...initial.data, defaultThemeMode: "system" }))
      .status,
  ).toBe(400);
});
it("preserves saved appearance defaults when an older client omits them", async () => {
  const t = await tenant();
  const instance = app(member(t.id));
  const initial = await read(instance, t.id);
  const configured = await put(instance, t.id, {
    ...initial.data,
    defaultColorTheme: "violet",
    defaultThemeMode: "dark",
  });
  expect(configured.status).toBe(200);
  const saved = (await configured.json()) as { data: TenantBrandingConfig };
  const {
    defaultColorTheme: _palette,
    defaultThemeMode: _mode,
    ...oldClient
  } = saved.data;
  const legacyUpdate = await put(instance, t.id, {
    ...oldClient,
    displayName: "Updated by old client",
  });
  expect(legacyUpdate.status).toBe(200);
  expect(await legacyUpdate.json()).toMatchObject({
    data: {
      displayName: "Updated by old client",
      defaultColorTheme: "violet",
      defaultThemeMode: "dark",
    },
  });
});
it("defaults older stored branding rows to repeat when they omit the preference", async () => {
  const t = await tenant();
  const instance = app(member(t.id));
  const initial = await read(instance, t.id);
  expect(initial.data.loginAnimationRepeat).toBe(true);
  expect((await put(instance, t.id, initial.data)).status).toBe(200);

  await env.DB.prepare(
    "UPDATE tenant_branding SET config=json_remove(config,'$.loginAnimationRepeat') WHERE tenant_id=?",
  )
    .bind(t.id)
    .run();
  expect((await read(instance, t.id)).data.loginAnimationRepeat).toBe(true);
});
it("blocks cross tenant, inactive memberships, viewers writes and inactive tenants", async () => {
  const a = await tenant(),
    b = await tenant();
  expect(
    (
      await app(member(a.id)).request(
        "https://api.test/v1/tenants/" + b.id + "/branding",
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await app(member(a.id, "tenant_admin", false)).request(
        "https://api.test/v1/tenants/" + a.id + "/branding",
      )
    ).status,
  ).toBe(403);
  const viewer = app(member(a.id, "viewer")),
    config = await read(viewer, a.id);
  expect(config.canManage).toBe(false);
  expect((await put(viewer, a.id, config.data)).status).toBe(403);
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
    .bind(a.id)
    .run();
  expect(
    (await app().request("https://api.test/v1/tenants/" + a.id + "/branding"))
      .status,
  ).toBe(404);
  expect(
    await (
      await app().request(
        "https://" + a.slug + ".savia.test/api/public/tenant-branding",
      )
    ).json(),
  ).toEqual({ data: null });
});
it("rejects markup, unknown configuration and external image URLs", async () => {
  const t = await tenant(),
    instance = app(),
    { data } = await read(instance, t.id);
  for (const change of [
    { displayName: "<script>bad()</script>" },
    { customCss: "body{color:red}" },
    { primaryColor: "red;background:url(evil)" },
    { logoUrl: "https://evil.test/logo.png" },
    { coverUrl: "/api/public/tenant-branding/assets/1/not-owned" },
    { loginAnimationUrl: "https://evil.test/animation.json" },
  ])
    expect((await put(instance, t.id, { ...data, ...change })).status).toBe(
      400,
    );
});
const png = () =>
  Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1cAAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  );
async function upload(
  instance: ReturnType<typeof app>,
  id: number,
  kind = "logo",
  bytes: Uint8Array = png(),
  type = "image/png",
) {
  const form = new FormData();
  form.set(
    "file",
    new File([bytes as Uint8Array<ArrayBuffer>], "untrusted-name.svg", {
      type,
    }),
  );
  return instance.request(
    "https://api.test/v1/tenants/" + id + "/branding/assets/" + kind,
    { method: "POST", body: form },
  );
}
it("stores validated images by tenant and only serves assets referenced by saved branding", async () => {
  const t = await tenant(),
    other = await tenant(),
    instance = app(member(t.id), env.DOCUMENTS);
  const response = await upload(instance, t.id);
  expect(response.status, await response.clone().text()).toBe(201);
  const {
    data: { url },
  } = (await response.json()) as any;
  expect(url).toMatch(
    new RegExp("^/api/public/tenant-branding/assets/" + t.id + "/"),
  );
  expect((await instance.request("https://api.test" + url)).status).toBe(404);
  const initial = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...initial.data, logoUrl: url })).status,
  ).toBe(200);
  const image = await instance.request("https://api.test" + url);
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(image.headers.get("cache-control")).toBe(
    "public, max-age=31536000, immutable",
  );
  expect(image.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(png());
  expect(
    (
      await instance.request(
        "https://api.test" +
          url.replace("/" + t.id + "/", "/" + other.id + "/"),
      )
    ).status,
  ).toBe(404);
  const foreign = await read(app(), other.id);
  expect(
    (await put(app(), other.id, { ...foreign.data, logoUrl: url })).status,
  ).toBe(400);
  const current = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...current.data, logoUrl: null })).status,
  ).toBe(200);
  expect((await instance.request("https://api.test" + url)).status).toBe(404);
});

it("publishes branding hints and sends images to login only after saving them", async () => {
  const t = await tenant();
  const publish = vi.fn();
  const instance = createTestApp({
    auth: member(t.id),
    documents: env.DOCUMENTS,
    realtime: {
      publish,
      issue: vi.fn(),
      forward: vi.fn(),
    },
    authService: {
      async fetch(request) {
        const header = request.headers.get("x-savia-tenant-branding");
        return Response.json(
          header ? JSON.parse(decodeURIComponent(header)) : null,
        );
      },
    },
  });
  const origin = `https://${t.slug}.savia.hefesoft.com`;
  const logo = await upload(instance, t.id, "logo");
  const cover = await upload(instance, t.id, "cover");
  expect(logo.status, await logo.clone().text()).toBe(201);
  expect(cover.status, await cover.clone().text()).toBe(201);
  const {
    data: { url: logoUrl },
  } = (await logo.json()) as { data: { url: string } };
  const {
    data: { url: coverUrl },
  } = (await cover.json()) as { data: { url: string } };
  expect(publish).not.toHaveBeenCalled();

  const { data } = await read(instance, t.id);
  expect(data).toMatchObject({ logoUrl: null, coverUrl: null });
  const response = await put(instance, t.id, { ...data, logoUrl, coverUrl });
  expect(response.status, await response.clone().text()).toBe(200);
  expect(publish).toHaveBeenCalledExactlyOnceWith(
    `tenant:${t.id}`,
    expect.objectContaining({
      topic: "settings",
      collection: "branding",
      type: "updated",
    }),
  );

  expect((await read(instance, t.id)).data).toMatchObject({
    logoUrl,
    coverUrl,
  });
  const publicBranding = await instance.request(
    `${origin}/api/public/tenant-branding`,
  );
  expect(await publicBranding.json()).toMatchObject({
    data: { logoUrl, coverUrl },
  });
  const login = await instance.request(`${origin}/api/auth/login`);
  expect(await login.json()).toMatchObject({ logoUrl, coverUrl });
  const canonicalLogin = await instance.request(
    "https://savia.hefesoft.com/api/auth/login",
    {
      headers: { cookie: `savia.return_origin=${encodeURIComponent(origin)}` },
    },
  );
  expect(await canonicalLogin.json()).toMatchObject({ logoUrl, coverUrl });
  for (const url of [logoUrl, coverUrl]) {
    const asset = await instance.request(origin + url);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(png());
  }
});

it("stores validated Lottie animations and only serves them when referenced by saved branding", async () => {
  const t = await tenant(),
    instance = app(member(t.id), env.DOCUMENTS);
  const animation = JSON.stringify({
    v: "5.7.0",
    fr: 60,
    ip: 0,
    op: 120,
    layers: [],
  });
  const uploadAnimation = (body: string, type = "application/json") => {
    const form = new FormData();
    form.set(
      "file",
      new File([body] as unknown as BlobPart[], "login.json", { type }),
    );
    return instance.request(
      "https://api.test/v1/tenants/" +
        t.id +
        "/branding/assets/login-animation",
      { method: "POST", body: form },
    );
  };
  for (const invalid of [
    "<svg></svg>",
    JSON.stringify({ v: "5.7.0", layers: [] }),
    JSON.stringify({ v: "5.7.0", fr: 60, ip: 0, op: 120, layers: {} }),
  ])
    expect(await (await uploadAnimation(invalid)).status).toBe(400);
  const response = await uploadAnimation(animation);
  expect(response.status, await response.clone().text()).toBe(201);
  const {
    data: { url },
  } = (await response.json()) as any;
  expect(url).toMatch(
    new RegExp("^/api/public/tenant-branding/assets/" + t.id + "/"),
  );
  expect((await instance.request("https://api.test" + url)).status).toBe(404);
  const initial = await read(instance, t.id);
  expect(initial.data.loginAnimationUrl).toBeNull();
  expect(
    (await put(instance, t.id, { ...initial.data, loginAnimationUrl: url }))
      .status,
  ).toBe(200);
  const served = await instance.request("https://api.test" + url);
  expect(served.status).toBe(200);
  expect(served.headers.get("content-type")).toContain("application/json");
  expect(served.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await served.json()).toEqual(JSON.parse(animation));
  const other = await tenant();
  const foreign = await read(app(), other.id);
  expect(
    (await put(app(), other.id, { ...foreign.data, loginAnimationUrl: url }))
      .status,
  ).toBe(400);
  const current = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...current.data, loginAnimationUrl: null }))
      .status,
  ).toBe(200);
  expect((await instance.request("https://api.test" + url)).status).toBe(404);
});
it("rejects forged MIME, oversized files, wrong roles, and unsupported uploads", async () => {
  const t = await tenant(),
    instance = app(member(t.id), env.DOCUMENTS);
  expect(
    (
      await upload(
        instance,
        t.id,
        "logo",
        new TextEncoder().encode('<svg onload="alert(1)"></svg>'),
        "image/png",
      )
    ).status,
  ).toBe(400);
  expect(
    (await upload(instance, t.id, "logo", new Uint8Array(2 * 1024 * 1024 + 1)))
      .status,
  ).toBe(413);
  expect(
    (await upload(app(member(t.id, "viewer"), env.DOCUMENTS), t.id)).status,
  ).toBe(403);
  expect((await upload(instance, t.id, "avatar")).status).toBe(400);
  expect((await upload(app(member(t.id)), t.id)).status).toBe(503);
  expect(
    await env.DB.prepare(
      "SELECT count(*) n FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("n"),
  ).toBe(0);
});
it("caps concurrent image uploads and cleans only stale unpublished assets", async () => {
  const t = await tenant(),
    instance = app(member(t.id), env.DOCUMENTS);
  const uploaded = await upload(instance, t.id);
  const {
    data: { url },
  } = (await uploaded.json()) as any;
  const current = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...current.data, logoUrl: url })).status,
  ).toBe(200);
  const now = new Date().toISOString(),
    seedIds = Array.from({ length: 18 }, () => crypto.randomUUID());
  await env.DB.batch(
    seedIds.map((id) =>
      env.DB.prepare(
        "INSERT INTO tenant_branding_assets(id,tenant_id,kind,object_key,content_type,size,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ).bind(
        id,
        t.id,
        "logo",
        "tenant-branding/" + t.id + "/" + id,
        "image/png",
        1,
        "test",
        now,
      ),
    ),
  );
  await env.DOCUMENTS.put("tenant-branding/" + t.id + "/" + seedIds[0], png());
  const responses = await Promise.all([
    upload(instance, t.id),
    upload(instance, t.id),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 429]);
  await env.DB.prepare(
    "UPDATE tenant_branding_assets SET created_at='2000-01-01T00:00:00.000Z' WHERE tenant_id=?",
  )
    .bind(t.id)
    .run();
  expect((await upload(instance, t.id)).status).toBe(201);
  expect(
    await env.DB.prepare(
      "SELECT count(*) n FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("n"),
  ).toBe(2);
  expect(
    await env.DOCUMENTS.get("tenant-branding/" + t.id + "/" + seedIds[0]),
  ).toBe(null);
  expect((await instance.request("https://api.test" + url)).status).toBe(200);
});
it("allows own tenant administrators through the real API shell without exposing private configuration anonymously", async () => {
  const { AuthenticationError } = await import("../src/auth/types");
  const t = await tenant();
  const instance = createTestApp({
    auth: member(t.id),
    documents: env.DOCUMENTS,
  });
  const config = await read(instance, t.id);
  expect(config.canManage).toBe(true);
  expect(
    (await put(instance, t.id, { ...config.data, displayName: "My tenant" }))
      .status,
  ).toBe(200);
  const anonymous = createTestApp({
    auth: {
      async authenticate() {
        throw new AuthenticationError("AUTHENTICATION_REQUIRED", "Sign in");
      },
    },
  });
  const publicResponse = await anonymous.request(
    "https://" + t.slug + ".savia.hefesoft.com/api/public/tenant-branding",
  );
  expect(publicResponse.status).toBe(200);
  expect(((await publicResponse.json()) as any).data.displayName).toBe(
    "My tenant",
  );
  expect(
    (
      await anonymous.request(
        "https://api.test/v1/tenants/" + t.id + "/branding",
      )
    ).status,
  ).toBe(401);
});
it("ignores forged tenant slug headers on the canonical public host", async () => {
  const t = await tenant();
  const response = await app().request(
    "https://savia.test/api/public/tenant-branding",
    { headers: { "x-savia-tenant-slug": t.slug } },
  );
  expect(await response.json()).toEqual({ data: null });
});
it("retains cleanup tracking when R2 stores an upload but its acknowledgement fails", async () => {
  const t = await tenant();
  let stored = "";
  const ambiguous = {
    put: async (key: string, value: any, options: any) => {
      stored = key;
      await env.DOCUMENTS.put(key, value, options);
      throw Error("ack lost");
    },
    delete: env.DOCUMENTS.delete.bind(env.DOCUMENTS),
  } as unknown as R2Bucket;
  expect((await upload(app(member(t.id), ambiguous), t.id)).status).toBe(503);
  expect(
    await env.DB.prepare(
      "SELECT state FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("state"),
  ).toBe("deleting");
  expect(await env.DOCUMENTS.get(stored)).not.toBe(null);
  expect((await upload(app(member(t.id), env.DOCUMENTS), t.id)).status).toBe(
    201,
  );
  expect(await env.DOCUMENTS.get(stored)).toBe(null);
  expect(
    await env.DB.prepare(
      "SELECT count(*) n FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("n"),
  ).toBe(1);
});
it("preserves deletion tracking on cleanup failure and removes objects before deleting tenant rows", async () => {
  const t = await tenant();
  expect((await upload(app(member(t.id), env.DOCUMENTS), t.id)).status).toBe(
    201,
  );
  const key = await env.DB.prepare(
    "SELECT object_key FROM tenant_branding_assets WHERE tenant_id=?",
  )
    .bind(t.id)
    .first<string>("object_key");
  const failed = {
    delete: async () => {
      throw Error("offline");
    },
  } as unknown as R2Bucket;
  const removeTenant = (documents: R2Bucket) =>
    createTestApp({
      auth: platformAdministratorAuthenticator(),
      documents,
    }).request(`https://api.test/v1/tenants/${t.id}`, { method: "DELETE" });
  const failure = await removeTenant(failed);
  expect(failure.status).toBe(503);
  expect(await failure.text()).toContain("Image cleanup failed");
  expect(
    await env.DB.prepare(
      "SELECT state FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("state"),
  ).toBe("deleting");
  expect(
    await env.DB.prepare("SELECT is_active FROM tenants WHERE id=?")
      .bind(t.id)
      .first("is_active"),
  ).toBe(0);
  const retry = await removeTenant(env.DOCUMENTS);
  expect(retry.status, await retry.clone().text()).toBe(204);
  expect(await env.DOCUMENTS.get(key!)).toBe(null);
  expect(
    await env.DB.prepare(
      "SELECT count(*) n FROM tenant_branding_assets WHERE tenant_id=?",
    )
      .bind(t.id)
      .first("n"),
  ).toBe(0);
});
it("blocks tenant deletion while an image upload is in flight", async () => {
  const { deactivateTenantForDeletion } =
    await import("../src/tenant-branding/service");
  const t = await tenant();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO tenant_branding_assets(id,tenant_id,kind,object_key,state,content_type,size,created_by,created_at) VALUES(?,?,'logo',?,'uploading','image/png',1,'test',?)",
  )
    .bind(
      id,
      t.id,
      "tenant-branding/" + t.id + "/" + id,
      new Date().toISOString(),
    )
    .run();
  await expect(deactivateTenantForDeletion(env.DB, t.id)).rejects.toThrow(
    "upload is in progress",
  );
  expect(
    await env.DB.prepare("SELECT is_active FROM tenants WHERE id=?")
      .bind(t.id)
      .first("is_active"),
  ).toBe(1);
});
it("keeps tenant active and published images intact when a CRM connection blocks deletion", async () => {
  const { upsertPrincipal } = await import("../src/auth/identity-repository");
  const t = await tenant(),
    instance = createTestApp({
      auth: platformAdministratorAuthenticator(),
      documents: env.DOCUMENTS,
    });
  const image = await upload(instance, t.id);
  expect(image.status).toBe(201);
  const {
    data: { url },
  } = (await image.json()) as any;
  const initial = await read(instance, t.id);
  expect(
    (await put(instance, t.id, { ...initial.data, logoUrl: url })).status,
  ).toBe(200);
  const principal = await upsertPrincipal(env.DB, {
      issuer: "test",
      subject: crypto.randomUUID(),
      email: "branding-integration@example.test",
      displayName: "Tester",
    }),
    connection = crypto.randomUUID(),
    now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO tenant_crm_connections(id,tenant_id,created_by_principal_id,provider,nango_connection_id,nango_integration_id,status,created_at,updated_at) VALUES(?,?,?,'hubspot',?,?,'connected',?,?)",
  )
    .bind(connection, t.id, principal.id, connection, "test", now, now)
    .run();
  const response = await instance.request(
    "https://api.test/v1/tenants/" + t.id,
    { method: "DELETE" },
  );
  expect(response.status).toBe(409);
  expect(
    await env.DB.prepare("SELECT is_active FROM tenants WHERE id=?")
      .bind(t.id)
      .first("is_active"),
  ).toBe(1);
  expect((await instance.request("https://api.test" + url)).status).toBe(200);
  expect((await read(instance, t.id)).data.logoUrl).toBe(url);
});
it("deletes an eligible tenant and its published image through the API", async () => {
  const t = await tenant(),
    instance = createTestApp({
      auth: platformAdministratorAuthenticator(),
      documents: env.DOCUMENTS,
    });
  const image = await upload(instance, t.id);
  const {
    data: { url },
  } = (await image.json()) as any;
  const initial = await read(instance, t.id);
  await put(instance, t.id, { ...initial.data, logoUrl: url });
  const key = await env.DB.prepare(
    "SELECT object_key FROM tenant_branding_assets WHERE tenant_id=?",
  )
    .bind(t.id)
    .first<string>("object_key");
  const response = await instance.request(
    "https://api.test/v1/tenants/" + t.id,
    { method: "DELETE" },
  );
  expect(response.status, await response.clone().text()).toBe(204);
  expect(
    await env.DB.prepare("SELECT id FROM tenants WHERE id=?")
      .bind(t.id)
      .first(),
  ).toBe(null);
  expect(await env.DOCUMENTS.get(key!)).toBe(null);
});

it("serves the same public branding through a legacy alias and stops serving inactive tenants", async () => {
  const row = await tenant();
  const alias = `old-${row.slug}`;
  await env.DB.prepare(
    "INSERT INTO tenant_slug_aliases(slug,tenant_id) VALUES(?,?)",
  )
    .bind(alias, row.id)
    .run();
  const instance = app();
  const canonical = await instance.request(
    `https://${row.slug}.savia.test/api/public/tenant-branding`,
  );
  const legacy = await instance.request(
    `https://${alias}.savia.test/api/public/tenant-branding`,
  );
  expect(legacy.status).toBe(200);
  expect(await legacy.json()).toEqual(await canonical.json());
  await env.DB.prepare("UPDATE tenants SET is_active=0 WHERE id=?")
    .bind(row.id)
    .run();
  const inactive = await instance.request(
    `https://${alias}.savia.test/api/public/tenant-branding`,
  );
  expect((await inactive.json()) as any).toEqual({ data: null });
});
it("persists the replay preference and defaults older branding to repeating", async () => {
  const t = await tenant(),
    instance = app(member(t.id));
  const initial = await read(instance, t.id);
  expect(initial.data.loginAnimationRepeat).toBe(true);
  const saved = await put(instance, t.id, {
    ...initial.data,
    loginAnimationRepeat: false,
  });
  expect(saved.status).toBe(200);
  expect((await read(instance, t.id)).data.loginAnimationRepeat).toBe(false);
  const publicResponse = await instance.request(
    `https://${t.slug}.savia.test/api/public/tenant-branding`,
  );
  expect(((await publicResponse.json()) as any).data.loginAnimationRepeat).toBe(
    false,
  );
});
