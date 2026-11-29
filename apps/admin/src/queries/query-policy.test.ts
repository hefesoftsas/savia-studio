import { describe, expect, it, vi } from "vitest";
import { readKey } from "./query-keys";
import { createAdminQueryClient } from "./query-policy";

describe("createAdminQueryClient", () => {
  it("preserves the shared admin query and mutation defaults", () => {
    const client = createAdminQueryClient();
    const defaults = client.getDefaultOptions();

    expect(defaults.queries).toMatchObject({
      networkMode: "always",
      retry: expect.any(Function),
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
    });
    expect(defaults.mutations).toMatchObject({
      networkMode: "always",
      retry: false,
    });
  });

  it("shares one in-flight read for identical scoped keys", async () => {
    const client = createAdminQueryClient();
    const queryKey = readKey(
      { sessionGeneration: 1, kind: "tenant", id: "tenant-2" },
      "records",
      { page: 1 },
    );
    let resolveRead: ((value: string[]) => void) | undefined;
    let calls = 0;
    const queryFn = () => {
      calls += 1;
      return new Promise<string[]>((resolve) => {
        resolveRead = resolve;
      });
    };

    const first = client.fetchQuery({ queryKey, queryFn });
    const second = client.fetchQuery({ queryKey: [...queryKey], queryFn });
    expect(calls).toBe(1);

    resolveRead?.([]);
    await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
  });
});

it.each([401, 403, 429])(
  "stops after status %s without automatically repeating the request",
  async (status) => {
    const client = createAdminQueryClient();
    const queryKey = readKey(
      { sessionGeneration: 1, kind: "tenant", id: "2" },
      "records",
    );
    client.setQueryData(queryKey, ["protected row"]);
    const error = Object.assign(new Error("Request rejected"), { status });
    const queryFn = vi.fn().mockRejectedValue(error);
    await expect(
      client.fetchQuery({
        queryKey,
        staleTime: 0,
        retryDelay: 0,
        queryFn,
      }),
    ).rejects.toBe(error);
    expect(queryFn).toHaveBeenCalledOnce();
    expect(client.getQueryData(queryKey)).toEqual(
      status === 429 ? ["protected row"] : undefined,
    );
    expect(client.getQueryState(queryKey)?.error).toBe(error);
    client.clear();
  },
);

it("still retries an ordinary temporary failure once", async () => {
  const client = createAdminQueryClient();
  const queryFn = vi
    .fn()
    .mockRejectedValueOnce(
      Object.assign(new Error("Unavailable"), { status: 503 }),
    )
    .mockResolvedValueOnce(["recovered"]);
  await expect(
    client.fetchQuery({
      queryKey: ["records", "transient-retry"],
      retryDelay: 0,
      queryFn,
    }),
  ).resolves.toEqual(["recovered"]);
  expect(queryFn).toHaveBeenCalledTimes(2);
  client.clear();
});

it("cancels other reads in the same access group when one is denied", async () => {
  const client = createAdminQueryClient();
  const group = { discardGroupOnAccessDenied: "inbox:1" };
  const inbox = ["notifications", 1, "inbox"];
  const unread = ["notifications", 1, "unread-count"];
  const otherSession = ["notifications", 2, "unread-count"];
  const adminStatus = ["notifications", 1, "admin-status"];
  client.setQueryData(unread, 3);
  client.setQueryData(adminStatus, "delivered");
  await client.fetchQuery({
    queryKey: otherSession,
    meta: { discardGroupOnAccessDenied: "inbox:2" },
    queryFn: async () => 2,
  });
  let finishUnread!: (count: number) => void;
  let unreadSignal!: AbortSignal;
  const pending = client
    .fetchQuery({
      queryKey: unread,
      meta: group,
      staleTime: 0,
      queryFn: ({ signal }) => {
        unreadSignal = signal;
        return new Promise<number>((resolve) => (finishUnread = resolve));
      },
    })
    .catch(() => undefined);
  const forbidden = Object.assign(new Error("Forbidden"), { status: 403 });
  await expect(
    client.fetchQuery({
      queryKey: inbox,
      meta: group,
      queryFn: async () => {
        throw forbidden;
      },
    }),
  ).rejects.toBe(forbidden);
  finishUnread(99);
  await pending;

  expect(unreadSignal.aborted).toBe(true);
  expect(client.getQueryData(unread)).toBeUndefined();
  expect(client.getQueryState(unread)?.error).toBe(forbidden);
  expect(client.getQueryData(otherSession)).toBe(2);
  expect(client.getQueryData(adminStatus)).toBe("delivered");
  client.clear();
});

it.each([404, 410, 503])(
  "retains loaded data on HTTP %s without an eviction policy",
  async (status) => {
    const client = createAdminQueryClient();
    const queryKey = ["records", "temporary"];
    client.setQueryData(queryKey, ["last successful row"]);
    await expect(
      client.fetchQuery({
        queryKey,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
          throw Object.assign(new Error("Read failed"), { status });
        },
      }),
    ).rejects.toThrow("Read failed");
    expect(client.getQueryData(queryKey)).toEqual(["last successful row"]);
    client.clear();
  },
);
