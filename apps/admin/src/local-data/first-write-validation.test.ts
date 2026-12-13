import "fake-indexeddb/auto";
import Dexie from "dexie";
import { expect, it, vi } from "vitest";
import { openLocalStore } from "./store";
import { createLocalTransport } from "./transport";

const loading = vi.hoisted(() => vi.fn());
vi.mock("@savia/studio-shared/record-validation", async (original) => {
  loading(Boolean(Dexie.currentTransaction));
  // A real lazy import can take longer than the current IndexedDB task.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return original();
});

it("loads validation outside the first write transaction and never queues an invalid draft", async () => {
  const local = await openLocalStore(crypto.randomUUID());
  try {
    await local.refreshManifest([
      {
        name: "contacts",
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name: "contacts",
          config: {
            fields: { name: { type: "Text", label: "Name", required: true } },
          },
        } as never,
      },
    ]);
    await local.applyPull("contacts", {
      documents: [],
      hasMore: false,
      cursor: "seed",
    });
    const network = vi.fn();
    const request = createLocalTransport(local, network, async () => {});
    const path = "/api/records/contacts";
    expect((await request(path)).ok).toBe(true);
    expect(loading).not.toHaveBeenCalled();
    expect((await request(path, { method: "POST", body: "{}" })).status).toBe(
      422,
    );
    expect(loading).toHaveBeenCalledExactlyOnceWith(false);
    expect(await local.db.outbox.count()).toBe(0);
    expect(await local.db.records.count()).toBe(0);
    const result = await request(path, {
      method: "POST",
      body: JSON.stringify({ name: "Example" }),
    });
    expect(result.status).toBe(201);
    expect(await local.db.outbox.count()).toBe(1);
    expect(await local.db.records.count()).toBe(1);
    expect(network).not.toHaveBeenCalled();
  } finally {
    await local.destroy();
  }
});
