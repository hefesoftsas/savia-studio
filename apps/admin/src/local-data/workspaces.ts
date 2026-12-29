import {
  invalidateObjectCatalog,
  startCatalogRead,
  type MetadataRead,
} from "./catalog-read";
import { getSessionGeneration } from "@/auth/session-scope";
import type { AuthSession } from "@/auth/auth-session";
import type { ApiClient } from "@/api/api-client";
import type { ActiveWorkspace } from "./workspace-runtime";
import type { openLocalStore } from "./store";
import {
  offlineStudioLease,
  readWorkspaceMetadata,
  writeWorkspaceMetadata,
  removeWorkspacePluginMetadata,
} from "./session";
import { loadLocalWorkspaceRuntime } from "@/route-modules";

export type LocalWorkspace = Awaited<
  ReturnType<ReturnType<typeof createWorkspaceManager>["open"]>
>;
export type CachedRecordsPreparation = "ready" | "invalidated" | "unavailable";
export type OfflineRecordsAccess = {
  tenantId: number;
  apiBasePath: string;
  collection: string;
  scope: string;
  expiresAt: number;
};

export function createWorkspaceManager(
  session: AuthSession,
  client: ApiClient,
  environment: string,
) {
  const active = new Set<ActiveWorkspace>();
  let generation = 0;
  const revalidatedMetadata = new Map<string, MetadataRead>();
  const principalScope = async () => {
    const identity = await session.getIdentity({ waitForAvatar: false });
    if (identity?.id == null || !String(identity.id).trim())
      throw new Error("No se pudo verificar la identidad.");
    return JSON.stringify([environment, String(identity.id)]);
  };
  const workspaceScope = async (apiBasePath: string) => {
    const expected = generation;
    const owner = getSessionGeneration();
    const [principal, permissions] = await Promise.all([
      principalScope(),
      session.getPermissions(),
    ]);
    const current = () =>
      expected === generation && owner === getSessionGeneration();
    if (!current()) throw new Error("La sesión cambió.");
    const scope = JSON.stringify([principal, apiBasePath, permissions]);
    return { scope, principal, permissions, current };
  };
  const offlineRecordsAccess = async (
    tenantId: number,
    collection: string,
  ): Promise<OfflineRecordsAccess | undefined> => {
    if (navigator.onLine !== false || !collection || !session.checkOfflineLease)
      return;
    const lease = await offlineStudioLease(environment, tenantId);
    if (!lease) return;
    const apiBasePath = `/v1/studio/${tenantId}`;
    const principal = JSON.stringify([environment, lease.principalId]);
    const scope = JSON.stringify([principal, apiBasePath, lease.permissions]);
    return {
      tenantId,
      apiBasePath,
      collection,
      scope,
      expiresAt: lease.expiresAt,
    };
  };
  return {
    /** Changes made through the API outside Studio's embedded transport. */
    async reconcileRemoteChange(apiBasePath: string, catalogChanged: boolean) {
      const { scope, current } = await workspaceScope(apiBasePath);
      if (!current()) return;
      if (catalogChanged)
        await invalidateObjectCatalog(scope, revalidatedMetadata);
      if (!current()) return;
      for (const workspace of active) {
        if (workspace.scope === scope) workspace.requestSync();
      }
    },
    offlineRecordsAccess,
    async cachedMetadata<T>(
      apiBasePath: string,
      load: (signal: AbortSignal) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      // The sidebar and the embedded Studio transport read the same endpoint.
      const { scope, current } = await workspaceScope(apiBasePath);
      const key = `${scope}:metadata:/api/objects`;
      const saved = await readWorkspaceMetadata<T>(key);
      if (!current()) throw new Error("La sesión cambió.");
      const refresh = async (shared: boolean) => {
        const read: MetadataRead = { checkedAt: Date.now() };
        revalidatedMetadata.set(key, read);
        const valid = () => current() && revalidatedMetadata.get(key) === read;
        const fetchCatalog = async (requestSignal: AbortSignal) => {
          try {
            const value = await load(requestSignal);
            requestSignal.throwIfAborted();
            if (!valid())
              throw new DOMException("Studio metadata changed.", "AbortError");
            await writeWorkspaceMetadata(key, value);
            return value;
          } catch (error) {
            if (revalidatedMetadata.get(key) === read)
              revalidatedMetadata.delete(key);
            throw error;
          }
        };
        return shared
          ? startCatalogRead(read, fetchCatalog, valid, signal)
          : fetchCatalog(signal ?? new AbortController().signal);
      };
      if (saved === undefined) return refresh(true);
      const checkedAt = revalidatedMetadata.get(key)?.checkedAt ?? 0;
      if (navigator.onLine !== false && Date.now() - checkedAt > 60_000)
        void refresh(false).catch(() => undefined);
      return saved;
    },
    async open(apiBasePath: string, offline?: OfflineRecordsAccess) {
      const [access, runtime] = await Promise.all([
        workspaceScope(apiBasePath),
        loadLocalWorkspaceRuntime(),
      ]);
      if (!access.current() || (offline && offline.scope !== access.scope))
        throw new Error("La sesión cambió.");
      return runtime.openWorkspace({
        ...access,
        apiBasePath,
        session,
        client,
        offline,
        offlineRecordsAccess,
        revalidatedMetadata,
        active,
      });
    },
    async clear() {
      generation++;
      revalidatedMetadata.clear();
      for (const workspace of active) workspace.close();
      if (typeof indexedDB === "undefined") return;
      // Outboxes remain scoped and inaccessible to other principals. Never delete unsent work.
      const names = await import("dexie")
        .then(({ default: Dexie }) => Dexie.getDatabaseNames())
        .catch(() => []);
      for (const name of names) {
        if (!name.startsWith("savia-local-v1:")) continue;
        const scope = name.slice("savia-local-v1:".length);
        let matches = false;
        try {
          matches = JSON.parse(JSON.parse(scope)[0])[0] === environment;
        } catch {
          continue;
        }
        if (!matches) continue;
        let store: Awaited<ReturnType<typeof openLocalStore>> | undefined;
        try {
          const { openLocalStore } = await loadLocalWorkspaceRuntime();
          store = await openLocalStore(scope);
          const pending = await store.db.outbox.count();
          if (!pending) await store.destroy();
        } catch {
          // An inaccessible database is preserved; cleanup must not prevent logout.
        } finally {
          store?.close();
        }
      }
      // Preserve the retired database: its outbox can contain unsent work from older clients.
    },
    async forgetMetadata() {
      const scope = await principalScope();
      revalidatedMetadata.clear();
      await removeWorkspacePluginMetadata(scope);
    },
  };
}
