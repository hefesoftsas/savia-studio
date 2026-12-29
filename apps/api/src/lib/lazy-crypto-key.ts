/** Share only a finished key. Concurrent requests may initialize independently. */
export function lazyCryptoKey(load: () => Promise<CryptoKey>) {
  let key: CryptoKey | undefined;
  return async () => (key ??= await load());
}
