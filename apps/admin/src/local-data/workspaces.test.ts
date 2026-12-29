import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, expect, it, vi } from "vitest";
import { createWorkspaceManager } from "./workspaces";
import { createLocalSession, clearSessionCache } from "./session";
import type { AuthSession } from "@/auth/auth-session";
import { BetterAuthOAuthSession } from "@/auth/better-auth-oauth-session";
import { ApiClient } from "@/api/api-client";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(async () => {
  await Dexie.delete("savia-offline");
  Reflect.deleteProperty(navigator, "locks");
});
it("opens a verified workspace before an optional photo arrives and shares the photo with the profile menu", async () => {
  const environment = crypto.randomUUID();
  const photo = deferred<Response>();
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/auth/admin/refresh")
      return Response.json({
        access_token: "test",
        token_type: "Bearer",
        expires_in: 300,
        scope: "openid savia.api.read",
      });
    if (path === "/api/auth/get-session") return photo.promise;
    if (path === "/v1/identity/me")
      return Response.json({
        data: { id: "verified", attributes: { displayName: "User" } },
      });
    throw new Error("Unexpected request");
  });
  const remote = new BetterAuthOAuthSession({
    apiUrl: "https://savia.test",
    fetcher,
  });
  const session = createLocalSession(remote, environment, (scope) =>
    remote.verifySession(scope),
  );
  const manager = createWorkspaceManager(session, {} as ApiClient, environment);
  try {
    await session.checkSession();
    const workspace = await manager.open("/embedded");
    expect(workspace.principalId).toBe("verified");
    await session.checkOfflineLease!("verified");
    workspace.close();
    const profile = session.getIdentity();
    photo.resolve(Response.json({ user: { image: "/user.png" } }));
    await expect(profile).resolves.toMatchObject({
      id: "verified",
      avatar: "https://savia.test/user.png",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    photo.resolve(Response.json({}));
    await manager.clear();
    await clearSessionCache(environment);
  }
});

it("preserves pending work in the retired outbox when clearing a workspace", async () => {
  const legacy = new Dexie("savia-offline");
  legacy.version(1).stores({ outbox: "++id,status" });
  await legacy
    .table("outbox")
    .add({ status: "pending", payload: { name: "Unsent" } });
  legacy.close();
  const session = {
    getIdentity: vi.fn().mockResolvedValue({ id: "user" }),
  } as unknown as AuthSession;
  await createWorkspaceManager(session, {} as ApiClient, "test").clear();
  expect(await Dexie.exists("savia-offline")).toBe(true);
  const reopened = new Dexie("savia-offline");
  await reopened.open();
  expect(await reopened.table("outbox").count()).toBe(1);
  reopened.close();
});

it("rejects an open plugin's offline reads when its workspace lease expires", async () => {
  const permissions = { canReadDocuments: true, memberships: [] };
  const checkOfflineLease = vi.fn().mockResolvedValue(undefined);
  const session = {
    getIdentity: vi.fn().mockResolvedValue({ id: "worker" }),
    getPermissions: vi.fn().mockResolvedValue(permissions),
    checkOfflineLease,
  } as unknown as AuthSession;
  const client = {
    requestResponse: vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch")),
  } as unknown as ApiClient;
  const manager = createWorkspaceManager(session, client, "plugin-lease");
  const workspace = await manager.open("/embedded");
  try {
    const collection = "offline_records";
    await workspace.store.refreshManifest([
      {
        name: collection,
        object: { name: collection, config: { fields: {} } } as never,
        capability: "read-write",
        schemaVersion: 1,
      },
    ]);
    await workspace.store.applyPull(collection, {
      documents: [
        {
          id: "case",
          name: "Synced record",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          _version: 1,
        },
      ],
      cursor: "1",
      hasMore: false,
    });
    const path = `/api/records/${collection}/case`;
    await expect(workspace.canOpenOfflineScreen(collection)).resolves.toBe(
      true,
    );
    expect(await (await workspace.offlineScreenTransport(path)).json()).toEqual(
      {
        data: expect.objectContaining({ name: "Synced record" }),
      },
    );
    checkOfflineLease.mockRejectedValue(new Error("Expired"));
    await expect(workspace.canOpenOfflineScreen(collection)).resolves.toBe(
      false,
    );
    const expired = await workspace.offlineScreenTransport(path);
    expect(expired.status).toBe(403);
    expect(await expired.json()).toEqual({
      error: "Offline access has expired.",
    });
    expect(checkOfflineLease).toHaveBeenLastCalledWith("worker", permissions);
  } finally {
    workspace.close();
    await manager.clear();
  }
});

it("unlocks revoked workspaces only after an authenticated tenant manifest succeeds", async () => {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: async (
        _name: string,
        _options: unknown,
        callback: () => Promise<void>,
      ) => callback(),
    },
  });
  const { openLocalStore } = await import("./store");
  const permissions = {
    canReadDocuments: true,
    canExecuteCommands: true,
    canManageIdentity: false,
    memberships: [],
  };
  const session = {
    getIdentity: vi.fn().mockResolvedValue({ id: "user" }),
    getPermissions: vi.fn().mockResolvedValue(permissions),
  } as unknown as AuthSession;
  const environment = "authorization-test";
  const prefix = "/embedded";
  const scope = JSON.stringify([
    JSON.stringify([environment, "user"]),
    prefix,
    permissions,
  ]);
  const seed = await openLocalStore(scope);
  await seed.blockAuthorization("Revoked");
  seed.close();
  let authorized = false;
  let principalId = "other-user";
  const client = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: async () =>
      authorized
        ? Response.json({ collections: [], principalId })
        : Response.json({ error: "Denied" }, { status: 401 }),
  });
  const manager = createWorkspaceManager(session, client, environment);
  const workspace = await manager.open(prefix);
  expect(workspace.authorizationErrorOnOpen).toBe("Revoked");
  await expect(workspace.syncNow()).rejects.toThrow();
  expect(await workspace.store.authorizationError()).toBe("Revoked");
  authorized = true;
  await expect(workspace.syncNow()).rejects.toThrow("La sesión cambió.");
  expect(await workspace.store.authorizationError()).toBe("Revoked");
  principalId = "user";
  await workspace.syncNow();
  expect(await workspace.store.authorizationError()).toBeUndefined();
  workspace.close();
  await manager.clear();
});

it.each([
  {
    state: "current policy",
    status: 200,
    policyRevision: 1,
    manifest: "present",
    expected: "ready",
  },
  {
    state: "changed policy",
    status: 200,
    policyRevision: 2,
    manifest: "present",
    expected: "invalidated",
  },
  {
    state: "removed collection",
    status: 200,
    policyRevision: 1,
    manifest: "removed",
    expected: "invalidated",
  },
  {
    state: "remote collection",
    status: 200,
    policyRevision: 1,
    manifest: "remote",
    expected: "invalidated",
  },
  {
    state: "unavailable server",
    status: 503,
    policyRevision: 1,
    manifest: "present",
    expected: "unavailable",
  },
  {
    state: "denied access",
    status: 403,
    policyRevision: 1,
    manifest: "present",
    expected: "error",
  },
] as const)(
  "checks the manifest before opening an existing replica ($state)",
  async ({ status, policyRevision, manifest: manifestState, expected }) => {
    const locks = {
      request: async (
        _name: string,
        _options: unknown,
        callback: () => Promise<void>,
      ) => callback(),
    };
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: locks,
    });
    const { openLocalStore } = await import("./store");
    const environment = crypto.randomUUID();
    const permissions = {
      canReadDocuments: true,
      canExecuteCommands: true,
      canManageIdentity: false,
      memberships: [],
    };
    const session = {
      getIdentity: async () => ({ id: "user" }),
      getPermissions: async () => permissions,
    } as unknown as AuthSession;
    const scope = JSON.stringify([
      JSON.stringify([environment, "user"]),
      "/embedded",
      permissions,
    ]);
    const object = { name: "people", version: 1, config: { fields: {} } };
    const collection = {
      name: "people",
      object: object as never,
      capability: "read-write" as const,
      schemaVersion: 1,
      latestSequence: 2,
    };
    const cursor = btoa(JSON.stringify({ sequence: 1 }));
    const seed = await openLocalStore(scope);
    await seed.acceptPolicy(JSON.stringify(["user", "tenant:1", 1]));
    await seed.refreshManifest([collection]);
    await seed.applyPull("people", {
      documents: [{ id: "a", name: "Cached record" } as never],
      cursor,
      hasMore: false,
    });
    seed.close();

    const manifestRequested = deferred<void>();
    const manifest = deferred<Response>();
    const pullRequested = deferred<string | null>();
    const pull = deferred<Response>();
    const client = new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/manifest")) {
          manifestRequested.resolve();
          return manifest.promise;
        }
        pullRequested.resolve(url.searchParams.get("cursor"));
        return pull.promise;
      },
    });
    const manager = createWorkspaceManager(session, client, environment);
    const workspace = await manager.open("/embedded");
    try {
      const ready = workspace.prepareCachedRecords("people");
      const outcome = ready.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await manifestRequested.promise;
      const stillWaiting = Symbol();
      expect(await Promise.race([outcome, stillWaiting])).toBe(stillWaiting);
      manifest.resolve(
        status === 200
          ? Response.json({
              collections:
                manifestState === "removed"
                  ? []
                  : manifestState === "remote"
                    ? [{ ...collection, capability: "remote" }]
                    : [collection],
              principalId: "user",
              policyScope: "tenant:1",
              policyRevision,
            })
          : new Response(null, { status }),
      );
      if (expected === "error") {
        expect(await outcome).toEqual({ error: expect.any(Error) });
        expect(await workspace.store.get("people", "a")).toBeUndefined();
        return;
      }
      if (expected === "unavailable") {
        expect(await outcome).toEqual({ value: "unavailable" });
        expect((await workspace.store.get("people", "a"))?.name).toBe(
          "Cached record",
        );
        return;
      }
      if (expected === "invalidated") {
        expect(await outcome).toEqual({ value: "invalidated" });
        expect(await workspace.store.get("people", "a")).toBeUndefined();
        if (manifestState === "present") {
          expect(await pullRequested.promise).toBeNull();
          pull.resolve(
            Response.json({ documents: [], cursor, hasMore: false }),
          );
        }
        return;
      }
      expect(await outcome).toEqual({ value: "ready" });
      expect((await workspace.store.get("people", "a"))?.name).toBe(
        "Cached record",
      );
      expect(await pullRequested.promise).toBe(cursor);
      pull.resolve(Response.json({ documents: [], cursor, hasMore: false }));
    } finally {
      workspace.close();
      await manager.clear();
    }
  },
);

it("does not claim an authoritative cached result when no replica is hydrated", async () => {
  const environment = crypto.randomUUID();
  const permissions = {
    canReadDocuments: true,
    canExecuteCommands: true,
    canManageIdentity: false,
    memberships: [],
  };
  const session = {
    getIdentity: async () => ({ id: "user" }),
    getPermissions: async () => permissions,
  } as unknown as AuthSession;
  const client = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => "test" },
    fetcher: vi.fn(),
  });
  const manager = createWorkspaceManager(session, client, environment);
  const workspace = await manager.open("/embedded");
  try {
    await expect(workspace.prepareCachedRecords("people")).resolves.toBe(
      "unavailable",
    );
  } finally {
    workspace.close();
    await manager.clear();
  }
});

it("starts both scope reads together and rejects a principal change during opening", async () => {
  const { rotateSessionScope } = await import("@/auth/session-scope");
  const identity = deferred<{ id: string }>();
  const session = {
    getIdentity: vi.fn(() => identity.promise),
    getPermissions: vi.fn().mockResolvedValue({ memberships: [] }),
  } as unknown as AuthSession;
  const manager = createWorkspaceManager(session, {} as ApiClient, "switch");
  const opening = manager.open("/embedded");
  expect(session.getPermissions).toHaveBeenCalledOnce();
  rotateSessionScope("principal-change");
  identity.resolve({ id: "previous" });
  await expect(opening).rejects.toThrow("La sesión cambió.");
});

it("retires mounted plugin transports and pending reads when the principal changes", async () => {
  const { rotateSessionScope } = await import("@/auth/session-scope");
  const session = {
    getIdentity: async () => ({ id: "first" }),
    getPermissions: async () => ({ canReadDocuments: true, memberships: [] }),
    checkOfflineLease: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuthSession;
  const started = deferred<void>();
  const reply = deferred<{ body: Response }>();
  const requestResponseWithBody = vi.fn(() => {
    started.resolve();
    return reply.promise;
  });
  const manager = createWorkspaceManager(
    session,
    { requestResponseWithBody } as unknown as ApiClient,
    crypto.randomUUID(),
  );
  const workspace = await manager.open("/embedded");
  const close = vi.spyOn(workspace.store, "close");
  try {
    const path = "/api/collection-relations";
    const pending = workspace.transport(path);
    await started.promise;
    rotateSessionScope("principal-change");
    reply.resolve({ body: Response.json({ owner: "first" }) });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(workspace.transport(path)).rejects.toMatchObject({
      name: "AbortError",
    });
    await expect(workspace.prepareCachedRecords("cases")).resolves.toBe(
      "unavailable",
    );
    await expect(workspace.canOpenOfflineScreen("cases")).resolves.toBe(false);
    expect((await workspace.offlineScreenTransport(path)).status).toBe(403);
    await expect(workspace.resolveBundle("pending", "local")).rejects.toThrow(
      "La sesión cambió.",
    );
    workspace.requestSync();
    await workspace.syncNow("cases", true);
    expect(requestResponseWithBody).toHaveBeenCalledOnce();
    expect(session.checkOfflineLease).not.toHaveBeenCalled();
    workspace.close();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    workspace.close();
    await manager.clear();
  }
});

it("shares a fresh sidebar catalog only with the same authorized Studio scope", async () => {
  const { writeWorkspaceMetadata, removeWorkspacePluginMetadata } =
    await import("./session");
  let id = "first";
  let role = "admin";
  const environment = "shared-catalog";
  const prefix = "/v1/studio/42";
  const principal = (user: string) => JSON.stringify([environment, user]);
  const session = {
    getIdentity: async () => ({ id }),
    getPermissions: async () => ({ memberships: [{ tenantId: 42, role }] }),
  } as unknown as AuthSession;
  const fetcher = vi.fn(async (_input: RequestInfo | URL) =>
    Response.json({ data: [{ name: "latest" }] }),
  );
  const manager = createWorkspaceManager(
    session,
    new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher,
    }),
    environment,
  );
  const catalog = { data: [{ name: "contacts" }] };
  const load = vi.fn(async () => catalog);
  await writeWorkspaceMetadata(`${principal(id)}:navigation:${prefix}`, {
    data: [{ name: "unscoped" }],
  });
  try {
    await expect(manager.cachedMetadata(prefix, load)).resolves.toEqual(
      catalog,
    );
    const workspace = await manager.open(prefix);
    const objects = () =>
      fetcher.mock.calls.filter((args) =>
        String(args[0]).endsWith("/api/objects"),
      );
    expect(await (await workspace.transport("/api/objects")).json()).toEqual(
      catalog,
    );
    expect(objects()).toHaveLength(0);
    const latest = { data: [{ name: "latest" }] };
    expect(
      await (
        await workspace.transport("/api/objects", { cache: "no-store" })
      ).json(),
    ).toEqual(latest);
    expect(objects()).toHaveLength(1);
    await expect(manager.cachedMetadata(prefix, load)).resolves.toEqual(latest);
    expect(load).toHaveBeenCalledOnce();
    workspace.close();
    role = "viewer";
    const limited = vi.fn(async () => ({ data: [] }));
    await expect(manager.cachedMetadata(prefix, limited)).resolves.toEqual({
      data: [],
    });
    role = "admin";
    await manager.cachedMetadata("/v1/studio/43", limited);
    id = "second";
    await manager.cachedMetadata(prefix, limited);
    expect(limited).toHaveBeenCalledTimes(3);
  } finally {
    await manager.clear();
    for (const user of ["first", "second"])
      await removeWorkspacePluginMetadata(principal(user));
  }
});

it("discards a late sidebar response after a newer authoritative read", async () => {
  const environment = "superseded-catalog";
  const session = {
    getIdentity: async () => ({ id: "user" }),
    getPermissions: async () => ({ memberships: [] }),
  } as unknown as AuthSession;
  const prefix = "/v1/studio/42";
  const latest = { data: [{ name: "current" }] };
  const manager = createWorkspaceManager(
    session,
    new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async () => Response.json(latest),
    }),
    environment,
  );
  const old = deferred<typeof latest>();
  const load = vi.fn(() => old.promise);
  try {
    const workspace = await manager.open(prefix);
    const previous = manager.cachedMetadata(prefix, load);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    await workspace.transport("/api/objects", { cache: "no-store" });
    old.resolve({ data: [{ name: "obsolete" }] });
    await expect(previous).rejects.toMatchObject({ name: "AbortError" });
    await expect(manager.cachedMetadata(prefix, load)).resolves.toEqual(latest);
  } finally {
    await manager.forgetMetadata();
    await manager.clear();
  }
});

it("refreshes only the changed replica and discards both catalog snapshots after a delegated schema write", async () => {
  const session = {
    getIdentity: async () => ({ id: "member" }),
    getPermissions: async () => ({
      memberships: [{ tenantId: 42 }, { tenantId: 43 }],
    }),
  } as unknown as AuthSession;
  let current = { data: [{ name: "tasks" }] };
  const manager = createWorkspaceManager(
    session,
    new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: async () => Response.json(current),
    }),
    "delegated-catalog",
  );
  const prefix = "/v1/studio/42";
  const other = "/v1/studio/43";
  try {
    const workspace = await manager.open(prefix);
    const second = await manager.open(other);
    const sync = vi.spyOn(workspace, "requestSync");
    const otherSync = vi.spyOn(second, "requestSync");
    const initial = current;
    const read = async () => (await workspace.transport("/api/objects")).json();
    expect(await read()).toEqual(initial);
    await manager.cachedMetadata(other, async () => initial);
    current = { data: [...initial.data, { name: "projects" }] };
    await manager.reconcileRemoteChange(prefix, false);
    expect(sync).toHaveBeenCalledOnce();
    expect(await read()).toEqual(initial);
    await manager.reconcileRemoteChange(prefix, true);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(otherSync).not.toHaveBeenCalled();
    expect(await read()).toEqual(current);
    const load = vi.fn(async () => ({ data: [] }));
    expect(await manager.cachedMetadata(prefix, load)).toEqual(current);
    expect(await manager.cachedMetadata(other, load)).toEqual(initial);
    expect(load).not.toHaveBeenCalled();
  } finally {
    await manager.forgetMetadata();
    await manager.clear();
  }
});

it.each(["session change", "catalog mutation", "delegated schema change"])(
  "does not restore outdated sidebar metadata after a %s",
  async (event) => {
    const { rotateSessionScope } = await import("@/auth/session-scope");
    const session = {
      getIdentity: async () => ({ id: "owner" }),
      getPermissions: async () => ({ memberships: [] }),
    } as unknown as AuthSession;
    const manager = createWorkspaceManager(
      session,
      new ApiClient({
        baseUrl: "https://savia.test",
        tokenSource: { getAccessToken: async () => "test" },
        fetcher: async () => Response.json({ ok: true }),
      }),
      "sidebar-" + event,
    );
    const prefix = "/v1/studio/42";
    const old = deferred<{ data: string[] }>();
    const load = vi.fn(() => old.promise);
    try {
      const workspace = await manager.open(prefix);
      const previous = manager.cachedMetadata(prefix, load);
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
      if (event === "session change") rotateSessionScope("principal-change");
      else if (event === "delegated schema change")
        await manager.reconcileRemoteChange(prefix, true);
      else
        await workspace.transport("/api/objects/obsolete", {
          method: "DELETE",
        });
      old.resolve({ data: ["obsolete"] });
      await expect(previous).rejects.toMatchObject({ name: "AbortError" });
      const fresh = vi.fn(async () => ({ data: ["current"] }));
      await expect(manager.cachedMetadata(prefix, fresh)).resolves.toEqual({
        data: ["current"],
      });
      expect(fresh).toHaveBeenCalledOnce();
    } finally {
      await manager.forgetMetadata();
      await manager.clear();
    }
  },
);

it.each([
  "success",
  "sidebar leaves",
  "table leaves",
  "denied",
  "superseded",
  "session changes",
] as const)(
  "shares a cold sidebar read with the table and fences its result when %s",
  async (scenario) => {
    const { rotateSessionScope } = await import("@/auth/session-scope");
    const prefix = "/v1/studio/42";
    const session = {
      getIdentity: async () => ({ id: "owner" }),
      getPermissions: async () => ({
        memberships: [{ tenantId: 42, role: "member" }],
      }),
    } as unknown as AuthSession;
    const network = vi.fn(async () => Response.json({ data: ["fresh"] }));
    const manager = createWorkspaceManager(
      session,
      new ApiClient({
        baseUrl: "https://savia.test",
        tokenSource: { getAccessToken: async () => "test" },
        fetcher: network,
      }),
      "concurrent-" + scenario,
    );
    const sidebar = new AbortController();
    const table = new AbortController();
    const result = deferred<{ data: string[] }>();
    const load = vi.fn((_signal: AbortSignal) => result.promise);
    try {
      const workspace = await manager.open(prefix);
      const first = manager.cachedMetadata(prefix, load, sidebar.signal);
      await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
      const listening = vi.spyOn(table.signal, "addEventListener");
      const second = workspace
        .transport("/api/objects", {
          method: "GET",
          headers: { "Content-Type": "application/json" },
          signal: table.signal,
        })
        .then((response) => response.json());
      const settled = Promise.allSettled([first, second]);
      await vi.waitFor(() =>
        expect(listening).toHaveBeenCalledWith("abort", expect.any(Function), {
          once: true,
        }),
      );
      expect(network).not.toHaveBeenCalled();
      if (scenario === "sidebar leaves") sidebar.abort();
      if (scenario === "table leaves") table.abort();
      if (scenario === "session changes")
        rotateSessionScope("principal-change");
      if (scenario === "denied")
        sidebar.abort(Object.assign(new Error("Denied"), { status: 403 }));
      if (scenario === "superseded") {
        const fresh = await workspace.transport("/api/objects", {
          cache: "no-store",
        });
        expect(await fresh.json()).toEqual({ data: ["fresh"] });
        expect(network).toHaveBeenCalledOnce();
      }
      expect(load.mock.calls[0][0].aborted).toBe(scenario === "denied");
      const catalog = { data: ["contacts"] };
      result.resolve(catalog);
      const responses = await settled;
      for (const [index, response] of responses.entries()) {
        if (scenario === "denied")
          expect(response).toMatchObject({
            status: "rejected",
            reason: { status: 403 },
          });
        else if (
          scenario === "session changes" ||
          scenario === "superseded" ||
          (scenario === "sidebar leaves" && index === 0) ||
          (scenario === "table leaves" && index === 1)
        )
          expect(response).toMatchObject({
            status: "rejected",
            reason: { name: "AbortError" },
          });
        else expect(response).toEqual({ status: "fulfilled", value: catalog });
      }
      const next = vi.fn(async () => ({ data: ["reloaded"] }));
      const saved = await manager.cachedMetadata(prefix, next);
      expect(saved).toEqual(
        scenario === "denied" || scenario === "session changes"
          ? { data: ["reloaded"] }
          : scenario === "superseded"
            ? { data: ["fresh"] }
            : catalog,
      );
    } finally {
      result.resolve({ data: [] });
      await manager.forgetMetadata();
      await manager.clear();
    }
  },
);

it("does not share an in-flight catalog across tenants, permissions or principals", async () => {
  let id = "first";
  let role = "admin";
  const session = {
    getIdentity: async () => ({ id }),
    getPermissions: async () => ({ role }),
  } as unknown as AuthSession;
  const prefix = "/v1/studio/42";
  const network = vi.fn(async () => Response.json({ data: ["independent"] }));
  const manager = createWorkspaceManager(
    session,
    new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher: network,
    }),
    "pending-scope",
  );
  const pending = deferred<{ data: string[] }>();
  const load = vi.fn(() => pending.promise);
  const controller = new AbortController();
  const first = manager.cachedMetadata(prefix, load, controller.signal);
  try {
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    for (const [user, permission, tenant] of [
      ["first", "admin", "43"],
      ["first", "viewer", "42"],
      ["second", "admin", "42"],
    ]) {
      id = user;
      role = permission;
      const workspace = await manager.open("/v1/studio/" + tenant);
      expect(await (await workspace.transport("/api/objects")).json()).toEqual({
        data: ["independent"],
      });
      workspace.close();
    }
    expect(network).toHaveBeenCalledTimes(3);
  } finally {
    controller.abort();
    pending.resolve({ data: [] });
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await manager.forgetMetadata();
    id = "first";
    await manager.forgetMetadata();
    await manager.clear();
  }
});
