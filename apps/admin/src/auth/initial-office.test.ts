import { afterEach, expect, it, vi } from "vitest";
import { BetterAuthOAuthSession } from "./better-auth-oauth-session";
import { initialOfficeRead, initialPagesRead } from "./initial-office";

const original = location.href;
afterEach(() => {
  history.replaceState({}, "", original);
  window.dispatchEvent(new Event("pagehide"));
  vi.restoreAllMocks();
});

function fixture(status = 200, enabled = false, globalRoles: string[] = []) {
  const list = vi.fn(async () => Response.json({ data: [] }));
  history.replaceState({}, "", "/#/office-suite");
  const office = vi.fn(async () => Response.json({ data: { enabled: true } }));
  const options = vi.fn(async () =>
    Response.json({
      data: {
        pages: enabled,
        "my-day": false,
        moduleVersions: { pages: "2.0.0" },
        bookingModuleVersions: { 42: "2.0.0" },
        bookingTenantIds: [42],
        "companion-recordings": true,
        extra: "ignored",
      },
    }),
  );
  const session = new BetterAuthOAuthSession({
    apiUrl: location.origin,
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/refresh"))
        return Response.json({
          access_token: "test",
          token_type: "Bearer",
          expires_in: 300,
          scope: "savia.api.read",
        });
      if (url.pathname === "/v1/identity/me")
        return Response.json(
          {
            data: {
              id: "member",
              attributes: {
                displayName: "Member",
                isActive: true,
                globalRoles,
              },
              relationships: {
                memberships: [
                  {
                    attributes: { isActive: true },
                    role: "viewer",
                    relationships: { tenant: { id: "42" } },
                  },
                ],
              },
            },
          },
          { status },
        );
      if (url.pathname === "/v1/pages") {
        expect(url.href).toBe(location.origin + "/v1/pages?q=");
        expect(init?.cache).toBe("no-store");
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          "Bearer test",
        );
        return list();
      }
      if (url.pathname === "/v1/workspace-options") {
        expect(url.origin).toBe(location.origin);
        expect(url.search).toBe("");
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          "Bearer test",
        );
        return options();
      }
      if (url.pathname === "/v1/office-settings") {
        expect(url.origin).toBe(location.origin);
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          "Bearer test",
        );
        return office();
      }
      return Response.json({});
    },
  });
  return { session, office, options, list };
}

it("only hands a completed Office result to a matching verified renewal once", async () => {
  const { session, office } = fixture();
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(office).toHaveBeenCalledOnce());
  expect(session.takeInitialOfficeAvailability()).toBeUndefined();
  await session.verifySession("lease");
  expect(session.takeInitialOfficeAvailability()).toBe(true);
  expect(session.takeInitialOfficeAvailability()).toBeUndefined();
});

it("does not send a settings read after identity rejection", async () => {
  const { session, office } = fixture(403);
  await session.prepareInitialRefresh(async () => "lease");
  await expect(session.verifySession("lease")).rejects.toMatchObject({
    status: 403,
  });
  expect(office).not.toHaveBeenCalled();
});

it("discards a response if the lease was revoked", async () => {
  const { session, office } = fixture();
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(office).toHaveBeenCalledOnce());
  await session.verifySession("different");
  expect(session.takeInitialOfficeAvailability()).toBeUndefined();
});

it.each([
  "savia:active-tenant-changed",
  "savia:identity-changed",
  "savia:office-settings-changed",
  "savia:principal-changed",
  "savia:session-cleared",
  "hashchange",
  "pagehide",
])("discards an initial result after %s", async (event) => {
  const { session, office } = fixture();
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(office).toHaveBeenCalledOnce());
  await session.verifySession("lease");
  window.dispatchEvent(new Event(event));
  expect(session.takeInitialOfficeAvailability()).toBeUndefined();
});

it("aborts unfinished work on handoff and ignores late results", async () => {
  fixture();
  const read = initialOfficeRead(location.origin)!;
  let resolve!: (value: Response) => void;
  let signal: AbortSignal | undefined | null;
  const pending = read.start((_, init) => {
    signal = init?.signal;
    return new Promise<Response>((r) => {
      resolve = r;
    });
  }, "test");
  expect(read.take()).toBeUndefined();
  expect(signal?.aborted).toBe(true);
  resolve(Response.json({ data: { enabled: true } }));
  await pending;
  expect(read.take()).toBeUndefined();
});

it("only allows exact same-origin direct Office visits", () => {
  fixture();
  expect(initialOfficeRead("https://other.example")).toBeUndefined();
  for (const path of [
    "/#/pages",
    "/public/forms/#/office-suite",
    "/?state=login#/office-suite",
    "/#/office-suite?tenantId=1",
  ]) {
    history.replaceState({}, "", path);
    expect(initialOfficeRead(location.origin)).toBeUndefined();
  }
});

it.each([false, true])(
  "preserves %s and expires old values",
  async (enabled) => {
    fixture();
    const clock = vi.spyOn(Date, "now").mockReturnValue(50000);
    const read = initialOfficeRead(location.origin)!;
    const fetcher = async () => Response.json({ data: { enabled } });
    await read.start(fetcher, "test");
    expect(read.take()).toBe(enabled);
    const stale = initialOfficeRead(location.origin)!;
    await stale.start(fetcher, "test");
    clock.mockReturnValue(55000);
    expect(stale.take()).toBeUndefined();
  },
);

it.each([
  Response.json({ data: { enabled: "true" } }),
  Response.json({ data: { enabled: true } }, { status: 403 }),
  new Response("bad"),
])("falls back on invalid or denied settings", async (response) => {
  fixture();
  const read = initialOfficeRead(location.origin)!;
  await read.start(async () => response, "test");
  expect(read.take()).toBeUndefined();
});

it("allows ordinary query parameters but never a callback, share or tenant override", () => {
  history.replaceState({}, "", "/?lang=es#/office-suite");
  expect(initialOfficeRead(location.origin)).toBeDefined();
  for (const key of ["state", "code", "error", "resume-share", "tenantId"]) {
    history.replaceState({}, "", "/?" + key + "=value#/office-suite");
    expect(initialOfficeRead(location.origin)).toBeUndefined();
  }
});

it("hands off only verified current-host options once, preserving disabled Pages", async () => {
  const { session, office, options } = fixture();
  history.replaceState({}, "", "/?lang=es#/pages");
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(options).toHaveBeenCalledOnce());
  expect(office).not.toHaveBeenCalled();
  expect(session.takeInitialPagesAvailability()).toBeUndefined();
  await session.verifySession("lease");
  expect(session.takeInitialOfficeAvailability()).toBeUndefined();
  expect(session.takeInitialPagesAvailability()).toEqual({
    pages: false,
    "my-day": false,
    moduleVersions: { pages: "2.0.0" },
    bookingModuleVersions: { 42: "2.0.0" },
    bookingTenantIds: [42],
    "companion-recordings": true,
  });
  expect(session.takeInitialPagesAvailability()).toBeUndefined();
});

it.each([
  "savia:active-tenant-changed",
  "savia:principal-changed",
  "savia:identity-changed",
  "savia:session-cleared",
  "hashchange",
])("drops early Pages availability on %s", async (event) => {
  const { session, options } = fixture();
  history.replaceState({}, "", "/#/pages");
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(options).toHaveBeenCalledOnce());
  await session.verifySession("lease");
  window.dispatchEvent(new Event(event));
  expect(session.takeInitialPagesAvailability()).toBeUndefined();
});

it("does not reuse Pages options across leases or after identity rejection", async () => {
  const { session, options } = fixture();
  history.replaceState({}, "", "/#/pages");
  await session.prepareInitialRefresh(async () => "lease");
  await vi.waitFor(() => expect(options).toHaveBeenCalledOnce());
  await session.verifySession("another");
  expect(session.takeInitialPagesAvailability()).toBeUndefined();
  const denied = fixture(403);
  history.replaceState({}, "", "/#/pages");
  await denied.session.prepareInitialRefresh(async () => "lease");
  await expect(denied.session.verifySession("lease")).rejects.toMatchObject({
    status: 403,
  });
  expect(denied.options).not.toHaveBeenCalled();
});

it("skips document links, actions and tenant overrides and rejects incomplete options", async () => {
  for (const path of [
    "/#/pages/42",
    "/#/pages?create=page",
    "/?tenantId=42#/pages",
    "/#/pages?tenantId=42",
    "/public/#/pages",
  ]) {
    history.replaceState({}, "", path);
    expect(initialPagesRead(location.origin)).toBeUndefined();
  }
  history.replaceState({}, "", "/#/pages");
  expect(initialPagesRead("https://other.example")).toBeUndefined();
  const base = {
    pages: true,
    bookingTenantIds: [],
    "companion-recordings": true,
  };
  for (const data of [
    { pages: true },
    { ...base, bookingTenantIds: ["42"] },
    { ...base, pages: "false" },
    { ...base, "my-day": "false" },
    { ...base, moduleVersions: ["2.0.0"] },
    { ...base, bookingModuleVersions: { 42: 2 } },
  ]) {
    const read = initialPagesRead(location.origin)!;
    await read.start(async () => Response.json({ data }), "test");
    expect(read.take()).toBeUndefined();
  }
});

it.each(["same", "different", "changed tenant"])(
  "only releases the startup index to a matching lease and host (%s)",
  async (scenario) => {
    const { session, list } = fixture(200, true);
    history.replaceState({}, "", "/#/pages");
    await session.prepareInitialRefresh(async () => "lease");
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(session.takeInitialPagesAvailability()).toBeUndefined();
    await session.verifySession(scenario === "different" ? "other" : "lease");
    if (scenario === "changed tenant")
      window.dispatchEvent(new Event("savia:active-tenant-changed"));
    expect(session.takeInitialPagesAvailability()?.initialIndex).toEqual(
      scenario === "same" ? [] : undefined,
    );
    expect(session.takeInitialPagesAvailability()).toBeUndefined();
  },
);

it.each([false, true])(
  "skips speculative page summaries for disabled Pages or a platform admin (enabled %s)",
  async (enabled) => {
    const { session, options, list } = fixture(
      200,
      enabled,
      enabled ? ["platform_admin"] : [],
    );
    history.replaceState({}, "", "/#/pages");
    await session.prepareInitialRefresh(async () => "lease");
    await vi.waitFor(() => expect(options).toHaveBeenCalledOnce());
    await session.verifySession("lease");
    expect(
      session.takeInitialPagesAvailability()?.initialIndex,
    ).toBeUndefined();
    expect(list).not.toHaveBeenCalled();
  },
);

it.each([
  Response.json({ data: [{ content: [] }] }),
  Response.json({ data: [] }, { status: 403 }),
])(
  "drops malformed or denied summaries and keeps the option",
  async (response) => {
    const { session, list } = fixture(200, true);
    list.mockResolvedValueOnce(response);
    history.replaceState({}, "", "/#/pages");
    await session.prepareInitialRefresh(async () => "lease");
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
    await session.verifySession("lease");
    const initial = session.takeInitialPagesAvailability();
    expect(initial?.pages).toBe(true);
    expect(initial?.initialIndex).toBeUndefined();
  },
);

it("aborts an unfinished Pages index at handoff and ignores its late response", async () => {
  history.replaceState({}, "", "/#/pages");
  const read = initialPagesRead(location.origin)!;
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  let signal: AbortSignal | null | undefined;
  const started = read.start(
    async (input, init) => {
      if (new URL(String(input)).pathname === "/v1/pages") {
        signal = init?.signal;
        return pending;
      }
      return Response.json({
        data: {
          pages: true,
          "companion-recordings": false,
          bookingTenantIds: [],
        },
      });
    },
    "test",
    Promise.resolve(true),
  );
  await vi.waitFor(() => expect(signal?.aborted).toBe(false));
  const initial = read.take();
  expect(initial?.pages).toBe(true);
  expect(initial?.initialIndex).toBeUndefined();
  expect(signal?.aborted).toBe(true);
  finish(Response.json({ data: [] }));
  await started;
  expect(read.take()).toBeUndefined();
});
