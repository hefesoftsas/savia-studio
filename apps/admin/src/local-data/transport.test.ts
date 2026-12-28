import "fake-indexeddb/auto";
import { describe, it, expect, vi } from "vitest";
import { createLocalTransport } from "./transport";
import { openLocalStore } from "./store";
const document = { id: "one", _version: 1, deleted_at: null, name: "Ana" };
function store() {
  return {
    scope: "test",
    db: {
      transaction: async (
        _mode: string,
        _tables: unknown[],
        run: () => Promise<unknown>,
      ) => run(),
      collections: {
        get: async () => ({
          name: "contacts",
          capability: "read-write",
          object: {
            name: "contacts",
            config: { fields: { name: { type: "text" } } },
          },
        }),
        toArray: async () => [],
      },
      syncState: { get: async () => ({ hydrated: true }) },
      outbox: { count: async () => 0 },
    },
    authorizationError: async () => undefined,
    get: async () => document,
    mutateWithReceipt: vi.fn().mockResolvedValue({
      data: { ...document, name: "Updated" },
      mutationId: "m1",
    }),
  };
}
describe("local CRM transport", () => {
  it("reads saved relation definitions from the backend even with a stale metadata cache", async () => {
    const { writeWorkspaceMetadata } = await import("./session");
    const local = { ...store(), scope: "relations-current" };
    await writeWorkspaceMetadata(
      `${local.scope}:metadata:/api/collection-relations`,
      { data: [] },
    );
    const network = vi
      .fn()
      .mockResolvedValue(Response.json({ data: [{ id: "saved" }] }));
    const transport = createLocalTransport(
      local as never,
      network,
      async () => {},
    );
    expect(await (await transport("/api/collection-relations")).json()).toEqual(
      {
        data: [{ id: "saved" }],
      },
    );
  });
  it("reads hydrated record details without HTTP", async () => {
    const network = vi.fn();
    const transport = createLocalTransport(
      store() as never,
      network,
      async () => {},
    );
    const response = await transport("/api/records/contacts/one");
    expect(await response.json()).toEqual({ data: document });
    expect(network).not.toHaveBeenCalled();
  });
  it("acknowledges local edits without waiting for server", async () => {
    const network = vi.fn();
    const transport = createLocalTransport(
      store() as never,
      network,
      async () => {},
    );
    const response = await transport("/api/records/contacts/one", {
      method: "PATCH",
      body: JSON.stringify({ name: "Updated", _version: 1 }),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).data.name).toBe("Updated");
    expect(network).not.toHaveBeenCalled();
  });
  it("rejects traversal before reading local records or forwarding", async () => {
    const network = vi.fn();
    const transport = createLocalTransport(
      store() as never,
      network,
      async () => {},
    );
    expect((await transport("/api/records/%252e%252e/one")).status).toBe(400);
    expect(network).not.toHaveBeenCalled();
  });
  it("forwards an export with escaped punctuation in the search query", async () => {
    const network = vi.fn(async () => new Response("name\r\n"));
    const transport = createLocalTransport(
      store() as never,
      network,
      async () => {},
    );
    const path = `/api/export/contacts?${new URLSearchParams({ q: "70%..." })}`;

    expect((await transport(path)).status).toBe(200);
    expect(network).toHaveBeenCalledWith(path, {});
  });
});

it("refreshes the replica after a bulk write returns mixed outcomes", async () => {
  const local = store();
  const outcomes = [
    { id: "one", ok: true },
    { id: "two", ok: false, error: "The record changed" },
  ];
  const network = vi.fn().mockResolvedValue(Response.json({ data: outcomes }));
  const sync = vi.fn(async () => {
    throw new Error("Replica refresh interrupted");
  });
  const requestSync = vi.fn();
  const transport = createLocalTransport(
    local as never,
    network,
    sync,
    requestSync,
  );
  const result = await transport("/api/records/contacts/bulk", {
    method: "POST",
    body: "{}",
  });
  expect(result.ok).toBe(true);
  expect(await result.json()).toEqual({ data: outcomes });
  expect(network).toHaveBeenCalledOnce();
  expect(local.mutateWithReceipt).not.toHaveBeenCalled();
  expect(sync).toHaveBeenCalledExactlyOnceWith("contacts", true);
  expect(requestSync).toHaveBeenCalledOnce();
});
it("returns 404 for locally deleted detail records", async () => {
  const local = store();
  local.get = async () => ({ ...document, deleted_at: "deleted" }) as never;
  const network = vi.fn();
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/records/contacts/one");
  expect(result.status).toBe(404);
  expect(network).not.toHaveBeenCalled();
});
it("uses the server for an explicit no-store record recovery read", async () => {
  const local = store();
  const network = vi.fn(async () =>
    Response.json({ data: { ...document, name: "Restored on server" } }),
  );
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/records/contacts/one", { cache: "no-store" });
  expect(await result.json()).toEqual({
    data: { ...document, name: "Restored on server" },
  });
  expect(network).toHaveBeenCalledExactlyOnceWith("/api/records/contacts/one", {
    cache: "no-store",
  });
});
it("does not fall back to a replica for a failed no-store recovery read", async () => {
  const networkFailure = new TypeError("Failed to fetch");
  const network = vi.fn().mockRejectedValue(networkFailure);
  const transport = createLocalTransport(
    store() as never,
    network,
    async () => {},
  );
  await expect(
    transport("/api/records/contacts/one", { cache: "no-store" }),
  ).rejects.toBe(networkFailure);
  expect(network).toHaveBeenCalledOnce();
});
it("loads complete object metadata online instead of replacing menu layout with manifest-only data", async () => {
  const local = store();
  local.db.collections.toArray = async () =>
    [{ object: { name: "contacts" } }] as never;
  const network = vi.fn().mockResolvedValue(
    Response.json({
      data: [{ name: "contacts" }],
      menuLayout: { groups: ["main"] },
    }),
  );
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/objects");
  expect((await result.json()).menuLayout).toEqual({ groups: ["main"] });
  expect(network).toHaveBeenCalledOnce();
});
it("does not turn record-detail endpoints into write routes", async () => {
  const local = store();
  const network = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 405 }));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/record-detail/contacts/one", {
    method: "PATCH",
    body: JSON.stringify({ name: "Wrong route" }),
  });
  expect(result.status).toBe(405);
  expect(local.mutateWithReceipt).not.toHaveBeenCalled();
});

it("reuses complete metadata on fetch failure even when the browser reports online", async () => {
  const { writeWorkspaceMetadata } = await import("./session");
  const local = store();
  local.scope = "metadata-network-failure";
  await writeWorkspaceMetadata(`${local.scope}:metadata:/api/objects`, {
    data: [{ name: "contacts" }],
    menuLayout: { groups: ["main"] },
  });
  const network = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/objects");
  expect((await result.json()).menuLayout).toEqual({ groups: ["main"] });
});
it("allows already provisioned bootstrap after network failure", async () => {
  const local = store();
  Object.assign(local.db.collections, { count: async () => 1 });
  const network = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/bootstrap", { method: "POST" });
  expect(await result.json()).toEqual({ ok: true });
});

it("allows provisioned bootstrap when embedded transport converts a network failure to 503", async () => {
  const local = store();
  Object.assign(local.db.collections, { count: async () => 1 });
  const network = vi
    .fn()
    .mockResolvedValue(Response.json({ error: "Offline" }, { status: 503 }));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/bootstrap", { method: "POST" });
  expect(await result.json()).toEqual({ ok: true });
});

it("boots an already provisioned agency offline through business setup", async () => {
  const local = store();
  Object.assign(local.db.collections, { count: async () => 1 });
  const network = vi
    .fn()
    .mockResolvedValue(Response.json({ error: "Offline" }, { status: 503 }));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/business/setup", { method: "POST" });
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true });
});
it("does not fabricate business setup for an unprovisioned workspace", async () => {
  const local = store();
  Object.assign(local.db.collections, { count: async () => 0 });
  const network = vi
    .fn()
    .mockResolvedValue(Response.json({ error: "Offline" }, { status: 503 }));
  const result = await createLocalTransport(
    local as never,
    network,
    async () => {},
  )("/api/business/setup", { method: "POST" });
  expect(result.status).toBe(503);
});

it("serves hydrated page changes locally with no HTTP or synchronization", async () => {
  const { openLocalStore } = await import("./store");
  const local = await openLocalStore(crypto.randomUUID());
  try {
    await local.refreshManifest([
      {
        name: "contacts",
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name: "contacts",
          config: { fields: { name: { type: "Textbox" } } },
        },
      } as never,
    ]);
    await local.applyPull("contacts", {
      documents: [
        { ...document, created_at: "2026-01-01", updated_at: "2026-01-01" },
      ],
      cursor: "1",
      hasMore: false,
    });
    const network = vi.fn();
    const synchronize = vi.fn();
    const transport = createLocalTransport(local, network, synchronize);
    const first = await transport("/api/records/contacts?page=1&perPage=1");
    const second = await transport("/api/records/contacts?page=2&perPage=1");
    expect((await first.json()).data).toHaveLength(1);
    expect((await second.json()).data).toHaveLength(0);
    const detail = await transport("/api/record-detail/contacts/one");
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      data: { record: document, relations: [] },
    });
    const missing = await transport("/api/record-detail/contacts/missing");
    expect(missing.status).toBe(404);
    expect(synchronize).not.toHaveBeenCalled();
    await local.blockAuthorization("Revoked");
    const blocked = await transport("/api/record-detail/contacts/one");
    expect(blocked.status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    expect(synchronize).toHaveBeenCalledWith("contacts");
  } finally {
    await local.destroy();
  }
});

it.each([
  "/api/records/contacts?perPage=25",
  "/api/records/contacts/one",
  "/api/record-detail/contacts/one",
  "/api/records/contacts/summary",
])(
  "serves %s during the first pull without waiting for the replica",
  async (path) => {
    const local = store();
    local.db.syncState.get = async () => ({ hydrated: false });
    const foreground = vi.fn(),
      background = vi.fn();
    const network = vi
      .fn()
      .mockResolvedValue(Response.json({ data: [document] }));
    const result = await createLocalTransport(
      local as never,
      network,
      foreground,
      background,
    )(path);
    expect(result.ok).toBe(true);
    expect(network).toHaveBeenCalledWith(path, { cache: "no-store" });
    expect(background).toHaveBeenCalledOnce();
    expect(foreground).not.toHaveBeenCalled();
  },
);

it("inspects a hydrated record once without scanning the outbox", async () => {
  const local = store();
  const state = vi.spyOn(local.db.syncState, "get");
  const queue = vi.spyOn(local.db.outbox, "count");
  const network = vi.fn();
  const transport = createLocalTransport(local as never, network, vi.fn());
  const record = await transport("/api/records/contacts/one");
  expect(await record.json()).toEqual({ data: document });
  expect(state).toHaveBeenCalledExactlyOnceWith("contacts");
  expect(queue).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it("honors access loss during a foreground read with queued work", async () => {
  const local = store();
  local.db.outbox.count = async () => 1;
  local.db.syncState.get = async () => ({ hydrated: false });
  const read = vi.spyOn(local, "get");
  const network = vi.fn();
  const sync = vi.fn(async () => {
    Object.assign(local.db.collections, { get: async () => undefined });
    Object.assign(local, { authorizationError: async () => "Revoked" });
  });
  const transport = createLocalTransport(local as never, network, sync);
  const result = await transport("/api/records/contacts/one");
  expect(result.status).toBe(403);
  expect(sync).toHaveBeenCalledExactlyOnceWith("contacts");
  expect(read).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it("requests only the collection that needs provisioning when edits are queued", async () => {
  const local = store();
  local.db.outbox.count = async () => 1;
  let hydrated = false;
  local.db.syncState.get = async () => ({ hydrated });
  const synchronize = vi.fn(async (_collection?: string) => {
    hydrated = true;
  });
  const network = vi.fn();
  const result = await createLocalTransport(
    local as never,
    network,
    synchronize,
  )("/api/records/contacts/one");
  expect(result.ok).toBe(true);
  expect(synchronize).toHaveBeenCalledExactlyOnceWith("contacts");
  expect(network).not.toHaveBeenCalled();
});

it("schedules post-bootstrap synchronization in the background instead of a full foreground pass", async () => {
  const local = store();
  const foreground = vi.fn();
  const background = vi.fn();
  const network = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  const transport = createLocalTransport(
    local as never,
    network,
    foreground,
    background,
  );
  expect((await transport("/api/bootstrap", { method: "POST" })).ok).toBe(true);
  expect(background).toHaveBeenCalledOnce();
  expect(foreground).not.toHaveBeenCalled();
});

it.each([
  ["/api/bootstrap", "unchanged", true, false, 0],
  ["/api/bootstrap", undefined, true, false, 1],
  ["/api/bootstrap", "changed", true, false, 1],
  ["/api/bootstrap", "unchanged", false, false, 1],
  ["/api/bootstrap", "unchanged", true, true, 1],
  ["/api/business/setup", "unchanged", true, false, 1],
] as const)(
  "wakes synchronization after %s (%s, verified %s, failed %s)",
  async (path, hint, verified, failed, wakeups) => {
    const background = vi.fn();
    const network = vi.fn(async () =>
      Response.json(
        { ok: true },
        {
          headers: hint ? { "X-Savia-Bootstrap-Replica": hint } : {},
        },
      ),
    );
    const checked = vi.fn(() => () => verified);
    const transport = createLocalTransport(
      { ...store(), hasSyncError: failed } as never,
      network,
      vi.fn(),
      background,
      new Map(),
      checked,
    );
    expect((await transport(path, { method: "POST" })).ok).toBe(true);
    expect(network).toHaveBeenCalledOnce();
    expect(background).toHaveBeenCalledTimes(wakeups);
    expect(checked).toHaveBeenCalledTimes(path === "/api/bootstrap" ? 1 : 0);
  },
);

it("checks for a completed sync after a slow bootstrap and starts a fresh observation on every request", async () => {
  let completed = 0;
  const background = vi.fn();
  const network = vi.fn(async () => {
    if (!completed) completed++;
    return Response.json(
      { ok: true },
      { headers: { "X-Savia-Bootstrap-Replica": "unchanged" } },
    );
  });
  const transport = createLocalTransport(
    store() as never,
    network,
    vi.fn(),
    background,
    new Map(),
    () => {
      const before = completed;
      return () => completed > before;
    },
  );
  await transport("/api/bootstrap", { method: "POST" });
  expect(background).not.toHaveBeenCalled();
  await transport("/api/bootstrap", { method: "POST" });
  expect(background).toHaveBeenCalledOnce();
});

it("caches extension settings metadata offline and invalidates on mutation", async () => {
  const local = store();
  const settingsData = { data: { value: { prefix: "COT-" }, version: 1 } };
  const network = vi.fn().mockResolvedValue(Response.json(settingsData));
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );

  // 1. First fetch reaches the network and caches to workspace metadata
  const first = await transport("/api/extensions/service.quotes/settings", {
    method: "GET",
  });
  expect(await first.json()).toEqual(settingsData);
  expect(network).toHaveBeenCalledTimes(1);

  // 2. Second fetch returns immediately from local cached metadata without network
  const second = await transport("/api/extensions/service.quotes/settings", {
    method: "GET",
  });
  expect(await second.json()).toEqual(settingsData);
  expect(network).toHaveBeenCalledTimes(1);

  // 3. Mutation invalidates extension metadata cache
  const mutationResponse = Response.json({ ok: true });
  network.mockResolvedValueOnce(mutationResponse);
  await transport("/api/extensions/service.quotes/settings", {
    method: "PUT",
    body: JSON.stringify({ value: { prefix: "COT-2-" }, version: 1 }),
  });

  // 4. Subsequent fetch after mutation goes back to the server
  const updatedData = { data: { value: { prefix: "COT-2-" }, version: 2 } };
  network.mockResolvedValueOnce(Response.json(updatedData));
  const third = await transport("/api/extensions/service.quotes/settings", {
    method: "GET",
  });
  expect(await third.json()).toEqual(updatedData);
  expect(network).toHaveBeenCalledTimes(3);
});

it("refreshes collection versions after saving history settings without caching history", async () => {
  const local = { ...store(), scope: "history-settings-test" };
  const network = vi
    .fn()
    .mockImplementation(async (path) =>
      Response.json(
        path === "/api/objects"
          ? { data: [{ name: "contacts", version: 1 }] }
          : { data: [], version: 1 },
      ),
    );
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  await transport("/api/objects");
  await transport("/api/record-history-settings/contacts", { method: "PUT" });
  network.mockResolvedValueOnce(
    Response.json({ data: [{ name: "contacts", version: 2 }] }),
  );
  const refreshed = await transport("/api/objects");
  expect(await refreshed.json()).toEqual({
    data: [{ name: "contacts", version: 2 }],
  });
  await transport("/api/record-history/contacts/one");
  await transport("/api/record-history/contacts/one");
  expect(
    network.mock.calls.filter(
      ([path]) => path === "/api/record-history/contacts/one",
    ),
  ).toHaveLength(2);
});

const restoreRoutes = [
  {
    label: "history recovery",
    path: "/api/record-history/contacts/one/2/restore",
    method: "PUT",
  },
  {
    label: "trash recovery",
    path: "/api/records/contacts/one/restore",
    method: "POST",
  },
];

function restoreStore(quarantined: boolean) {
  const local = store();
  return {
    ...local,
    db: {
      ...local.db,
      outbox: {
        where: () => ({
          equals: () => ({
            filter: (matches: (row: { quarantined: boolean }) => boolean) => ({
              count: async () => Number(matches({ quarantined })),
            }),
          }),
        }),
      },
    },
    getPendingBundle: async () => null,
  };
}

it.each(restoreRoutes)(
  "blocks $label while the target has local pending edits",
  async ({ path, method }) => {
    const network = vi.fn(async () => Response.json({ data: { id: "one" } }));
    const transport = createLocalTransport(
      restoreStore(false) as never,
      network,
      async () => {},
    );
    const result = await transport(path, { method });
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({
      code: "LOCAL_RECORD_CHANGES_PENDING",
    });
    expect(network).not.toHaveBeenCalled();
  },
);

it.each([404, 408, 409, 500, 503])(
  "refreshes trash restore state after an HTTP %s without changing its response",
  async (status) => {
    const network = vi.fn(async () =>
      Response.json({ error: "Restore not confirmed" }, { status }),
    );
    const sync = vi.fn(async () => {});
    const transport = createLocalTransport(
      restoreStore(true) as never,
      network,
      sync,
    );
    const path = "/api/records/contacts/one/restore";
    const result = await transport(path, { method: "POST" });
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error: "Restore not confirmed" });
    expect(sync).toHaveBeenCalledExactlyOnceWith("contacts", true);
  },
);

it("refreshes after an ambiguous trash restore network failure and rethrows it", async () => {
  const failure = new TypeError("Response lost after restore");
  const network = vi.fn().mockRejectedValue(failure);
  const sync = vi.fn(async () => {});
  const transport = createLocalTransport(
    restoreStore(true) as never,
    network,
    sync,
  );
  await expect(
    transport("/api/records/contacts/one/restore", { method: "POST" }),
  ).rejects.toBe(failure);
  expect(sync).toHaveBeenCalledExactlyOnceWith("contacts", true);
});

it("preserves a failed restore response when its replica refresh also fails", async () => {
  const network = vi.fn(async () =>
    Response.json({ error: "Version changed" }, { status: 409 }),
  );
  const sync = vi.fn(async () => {
    throw new Error("Replica refresh interrupted");
  });
  const requestSync = vi.fn();
  const result = await createLocalTransport(
    restoreStore(true) as never,
    network,
    sync,
    requestSync,
  )("/api/records/contacts/one/restore", { method: "POST" });
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error: "Version changed" });
  expect(sync).toHaveBeenCalledExactlyOnceWith("contacts", true);
  expect(requestSync).toHaveBeenCalledOnce();
});

it("preserves trash restore permission and abort outcomes", async () => {
  const permissionNetwork = vi.fn(async () =>
    Response.json({ error: "Forbidden" }, { status: 403 }),
  );
  const permissionSync = vi.fn(async () => {});
  const denied = await createLocalTransport(
    restoreStore(true) as never,
    permissionNetwork,
    permissionSync,
  )("/api/records/contacts/one/restore", { method: "POST" });
  expect(denied.status).toBe(403);
  expect(permissionSync).not.toHaveBeenCalled();

  const abort = new DOMException("Request canceled", "AbortError");
  const abortNetwork = vi.fn().mockRejectedValue(abort);
  const abortSync = vi.fn(async () => {});
  await expect(
    createLocalTransport(
      restoreStore(true) as never,
      abortNetwork,
      abortSync,
    )("/api/records/contacts/one/restore", { method: "POST" }),
  ).rejects.toBe(abort);
  expect(abortSync).not.toHaveBeenCalled();
});

it.each(restoreRoutes)(
  "refreshes local data after successful $label and preserves success on refresh failure",
  async ({ label, path, method }) => {
    const network = vi.fn(async () => Response.json({ data: { version: 3 } }));
    const sync = vi.fn(async () => {
      throw new Error("Offline after commit");
    });
    const requestSync = vi.fn();
    const transport = createLocalTransport(
      restoreStore(true) as never,
      network,
      sync,
      requestSync,
    );
    const init = { method, body: JSON.stringify({ version: 3 }) };
    network.mockResolvedValueOnce(
      Response.json({ error: "Version changed" }, { status: 409 }),
    );
    expect((await transport(path, init)).status).toBe(409);
    expect(sync).toHaveBeenCalledTimes(label === "trash recovery" ? 1 : 0);
    const result = await transport(path, init);
    expect(result.status).toBe(200);
    expect(network).toHaveBeenLastCalledWith(path, init);
    expect(sync).toHaveBeenCalledTimes(label === "trash recovery" ? 2 : 1);
    expect(sync).toHaveBeenCalledWith("contacts", true);
    expect(requestSync).toHaveBeenCalledTimes(
      label === "trash recovery" ? 2 : 1,
    );
  },
);

it.each([
  ["/api/objects", "POST"],
  ["/api/objects/external", "PUT"],
  ["/api/objects/external/screen", "PATCH"],
  ["/api/objects/external", "DELETE"],
  ["/api/objects/reorder", "PUT"],
  ["/api/solutions/activate", "POST"],
  ["/api/solutions/install", "POST"],
  ["/api/solutions/savia.service", "PATCH"],
  ["/api/extensions/service.quotes/install", "POST"],
  ["/api/extensions/service.quotes", "PATCH"],
  ["/api/collection-bindings", "POST"],
  ["/api/collection-bindings/external/sync", "POST"],
  ["/api/collection-bindings/external", "DELETE"],
  ["/api/crm-workspace/install", "POST"],
  ["/api/crm-workspace/salesforce/install", "POST"],
  ["/api/crm-workspace/zoho/install", "POST"],
  ["/api/crm-workspace/pipedrive/install", "POST"],
  ["/api/sources/external", "PATCH"],
])("refreshes backend collection metadata after %s", async (path, method) => {
  const local = { ...store(), scope: `external-metadata-${path}` };
  const network = vi.fn(async () =>
    Response.json({ data: [{ name: "contacts", version: 1 }] }),
  );
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  await transport("/api/objects");
  await transport(path, { method });
  network.mockResolvedValueOnce(
    Response.json({ data: [{ name: "external", version: 2 }] }),
  );
  expect(await (await transport("/api/objects")).json()).toEqual({
    data: [{ name: "external", version: 2 }],
  });
});

it("always refreshes deletion previews from the backend and never falls back on failure", async () => {
  const local = { ...store(), scope: "deletion-preview-fresh" };
  const network = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ data: { token: "first", totalRecords: 1 } }),
    )
    .mockResolvedValueOnce(
      Response.json({ data: { token: "second", totalRecords: 2 } }),
    )
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  const path = "/api/objects/contacts/deletion-preview";
  expect(await (await transport(path)).json()).toMatchObject({
    data: { token: "first" },
  });
  expect(await (await transport(path)).json()).toMatchObject({
    data: { token: "second", totalRecords: 2 },
  });
  await expect(transport(path)).rejects.toThrow("Failed to fetch");
  expect(network).toHaveBeenCalledTimes(3);
  expect(network).toHaveBeenLastCalledWith(path, { cache: "no-store" });
});

it("checks the collection catalog on the server when requested without cached data", async () => {
  const local = { ...store(), scope: "authoritative-object-catalog" };
  const stale = { data: [{ name: "deleted" }, { name: "remaining" }] };
  const fresh = { data: [{ name: "remaining" }] };
  const network = vi
    .fn()
    .mockResolvedValueOnce(Response.json(stale))
    .mockResolvedValueOnce(Response.json(fresh))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  const path = "/api/objects";
  const freshRequest = { cache: "no-store" as const };
  expect(await (await transport(path)).json()).toEqual(stale);
  expect(await (await transport(path, freshRequest)).json()).toEqual(fresh);
  expect(network).toHaveBeenLastCalledWith(path, freshRequest);
  // Later list reads cannot repopulate screens removed by a confirmed delete.
  expect(await (await transport(path)).json()).toEqual(fresh);
  await expect(transport(path, freshRequest)).rejects.toThrow(
    "Failed to fetch",
  );
});

it("keeps the verified catalog when an older background read finishes later", async () => {
  const local = { ...store(), scope: "catalog-revalidation-order" };
  const stale = { data: [{ name: "deleted" }] };
  const fresh = { data: [] };
  let finishBackground!: (response: Response) => void;
  const background = new Promise<Response>((resolve) => {
    finishBackground = resolve;
  });
  const network = vi
    .fn()
    .mockResolvedValueOnce(Response.json(stale))
    .mockReturnValueOnce(background)
    .mockResolvedValueOnce(Response.json(fresh));
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  const path = "/api/objects";
  const initialTime = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(initialTime);
  try {
    expect(await (await transport(path)).json()).toEqual(stale);
    clock.mockReturnValue(initialTime + 61_000);
    expect(await (await transport(path)).json()).toEqual(stale);
    expect(network).toHaveBeenCalledTimes(2);
    expect(await (await transport(path, { cache: "no-store" })).json()).toEqual(
      fresh,
    );
    const olderResponse = Response.json(stale);
    const readBody = vi.spyOn(olderResponse, "json");
    finishBackground(olderResponse);
    await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce());
    expect(await (await transport(path)).json()).toEqual(fresh);
  } finally {
    clock.mockRestore();
  }
});

it("loads saved views on the first online read and invalidates them after a save", async () => {
  const local = { ...store(), scope: crypto.randomUUID() };
  const path = "/api/views/contacts";
  const initial = { data: [], default: null, defaultRevision: "v1" };
  const config = { columns: ["name"] };
  const saved = {
    data: [],
    default: { config },
    defaultRevision: "v2",
  };
  let current = initial as typeof initial | typeof saved;
  const network = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${path}/default` && init?.method === "PUT") {
      current = saved;
      return Response.json({
        data: { config, revision: saved.defaultRevision },
      });
    }
    return Response.json(current);
  });
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  expect(await (await transport(path)).json()).toEqual(initial);
  expect(await (await transport(path)).json()).toEqual(initial);
  expect(network).toHaveBeenCalledTimes(1);

  expect((await transport(`${path}/default`, { method: "PUT" })).status).toBe(
    200,
  );
  expect(await (await transport(path)).json()).toEqual(saved);
  expect(network).toHaveBeenCalledTimes(3);
});

it("keeps the empty offline views fallback out of explicit server verification", async () => {
  const local = { ...store(), scope: crypto.randomUUID() };
  const network = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  const transport = createLocalTransport(
    local as never,
    network,
    async () => {},
  );
  const path = "/api/views/contacts";
  expect(await (await transport(path)).json()).toEqual({
    data: [],
    default: null,
  });
  await expect(transport(path, { cache: "no-store" })).rejects.toThrow(
    "Failed to fetch",
  );
});

it("preserves an explicit delete version for server conflict detection", async () => {
  const local = store();
  const transport = createLocalTransport(
    local as never,
    vi.fn(),
    async () => {},
  );
  const result = await transport("/api/records/contacts/one?version=7", {
    method: "DELETE",
  });
  expect(result.ok).toBe(true);
  expect(local.mutateWithReceipt).toHaveBeenCalledWith(
    "contacts",
    "delete",
    "one",
    undefined,
    7,
  );
});
it("rejects a malformed delete version without enqueueing", async () => {
  const local = store();
  const result = await createLocalTransport(
    local as never,
    vi.fn(),
    async () => {},
  )("/api/records/contacts/one?version=bad", { method: "DELETE" });
  expect(result.status).toBe(422);
  expect(local.mutateWithReceipt).not.toHaveBeenCalled();
});

it("rejects a draft deletion if its creation is confirmed before the local write", async () => {
  const local = await openLocalStore(crypto.randomUUID());
  try {
    await local.refreshManifest([
      {
        name: "contacts",
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name: "contacts",
          label: "Contacts",
          description: "",
          config: { fields: {} },
        } as never,
      },
    ]);
    await local.applyPull("contacts", {
      documents: [],
      hasMore: false,
      cursor: "seed",
    });
    await local.mutate("contacts", "create", document.id, {
      name: document.name,
    });
    const [created] = await local.db.outbox.toArray();
    const persist = local.mutateWithReceipt.bind(local);
    vi.spyOn(local, "mutateWithReceipt").mockImplementationOnce(
      async (...args) => {
        await local.acknowledge(created, {
          ...document,
          created_at: "",
          updated_at: "",
        });
        return persist(...args);
      },
    );
    const network = vi.fn();
    const transport = createLocalTransport(local, network, async () => {});
    const response = await transport(
      "/api/records/contacts/one?version=local",
      { method: "DELETE" },
    );
    expect(response.status).toBe(409);
    expect(await local.db.outbox.count()).toBe(0);
    expect(await local.get("contacts", document.id)).toMatchObject({
      _version: 1,
      deleted_at: null,
    });
    expect(network).not.toHaveBeenCalled();
  } finally {
    await local.destroy();
  }
});

it.each(["blocked", "offline", "write"])(
  "preserves synchronization for a cold %s request",
  async (condition) => {
    const local = store();
    local.db.syncState.get = async () => ({ hydrated: false });
    if (condition === "blocked")
      Object.assign(local, { authorizationError: async () => "revoked" });
    const online = vi
      .spyOn(navigator, "onLine", "get")
      .mockReturnValue(condition !== "offline");
    try {
      const network = vi.fn();
      const sync = vi.fn();
      const result = await createLocalTransport(
        local as never,
        network,
        sync,
      )(
        "/api/records/contacts/one",
        condition === "write" ? { method: "PATCH" } : {},
      );
      expect(result.status).toBe(503);
      expect(network).not.toHaveBeenCalled();
      expect(sync).toHaveBeenCalledWith("contacts");
    } finally {
      online.mockRestore();
    }
  },
);

it("validates an edit and commits its outbox entry in the same IndexedDB transaction", async () => {
  const { default: Dexie } = await import("dexie");
  const local = await openLocalStore(crypto.randomUUID());
  try {
    await local.refreshManifest([
      {
        name: "contacts",
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name: "contacts",
          config: { fields: { name: { type: "Textbox" } } },
        } as never,
      },
    ]);
    await local.applyPull("contacts", {
      documents: [{ ...document, created_at: "", updated_at: "" }],
      cursor: "initial",
      hasMore: false,
    });
    const transactions = new Set<unknown>();
    local.db.collections.hook("reading", (row) => {
      transactions.add(Dexie.currentTransaction?.idbtrans);
      return row;
    });
    local.db.outbox.hook("creating", (_id, _row, tx) => {
      transactions.add(tx.idbtrans);
    });
    const network = vi.fn();
    const sync = vi.fn();
    const transport = createLocalTransport(local, network, sync);
    const result = await transport("/api/records/contacts/one", {
      method: "PATCH",
      body: JSON.stringify({ name: "Edited", _version: 1 }),
    });
    expect(result.status).toBe(200);
    expect(transactions.size).toBe(1);
    expect(transactions.has(undefined)).toBe(false);
    expect(await local.get("contacts", "one")).toMatchObject({
      name: "Edited",
    });
    expect(await local.db.outbox.count()).toBe(1);
    expect(network).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  } finally {
    await local.destroy();
  }
});

it("checks permissions again after provisioning a cold local edit", async () => {
  const local = store();
  let ready = false;
  local.db.syncState.get = async () => ({ hydrated: ready });
  const sync = vi.fn(async () => {
    ready = true;
    const definition = await local.db.collections.get();
    local.db.collections.get = async () => ({
      ...definition,
      capability: "read-only",
    });
  });
  const network = vi.fn();
  const transport = createLocalTransport(local as never, network, sync);
  const result = await transport("/api/records/contacts/one", {
    method: "PATCH",
    body: "{}",
  });
  expect(result.status).toBe(403);
  expect(sync).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
  expect(local.mutateWithReceipt).not.toHaveBeenCalled();
});

it("requests synchronization after a successful remote record edit", async () => {
  const local = store();
  const definition = await local.db.collections.get();
  local.db.collections.get = async () => ({
    ...definition,
    capability: "remote",
  });
  const network = vi.fn().mockResolvedValue(Response.json({ data: document }));
  const requestSync = vi.fn();
  const transport = createLocalTransport(
    local as never,
    network,
    vi.fn(),
    requestSync,
  );
  expect(
    (
      await transport("/api/records/contacts/one", {
        method: "PATCH",
        body: "{}",
      })
    ).ok,
  ).toBe(true);
  expect(requestSync).toHaveBeenCalledOnce();
  expect(network).toHaveBeenCalledOnce();
  expect(local.mutateWithReceipt).not.toHaveBeenCalled();
});

it("rolls back the record and revision when a local create cannot enter the outbox", async () => {
  const local = await openLocalStore(crypto.randomUUID());
  try {
    await local.refreshManifest([
      {
        name: "contacts",
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name: "contacts",
          config: { fields: { name: { type: "Textbox" } } },
        } as never,
      },
    ]);
    await local.applyPull("contacts", {
      documents: [],
      cursor: "initial",
      hasMore: false,
    });
    const before = await local.db.syncState.get("contacts");
    const network = vi.fn();
    const sync = vi.fn();
    const transport = createLocalTransport(local, network, sync);
    local.db.outbox.hook("creating", () => {
      throw new Error("Storage unavailable");
    });
    const result = await transport("/api/records/contacts", {
      method: "POST",
      body: JSON.stringify({ name: "New draft" }),
    });
    expect(result.ok).toBe(false);
    expect(await result.json()).toEqual({ error: "Storage unavailable" });
    expect(await local.db.records.count()).toBe(0);
    expect(await local.db.outbox.count()).toBe(0);
    expect(await local.db.syncState.get("contacts")).toEqual(before);
    expect(network).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  } finally {
    await local.destroy();
  }
});

it("never falls back to a legacy sidebar catalog that omitted permissions", async () => {
  const { writeWorkspaceMetadata, removeWorkspacePluginMetadata } =
    await import("./session");
  const principal = JSON.stringify(["legacy-catalog", "same-user"]);
  const prefix = "/v1/studio/18";
  const scope = JSON.stringify([principal, prefix, { memberships: [] }]);
  await writeWorkspaceMetadata(`${principal}:navigation:${prefix}`, {
    data: [{ name: "restricted" }],
  });
  const network = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ data: [] }));
  const transport = createLocalTransport(
    { ...store(), scope } as never,
    network,
    async () => {},
  );
  try {
    await expect(transport("/api/objects")).rejects.toThrow("Failed to fetch");
    expect(await (await transport("/api/objects")).json()).toEqual({
      data: [],
    });
    expect(network).toHaveBeenCalledTimes(2);
  } finally {
    await removeWorkspacePluginMetadata(principal);
  }
});
