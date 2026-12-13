import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginLogout } from "../auth/logout-progress";
import { rotateSessionScope } from "../auth/session-generation";
import { ApiClient } from "./api-client";
import { createEmbeddedTransport } from "./embedded-transport";

const path = "/v1/studio/18/api/objects";
const stall = () => new Promise<Response>(() => {});
function setup() {
  const getAccessToken = vi.fn(async () => "test");
  const fetcher = vi.fn<typeof fetch>(stall);
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken },
    fetcher,
  });
  return {
    api,
    fetcher,
    getAccessToken,
    studio: createEmbeddedTransport(api, "/v1/studio/18"),
  };
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("aborts a stalled catalog attempt and reuses its authorized request once", async () => {
  const { studio, fetcher, getAccessToken } = setup();
  fetcher
    .mockImplementationOnce(stall)
    .mockResolvedValueOnce(Response.json({ data: ["contacts"] }));
  const pending = studio("/api/objects");
  await vi.advanceTimersByTimeAsync(4999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await (await pending).json()).toEqual({ data: ["contacts"] });
  expect(getAccessToken).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toBe("https://savia.test" + path);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test");
  }
});

it("keeps the original deadline across both sidebar attempts", async () => {
  const { api, fetcher } = setup();
  const result = expect(api.get(path)).rejects.toMatchObject({
    code: "REQUEST_TIMEOUT",
  });
  await vi.advanceTimersByTimeAsync(15000);
  await result;
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true);
});

it.each(["principal", "logout", "cancel", "offline"] as const)(
  "skips a retry on %s",
  async (event) => {
    const { api, fetcher } = setup();
    const controller = new AbortController();
    const result = expect(
      api.get(path, { signal: controller.signal }),
    ).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(100);
    const finish = event === "logout" ? beginLogout() : undefined;
    try {
      if (event === "principal") rotateSessionScope("principal-change");
      if (event === "cancel") controller.abort();
      if (event === "offline")
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(4900);
      await result;
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      finish?.();
    }
  },
);

it.each([401, 403, 429, 503])(
  "never retries an HTTP %i response",
  async (status) => {
    const { studio, fetcher } = setup();
    fetcher.mockResolvedValue(
      Response.json({ error: "Unavailable" }, { status }),
    );
    expect((await studio("/api/objects")).status).toBe(status);
    await vi.advanceTimersByTimeAsync(15000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["/api/objects", { method: "POST" }],
  ["/api/objects", { cache: "no-store" }],
  ["/api/objects?detail=1", {}],
  ["/api/records/contacts", {}],
] as [string, RequestInit][])(
  "does not replay %s with %j",
  async (url, init) => {
    const { studio, fetcher } = setup();
    const pending = studio(url, init);
    await vi.advanceTimersByTimeAsync(15000);
    expect((await pending).status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it("keeps a slow denied body under its original HTTP status without replay", async () => {
  const { studio, fetcher } = setup();
  fetcher.mockResolvedValue(
    new Response(new ReadableStream(), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const pending = studio("/api/objects");
  await vi.advanceTimersByTimeAsync(15000);
  expect((await pending).status).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
