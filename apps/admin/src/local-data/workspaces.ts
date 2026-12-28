import {
  invalidateObjectCatalog,
  startCatalogRead,
  type MetadataRead,
} from "./catalog-read";
import { getSessionGeneration } from "@/auth/session-scope";
import type { AuthSession } from "@/auth/auth-session";
import type { ApiClient } from "@/api/api-client";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import type { openLocalStore } from "./store";
import {
  offlineStudioLease,
  readWorkspaceMetadata,
  writeWorkspaceMetadata,
  removeWorkspacePluginMetadata,
} from "./session";
import { isOfflineError } from "@/offline/offline-error";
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
  const active = new Set<{
    close: () => void;
    scope: string;
    requestSync: () => void;
    store: Awaited<ReturnType<typeof openLocalStore>>;
  }>();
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
    return { scope, principal, permissions, current, expected, owner };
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
      const [
        { scope, principal, permissions, expected, owner, current },
        runtime,
      ] = await Promise.all([
        workspaceScope(apiBasePath),
        loadLocalWorkspaceRuntime(),
      ]);
      if (!current() || (offline && offline.scope !== scope))
        throw new Error("La sesión cambió.");
      const {
        openLocalStore,
        createSyncCoordinator,
        createLocalTransport,
        usesNativeRecordStorage,
      } = runtime;
      const store = await openLocalStore(scope);
      if (expected !== generation || owner !== getSessionGeneration()) {
        store.close();
        throw new Error("La sesión cambió.");
      }
      const network = createEmbeddedTransport(client, apiBasePath);
      const principalId = String(JSON.parse(principal)[1]);
      const coordinator = createSyncCoordinator(store, network, principalId);
      let closed = false;
      const opening = new Map<string, Promise<CachedRecordsPreparation>>();
      let verifiedOpening = false;
      const beginBootstrap = () => {
        const checked = verifiedOpening;
        verifiedOpening = false;
        const syncedDuringRequest = coordinator.watchFullSync();
        return () => !closed && current() && (checked || syncedDuringRequest());
      };
      const hasCachedRecords = async (collection: string) => {
        if (closed || expected !== generation) return false;
        return store.db.transaction(
          "r",
          [store.db.collections, store.db.syncState],
          async () => {
            const [definition, state, blocked] = await Promise.all([
              store.db.collections.get(collection),
              store.db.syncState.get(collection),
              store.authorizationError(),
            ]);
            return Boolean(
              !blocked &&
              definition &&
              definition.capability !== "remote" &&
              (!offline ||
                (usesNativeRecordStorage(definition.object) &&
                  !definition.object.config.studio?.requestPage)) &&
              state?.hydrated,
            );
          },
        );
      };
      if (offline) {
        try {
          const [lease, prepared] = await Promise.all([
            offlineRecordsAccess(offline.tenantId, offline.collection),
            hasCachedRecords(offline.collection),
          ]);
          if (
            !current() ||
            !prepared ||
            lease?.scope !== scope ||
            lease.expiresAt <= Date.now()
          )
            throw new Error(
              "Conecta para verificar tu acceso al espacio de trabajo.",
            );
        } catch (error) {
          store.close();
          throw error;
        }
      }
      const prepareCachedRecords = (collection: string) => {
        const pending = opening.get(collection);
        if (pending) return pending;
        const check = (async () => {
          if (
            navigator.onLine === false ||
            !navigator.locks ||
            !permissions.canReadDocuments ||
            !(await hasCachedRecords(collection))
          )
            return "unavailable" as const;

          // A single sync pass verifies policy first and pulls record deltas
          // afterward. Only the manifest and local reads gate the first paint.
          let checkedManifest = false;
          return new Promise<CachedRecordsPreparation>((resolve, reject) => {
            void coordinator
              .syncNow(undefined, true, async () => {
                checkedManifest = true;
                verifiedOpening = await hasCachedRecords(collection);
                resolve(verifiedOpening ? "ready" : "invalidated");
              })
              .then(
                () => {
                  if (!checkedManifest) resolve("unavailable");
                },
                (error: unknown) => {
                  if (isOfflineError(error)) resolve("unavailable");
                  else reject(error);
                },
              );
          });
        })();
        opening.set(collection, check);
        const clear = () => opening.delete(collection);
        void check.then(clear, clear);
        return check;
      };
      const syncNow = async (collection?: string, force = false) => {
        if (closed || expected !== generation) return;
        if (await store.authorizationError()) {
          // This is a real authenticated request for this tenant. Cached session
          // leases must never unlock a server-revoked replica.
          const authorization = await network("/api/local-sync/manifest");
          if (!authorization.ok)
            throw new Error(
              `Workspace authorization HTTP ${authorization.status}`,
            );
          const proof = (await authorization.json()) as {
            principalId?: string;
          };
          if (String(proof.principalId) !== JSON.parse(principal)[1])
            throw new Error("La sesión cambió.");
          if (closed || expected !== generation) return;
          await store.resumeAuthorization();
          coordinator.start();
        }
        await coordinator.syncNow(collection, force);
      };
      async function hasOfflineAccess() {
        if (closed || !current() || !session.checkOfflineLease) return false;
        try {
          // An already mounted editor can outlive another tab's change of
          // permissions, catalog grant or account. Recheck the exact replica.
          if (offline && navigator.onLine === false) {
            const lease = await offlineRecordsAccess(
              offline.tenantId,
              offline.collection,
            );
            if (lease?.scope !== scope) return false;
          } else await session.checkOfflineLease(principalId, permissions);
          const blocked = await store.authorizationError();
          return !closed && current() && !blocked;
        } catch {
          return false;
        }
      }
      const accessDenied = () =>
        Response.json(
          { error: "Offline access has expired." },
          { status: 403 },
        );
      const offlineTransport = createLocalTransport(
        store,
        async () =>
          Response.json(
            { error: "Connect to access this resource." },
            { status: 503 },
          ),
        async () => {},
      );
      const authorizationErrorOnOpen = await store
        .authorizationError()
        .catch((error) => {
          store.close();
          throw error;
        });
      if (expected !== generation || owner !== getSessionGeneration()) {
        store.close();
        throw new Error("La sesión cambió.");
      }
      const localTransport = createLocalTransport(
        store,
        network,
        syncNow,
        coordinator.requestSync,
        revalidatedMetadata,
        beginBootstrap,
      );
      const workspace = {
        authorizationErrorOnOpen,
        principalId,
        store,
        scope,
        transport: async (path: string, init?: RequestInit) => {
          if (navigator.onLine === false && !(await hasOfflineAccess()))
            return accessDenied();
          return localTransport(path, init);
        },
        async canOpenOfflineScreen(collection: string) {
          if (!(await hasOfflineAccess())) return false;
          const [definition, state] = await Promise.all([
            store.db.collections.get(collection),
            store.db.syncState.get(collection),
          ]);
          return (
            !closed &&
            expected === generation &&
            Boolean(
              definition &&
              definition.capability !== "remote" &&
              state?.hydrated,
            )
          );
        },
        offlineScreenTransport: async (path: string, init?: RequestInit) => {
          if (!(await hasOfflineAccess())) return accessDenied();
          return offlineTransport(path, init);
        },
        resolveBundle: async (mutationId: string, mode: "server" | "local") => {
          if (closed || expected !== generation)
            throw new Error("La sesión cambió.");
          await coordinator.resolveBundle(mutationId, mode);
        },
        requestSync: coordinator.requestSync,
        prepareCachedRecords,
        syncNow,
        close: () => {
          if (closed) return;
          closed = true;
          coordinator.stop();
          store.close();
          active.delete(workspace);
        },
      };
      active.add(workspace);
      if (authorizationErrorOnOpen) void syncNow().catch(() => undefined);
      else coordinator.start();
      // Do not block local boot on a server request. First uncached read waits for sync.
      return workspace;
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
