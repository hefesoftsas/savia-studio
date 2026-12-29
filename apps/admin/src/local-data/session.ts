import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  StaleIdentityError,
  type AuthSession,
  type SaviaUserIdentity,
  type AuthPermissions,
} from "../auth/auth-session";
import type { BeginWorkspaceCheck } from "@/api/tenant-workspaces-client";
import { isOfflineError } from "@/offline/offline-error";

const LEASE_MS = 12 * 60 * 60 * 1000;
type Profile = {
  environment: string;
  identity: SaviaUserIdentity;
  permissions: AuthPermissions;
  expiresAt: number;
  revocationId?: string;
  studio?: { ids: number[]; checkedAt: number; expiresAt: number };
};
type ProfileRecord = Profile | { environment: string; revocationId: string };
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
  expectedScope?: string,
) {
  if (typeof indexedDB === "undefined") return;
  const update = (marker?: ProfileRecord) =>
    updateProfile(environment, (current) => {
      // A rejected check can revoke only the state it originally read.
      if (
        (expectedRevision !== undefined &&
          (current?.revocationId ?? null) !== expectedRevision) ||
        (expectedScope !== undefined &&
          verificationScope(current ?? null) !== expectedScope)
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

function sameOwner(
  record: ProfileRecord | undefined,
  profile: Profile,
): record is Profile {
  return Boolean(
    record &&
    "identity" in record &&
    record.revocationId === profile.revocationId &&
    record.identity.id === profile.identity.id &&
    JSON.stringify(record.permissions) === JSON.stringify(profile.permissions),
  );
}

function adminTenants(permissions: AuthPermissions) {
  return new Set(
    permissions.memberships
      .filter(
        (member) =>
          member.role === "tenant_admin" || member.role === "agency_admin",
      )
      .map((member) => member.tenantId ?? member.agencyId),
  );
}

export async function offlineStudioLease(
  environment: string,
  tenantId: number,
) {
  const record = await readProfileRecord(environment);
  if (
    !record ||
    !("identity" in record) ||
    record.identity.impersonation ||
    !record.studio?.ids.includes(tenantId)
  )
    return;
  const expiresAt = Math.min(record.expiresAt, record.studio.expiresAt);
  const { permissions } = record;
  if (
    !(expiresAt > Date.now()) ||
    !permissions.canReadDocuments ||
    !adminTenants(permissions).has(tenantId)
  )
    return;
  return { principalId: String(record.identity.id), permissions, expiresAt };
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

// Tabs entering the same view must agree on the marker. Keep the session
// identifier itself, the target and all permissions out of browser storage.
async function impersonationRevision(sessionId: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(sessionId),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// A startup proof can finish while the private UI is downloading. Match the
// persisted owner and revocation marker again before a renewal can claim it.
function verificationScope(record: LeaseSnapshot["record"]) {
  if (record === undefined) return undefined;
  return JSON.stringify([
    revisionOf(record),
    record && "identity" in record ? record.identity.id : null,
    record && "identity" in record ? record.permissions : null,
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
      verificationScope(previous) !== verificationScope(current))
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
): AuthSession & {
  beginWorkspaceCheck: BeginWorkspaceCheck;
} {
  let cached: Profile | undefined;
  let verified: Profile | undefined;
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
    if (
      !cached ||
      cached.identity.impersonation ||
      cached.expiresAt <= Date.now()
    )
      throw new Error(
        "Conecta para verificar tu acceso al espacio de trabajo.",
      );
    return cached;
  };
  let renewal: {
    scope: string | undefined;
    promise: Promise<void>;
  } | null = null;
  const invalidate = async (expected?: LeaseSnapshot) => {
    generation++;
    cached = undefined;
    verified = undefined;
    renewal = null;
    await clearSessionCache(
      environment,
      revisionOf(expected?.record),
      verificationScope(expected?.record),
    );
  };
  const capture = async ({ started, record }: LeaseSnapshot) => {
    const [identity, permissions] = await Promise.all([
      remote.getIdentity({ waitForAvatar: false }),
      remote.getPermissions(),
    ]);
    assertCurrent(started);
    // Impersonation is revocable on the server. Keep its proof in this
    // document only and replace any previous offline identity with a marker.
    const impersonation = (identity as SaviaUserIdentity).impersonation;
    const profile: Profile = {
      environment,
      identity,
      permissions,
      expiresAt: impersonation
        ? Date.parse(impersonation.expiresAt)
        : Date.now() + LEASE_MS,
      revocationId: impersonation
        ? await impersonationRevision(impersonation.sessionId)
        : record?.revocationId,
    };
    assertCurrent(started);
    if (record !== undefined)
      try {
        await updateProfile(environment, (current) => {
          // Two tabs may provision the same account together. A late
          // response from a different owner or policy must not replace it.
          if (
            impersonation &&
            current &&
            !("identity" in current) &&
            current.revocationId === profile.revocationId
          )
            return current;
          if (
            wasRevoked(record, current ?? null) &&
            !sameOwner(current, profile)
          )
            throw new StaleLeaseError();
          if (impersonation)
            return { environment, revocationId: profile.revocationId! };
          // Renewing the identity alone cannot extend the catalog proof.
          if (sameOwner(current, profile)) profile.studio = current.studio;
          return profile;
        });
      } catch (error) {
        if (error instanceof StaleLeaseError) throw error;
        /* Online authentication still succeeds without persistence. */
      }
    assertCurrent(started);
    cached = impersonation ? undefined : profile;
    verified = profile;
    try {
      onVerified?.(permissions);
    } catch {
      // Optional startup work cannot invalidate a verified session.
    }
  };
  const renewLease = async (scope: LeaseSnapshot) => {
    assertCurrent(scope.started);
    const key = verificationScope(scope.record);
    if (!renewal || renewal.scope !== key) {
      const pending = (async () => {
        await verifyRemote(key);
        assertCurrent(scope.started);
        await capture(scope);
      })().finally(() => {
        if (renewal?.promise === pending) renewal = null;
      });
      renewal = { scope: key, promise: pending };
    }
    await renewal.promise;
    assertCurrent(scope.started);
  };
  const ensureLease = async (scope: LeaseSnapshot) => {
    // Permission and profile consumers can mount before checkAuth on a warm
    // restart. Join the same scoped verification instead of racing it with
    // a second identity request, even when a prior lease has time left.
    if (renewal || remote.needsIdentityVerification) return renewLease(scope);
    if (
      verified?.identity.impersonation &&
      verified.expiresAt > Date.now() &&
      (scope.record === undefined ||
        scope.record?.revocationId === verified.revocationId)
    )
      return;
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
      if (
        scope.started !== generation ||
        error instanceof StaleLeaseError ||
        error instanceof StaleIdentityError
      )
        throw error;
      const record = await readProfileRecord(environment);
      assertCurrent(scope.started);
      if (wasRevoked(scope.record, record)) throw new StaleLeaseError();
      if (!isOfflineError(error)) {
        await invalidate(scope);
        throw error;
      }
      return pick(read({ started: scope.started, record }));
    }
  };
  return {
    beginWorkspaceCheck: () => {
      const owner = cached;
      if (!owner || !owner.permissions.canReadDocuments) return;
      const eligible = adminTenants(owner.permissions);
      if (!eligible.size) return;
      const started = generation;
      const checkedAt = Date.now();
      const verifiedUntil =
        verified && sameOwner(owner, verified)
          ? Math.min(verified.expiresAt, owner.expiresAt)
          : 0;
      return async (ids) => {
        const allowed = ids.filter((id) => eligible.has(id));
        // Compare again inside the write transaction. A late result cannot
        // reinstate a logged-out owner or supersede a newer denial in another tab.
        const applies = (
          current: ProfileRecord | undefined,
        ): current is Profile =>
          generation === started &&
          sameOwner(current, owner) &&
          (!current.studio || current.studio.checkedAt <= checkedAt);
        await updateProfile(environment, (current) => {
          if (!applies(current)) return current;
          const existing = current.studio;
          const grant =
            verifiedUntil > checkedAt &&
            (!existing || existing.checkedAt < checkedAt);
          return {
            ...current,
            studio: {
              checkedAt,
              ids: grant
                ? allowed
                : allowed.filter((id) => existing?.ids.includes(id)),
              expiresAt: grant ? verifiedUntil : (existing?.expiresAt ?? 0),
            },
          };
        }).catch(async () => {
          // A failed cache update must not leave an older grant usable.
          await updateProfile(environment, (current) =>
            applies(current) ? { ...current, studio: undefined } : current,
          ).catch(() => undefined);
        });
      };
    },
    get workspaceNavigationPending() {
      return remote.workspaceNavigationPending;
    },
    login: (destination) => remote.login(destination),
    checkOfflineLease: async (principalId, permissions) => {
      const profile = read(await snapshot());
      if (
        String(profile.identity.id) !== principalId ||
        (permissions &&
          JSON.stringify(profile.permissions) !== JSON.stringify(permissions))
      )
        throw new Error("La sesión cambió.");
    },
    getAuthorizeUrl: () => remote.getAuthorizeUrl(),
    getAccessToken: () => remote.getAccessToken(),
    handleCallback: async () => {
      const scope = await snapshot();
      const result = await remote.handleCallback();
      if (
        result?.returnOrigin &&
        result.returnOrigin !== window.location.origin
      )
        return result;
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
    getIdentity: (options) =>
      fallback(
        async (scope) => {
          await ensureLease(scope);
          return remote.getIdentity(options);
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
