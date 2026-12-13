import { expect, it, vi } from "vitest";
import { startCatalogRead, type MetadataRead } from "./catalog-read";

it("aborts the underlying request when its last subscriber leaves", async () => {
  const sidebar = new AbortController();
  const table = new AbortController();
  const read: MetadataRead = { checkedAt: Date.now() };
  const load = vi.fn(
    (signal: AbortSignal) =>
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const first = startCatalogRead(read, load, () => true, sidebar.signal);
  const second = read.join!(table.signal);
  const results = Promise.allSettled([first, second]);
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  const signal = load.mock.calls[0][0];
  table.abort();
  expect(signal.aborted).toBe(false);
  sidebar.abort();
  expect(signal.aborted).toBe(true);
  expect(read.join).toBeUndefined();
  expect(await results).toMatchObject([
    { status: "rejected", reason: { name: "AbortError" } },
    { status: "rejected", reason: { name: "AbortError" } },
  ]);
});

it("does not start an abandoned read or leave it available to a new subscriber", async () => {
  const caller = new AbortController();
  caller.abort();
  const read: MetadataRead = { checkedAt: Date.now() };
  const load = vi.fn(async () => ({}));
  await expect(
    startCatalogRead(read, load, () => true, caller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(load).not.toHaveBeenCalled();
  expect(read.join).toBeUndefined();
});
