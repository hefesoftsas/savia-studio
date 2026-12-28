export const cacheName = "savia-offline-store-screens-v1";

export async function clearOfflineStoreScreens() {
  await globalThis.caches?.delete(cacheName).catch(() => undefined);
}
