import { describe, expect, it, beforeEach } from "vitest";
import {
  clearStudioQueryCache,
  getStudioQueryClient,
  getStudioQueryOwner,
  isStudioBootstrapped,
  markStudioBootstrapFailed,
  markStudioBootstrapped,
  pruneStudioQueryCache,
  setStudioQueryOwner,
} from "./studio-query-cache";

beforeEach(() => {
  clearStudioQueryCache();
});

describe("studio-query-cache", () => {
  it("reuses the client for the same session and tenant", () => {
    const first = getStudioQueryClient("crm", "env|user-1");
    const second = getStudioQueryClient("crm", "env|user-1");
    expect(second).toBe(first);
  });

  it("drops records and bootstrap state when the replica scope changes", () => {
    const owner = "env|user-1";
    const previous = getStudioQueryClient("crm", owner, "scope-a");
    previous.setQueryData(["records"], ["old"]);
    markStudioBootstrapped("crm", owner);
    const current = getStudioQueryClient("crm", owner, "scope-b");
    expect(current).not.toBe(previous);
    expect(previous.getQueryData(["records"])).toBeUndefined();
    expect(current.getQueryData(["records"])).toBeUndefined();
    expect(isStudioBootstrapped("crm", owner)).toBe(false);
  });

  it("isolates tenants", () => {
    const crm = getStudioQueryClient("crm", "env|user-1");
    const ops = getStudioQueryClient("ops", "env|user-1");
    expect(ops).not.toBe(crm);
  });

  it("rotates the client when the session owner changes", () => {
    const first = getStudioQueryClient("crm", "env|user-1");
    const second = getStudioQueryClient("crm", "env|user-2");
    expect(second).not.toBe(first);
  });

  it("tracks bootstrap once per tenant and retries after failure", () => {
    expect(isStudioBootstrapped("crm", "env|user-1")).toBe(false);
    getStudioQueryClient("crm", "env|user-1");
    markStudioBootstrapped("crm", "env|user-1");
    expect(isStudioBootstrapped("crm", "env|user-1")).toBe(true);
    markStudioBootstrapFailed("crm", "env|user-1");
    expect(isStudioBootstrapped("crm", "env|user-1")).toBe(false);
  });

  it("clears on owner rotation and prunes deleted tenants", () => {
    setStudioQueryOwner("env|user-1");
    const client = getStudioQueryClient("crm", "env|user-1");
    client.setQueryData(["x"], { ok: true });
    expect(client.getQueryData(["x"])).toEqual({ ok: true });
    setStudioQueryOwner("env|user-2");
    expect(getStudioQueryOwner()).toBe("env|user-2");
    const fresh = getStudioQueryClient("crm", "env|user-2");
    expect(fresh.getQueryData(["x"])).toBeUndefined();

    getStudioQueryClient("gone", "env|user-2");
    pruneStudioQueryCache(new Set(["crm"]));
    // "gone" fue eliminado: una nueva entrada no conserva el bootstrap.
    expect(isStudioBootstrapped("gone", "env|user-2")).toBe(false);
  });
});

it.each([401, 403])(
  "removes denied Studio workflow snapshots after HTTP %s",
  async (status) => {
    const client = getStudioQueryClient("tenant-7", "env|user-1");
    const queryKey = ["workflow-detail", "42"];
    client.setQueryData(queryKey, { secret: "protected fixture" });
    const error = Object.assign(new Error("Access denied"), { status });
    await expect(
      client.fetchQuery({
        queryKey,
        staleTime: 0,
        queryFn: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
    expect(client.getQueryData(queryKey)).toBeUndefined();
    expect(client.getQueryState(queryKey)?.error).toBe(error);
  },
);
