import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import type { AuthSession } from "@/auth/auth-session";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import {
  fetchTenantWorkspaces,
  invalidateTenantWorkspaces,
  trackWorkspaceAccess,
} from "@/api/tenant-workspaces-client";
import {
  clearSessionCache,
  createLocalSession,
  offlineStudioLease,
} from "./session";
import { createWorkspaceManager } from "./workspaces";
import { openLocalStore } from "./store";

const tenant = {
  id: "tenant:42",
  label: "Local",
  kind: "tenant",
  tenantId: 42,
  apiBasePath: "/v1/studio/42",
};
const permissions = {
  canReadDocuments: true,
  canExecuteCommands: true,
  canManageIdentity: false,
  memberships: [
    { tenantId: 42, role: "tenant_admin" },
    { tenantId: 43, role: "operator" },
    { tenantId: 44, role: "tenant_admin" },
  ],
};
const environment = "offline-studio-test";

async function provision() {
  const remote = {
    checkSession: vi.fn(async () => {}),
    getIdentity: vi.fn().mockResolvedValue({ id: "user" }),
    getPermissions: vi.fn().mockResolvedValue(permissions),
  } as unknown as AuthSession;
  const session = createLocalSession(remote, environment);
  await session.checkSession();
  const get = vi.fn().mockResolvedValue({
    data: [
      tenant,
      {
        ...tenant,
        id: "tenant:43",
        tenantId: 43,
        apiBasePath: "/v1/studio/43",
      },
      { ...tenant, id: "tenant:44", tenantId: 44 },
    ],
  });
  const client = { get } as unknown as ApiClient;
  trackWorkspaceAccess(client, session.beginWorkspaceCheck);
  await fetchTenantWorkspaces(client);
  expect(await offlineStudioLease(environment, 42)).toBeDefined();
  return { get, client, session, remote };
}

afterEach(async () => {
  vi.restoreAllMocks();
  invalidateTenantWorkspaces();
  await clearSessionCache(environment);
});

it("requires a verified catalog, an exact tenant admin role and the original lease deadline", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  const { session } = await provision();
  expect(await offlineStudioLease(environment, 43)).toBeUndefined();
  expect(await offlineStudioLease(environment, 44)).toBeUndefined();
  expect(await offlineStudioLease("other-api", 42)).toBeUndefined();
  clock.mockReturnValue(now + 60_000);
  await session.checkSession();
  expect((await offlineStudioLease(environment, 42))?.expiresAt).toBe(
    now + 12 * 3600_000,
  );
  clock.mockReturnValue(now + 12 * 3600_000);
  expect(await offlineStudioLease(environment, 42)).toBeUndefined();
  await expect(session.checkOfflineLease!("user")).resolves.toBeUndefined();
});

it.each(["denial", "removal"])(
  "forgets workspace access after %s and ignores an older successful response",
  async (reason) => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const { get, client, session } = await provision();
    clock.mockReturnValue(now + 1);
    const late = session.beginWorkspaceCheck()!;
    clock.mockReturnValue(now + 2);
    invalidateTenantWorkspaces();
    if (reason === "denial") {
      get.mockRejectedValueOnce(
        new ApiClientError(403, "FORBIDDEN", "Failed to fetch"),
      );
      await expect(fetchTenantWorkspaces(client)).rejects.toMatchObject({
        status: 403,
      });
    } else {
      get.mockResolvedValueOnce({ data: [] });
      await fetchTenantWorkspaces(client);
    }
    expect(await offlineStudioLease(environment, 42)).toBeUndefined();
    await late([42]);
    expect(await offlineStudioLease(environment, 42)).toBeUndefined();
  },
);

it("cannot restore offline access after a cross-tab logout or an owner change", async () => {
  const { session, remote } = await provision();
  const late = session.beginWorkspaceCheck()!;
  await clearSessionCache(environment);
  await createLocalSession(remote, environment).checkSession();
  await late([42]);
  expect(await offlineStudioLease(environment, 42)).toBeUndefined();
  vi.mocked(remote.getIdentity).mockResolvedValue({ id: "other" });
  await createLocalSession(remote, environment).checkSession();
  await late([42]);
  expect(await offlineStudioLease(environment, 42)).toBeUndefined();
});

it.each(["open", "reopened"] as const)(
  "blocks offline reads and edits in an %s workspace after another tab reduces the same user's permissions",
  async (mode) => {
    const { session, client, remote } = await provision();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const manager = createWorkspaceManager(session, client, environment);
    const access = (await manager.offlineRecordsAccess(42, "projects"))!;
    const seed = await openLocalStore(access.scope);
    try {
      await seed.refreshManifest([
        {
          name: "projects",
          object: {
            name: "projects",
            config: { fields: { name: { type: "Textbox" } } },
          } as never,
          capability: "read-write",
          schemaVersion: 1,
        },
      ]);
      await seed.applyPull("projects", {
        documents: [
          {
            id: "a",
            name: "Saved",
            created_at: "",
            updated_at: "",
            _version: 1,
          },
        ],
        cursor: "1",
        hasMore: false,
      });
      const workspace = await manager.open(
        tenant.apiBasePath,
        mode === "reopened" ? access : undefined,
      );
      const path = "/api/records/projects/a";
      expect(await workspace.canOpenOfflineScreen("projects")).toBe(true);
      expect((await workspace.transport(path)).status).toBe(200);
      vi.mocked(remote.getPermissions).mockResolvedValue({
        ...permissions,
        memberships: [],
      });
      await createLocalSession(remote, environment).checkSession();
      expect(await workspace.canOpenOfflineScreen("projects")).toBe(false);
      expect((await workspace.offlineScreenTransport(path)).status).toBe(403);
      expect((await workspace.transport(path)).status).toBe(403);
      expect(
        (
          await workspace.transport(path, {
            method: "PATCH",
            body: JSON.stringify({ name: "Changed", _version: 1 }),
          })
        ).status,
      ).toBe(403);
      expect((await seed.get("projects", "a"))?.name).toBe("Saved");
      expect(await seed.db.outbox.count()).toBe(0);
    } finally {
      await manager.clear();
      await seed.destroy();
    }
  },
);

it("only reopens the exact hydrated, unblocked replica after an offline restart", async () => {
  const { remote, client } = await provision();
  const unavailable = new TypeError("Failed to fetch");
  vi.mocked(remote.checkSession).mockRejectedValue(unavailable);
  vi.mocked(remote.getIdentity).mockRejectedValue(unavailable);
  vi.mocked(remote.getPermissions).mockRejectedValue(unavailable);
  const disconnected = createLocalSession(remote, environment);
  await disconnected.checkSession();
  const manager = createWorkspaceManager(disconnected, client, environment);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  expect(await manager.offlineRecordsAccess(42, "projects")).toBeUndefined();
  online.mockReturnValue(false);
  const access = await manager.offlineRecordsAccess(42, "projects");
  expect(access).toBeDefined();
  const seed = await openLocalStore(access!.scope);
  try {
    await seed.refreshManifest([
      {
        name: "projects",
        object: { config: { fields: {} } } as never,
        capability: "read-write",
        schemaVersion: 1,
      },
    ]);
    await expect(manager.open(tenant.apiBasePath, access)).rejects.toThrow(
      "Conecta",
    );
    await seed.applyPull("projects", {
      documents: [],
      cursor: "1",
      hasMore: false,
    });
    const workspace = await manager.open(tenant.apiBasePath, access);
    expect(workspace.scope).toBe(access!.scope);
    workspace.close();
    await expect(manager.open("/v1/studio/44", access)).rejects.toThrow(
      "La sesión cambió",
    );
    await seed.blockAuthorization("Revoked");
    await expect(manager.open(tenant.apiBasePath, access)).rejects.toThrow(
      "Conecta",
    );
    await clearSessionCache(environment);
    expect(await manager.offlineRecordsAccess(42, "projects")).toBeUndefined();
    await expect(
      manager.open(tenant.apiBasePath, access),
    ).rejects.toBeDefined();
  } finally {
    await seed.destroy();
    await manager.clear();
  }
});
