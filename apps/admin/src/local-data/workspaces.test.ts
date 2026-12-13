import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, expect, it, vi } from "vitest";
import { createWorkspaceManager } from "./workspaces";
import type { AuthSession } from "@/auth/auth-session";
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
    expect(checkOfflineLease).toHaveBeenLastCalledWith("worker");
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
