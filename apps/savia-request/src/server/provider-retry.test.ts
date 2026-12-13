import { it, expect, vi } from "vitest";
import { providerFetch } from "./provider-retry";
const request = (method = "GET") =>
  new Request("https://provider.test/api", {
    method,
    body: method === "POST" ? "example" : undefined,
  });
const sleep = async () => {};
it("reuses one key across bounded retries of explicitly compatible writes", async () => {
  const keys: string[] = [];
  const send = vi.fn(async (r: Request) => {
    keys.push(r.headers.get("idempotency-key")!);
    expect(await r.text()).toBe("example");
    return new Response(null, { status: 503 });
  });
  const retry = vi.fn();
  await providerFetch(request("POST"), "idempotent", retry, send, sleep);
  expect(keys).toHaveLength(3);
  expect(keys[0]).toBeTruthy();
  expect(new Set(keys).size).toBe(1);
  expect(retry).toHaveBeenCalledTimes(2);
});
it("never retries default writes, permanent errors, or longer Retry-After delays", async () => {
  const retry = vi.fn();
  const send = async () => new Response(null, { status: 503 });
  await providerFetch(request("POST"), "reads", retry, send, sleep);
  await providerFetch(request(), "off", retry, send, sleep);
  await providerFetch(
    request(),
    "reads",
    retry,
    async () => new Response(null, { status: 403 }),
    sleep,
  );
  await providerFetch(
    request(),
    "reads",
    retry,
    async () =>
      new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
    sleep,
  );
  expect(retry).not.toHaveBeenCalled();
});
it("recovers a transient read and honors cancellation", async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({}));
  expect(
    (await providerFetch(request(), "reads", vi.fn(), send, sleep)).ok,
  ).toBe(true);
  const signal = AbortSignal.abort();
  await expect(
    providerFetch(
      new Request(request(), { signal }),
      "reads",
      vi.fn(),
      send,
      sleep,
    ),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});
