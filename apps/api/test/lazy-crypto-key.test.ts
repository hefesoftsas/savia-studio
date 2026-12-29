import { expect, it } from "bun:test";
import { lazyCryptoKey } from "../src/lib/lazy-crypto-key";

it("imports keys only on use, retries failures and never shares pending work", async () => {
  const first = Promise.withResolvers<CryptoKey>();
  let attempts = 0;
  const key = {} as CryptoKey;
  const load = lazyCryptoKey(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("unavailable");
    return attempts === 2 ? first.promise : key;
  });
  expect(attempts).toBe(0);
  await expect(load()).rejects.toThrow("unavailable");
  const slow = load();
  expect(await load()).toBe(key);
  first.resolve(key);
  expect(await slow).toBe(key);
  expect(await load()).toBe(key);
  expect(attempts).toBe(3);
});
