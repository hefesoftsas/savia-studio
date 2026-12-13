import Dexie from "dexie";
import type { AuthSession } from "@/auth/auth-session";
import type { ApiClient } from "@/api/api-client";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import type { openLocalStore } from "./store";
import {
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
const revalidatedWorkspaceMetadata = new Map<string, number>();

export function createWorkspaceManager(
  session: AuthSession,
  client: ApiClient,
  environment: string,
) {
  const active = new Set<{
    close: () => void;
    store: Awaited<ReturnType<typeof openLocalStore>>;
  }>();
  let generation = 0;
  const principalScope = async () => {
    const identity = await session.getIdentity();
    return JSON.stringify([environment, String(identity.id)]);
  };
  return {
    async cachedMetadata<T>(name: string, load: () => Promise<T>): Promise<T> {
      const scope = await principalScope();
      const key = `${scope}:${name}`;
      const saved = await readWorkspaceMetadata<T>(key);
      if (saved !== undefined) {
        const lastRevalidated = revalidatedWorkspaceMetadata.get(key) ?? 0;
        if (
          navigator.onLine !== false &&
          Date.now() - lastRevalidated > 60_000
        ) {
          revalidatedWorkspaceMetadata.set(key, Date.now());
          void load()
            .then((value) => writeWorkspaceMetadata(key, value))
            .catch(() => undefined);
        }
        return saved;
      }
      try {
        const value = await load();
        await writeWorkspaceMetadata(key, value);
        return value;
      } catch (error) {
        if (isOfflineError(error) && saved !== undefined) return saved;
        throw error;
      }
    },
    async open(apiBasePath: string) {
      const expected = generation;
      const authorization = principalScope().then(async (principal) => ({
        principal,
        permissions: await session.getPermissions(),
      }));
      const [{ principal, permissions }, runtime] = await Promise.all([
        authorization,
        loadLocalWorkspaceRuntime(),
      ]);
      // Permission changes create a new authorized scope; old data is never reused.
      const scope = JSON.stringify([principal, apiBasePath, permissions]);
      const { openLocalStore, createSyncCoordinator, createLocalTransport } =
        runtime;
      const store = await openLocalStore(scope);
      if (expected !== generation) {
        store.close();
        throw new Error("La sesión cambió.");
      }
      const network = createEmbeddedTransport(client, apiBasePath);
      const coordinator = createSyncCoordinator(
        store,
        network,
        String(JSON.parse(principal)[1]),
      );
      let closed = false;
      const opening = new Map<string, Promise<CachedRecordsPreparation>>();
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
              state?.hydrated,
            );
          },
        );
      };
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
                resolve(
                  (await hasCachedRecords(collection))
                    ? "ready"
                    : "invalidated",
                );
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
        if (closed || expected !== generation || !session.checkOfflineLease)
          return false;
        try {
          await session.checkOfflineLease(String(JSON.parse(principal)[1]));
          return (
            !closed &&
            expected === generation &&
            !(await store.authorizationError())
          );
        } catch {
          return false;
        }
      }
      const offlineTransport = createLocalTransport(
        store,
        async () =>
          Response.json(
            { error: "Connect to access this resource." },
            { status: 503 },
          ),
        async () => {},
      );
      const workspace = {
        store,
        scope,
        transport: createLocalTransport(
          store,
          network,
          syncNow,
          coordinator.requestSync,
        ),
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
          if (!(await hasOfflineAccess()))
            return Response.json(
              { error: "Offline access has expired." },
              { status: 403 },
            );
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
      if (await store.authorizationError())
        void syncNow().catch(() => undefined);
      else coordinator.start();
      // Do not block local boot on a server request. First uncached read waits for sync.
      return workspace;
    },
    async clear() {
      generation++;
      for (const workspace of active) workspace.close();
      if (typeof indexedDB === "undefined") return;
      // Outboxes remain scoped and inaccessible to other principals. Never delete unsent work.
      for (const name of await Dexie.getDatabaseNames().catch(() => [])) {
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
      await removeWorkspacePluginMetadata(scope);
    },
  };
}
