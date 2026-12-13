import { rotateSessionScope } from "@/auth/session-generation";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { IdentityClient } from "./identity-client";
import type { ApiClient } from "./api-client";

function delayed<T>() {
  let resolve!: (result: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((finish, fail) => {
    resolve = finish;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("IdentityClient", () => {
  it("cancels a grant if the principal changes while loading validation", async () => {
    const post = vi.fn();
    const client = new IdentityClient({ post } as unknown as ApiClient);
    const pending = client.grantMembership("p1", {
      tenantId: 7,
      role: "viewer",
    });
    rotateSessionScope("principal-change");
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(post).not.toHaveBeenCalled();
  });

  it("coalesces concurrent list calls into a single network request", async () => {
    const mockUsers = [
      {
        id: "p1",
        kind: "identity-principal",
        attributes: {
          email: "user1@example.com",
          displayName: "User One",
          isActive: true,
          globalRoles: [],
          account: { role: "user", isBanned: false, twoFactorEnabled: false },
        },
        relationships: { memberships: [] },
      },
    ];

    const get = vi.fn().mockImplementation(async () => {
      // Simulate network delay
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { data: mockUsers };
    });

    const client = new IdentityClient({ get } as unknown as ApiClient);

    // Call list 4 times concurrently (simulating UserList and 3 Count badges)
    const [r1, r2, r3, r4] = await Promise.all([
      client.list(),
      client.list(),
      client.list(),
      client.list(),
    ]);

    expect(get).toHaveBeenCalledTimes(1);
    expect(r1).toEqual(mockUsers);
    expect(r2).toEqual(mockUsers);
    expect(r3).toEqual(mockUsers);
    expect(r4).toEqual(mockUsers);
  });

  it("serves subsequent list calls from cache within TTL", async () => {
    const mockUsers = [{ id: "p1" }];
    const get = vi.fn().mockResolvedValue({ data: mockUsers });
    const client = new IdentityClient({ get } as unknown as ApiClient);

    const first = await client.list();
    const second = await client.list();

    expect(first).toEqual(mockUsers);
    expect(second).toEqual(mockUsers);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("invalidates cache when a mutation occurs", async () => {
    const mockUsers = [{ id: "p1" }];
    const get = vi.fn().mockResolvedValue({ data: mockUsers });
    const patch = vi.fn().mockResolvedValue({ data: { id: "p1" } });
    const client = new IdentityClient({ get, patch } as unknown as ApiClient);

    await client.list();
    expect(get).toHaveBeenCalledTimes(1);

    await client.update("p1", { firstName: "Updated" });
    await client.list();

    expect(get).toHaveBeenCalledTimes(2);
  });

  it.each(["success", "unconfirmed failure"])(
    "uses a new list request after an overlapping write ends with %s",
    async (outcome) => {
      const oldList = { data: [{ id: "p1", displayName: "Before" }] };
      const newList = { data: [{ id: "p1", displayName: "After" }] };
      const write = delayed<{ data: { id: string } }>();
      const pendingRead = delayed<typeof oldList>();
      const get = vi
        .fn()
        .mockReturnValueOnce(pendingRead.promise)
        .mockResolvedValue(newList);
      const patch = vi.fn().mockReturnValue(write.promise);
      const client = new IdentityClient({ get, patch } as unknown as ApiClient);

      const saving = client.update("p1", { firstName: "After" });
      const duringSave = client.list(true);
      if (outcome === "success") {
        write.resolve({ data: { id: "p1" } });
        await saving;
      } else {
        const failure = new Error("Response lost");
        write.reject(failure);
        await expect(saving).rejects.toBe(failure);
      }

      const afterSave = client.list(true);
      pendingRead.resolve(oldList);
      expect(await duringSave).toEqual(newList.data);
      expect(await afterSave).toEqual(newList.data);
      expect(await client.list()).toEqual(newList.data);
      expect(get).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps an initial users query current when a save finishes before its response", async () => {
    const pending = delayed<{ data: { id: string }[] }>();
    const current = { data: [{ id: "new" }] };
    const get = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(current);
    const patch = vi.fn().mockResolvedValue({ data: { id: "p1" } });
    const client = new IdentityClient({ get, patch } as unknown as ApiClient);
    const queryClient = new QueryClient();
    const queryKey = ["users", "getList"];
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: () => client.list(true),
      retry: false,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      expect(get).toHaveBeenCalledOnce();
      await client.update("p1", { firstName: "Updated" });
      const refresh = queryClient.invalidateQueries({ queryKey });
      pending.resolve({ data: [{ id: "old" }] });
      await refresh;

      expect(observer.getCurrentResult().data).toEqual(current.data);
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it.each(["success", "failure"])(
    "retains the newer list request when the superseded one ends with %s",
    async (outcome) => {
      const freshList = { data: [{ id: "new" }] };
      const superseded = delayed<{ data: { id: string }[] }>();
      const latest = delayed<typeof freshList>();
      const get = vi
        .fn()
        .mockReturnValueOnce(superseded.promise)
        .mockReturnValue(latest.promise);
      const client = new IdentityClient({ get } as unknown as ApiClient);

      const oldRead = client.list(true);
      client.invalidateList();
      const latestRead = client.list(true);
      if (outcome === "success") {
        superseded.resolve({ data: [{ id: "old" }] });
        await Promise.resolve();
      } else {
        const failure = new Error("Superseded request failed");
        superseded.reject(failure);
        await expect(oldRead).rejects.toBe(failure);
      }

      const coalesced = client.list(true);
      latest.resolve(freshList);
      await expect(Promise.all([latestRead, coalesced])).resolves.toEqual([
        freshList.data,
        freshList.data,
      ]);
      if (outcome === "success")
        await expect(oldRead).resolves.toEqual(freshList.data);
      expect(get).toHaveBeenCalledTimes(2);
    },
  );
});

it("bypasses the list TTL for realtime refetches while coalescing requests", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({ data: [{ id: "old" }] })
    .mockResolvedValue({ data: [{ id: "new" }] });
  const client = new IdentityClient({ get } as unknown as ApiClient);
  await client.list();
  const [first, second] = await Promise.all([
    client.list(true),
    client.list(true),
  ]);
  expect(first).toEqual([{ id: "new" }]);
  expect(second).toEqual(first);
  expect(get).toHaveBeenCalledTimes(2);
});
