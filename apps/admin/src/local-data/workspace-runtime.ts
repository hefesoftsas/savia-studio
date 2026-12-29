import { PRINCIPAL_RELOAD_EVENT } from "@/auth/session-generation";
import { usesNativeRecordStorage } from "@savia/studio-shared/record-runtime";
import type { ApiClient } from "@/api/api-client";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import type { AuthPermissions, AuthSession } from "@/auth/auth-session";
import { isOfflineError } from "@/offline/offline-error";
import type { MetadataRead } from "./catalog-read";
import { openLocalStore } from "./store";
import { createSyncCoordinator } from "./sync";
import { createLocalTransport } from "./transport";
import type {
  CachedRecordsPreparation,
  OfflineRecordsAccess,
} from "./workspaces";

export {
  openLocalStore,
  createSyncCoordinator,
  createLocalTransport,
  usesNativeRecordStorage,
};

export type ActiveWorkspace = {
  close: () => void;
  scope: string;
  requestSync: () => void;
  store: Awaited<ReturnType<typeof openLocalStore>>;
};

type WorkspaceOpening = {
  apiBasePath: string;
  session: AuthSession;
  client: ApiClient;
  scope: string;
  principal: string;
  permissions: AuthPermissions;
  current: () => boolean;
  offline?: OfflineRecordsAccess;
  offlineRecordsAccess: (
    tenantId: number,
    collection: string,
  ) => Promise<OfflineRecordsAccess | undefined>;
  revalidatedMetadata: Map<string, MetadataRead>;
  active: Set<ActiveWorkspace>;
};

// Only opening a replica needs its database, sync and offline transports.
// The manager supplies a fresh session guard and owns the set of live stores.
export async function openWorkspace({
  apiBasePath,
  session,
  client,
  scope,
  principal,
  permissions,
  current,
  offline,
  offlineRecordsAccess,
  revalidatedMetadata,
  active,
}: WorkspaceOpening) {
  const store = await openLocalStore(scope);
  if (!current()) {
    store.close();
    throw new Error("La sesión cambió.");
  }
  let closed = false;
  const valid = () => !closed && current();
  const send = createEmbeddedTransport(client, apiBasePath);
  // A mounted plugin or background sync can outlive the account that opened
  // this replica. Never send work or accept a late reply across that boundary.
  const assertActive = () => {
    if (!valid()) throw new DOMException("La sesión cambió.", "AbortError");
  };
  const network: typeof send = async (path, init) => {
    assertActive();
    const response = await send(path, init);
    assertActive();
    return response;
  };
  const principalId = String(JSON.parse(principal)[1]);
  const coordinator = createSyncCoordinator(store, network, principalId);
  const opening = new Map<string, Promise<CachedRecordsPreparation>>();
  let verifiedOpening = false;
  const beginBootstrap = () => {
    const checked = verifiedOpening;
    verifiedOpening = false;
    const syncedDuringRequest = coordinator.watchFullSync();
    return () => valid() && (checked || syncedDuringRequest());
  };
  const hasCachedRecords = async (collection: string) => {
    if (!valid()) return false;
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
          valid() &&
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
    if (!valid()) return Promise.resolve("unavailable" as const);
    const pending = opening.get(collection);
    if (pending) return pending;
    const check = (async () => {
      if (
        navigator.onLine === false ||
        !navigator.locks ||
        !permissions.canReadDocuments ||
        !(await hasCachedRecords(collection)) ||
        !valid()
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
    if (!valid()) return;
    if (await store.authorizationError()) {
      // This is a real authenticated request for this tenant. Cached session
      // leases must never unlock a server-revoked replica.
      const authorization = await network("/api/local-sync/manifest");
      if (!authorization.ok)
        throw new Error(`Workspace authorization HTTP ${authorization.status}`);
      const proof = (await authorization.json()) as {
        principalId?: string;
      };
      if (String(proof.principalId) !== principalId)
        throw new Error("La sesión cambió.");
      if (!valid()) return;
      await store.resumeAuthorization();
      coordinator.start();
    }
    if (valid()) await coordinator.syncNow(collection, force);
  };
  async function hasOfflineAccess() {
    if (!valid() || !session.checkOfflineLease) return false;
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
      return valid() && !blocked;
    } catch {
      return false;
    }
  }
  const accessDenied = () =>
    Response.json({ error: "Offline access has expired." }, { status: 403 });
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
  if (!current()) {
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
      assertActive();
      if (navigator.onLine === false && !(await hasOfflineAccess()))
        return accessDenied();
      const response = await localTransport(path, init);
      assertActive();
      return response;
    },
    async canOpenOfflineScreen(collection: string) {
      if (!(await hasOfflineAccess())) return false;
      const [definition, state] = await Promise.all([
        store.db.collections.get(collection),
        store.db.syncState.get(collection),
      ]);
      return (
        valid() &&
        Boolean(
          definition && definition.capability !== "remote" && state?.hydrated,
        )
      );
    },
    offlineScreenTransport: async (path: string, init?: RequestInit) => {
      if (!(await hasOfflineAccess())) return accessDenied();
      const response = await offlineTransport(path, init);
      return valid() ? response : accessDenied();
    },
    resolveBundle: async (mutationId: string, mode: "server" | "local") => {
      if (!valid()) throw new Error("La sesión cambió.");
      await coordinator.resolveBundle(mutationId, mode);
    },
    requestSync: () => {
      if (valid()) coordinator.requestSync();
    },
    prepareCachedRecords,
    syncNow,
    close: () => {
      if (closed) return;
      closed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("savia:principal-changed", workspace.close);
        window.removeEventListener(PRINCIPAL_RELOAD_EVENT, workspace.close);
      }
      coordinator.stop();
      store.close();
      active.delete(workspace);
    },
  };
  if (typeof window !== "undefined") {
    window.addEventListener("savia:principal-changed", workspace.close);
    window.addEventListener(PRINCIPAL_RELOAD_EVENT, workspace.close);
  }
  active.add(workspace);
  if (authorizationErrorOnOpen) void syncNow().catch(() => undefined);
  else coordinator.start();
  // Do not block local boot on a server request. First uncached read waits for sync.
  return workspace;
}
