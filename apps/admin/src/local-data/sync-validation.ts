import type { CollectionManifest, PullBatch } from "./contracts";

type SyncManifest = {
  collections: CollectionManifest[];
  principalId?: string;
  policyRevision?: number;
  policyScope?: string;
};

function validName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function positiveVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** A malformed catalog must never invalidate the preceding complete replica. */
export function validateManifest(manifest: SyncManifest) {
  if (
    !Array.isArray(manifest?.collections) ||
    (manifest.policyRevision !== undefined &&
      (!Number.isSafeInteger(manifest.policyRevision) ||
        manifest.policyRevision < 0)) ||
    (manifest.policyScope !== undefined && !validName(manifest.policyScope))
  )
    throw new Error("Invalid local sync manifest");
  const names = new Set<string>();
  for (const item of manifest.collections) {
    if (
      !validName(item?.name) ||
      names.has(item.name) ||
      !item.object ||
      typeof item.object !== "object" ||
      Array.isArray(item.object) ||
      !["read-write", "read-only", "remote"].includes(item.capability) ||
      !positiveVersion(item.schemaVersion) ||
      (item.latestSequence !== undefined &&
        (!Number.isSafeInteger(item.latestSequence) || item.latestSequence < 0))
    )
      throw new Error("Invalid local sync collection");
    names.add(item.name);
  }
  return manifest;
}

/** Some projections include a tombstone and its ID in the same page. */
export function validatePage(batch: PullBatch) {
  if (
    !validName(batch?.cursor) ||
    typeof batch.hasMore !== "boolean" ||
    (batch.reset !== undefined && typeof batch.reset !== "boolean") ||
    !Array.isArray(batch.documents) ||
    !batch.documents.every(
      (row) =>
        validName(row?.id) &&
        (row._version === undefined || positiveVersion(row._version)),
    ) ||
    (batch.removedIds !== undefined &&
      (!Array.isArray(batch.removedIds) || !batch.removedIds.every(validName)))
  )
    throw new Error("Invalid local sync page");
}

export function validateAcknowledgement(
  record: { id: string; _version?: number } | null | undefined,
  id: string,
) {
  // Dependent writes use the acknowledged version as their new base.
  if (record?.id !== id || !positiveVersion(record._version))
    throw new Error("Invalid record acknowledgement");
}
