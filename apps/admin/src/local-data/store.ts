import {
  enqueueBundle,
  enqueueBundleWithInput,
  acknowledgeBundle,
  resolveBundle,
  pendingBundle,
} from "./bundle-store";
import type {
  RelatedRecordBundle,
  RelatedRecordBundleReceipt,
} from "@savia/studio-shared/related-records";
import type {
  RelationDefinition,
  RecordRelationGroup,
} from "@savia/studio-shared/relations";
import Dexie, {
  liveQuery,
  rangesOverlap,
  RangeSet,
  type ObservabilitySet,
} from "dexie";
import type { StudioRecord } from "@savia/studio-shared/metadata";
import { createRecordSortKeys } from "./query";
import { LocalDatabase } from "./database";
import { SyncAuthorizationError, type SyncAccess } from "./contracts";
import type {
  CollectionManifest,
  LocalStatus,
  Mutation,
  PullBatch,
} from "./contracts";

const PULL_WRITE_SIZE = 50;

function indexFields(metadata?: CollectionManifest) {
  const fields = metadata?.object?.config?.fields ?? {};
  const names = Object.keys(fields);
  const relations = names.filter(
    (name) => typeof fields[name]?.config?.relation === "string",
  );
  return { names, relations };
}

function sameFieldNames(before: string[], after: string[]) {
  if (before.length !== after.length) return false;
  const names = new Set(before);
  return after.every((name) => names.has(name));
}

export class LocalDeleteConflict extends Error {}

type BundleReceiptObserver = {
  receive: (receipt: RelatedRecordBundleReceipt) => void;
  signal: AbortSignal;
  unsubscribe: () => void;
  active: boolean;
};

function overlay(
  document: StudioRecord | undefined,
  mutation: Mutation,
): StudioRecord {
  const now = new Date().toISOString();
  return {
    ...(document ?? { id: mutation.id, created_at: now, updated_at: now }),
    ...mutation.data,
    id: mutation.id,
    updated_at: now,
    ...(mutation.action === "delete" ? { deleted_at: now } : {}),
  };
}
export class LocalStore {
  readonly db: LocalDatabase;
  private bundleReceiptObservers = new Map<
    string,
    Set<BundleReceiptObserver>
  >();
  private syncError?: string;
  private syncing = false;
  private editingUntil = 0;

  // Only this replica competes with the editor for IndexedDB write access.
  // An idle editor must not slow the remainder of an initial download.
  noteRecordEdit() {
    this.editingUntil = performance.now() + 1500;
  }
  get editingRecord() {
    return performance.now() < this.editingUntil;
  }
  setSyncing(value: boolean) {
    if (this.syncing === value) return;
    this.syncing = value;
    for (const listener of this.listeners) listener();
  }
  private listeners = new Set<() => void>();
  get hasSyncError() {
    return Boolean(this.syncError);
  }
  setSyncError(message?: string) {
    if (this.syncError === message) return;
    this.syncError = message;
    for (const listener of this.listeners) listener();
  }
  constructor(readonly scope: string) {
    this.db = new LocalDatabase(scope);
  }
  async row(
    collection: string,
    document: StudioRecord,
    manifest?: CollectionManifest,
  ) {
    const metadata = manifest ?? (await this.db.collections.get(collection));
    return this.indexRow(collection, document, indexFields(metadata));
  }
  private indexRow(
    collection: string,
    document: StudioRecord,
    fields: ReturnType<typeof indexFields>,
  ) {
    return {
      collection,
      id: document.id,
      document,
      sortKeys: createRecordSortKeys(
        collection,
        document,
        fields.names,
        fields.relations,
      ),
    };
  }
  /** Must be called within the same read-write transaction as the record change. */
  async touch(collection: string) {
    const prior = await this.db.syncState.get(collection);
    await this.db.syncState.put({
      collection,
      hydrated: false,
      ...prior,
      dataRevision: crypto.randomUUID(),
    });
  }
  async get(collection: string, id: string) {
    return (await this.db.records.get([collection, id]))?.document;
  }
  enqueueBundle(
    collection: string,
    input: RelatedRecordBundle,
    definitions: RelationDefinition[],
    mutationId: string,
  ) {
    return enqueueBundle(this, collection, input, definitions, mutationId);
  }
  enqueueBundleWithInput(
    collection: string,
    input: RelatedRecordBundle,
    definitions: RelationDefinition[],
    mutationId: string,
  ) {
    return enqueueBundleWithInput(
      this,
      collection,
      input,
      definitions,
      mutationId,
    );
  }
  acknowledgeBundle(mutation: Mutation, result: RelatedRecordBundleReceipt) {
    return acknowledgeBundle(this, mutation, result).then((acknowledged) => {
      if (acknowledged) this.deliverBundleReceipt(mutation.mutationId, result);
    });
  }
  observeBundleReceipt(
    mutationId: string,
    receive: (receipt: RelatedRecordBundleReceipt) => void,
    signal: AbortSignal,
  ): () => void {
    let observer: BundleReceiptObserver | undefined;
    const unsubscribe = () => {
      if (!observer?.active) return;
      observer.active = false;
      signal.removeEventListener("abort", unsubscribe);
      const observers = this.bundleReceiptObservers.get(mutationId);
      observers?.delete(observer);
      if (observers?.size === 0) this.bundleReceiptObservers.delete(mutationId);
    };
    if (signal.aborted) return unsubscribe;
    observer = { receive, signal, unsubscribe, active: true };
    let observers = this.bundleReceiptObservers.get(mutationId);
    if (!observers) {
      observers = new Set();
      this.bundleReceiptObservers.set(mutationId, observers);
    }
    observers.add(observer);
    signal.addEventListener("abort", unsubscribe, { once: true });
    if (signal.aborted) unsubscribe();
    return unsubscribe;
  }
  private deliverBundleReceipt(
    mutationId: string,
    receipt: RelatedRecordBundleReceipt,
  ) {
    const observers = this.bundleReceiptObservers.get(mutationId);
    if (!observers) return;
    this.bundleReceiptObservers.delete(mutationId);
    for (const observer of [...observers]) {
      if (!observer.active || observer.signal.aborted) {
        observer.unsubscribe();
        continue;
      }
      observer.unsubscribe();
      try {
        const delivered = observer.receive(structuredClone(receipt)) as unknown;
        if (
          delivered &&
          typeof (delivered as { then?: unknown }).then === "function"
        )
          void Promise.resolve(delivered).catch(() => undefined);
      } catch {
        // Receipt observers are transient UI handoffs; they cannot undo an ACK.
      }
    }
  }
  getPendingBundle(collection: string, id: string) {
    return pendingBundle(this, collection, id);
  }
  resolveBundle(
    mutationId: string,
    mode: "server" | "local",
    masters: Array<{
      collection: string;
      id: string;
      document: StudioRecord | null;
    }>,
    groups: RecordRelationGroup[],
  ) {
    return resolveBundle(this, mutationId, mode, masters, groups);
  }
  async mutate(
    collection: string,
    action: Exclude<Mutation["action"], "bundle">,
    id: string,
    data?: Record<string, unknown>,
    baseVersion?: number,
  ) {
    return (
      await this.mutateWithReceipt(collection, action, id, data, baseVersion)
    ).data;
  }
  async mutateWithReceipt(
    collection: string,
    action: Exclude<Mutation["action"], "bundle">,
    id: string,
    data?: Record<string, unknown>,
    baseVersion?: number | null,
  ) {
    return this.db.transaction(
      "rw",
      [this.db.records, this.db.syncState, this.db.outbox, this.db.collections],
      async () => {
        const metadata = await this.db.collections.get(collection);
        if (metadata?.capability !== "read-write")
          throw new Error("Collection is not writable locally");
        // Queue independent reads together inside the authorized transaction.
        const [bundle, current, last] = await Promise.all([
          this.getPendingBundle(collection, id),
          this.get(collection, id),
          this.db.outbox.orderBy("sequence").last(),
        ]);
        if (bundle)
          throw new Error(
            "This record belongs to a pending bundle; synchronize or resolve it first",
          );
        // Null means the editor saw an unversioned local draft. Check inside
        // the write transaction in case synchronization just confirmed it.
        if (
          baseVersion === null &&
          (!current || current._version != null || current.deleted_at != null)
        )
          throw new LocalDeleteConflict(
            "The record changed. Reload before deleting.",
          );
        const mutation: Mutation = {
          mutationId: crypto.randomUUID(),
          collection,
          id,
          action,
          data,
          baseVersion: baseVersion ?? current?._version,
          sequence: (last?.sequence ?? 0) + 1,
          before: current,
          state: "pending",
        };
        const document = overlay(current, mutation);
        await this.db.records.put(
          this.indexRow(collection, document, indexFields(metadata)),
        );
        await this.db.outbox.add(mutation);
        await this.touch(collection);
        return { data: document, mutationId: mutation.mutationId };
      },
    );
  }
  /** Check previously remote collections too, in case an older tab wrote
   * after a downgrade. Only issue deletes for indexes that still have rows. */
  private async hideInactiveCollections(names: string[]) {
    const { records, linkSnapshots, syncState, outbox } = this.db;
    const [withRows, withLinks, states, drafts] = await Promise.all([
      records.where("collection").anyOf(names).uniqueKeys(),
      linkSnapshots.where("collection").anyOf(names).uniqueKeys(),
      syncState.where("collection").anyOf(names).primaryKeys(),
      outbox.where("collection").anyOf(names).toArray(),
    ]);
    const error =
      "Collection access revoked or moved to remote; local edits retained";
    for (const mutation of drafts) {
      // A bundle already carries every projected document. The bundle pass
      // checks all member permissions and records a single consistent error.
      if (mutation.bundle || mutation.quarantined) continue;
      const localSnapshot = withRows.includes(mutation.collection)
        ? await this.get(mutation.collection, mutation.id)
        : undefined;
      if (
        localSnapshot ||
        mutation.state !== "error" ||
        mutation.error !== error
      )
        await outbox.update(mutation.mutationId, {
          ...(localSnapshot ? { localSnapshot } : {}),
          state: "error",
          error,
        });
    }
    for (const name of withRows)
      await records.where("collection").equals(name).delete();
    for (const name of withLinks)
      await linkSnapshots.where("collection").equals(name).delete();
    if (states.length) await syncState.bulkDelete(states);
  }
  async syncAccess(): Promise<SyncAccess> {
    const [authorization, policy] = await this.db.syncState.bulkGet([
      "$authorization",
      "$policy",
    ]);
    if (authorization?.authorizationError)
      throw new SyncAuthorizationError(authorization.authorizationError);
    return {
      generation: authorization?.dataRevision ?? policy?.dataRevision,
      policyIdentity: policy?.policyIdentity,
    };
  }

  private async checkSyncAccess(expected: SyncAccess) {
    const current = await this.syncAccess();
    if (
      expected.generation !== current.generation ||
      expected.policyIdentity !== current.policyIdentity
    )
      throw new Error(
        "Local sync access changed while the request was in flight",
      );
  }

  async refreshManifest(
    collections: CollectionManifest[],
    update?: {
      expected: SyncAccess;
      policyIdentity?: string;
    },
  ) {
    return this.db.transaction(
      "rw",
      [
        this.db.collections,
        this.db.records,
        this.db.syncState,
        this.db.outbox,
        this.db.conflicts,
        this.db.linkSnapshots,
      ],
      async () => {
        // The scope check, any policy reset and the replacement catalog
        // must commit together. A late manifest must never clear a denial.
        let access = update?.expected;
        if (update) {
          await this.checkSyncAccess(update.expected);
          if (
            update.policyIdentity !== undefined &&
            update.policyIdentity !== update.expected.policyIdentity
          ) {
            await this.acceptPolicy(update.policyIdentity);
            access = await this.syncAccess();
          }
        }
        const changed = new Set<string>();
        const priorCollections = new Map(
          (await this.db.collections.toArray()).map((c) => [c.name, c]),
        );
        const names = new Set(
          collections
            .filter((c) => c.capability !== "remote")
            .map((c) => c.name),
        );
        const incoming = new Map(collections.map((c) => [c.name, c]));
        const inactive = [...priorCollections.keys()].filter(
          (name) => !names.has(name),
        );
        if (inactive.length) await this.hideInactiveCollections(inactive);
        // Keep the authorization and draft checks in this transaction even
        // when an unchanged server manifest needs no IndexedDB writes.
        const removed = [...priorCollections.keys()].filter(
          (name) => !incoming.has(name),
        );
        const updated = [...incoming.values()].filter(
          (collection) =>
            JSON.stringify(priorCollections.get(collection.name)) !==
            JSON.stringify(collection),
        );
        if (removed.length) await this.db.collections.bulkDelete(removed);
        if (updated.length) await this.db.collections.bulkPut(updated);
        for (const collection of updated) {
          const prior = priorCollections.get(collection.name);
          if (!prior || collection.capability === "remote") continue;
          // Only field names and relation membership affect stored sort keys.
          const before = indexFields(prior);
          const { names: fields, relations } = indexFields(collection);
          if (
            !sameFieldNames(before.names, fields) ||
            !sameFieldNames(before.relations, relations)
          ) {
            const reindexed = await this.db.records
              .where("collection")
              .equals(collection.name)
              .modify((row) => {
                row.sortKeys = createRecordSortKeys(
                  collection.name,
                  row.document,
                  fields,
                  relations,
                );
              });
            if (reindexed) changed.add(collection.name);
          }
        }
        if (await this.db.outbox.count())
          await this.restoreManifestDrafts(
            priorCollections,
            incoming,
            names,
            changed,
          );
        for (const collection of changed) await this.touch(collection);
        return access;
      },
    );
  }
  /** Shares the manifest transaction, including availability and policy checks. */
  private async restoreManifestDrafts(
    priorCollections: Map<string, CollectionManifest>,
    incoming: Map<string, CollectionManifest>,
    names: Set<string>,
    changed: Set<string>,
  ) {
    // Ordinary snapshots are created only when a collection loses local
    // access, or when authorization clears the entire catalog. Both changes
    // and the matching restoration are atomic with the catalog update.
    const restored = [...names].filter((name) => {
      const prior = priorCollections.get(name);
      return !prior || prior.capability === "remote";
    });
    const bundles = await this.db.outbox
      .where("action")
      .equals("bundle")
      .toArray();
    for (const mutation of bundles) {
      if (!mutation.bundle || mutation.quarantined) continue;
      const { members, groups } = mutation.bundle;
      const visible = members.filter((member) => names.has(member.collection));
      // An older client may have lost a projection. Repair it, but do
      // not rewrite unchanged drafts or invalidate their cached queries.
      for (let start = 0; start < visible.length; start += PULL_WRITE_SIZE) {
        const batch = visible.slice(start, start + PULL_WRITE_SIZE);
        const rows = await this.db.records.bulkGet(
          batch.map((m) => [m.collection, m.id]),
        );
        const missing = batch.filter(
          (m, i) =>
            JSON.stringify(rows[i]?.document) !== JSON.stringify(m.document),
        );
        if (missing.length) {
          await this.db.records.bulkPut(
            missing.map((m) =>
              this.indexRow(
                m.collection,
                m.document,
                indexFields(incoming.get(m.collection)),
              ),
            ),
          );
          for (const member of missing) changed.add(member.collection);
        }
      }
      if (names.has(mutation.collection)) {
        const key: [string, string] = [mutation.collection, mutation.id];
        const links = await this.db.linkSnapshots.get(key);
        if (JSON.stringify(links?.groups) !== JSON.stringify(groups))
          await this.db.linkSnapshots.put({
            collection: mutation.collection,
            id: mutation.id,
            groups,
          });
      }
      const error = "Bundle collection access revoked; local edits retained";
      if (
        (mutation.state !== "error" || mutation.error !== error) &&
        members.some(
          (member) =>
            incoming.get(member.collection)?.capability !== "read-write",
        )
      )
        await this.db.outbox.update(mutation.mutationId, {
          state: "error",
          error,
        });
    }
    if (restored.length) {
      const drafts = await this.db.outbox
        .where("collection")
        .anyOf(restored)
        .toArray();
      for (const mutation of drafts) {
        if (mutation.quarantined || !mutation.localSnapshot) continue;
        await this.db.records.put(
          this.indexRow(
            mutation.collection,
            mutation.localSnapshot,
            indexFields(incoming.get(mutation.collection)),
          ),
        );
        changed.add(mutation.collection);
        await this.db.outbox.update(mutation.mutationId, {
          localSnapshot: undefined,
        });
      }
    }
  }
  /** Run inside the pull transaction. A bundle can be owned by a different
   * collection, so the parent index alone cannot protect its children. */
  private async protectLocalEdits(
    collection: string,
    documents: StudioRecord[],
    removed: Set<string>,
  ) {
    const { outbox, records, conflicts, linkSnapshots } = this.db;
    const [direct, bundles] = await Promise.all([
      outbox.where("collection").equals(collection).toArray(),
      outbox.where("action").equals("bundle").toArray(),
    ]);
    const pending = [
      ...direct,
      ...bundles.filter((m) => m.collection !== collection),
    ].filter((m) => !m.quarantined);
    const idsFor = (entries: Mutation[]) => {
      const ids = new Set<string>();
      for (const entry of entries) {
        if (entry.collection === collection) ids.add(entry.id);
        for (const member of entry.bundle?.members ?? [])
          if (member.collection === collection) ids.add(member.id);
      }
      return ids;
    };
    const protectedIds = idsFor(pending);
    if (!protectedIds.size) return protectedIds;

    // Compare all protected projections before rolling back any bundle.
    const overlapping = documents.filter(
      (row) => protectedIds.has(row.id) && !removed.has(row.id),
    );
    const revoked = new Set(removed);
    if (overlapping.length) {
      const previous = await records.bulkGet(
        overlapping.map((row) => [collection, row.id]),
      );
      overlapping.forEach((row, index) => {
        const prior = previous[index]?.document;
        if (
          prior &&
          Object.keys(prior).some(
            (field) =>
              !["deleted_at", "created_by"].includes(field) &&
              !Object.hasOwn(row, field),
          )
        )
          revoked.add(row.id);
      });
    }
    if (!revoked.size) return protectedIds;
    if (!removed.size) await linkSnapshots.clear();

    const held = new Set<Mutation>();
    for (const mutation of pending) {
      const id =
        mutation.collection === collection && revoked.has(mutation.id)
          ? mutation.id
          : mutation.bundle?.members.find(
              (member) =>
                member.collection === collection && revoked.has(member.id),
            )?.id;
      if (id === undefined) continue;
      held.add(mutation);
      await outbox.update(mutation.mutationId, {
        quarantined: true,
        state: "error",
        error: removed.has(id)
          ? "Record access revoked"
          : "Record fields revoked",
      });
      await conflicts.delete(mutation.mutationId);
    }

    const active = pending.filter((m) => !held.has(m));
    const incoming = new Set(documents.map((row) => row.id));
    for (const mutation of held) {
      for (const member of mutation.bundle?.members ?? []) {
        // Never restore a removal, overwrite the server's current projection
        // or bring a previously revoked collection back into the replica.
        if (
          member.collection === collection &&
          (removed.has(member.id) || incoming.has(member.id))
        )
          continue;
        const metadata = await this.db.collections.get(member.collection);
        if (!metadata || metadata.capability === "remote") continue;
        const alsoQueued = await outbox
          .where("[collection+id]")
          .equals([member.collection, member.id])
          .filter((entry) => !entry.quarantined)
          .first();
        if (
          alsoQueued ||
          active.some((entry) =>
            entry.bundle?.members.some(
              (other) =>
                other.collection === member.collection &&
                other.id === member.id,
            ),
          )
        )
          continue;
        if (member.before) {
          await records.put(
            this.indexRow(
              member.collection,
              member.before,
              indexFields(metadata),
            ),
          );
        } else await records.delete([member.collection, member.id]);
        await this.touch(member.collection);
      }
    }
    return idsFor(active);
  }
  async applyPull(
    collection: string,
    batch: PullBatch,
    source?: {
      access: SyncAccess;
      manifest: CollectionManifest;
      cursor?: string;
    },
  ) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.outbox,
        this.db.syncState,
        this.db.collections,
        this.db.conflicts,
        this.db.linkSnapshots,
      ],
      async () => {
        // Check the cursor and authorization in the same write transaction as
        // the page. Local edits may change dataRevision during the request,
        // so guard the remote cursor instead of rejecting those edits.
        const [prior, metadata] = await Promise.all([
          this.db.syncState.get(collection),
          this.db.collections.get(collection),
          source && this.checkSyncAccess(source.access),
        ]);
        if (
          source &&
          (!metadata ||
            metadata.capability === "remote" ||
            metadata.capability !== source.manifest.capability ||
            metadata.schemaVersion !== source.manifest.schemaVersion ||
            metadata.object.created_at !== source.manifest.object.created_at ||
            prior?.cursor !== source.cursor)
        )
          throw new Error(
            "Local sync collection or cursor changed during download",
          );
        const removed = new Set(batch.removedIds ?? []);
        const queued = await this.db.outbox.count();
        const protectedIds = queued
          ? await this.protectLocalEdits(collection, batch.documents, removed)
          : new Set<string>();
        let changed = removed.size > 0;
        if (removed.size) {
          await this.db.linkSnapshots.clear();
          await this.db.records.bulkDelete(
            [...removed].map((id) => [collection, id]),
          );
        }
        if (batch.reset) {
          const deleted = await this.db.records
            .where("collection")
            .equals(collection)
            .filter((r) => !protectedIds.has(r.id))
            .delete();
          changed ||= deleted > 0;
        }
        const simplePull = !queued && !removed.size;
        // Preserve active local overlays and write all remaining server rows
        // in bounded batches, even when this page contains protected rows.
        const writable = batch.documents.filter(
          (document) =>
            !removed.has(document.id) && !protectedIds.has(document.id),
        );
        if (writable.length) {
          const fields = indexFields(metadata);
          // Yield between IndexedDB requests so preparing a full page of
          // compound keys and cloning it cannot monopolize one browser task.
          // Await only database work to keep the page and cursor atomic.
          for (
            let start = 0;
            start < writable.length;
            start += PULL_WRITE_SIZE
          ) {
            const rows = writable.slice(start, start + PULL_WRITE_SIZE);
            await this.db.records.bulkPut(
              rows.map((document) =>
                this.indexRow(collection, document, fields),
              ),
            );
          }
          changed = true;
        }
        // Empty heartbeats keep the prior revision. A partial initial page
        // cannot serve local queries yet, so avoid refetching the online list
        // on every chunk. Any other write changes the revision independently.
        const hydrated = (!batch.reset && prior?.hydrated) || !batch.hasMore;
        const dataRevision =
          changed || !prior?.dataRevision
            ? crypto.randomUUID()
            : prior.dataRevision;
        await this.db.syncState.put({
          collection,
          dataRevision,
          cursor: batch.cursor,
          hydrated,
          ...(!hydrated && simplePull && !batch.reset && changed
            ? { partialPullRevision: dataRevision }
            : {}),
          lastSyncedAt: Date.now(),
        });
      },
    );
  }
  async acknowledge(mutation: Mutation, master: StudioRecord) {
    if (mutation.bundle)
      throw new Error("Acknowledge the complete bundle instead");
    await this.db.transaction(
      "rw",
      [this.db.records, this.db.syncState, this.db.outbox, this.db.collections],
      async () => {
        const current = await this.db.outbox.get(mutation.mutationId);
        if (!current || current.quarantined || current.state !== "pending")
          return;
        const metadata = await this.db.collections.get(current.collection);
        if (metadata?.capability !== "read-write") return;
        await this.applyMaster(current, master, metadata);
      },
    );
  }
  // The enclosing transaction checks either a pending push with write
  // access or an explicit choice to accept a still-readable conflict.
  private async applyMaster(
    mutation: Mutation,
    master: StudioRecord,
    metadata: CollectionManifest,
  ) {
    if (master?.id !== mutation.id)
      throw new Error("Invalid record acknowledgement");
    await this.db.outbox.delete(mutation.mutationId);
    const later = (
      await this.db.outbox
        .where("[collection+id]")
        .equals([mutation.collection, mutation.id])
        .toArray()
    )
      .filter((m) => !m.quarantined)
      .sort((a, b) => a.sequence - b.sequence);
    let document = master;
    for (const next of later) {
      await this.db.outbox.update(next.mutationId, { before: document });
      document = overlay(document, next);
    }
    if (later[0])
      await this.db.outbox.update(later[0].mutationId, {
        baseVersion: master._version,
      });
    await this.db.records.put(
      this.indexRow(mutation.collection, document, indexFields(metadata)),
    );
    await this.touch(mutation.collection);
  }
  async rejectMutation(
    mutation: Mutation,
    state: "conflict" | "error",
    error: string,
    master?: StudioRecord | null,
  ) {
    await this.db.transaction(
      "rw",
      [this.db.outbox, this.db.conflicts, this.db.collections],
      async () => {
        const current = await this.db.outbox.get(mutation.mutationId);
        if (!current || current.quarantined || current.state !== "pending")
          return;
        if (master) {
          const metadata = await this.db.collections.get(current.collection);
          if (metadata?.capability !== "read-write") return;
          if (master.id !== current.id)
            throw new Error("Invalid conflict record");
        }
        await this.db.outbox.update(mutation.mutationId, { state, error });
        if (state === "conflict")
          await this.db.conflicts.put({
            mutationId: mutation.mutationId,
            collection: mutation.collection,
            id: mutation.id,
            master,
            error,
          });
      },
    );
  }
  async acceptMaster(mutationId: string) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.syncState,
        this.db.outbox,
        this.db.conflicts,
        this.db.collections,
      ],
      async () => {
        const mutation = await this.db.outbox.get(mutationId);
        if (mutation?.bundle)
          throw new Error("Resolve the complete bundle instead");
        const conflict = await this.db.conflicts.get(mutationId);
        if (mutation?.quarantined)
          throw new Error("Pending work is quarantined after an access change");
        if (!mutation || !conflict || conflict.master === undefined)
          throw new Error("Conflict has no master record");
        const metadata = await this.db.collections.get(mutation.collection);
        if (!metadata || metadata.capability === "remote")
          throw new Error("Collection access is unavailable");
        if (conflict.master === null) {
          await this.db.outbox.delete(mutationId);
          const later = await this.db.outbox
            .where("[collection+id]")
            .equals([mutation.collection, mutation.id])
            .filter((m) => !m.quarantined)
            .sortBy("sequence");
          if (later[0])
            await this.rejectMutation(
              later[0],
              "conflict",
              "Server record no longer exists",
              null,
            );
          else if (
            await this.db.records
              .where(":id")
              .equals([mutation.collection, mutation.id])
              .delete()
          )
            await this.touch(mutation.collection);
        } else await this.applyMaster(mutation, conflict.master, metadata);
        await this.db.conflicts.delete(mutationId);
      },
    );
  }
  async retryWithLocal(mutationId: string) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.syncState,
        this.db.outbox,
        this.db.conflicts,
        this.db.collections,
      ],
      async () => {
        const mutation = await this.db.outbox.get(mutationId);
        if (!mutation) return;
        if (mutation.bundle)
          throw new Error("Resolve the complete bundle instead");
        if (mutation.quarantined)
          throw new Error("Pending work is quarantined after an access change");
        const metadata = await this.db.collections.get(mutation.collection);
        if (metadata?.capability !== "read-write")
          throw new Error("Collection is not writable locally");
        if (mutation?.bundle)
          throw new Error("Resolve the complete bundle instead");
        const conflict = await this.db.conflicts.get(mutationId);
        if (conflict?.master?.deleted_at)
          throw new Error(
            "The server record was deleted. Accept the server version or restore the record online before retrying local edits.",
          );
        if (conflict?.master === null && mutation.action === "delete") {
          await this.acceptMaster(mutationId);
          return;
        }
        let data = mutation.data;
        if (conflict?.master === null) {
          const local = await this.get(mutation.collection, mutation.id);
          data = { ...local, ...mutation.data };
          for (const key of [
            "id",
            "_version",
            "created_at",
            "updated_at",
            "deleted_at",
          ])
            delete data[key];
        }
        await this.db.outbox.delete(mutationId);
        await this.db.outbox.add({
          ...mutation,
          mutationId: crypto.randomUUID(),
          data,
          action:
            conflict?.master === null
              ? "create"
              : mutation.action === "create" && conflict?.master
                ? "update"
                : mutation.action,
          baseVersion:
            conflict?.master === null
              ? undefined
              : (conflict?.master?._version ?? mutation.baseVersion),
          state: "pending",
          error: undefined,
        });
        await this.db.conflicts.delete(mutationId);
      },
    );
  }
  async acceptPolicy(identity: string) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.collections,
        this.db.syncState,
        this.db.outbox,
        this.db.conflicts,
        this.db.linkSnapshots,
      ],
      async () => {
        const previous = await this.db.syncState.get("$policy");
        if (previous?.policyIdentity === identity) return;
        await this.db.outbox.toCollection().modify({
          quarantined: true,
          state: "error",
          error: "Permissions changed; pending work is quarantined",
        });
        await this.db.records.clear();
        await this.db.linkSnapshots.clear();
        await this.db.collections.clear();
        await this.db.conflicts.clear();
        await this.db.syncState.clear();
        await this.db.syncState.put({
          collection: "$policy",
          hydrated: false,
          dataRevision: crypto.randomUUID(),
          policyIdentity: identity,
        });
      },
    );
  }
  async authorizationError() {
    return (await this.db.syncState.get("$authorization"))?.authorizationError;
  }
  async blockAuthorization(
    message: string,
    quarantine = true,
    expected?: SyncAccess,
  ) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.collections,
        this.db.syncState,
        this.db.outbox,
        this.db.linkSnapshots,
      ],
      async () => {
        if (expected) await this.checkSyncAccess(expected);
        const policy = await this.db.syncState.get("$policy");
        const scopedPolicy = Boolean(policy);
        for (const mutation of await this.db.outbox.toArray()) {
          const localSnapshot = await this.get(
            mutation.collection,
            mutation.id,
          );
          await this.db.outbox.update(mutation.mutationId, {
            state:
              mutation.bundle && (!quarantine || !scopedPolicy)
                ? mutation.state
                : mutation.state === "conflict"
                  ? "conflict"
                  : "error",
            error: message,
            ...(scopedPolicy && quarantine ? { quarantined: true } : {}),
            localSnapshot: localSnapshot ?? mutation.localSnapshot,
          });
        }
        await this.db.records.clear();
        await this.db.linkSnapshots.clear();
        await this.db.collections.clear();
        await this.db.syncState.clear();
        if (policy) await this.db.syncState.put(policy);
        await this.db.syncState.put({
          collection: "$authorization",
          hydrated: false,
          dataRevision: crypto.randomUUID(),
          authorizationError: message,
        });
      },
    );
  }
  /** Call only after the session has authenticated this same principal and tenant again. */
  async resumeAuthorization() {
    // Retain a generation after sign-in so old responses cannot reappear
    // even when the same user returns with the same policy and empty cursor.
    await this.db.syncState.update("$authorization", {
      authorizationError: undefined,
      dataRevision: crypto.randomUUID(),
    });
  }
  async discardMutation(mutationId: string) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.syncState,
        this.db.collections,
        this.db.outbox,
        this.db.conflicts,
      ],
      async () => {
        const mutation = await this.db.outbox.get(mutationId);
        if (!mutation) return;
        if (mutation.bundle)
          throw new Error("Resolve the complete bundle instead");
        if (mutation.state === "pending")
          throw new Error("Only rejected mutations can be discarded");
        await this.db.outbox.delete(mutationId);
        await this.db.conflicts.delete(mutationId);
        if (mutation.quarantined) return;
        const later = await this.db.outbox
          .where("[collection+id]")
          .equals([mutation.collection, mutation.id])
          .filter((m) => !m.quarantined)
          .sortBy("sequence");
        let document = mutation.before;
        for (const next of later) {
          await this.db.outbox.update(next.mutationId, { before: document });
          document = overlay(document, next);
        }
        if (mutation.action === "create" && later[0]) {
          await this.db.outbox.update(later[0].mutationId, {
            state: "error",
            error:
              "Required create was discarded; retry to recreate this record",
            baseVersion: undefined,
          });
        }
        const metadata = await this.db.collections.get(mutation.collection);
        if (document && metadata && metadata.capability !== "remote") {
          await this.db.records.put(
            await this.row(mutation.collection, document),
          );
          await this.touch(mutation.collection);
        } else if (
          await this.db.records
            .where(":id")
            .equals([mutation.collection, mutation.id])
            .delete()
        ) {
          await this.touch(mutation.collection);
        }
      },
    );
  }
  async retryMutation(mutationId: string, data?: Record<string, unknown>) {
    await this.db.transaction(
      "rw",
      [
        this.db.records,
        this.db.syncState,
        this.db.collections,
        this.db.outbox,
        this.db.conflicts,
      ],
      async () => {
        const mutation = await this.db.outbox.get(mutationId);
        if (!mutation) return;
        if (mutation.bundle)
          throw new Error("Resolve the complete bundle instead");
        if (mutation.quarantined)
          throw new Error("Pending work is quarantined after an access change");
        if (mutation.state !== "error")
          throw new Error("Only rejected errors can be retried");
        const metadata = await this.db.collections.get(mutation.collection);
        if (metadata?.capability !== "read-write")
          throw new Error("Collection is not writable locally");
        const retry = {
          ...mutation,
          mutationId: crypto.randomUUID(),
          data: data ? { ...mutation.data, ...data } : mutation.data,
          state: "pending" as const,
          error: undefined,
        };
        if (mutation.error?.startsWith("Required create was discarded"))
          retry.action = "create";
        await this.db.outbox.delete(mutationId);
        await this.db.outbox.add(retry);
        let document = overlay(mutation.before, retry);
        const later = (
          await this.db.outbox
            .where("[collection+id]")
            .equals([mutation.collection, mutation.id])
            .filter((m) => !m.quarantined)
            .sortBy("sequence")
        ).filter((m) => !m.quarantined && m.sequence > retry.sequence);
        for (const next of later) {
          await this.db.outbox.update(next.mutationId, { before: document });
          document = overlay(document, next);
        }
        await this.db.records.put(
          await this.row(mutation.collection, document),
        );
        await this.touch(mutation.collection);
      },
    );
  }
  async status(): Promise<LocalStatus> {
    const { outbox, syncState } = this.db;
    return this.db.transaction("r", [outbox, syncState], async () => {
      const [queue, sync, authorizationError] = await Promise.all([
        this.queueSummary(),
        syncState.get("$sync"),
        this.authorizationError(),
      ]);
      return this.summarizeStatus(
        queue,
        sync?.lastSyncedAt,
        authorizationError,
      );
    });
  }

  // Only conflicts and rejections have recovery actions. Quarantining an
  // operation always removes it from the pending state in the same write.
  private async queueSummary() {
    const { outbox } = this.db;
    const [pending, issues] = await Promise.all([
      outbox.where("state").equals("pending").count(),
      outbox.where("state").anyOf("conflict", "error").toArray(),
    ]);
    return { pending, ops: issues.filter((m) => !m.quarantined) };
  }

  // Read counters and recovery actions from the same committed snapshot.
  async syncSnapshot() {
    const { outbox, syncState, collections, conflicts } = this.db;
    const [queue, states, definitions, issues] = await this.db.transaction(
      "r",
      [outbox, syncState, collections, conflicts],
      () =>
        Promise.all([
          this.queueSummary(),
          syncState.toArray(),
          collections.toArray(),
          conflicts.toArray(),
        ] as const),
    );
    const status = this.summarizeStatus(
      queue,
      states.find((state) => state.collection === "$sync")?.lastSyncedAt,
      states.find((state) => state.collection === "$authorization")
        ?.authorizationError,
    );
    return {
      status,
      ops: queue.ops,
      states,
      collections: definitions,
      conflicts: issues,
    };
  }

  private summarizeStatus(
    { pending, ops }: { pending: number; ops: Mutation[] },
    lastSyncedAt?: number,
    authorizationError?: string,
  ): LocalStatus {
    return {
      syncing: this.syncing,
      ...(lastSyncedAt ? { lastSyncedAt } : {}),
      ...(authorizationError ? { authorizationError } : {}),
      ...(this.syncError ? { syncError: this.syncError } : {}),
      pending,
      conflicts: ops.filter((m) => m.state === "conflict").length,
      errors: ops.filter((m) => m.state === "error").length,
    };
  }
  /** Observe committed record ranges, including writes from other tabs, without loading documents. */
  subscribeQueryChanges(
    listener: (change: {
      current: Set<string>;
      changed: Set<string>;
      authorizationError?: string;
      metadataChanged: boolean;
    }) => void,
  ) {
    let active = true;
    let initialized = false;
    let sawCatalogOrDenial = false;
    let previous = new Map<string, string>();
    let previousAuthorization: string | undefined;
    let previousManifest = "";
    let queue = Promise.resolve();
    const prefix = `idb://${this.db.name}/`;
    const onMutation = (parts?: ObservabilitySet) => {
      if (
        parts &&
        !Object.keys(parts).some(
          (part) =>
            part.startsWith(`${prefix}records/`) ||
            part.startsWith(`${prefix}collections/`) ||
            part.startsWith(`${prefix}syncState/`),
        )
      )
        return;
      queue = queue
        .then(async () => {
          if (!active) return;
          const [collections, states] = await this.db.transaction(
            "r",
            this.db.collections,
            this.db.syncState,
            () =>
              Promise.all([
                this.db.collections.toArray(),
                this.db.syncState.toArray(),
              ]),
          );
          if (!active) return;
          const authorizationError = states.find(
            (state) => state.collection === "$authorization",
          )?.authorizationError;
          const hydrated = new Map(
            states.map((state) => [state.collection, state.hydrated]),
          );
          const partial = new Set(
            states
              .filter(
                (state) =>
                  !state.hydrated &&
                  state.dataRevision &&
                  state.partialPullRevision === state.dataRevision,
              )
              .map((state) => state.collection),
          );
          const current = new Map(
            collections
              .filter((item) => item.capability !== "remote")
              .map((item) => [
                item.name,
                JSON.stringify([item, hydrated.get(item.name) ?? false]),
              ]),
          );
          const changed = new Set<string>();
          // A cold view can already have the first server page when its
          // catalog arrives. Publish the schema immediately, but avoid a
          // second list GET until the first pull commits a usable snapshot.
          // A restored draft, an existing replica or a later permission
          // change must still invalidate the corresponding record queries.
          const initialCatalog =
            initialized && !sawCatalogOrDenial && !authorizationError;
          if (collections.length || authorizationError)
            sawCatalogOrDenial = true;
          const recordRanges = [
            parts?.[`${prefix}records/`],
            parts?.[`${prefix}records/:dels`],
          ];
          for (const [name, signature] of current) {
            const range = new RangeSet(
              [name, Dexie.minKey],
              [name, Dexie.maxKey],
            );
            if (
              (previous.get(name) !== signature &&
                (!initialCatalog || hydrated.has(name))) ||
              (!partial.has(name) &&
                recordRanges.some((keys) => keys && rangesOverlap(keys, range)))
            )
              changed.add(name);
          }
          const manifest = JSON.stringify(collections);
          const metadataChanged = previousManifest !== manifest;
          const removed = [...previous.keys()].some(
            (name) => !current.has(name),
          );
          const notify =
            !initialized ||
            changed.size > 0 ||
            removed ||
            metadataChanged ||
            previousAuthorization !== authorizationError;
          initialized = true;
          previous = current;
          previousManifest = manifest;
          previousAuthorization = authorizationError;
          if (notify)
            listener({
              current: new Set(current.keys()),
              changed,
              authorizationError,
              metadataChanged,
            });
        })
        .catch(() => undefined);
    };
    Dexie.on("storagemutated", onMutation);
    onMutation();
    return () => {
      active = false;
      Dexie.on.storagemutated.unsubscribe(onMutation);
    };
  }
  // The indicator reads its own snapshot. Observe commits without making
  // a second copy of the outbox or counting the entire records table.
  subscribeSyncStatus(listener: () => void) {
    const prefix = `idb://${this.db.name}/`;
    const tables = ["collections", "syncState", "outbox", "conflicts"].map(
      (name) => `${prefix}${name}/`,
    );
    const onMutation = (parts: ObservabilitySet) => {
      if (
        Object.keys(parts).some((part) =>
          tables.some((table) => part.startsWith(table)),
        )
      )
        listener();
    };
    this.listeners.add(listener);
    Dexie.on("storagemutated", onMutation);
    return () => {
      this.listeners.delete(listener);
      Dexie.on.storagemutated.unsubscribe(onMutation);
    };
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    const subscription = liveQuery(async () => {
      await this.db.records.count();
      await this.db.collections.toArray();
      await this.db.outbox.toArray();
      await this.db.syncState.toArray();
    }).subscribe({ next: listener });
    return () => {
      this.listeners.delete(listener);
      subscription.unsubscribe();
    };
  }
  private clearBundleReceiptObservers() {
    for (const observers of this.bundleReceiptObservers.values())
      for (const observer of observers) observer.unsubscribe();
    this.bundleReceiptObservers.clear();
  }
  close() {
    this.clearBundleReceiptObservers();
    this.listeners.clear();
    this.db.close();
  }
  async destroy() {
    this.clearBundleReceiptObservers();
    await this.db.delete();
  }
}
export async function openLocalStore(scope: string) {
  const store = new LocalStore(scope);
  await store.db.open();
  return store;
}
