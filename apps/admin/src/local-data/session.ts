import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { UserIdentity } from "ra-core";
import type { AuthSession, AuthPermissions } from "@/auth/auth-session";
import { isOfflineError } from "@/offline/offline-error";

const LEASE_MS = 12 * 60 * 60 * 1000;
type Profile = {
  environment: string;
  identity: UserIdentity;
  permissions: AuthPermissions;
  expiresAt: number;
};
type ProfileRecord =
  | (Profile & { revocationId?: string })
  | { environment: string; revocationId: string };
type Metadata = { key: string; value: unknown };
interface SessionDb extends DBSchema {
  profiles: { key: string; value: ProfileRecord };
  metadata: { key: string; value: Metadata };
}

// Dexie version 1 uses native version 10. Keep the existing store names,
// key paths and version so older tabs can keep using the same offline lease.
let database: Promise<IDBPDatabase<SessionDb>> | undefined;
function db() {
  if (database) return database;
  const reset = () => {
    if (database === opening) database = undefined;
  };
  const opening = openDB<SessionDb>("savia-workspaces", 10, {
    upgrade(storage, previous) {
      if (previous === 0) {
        storage.createObjectStore("profiles", { keyPath: "environment" });
        storage.createObjectStore("metadata", { keyPath: "key" });
      }
    },
    blocking(_current, _next, event) {
      (event.target as IDBDatabase).close();
      reset();
    },
    terminated: reset,
  });
  database = opening;
  void opening.catch(reset);
  return opening;
}

// The revision check and replacement must share one read/write transaction.
// Returning the same record is a no-op. A missing replacement deletes it.
async function updateProfile(
  environment: string,
  change: (current: ProfileRecord | undefined) => ProfileRecord | undefined,
) {
  const storage = await db();
  const tx = storage.transaction("profiles", "readwrite");
  try {
    const current = await tx.store.get(environment);
    const next = change(current);
    if (next !== current) {
      if (next) await tx.store.put(next);
      else await tx.store.delete(environment);
    }
    await tx.done;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
}
export async function clearSessionCache(
  environment: string,
  expectedRevision?: string | null,
) {
  if (typeof indexedDB === "undefined") return;
  const update = (marker?: ProfileRecord) =>
    updateProfile(environment, (current) => {
      // A rejected check can revoke only the state it originally read.
      if (
        expectedRevision !== undefined &&
        (current?.revocationId ?? null) !== expectedRevision
      )
        return current;
      return marker;
    });
  try {
    // Replace the cached identity with a marker that other tabs can detect.
    await update({ environment, revocationId: crypto.randomUUID() });
  } catch {
    try {
      await update();
    } catch {
      /* Cache availability must not block logout. */
    }
  }
}

async function readProfileRecord(environment: string) {
  if (typeof indexedDB === "undefined") return undefined;
  try {
    return (await (await db()).get("profiles", environment)) ?? null;
  } catch {
    return undefined;
  }
}

class StaleLeaseError extends Error {
  constructor() {
    super("The authenticated session changed during the offline lease check.");
  }
}

type LeaseSnapshot = {
  started: number;
  // null represents an empty store and undefined means it could not be read.
  record: ProfileRecord | null | undefined;
};

function revisionOf(record: LeaseSnapshot["record"]) {
  return record === undefined ? undefined : (record?.revocationId ?? null);
}

// A startup proof can finish while the private UI is downloading. Match the
// persisted owner and revocation marker again before a renewal can claim it.
function verificationScope(record: LeaseSnapshot["record"]) {
  if (record === undefined) return undefined;
  return JSON.stringify([
    revisionOf(record),
    record && "identity" in record ? record.identity.id : null,
  ]);
}

export async function readVerificationScope(environment: string) {
  return verificationScope(await readProfileRecord(environment));
}

function wasRevoked(
  previous: LeaseSnapshot["record"],
  current: LeaseSnapshot["record"],
): boolean {
  return (
    previous !== undefined &&
    current !== undefined &&
    ((previous !== null && current === null) ||
      revisionOf(previous) !== revisionOf(current))
  );
}

export async function readWorkspaceMetadata<T>(
  key: string,
): Promise<T | undefined> {
  if (typeof indexedDB === "undefined") return;
  try {
    return (await (await db()).get("metadata", key))?.value as T | undefined;
  } catch {
    return undefined;
  }
}
export async function writeWorkspaceMetadata(key: string, value: unknown) {
  if (typeof indexedDB !== "undefined")
    try {
      await (await db()).put("metadata", { key, value });
    } catch {
      /* Metadata caching is best effort. */
    }
}
export async function removeWorkspaceMetadata(prefix: string) {
  if (typeof indexedDB !== "undefined")
    try {
      await (
        await db()
      ).delete("metadata", IDBKeyRange.bound(prefix, prefix + "\uffff"));
    } catch {
      /* Cleanup must not block authentication. */
    }
}
/** Clear this principal's cached Studio/plugin metadata, including transport scopes. */
export async function removeWorkspacePluginMetadata(principalScope: string) {
  if (typeof indexedDB === "undefined") return;
  try {
    const storage = await db();
    const keys = await storage.getAllKeys("metadata");
    const clear = keys.filter((key) => {
      if (key.startsWith(`${principalScope}:`)) return true;
      const suffix = [
        ":metadata:/api/objects",
        ":metadata:/api/extensions",
        ":objects",
      ].find((candidate) => key.endsWith(candidate));
      if (!suffix) return false;
      try {
        const transportScope = JSON.parse(key.slice(0, -suffix.length));
        return (
          Array.isArray(transportScope) && transportScope[0] === principalScope
        );
      } catch {
        return false;
      }
    });
    if (clear.length) {
      const tx = storage.transaction("metadata", "readwrite");
      await Promise.all([tx.done, ...clear.map((key) => tx.store.delete(key))]);
    }
  } catch {
    /* Metadata cleanup is best effort and must not block navigation. */
  }
}
/** Persist only an expiring offline workspace identity, never access/refresh tokens. */
export function createLocalSession(
  remote: AuthSession,
  environment: string,
  verifyRemote: (scope?: string) => Promise<void> = () => remote.checkSession(),
  onVerified?: (permissions: AuthPermissions) => void,
): AuthSession {
  let cached: Profile | undefined;
  let generation = 0;
  const assertCurrent = (started: number) => {
    if (started !== generation) throw new StaleLeaseError();
  };
  // Identity and permission consumers often mount together. Share only
  // reads started synchronously, never a settled lease or an offline recheck.
  let batch:
    | { generation: number; read: ReturnType<typeof readProfileRecord> }
    | undefined;
  const snapshot = async (): Promise<LeaseSnapshot> => {
    const started = generation;
    if (!batch || batch.generation !== started) {
      const entry = {
        generation: started,
        read: readProfileRecord(environment),
      };
      batch = entry;
      queueMicrotask(() => {
        if (batch === entry) batch = undefined;
      });
    }
    const record = await batch.read;
    assertCurrent(started);
    return { started, record };
  };
  const read = ({ started, record }: LeaseSnapshot) => {
    assertCurrent(started);
    // A missing record or revocation marker takes precedence over memory.
    if (record !== undefined)
      cached = record && "identity" in record ? record : undefined;
    if (!cached || cached.expiresAt <= Date.now())
      throw new Error(
        "Conecta para verificar tu acceso al espacio de trabajo.",
      );
    return cached;
  };
  let renewal: {
    revision: string | null | undefined;
    promise: Promise<void>;
  } | null = null;
  const invalidate = async (expectedRevision?: string | null) => {
    generation++;
    cached = undefined;
    renewal = null;
    await clearSessionCache(environment, expectedRevision);
  };
  const capture = async ({ started, record }: LeaseSnapshot) => {
    const [identity, permissions] = await Promise.all([
      remote.getIdentity(),
      remote.getPermissions(),
    ]);
    assertCurrent(started);
    const profile: Profile = {
      environment,
      identity,
      permissions,
      expiresAt: Date.now() + LEASE_MS,
    };
    if (record !== undefined)
      try {
        await updateProfile(environment, (current) => {
          if (wasRevoked(record, current ?? null)) throw new StaleLeaseError();
          return { ...profile, revocationId: current?.revocationId };
        });
      } catch (error) {
        if (error instanceof StaleLeaseError) throw error;
        /* Online authentication still succeeds without persistence. */
      }
    assertCurrent(started);
    cached = profile;
    try {
      onVerified?.(permissions);
    } catch {
      // Optional startup work cannot invalidate a verified session.
    }
  };
  const renewLease = async (scope: LeaseSnapshot) => {
    assertCurrent(scope.started);
    const revision = revisionOf(scope.record);
    if (!renewal || renewal.revision !== revision) {
      const pending = (async () => {
        await verifyRemote(verificationScope(scope.record));
        assertCurrent(scope.started);
        await capture(scope);
      })().finally(() => {
        if (renewal?.promise === pending) renewal = null;
      });
      renewal = { revision, promise: pending };
    }
    await renewal.promise;
    assertCurrent(scope.started);
  };
  const ensureLease = async (scope: LeaseSnapshot) => {
    try {
      read(scope);
    } catch {
      await renewLease(scope);
    }
  };
  const fallback = async <T>(
    action: (scope: LeaseSnapshot) => Promise<T>,
    pick: (profile: Profile) => T,
  ): Promise<T> => {
    const scope = await snapshot();
    try {
      const result = await action(scope);
      assertCurrent(scope.started);
      return result;
    } catch (error) {
      if (scope.started !== generation || error instanceof StaleLeaseError)
        throw error;
      if (!isOfflineError(error)) {
        await invalidate(revisionOf(scope.record));
        throw error;
      }
      const record = await readProfileRecord(environment);
      if (wasRevoked(scope.record, record)) throw new StaleLeaseError();
      return pick(read({ started: scope.started, record }));
    }
  };
  return {
    login: (destination) => remote.login(destination),
    checkOfflineLease: async (principalId) => {
      const scope = await snapshot();
      if (String(read(scope).identity.id) !== principalId)
        throw new Error("La sesión cambió.");
    },
    getAuthorizeUrl: () => remote.getAuthorizeUrl(),
    getAccessToken: () => remote.getAccessToken(),
    handleCallback: async () => {
      const scope = await snapshot();
      const result = await remote.handleCallback();
      await renewLease(scope);
      return result;
    },
    checkSession: async () => {
      await fallback(
        async (scope) => {
          await remote.checkSession();
          await renewLease(scope);
        },
        () => undefined,
      );
    },
    getIdentity: () =>
      fallback(
        async (scope) => {
          await ensureLease(scope);
          return remote.getIdentity();
        },
        (p) => p.identity,
      ),
    getPermissions: () =>
      fallback(
        async (scope) => {
          await ensureLease(scope);
          return remote.getPermissions();
        },
        (p) => p.permissions,
      ),
    clearSession: async () => {
      await invalidate();
      await remote.clearSession();
    },
    logout: async () => {
      await invalidate();
      return remote.logout();
    },
  };
}
