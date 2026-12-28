import { describe, expect, it, vi } from "vitest";
import { rotateSessionScope } from "../auth/session-generation";
import { beginLogout } from "../auth/logout-progress";
import { ApiClient } from "./api-client";
import { createSaviaDataProvider } from "./savia-data-provider";

describe("Savia data provider", () => {
  it.each(["getOne", "getMany"] as const)(
    "cancels the underlying identity requests for %s",
    async (method) => {
      let finishReads!: () => void;
      const pending = new Promise<void>((resolve) => {
        finishReads = resolve;
      });
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
        await pending;
        return Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
      });
      const dataProvider = createSaviaDataProvider(
        new ApiClient({
          baseUrl: "https://api.example.test",
          tokenSource: { getAccessToken: async () => null },
          fetcher,
        }),
      );
      const controller = new AbortController();
      const signal = controller.signal;
      const result =
        method === "getOne"
          ? dataProvider.getOne("users", { id: "principal-1", signal })
          : dataProvider.getMany("users", {
              ids: ["principal-1", "principal-2"],
              signal,
            });
      const outcome = result.catch((error: unknown) => error);
      try {
        await vi.waitFor(() =>
          expect(fetcher).toHaveBeenCalledTimes(method === "getOne" ? 1 : 2),
        );
        controller.abort();
        expect(
          fetcher.mock.calls.every(([, init]) => init?.signal?.aborted),
        ).toBe(true);
        expect(await outcome).toBe(signal.reason);
      } finally {
        finishReads();
        await outcome;
      }
    },
  );

  it("maps a public document page to flattened React Admin records", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: "quote-1",
              kind: "quote",
              attributes: { number: "Q-100", premium: 1200 },
              relationships: {
                customer: { id: "customer-1", kind: "customer-profile" },
              },
            },
          ],
          page: { limit: 25, offset: 25 },
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const dataProvider = createSaviaDataProvider(
      new ApiClient({
        baseUrl: "http://127.0.0.1:8787",
        tokenSource: { getAccessToken: async () => "token" },
        fetcher,
      }),
    );

    const result = await dataProvider.getList("workspace/quotes", {
      pagination: { page: 2, perPage: 25 },
      sort: { field: "id", order: "ASC" },
      filter: {},
    });

    expect(fetcher).toHaveBeenCalledWith(
      "http://127.0.0.1:8787/v1/workspace/quotes?limit=25&offset=25",
      expect.any(Object),
    );
    expect(result).toMatchObject({
      data: [
        expect.objectContaining({
          id: "quote-1",
          kind: "quote",
          number: "Q-100",
          premium: 1200,
        }),
      ],
      pageInfo: { hasNextPage: false, hasPreviousPage: true },
    });
    expect(result.data[0]?.relationships).toEqual({
      customer: { id: "customer-1", kind: "customer-profile" },
    });
  });
});

it.each(["tenant", "owner", "logout"])(
  "does not dispatch deferred administration operations after a %s change",
  async (change) => {
    const get = vi.fn().mockResolvedValue({ data: { id: 18 } });
    const post = vi.fn();
    const provider = createSaviaDataProvider({
      get,
      post,
    } as unknown as ApiClient);
    const read = provider.getOne("tenants", { id: 18 });
    const write = provider.suspend("old-owner");
    if (change === "tenant")
      window.dispatchEvent(new Event("savia:active-tenant-changed"));
    if (change === "owner") rotateSessionScope("principal-change");
    const finish = change === "logout" ? beginLogout() : undefined;
    try {
      await Promise.all(
        [read, write].map((result) =>
          expect(result).rejects.toMatchObject({ name: "AbortError" }),
        ),
      );
      expect(get).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally {
      finish?.();
    }
    await expect(provider.getOne("tenants", { id: 18 })).resolves.toEqual({
      data: { id: 18 },
    });
    expect(get).toHaveBeenCalledWith("/v1/tenants/18", { signal: undefined });
  },
);

it("binds administration methods to the requesting API client after concurrent imports", async () => {
  const client = () => ({ post: vi.fn().mockResolvedValue({}) });
  const first = client();
  const second = client();
  await Promise.all(
    [first, second].map((api, i) =>
      createSaviaDataProvider(api as unknown as ApiClient).suspend(
        "example/" + i,
      ),
    ),
  );
  for (const [i, api] of [first, second].entries()) {
    expect(api.post).toHaveBeenCalledExactlyOnceWith(
      "/v1/identity/users/example%2F" + i + "/suspension",
    );
  }
});

it("forwards startImpersonation to the identity user provider", async () => {
  const api = {
    post: vi.fn().mockResolvedValue({ data: { id: "lawyer-1" } }),
  };
  await createSaviaDataProvider(
    api as unknown as ApiClient,
  ).startImpersonation("lawyer-1", 7, "Support review");
  expect(api.post).toHaveBeenCalledExactlyOnceWith(
    "/v1/identity/impersonation",
    {
      targetPrincipalId: "lawyer-1",
      tenantId: 7,
      reason: "Support review",
    },
  );
});
