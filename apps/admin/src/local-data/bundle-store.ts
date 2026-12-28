import { type StudioRecord } from "@savia/studio-shared/record-runtime";
import type {
  RelatedRecordBundle,
  RelatedRecordBundleReceipt,
  RelatedRecordRow,
} from "@savia/studio-shared/related-records";
import type {
  RelationDefinition,
  RecordRelationGroup,
} from "@savia/studio-shared/relations";
import type { LocalStore } from "./store";
import type {
  Mutation,
  BundleMember,
  CollectionManifest,
  LinkSnapshot,
} from "./contracts";

const BUNDLE_WRITE_SIZE = 50;

export function bundleTransaction<T>(s: LocalStore, run: () => Promise<T>) {
  return s.db.transaction(
    "rw",
    [
      s.db.records,
      s.db.collections,
      s.db.syncState,
      s.db.outbox,
      s.db.conflicts,
      s.db.linkSnapshots,
    ],
    run,
  );
}
export async function pendingBundle(
  s: LocalStore,
  collection: string,
  id: string,
) {
  // A child may live in a different collection from the parent that owns
  // the operation. Check every bundle, without cloning ordinary drafts.
  return s.db.outbox
    .where("action")
    .equals("bundle")
    .filter(
      (m) =>
        !m.quarantined &&
        !!m.bundle?.members.some(
          (r) => r.collection === collection && r.id === id,
        ),
    )
    .first();
}
export async function enqueueBundle(
  s: LocalStore,
  collection: string,
  original: RelatedRecordBundle,
  definitions: RelationDefinition[],
  mutationId: string,
) {
  return (
    await enqueueBundleWithInput(
      s,
      collection,
      original,
      definitions,
      mutationId,
    )
  ).data;
}
export async function enqueueBundleWithInput(
  s: LocalStore,
  collection: string,
  original: RelatedRecordBundle,
  definitions: RelationDefinition[],
  mutationId: string,
) {
  const input = structuredClone(original);
  const { validateRecord } =
    await import("@savia/studio-shared/record-validation");
  return enqueueValidatedBundle(
    s,
    collection,
    input,
    definitions,
    mutationId,
    validateRecord,
  );
}

// A local conflict rebase calls this inside its existing transaction.
// Never wait for a module download between IndexedDB operations.
function enqueueValidatedBundle(
  s: LocalStore,
  collection: string,
  input: RelatedRecordBundle,
  definitions: RelationDefinition[],
  mutationId: string,
  validateRecord: typeof import("@savia/studio-shared/record-validation").validateRecord,
) {
  return bundleTransaction(s, async () => {
    if (await s.db.outbox.get(mutationId))
      throw new Error("Operation already exists");
    if (
      input.relations.length > 10 ||
      input.relations.reduce((n, r) => n + r.rows.length, 0) > 100
    )
      throw new Error("Bundle exceeds 10 groups or 100 rows");
    const members: BundleMember[] = [];
    const [lastSequence, queuedBundles] = await Promise.all([
      s.db.outbox.orderBy("sequence").lastKey(),
      s.db.outbox.where("action").equals("bundle").toArray(),
    ]);
    const recordKey = (name: string, id: string) => JSON.stringify([name, id]);
    // Bundle members can belong to another collection. Ordinary mutations
    // are checked through their compound index without loading their payloads.
    const bundledRecords = new Set<string>();
    for (const mutation of queuedBundles)
      for (const member of mutation.bundle?.members ?? [])
        bundledRecords.add(recordKey(member.collection, member.id));
    const memberKeys = new Set<string>();
    const manifests = new Map<string, CollectionManifest>();
    async function manifest(name: string) {
      const cached = manifests.get(name);
      if (cached) return cached;
      const [metadata, state] = await Promise.all([
        s.db.collections.get(name),
        s.db.syncState.get(name),
      ]);
      if (metadata?.capability !== "read-write" || !state?.hydrated)
        throw new Error(
          "Every bundle collection must be writable and downloaded locally",
        );
      manifests.set(name, metadata);
      return metadata;
    }
    async function addMembers(
      name: string,
      rows: RelatedRecordRow[],
      isParent = false,
    ) {
      if (!rows.length) return [];
      const metadata = await manifest(name);
      const documents: StudioRecord[] = [];
      for (let start = 0; start < rows.length; start += BUNDLE_WRITE_SIZE) {
        const batch = rows.slice(start, start + BUNDLE_WRITE_SIZE);
        const keys = batch.map((row): [string, string] => {
          const id = row.id ?? row.clientId ?? crypto.randomUUID();
          if (!row.id) row.clientId = id;
          const key = recordKey(name, id);
          if (memberKeys.has(key))
            throw new Error("A bundle cannot contain a record twice");
          if (bundledRecords.has(key))
            throw new Error(
              "This record has pending changes; synchronize or resolve them first",
            );
          memberKeys.add(key);
          return [name, id];
        });
        const [queued, before] = await Promise.all([
          s.db.outbox.where("[collection+id]").anyOf(keys).firstKey(),
          s.db.records.bulkGet(keys),
        ]);
        if (queued !== undefined)
          throw new Error(
            "This record has pending changes; synchronize or resolve them first",
          );
        for (const [i, row] of batch.entries())
          documents.push(
            member(
              name,
              metadata,
              row,
              keys[i][1],
              before[i]?.document,
              isParent,
            ),
          );
      }
      return documents;
    }
    function member(
      name: string,
      metadata: CollectionManifest,
      row: RelatedRecordRow,
      id: string,
      before: StudioRecord | undefined,
      isParent: boolean,
    ) {
      if (row.id && (!before || before.deleted_at))
        throw new Error("Related record is unavailable locally");
      if (!row.id && before) throw new Error("Client record ID already exists");
      if (row.id && row.data === undefined) {
        delete row.version;
        members.push({ collection: name, id, before, document: before! });
        return before!;
      }
      const fields = metadata.object.config.fields;
      const payload = Object.fromEntries(
        Object.entries(row.data ?? {}).filter(([key]) => {
          const field = fields[key];
          return (
            field &&
            !field.readOnly &&
            !field.config?.formula &&
            !field.config?.collectionRelation &&
            (isParent ||
              (!field.config?.relation && field.type !== "R2Attachment"))
          );
        }),
      );
      const validationFields = Object.fromEntries(
        Object.entries(fields).filter(
          ([, field]) => !field.config?.collectionRelation,
        ),
      );
      const object = {
        ...metadata.object,
        config: {
          ...metadata.object.config,
          fields: validationFields,
          fieldOrder: Object.keys(validationFields),
        },
      };
      const values = Object.fromEntries(
        Object.entries({ ...before, ...payload }).filter(
          ([key]) => key in validationFields,
        ),
      );
      const validated = validateRecord(object, values);
      if (Object.keys(validated.errors).length)
        throw new Error(Object.values(validated.errors).join(" "));
      if (!isParent && !before) {
        const nested = validateRecord(metadata.object, {
          ...validated.data,
          ...Object.fromEntries(
            Object.entries(fields)
              .filter(([, f]) => f.config?.collectionRelation)
              .map(([key, f]) => [key, f.config?.multiple ? [] : null]),
          ),
        });
        if (Object.keys(nested.errors).length)
          throw new Error(Object.values(nested.errors).join(" "));
      }
      // Keep patches as patches: defaults and existing nested values belong only to the replica.
      row.data = Object.fromEntries(
        Object.keys(payload).map((key) => [
          key,
          validated.data[key] ?? payload[key],
        ]),
      );
      if (row.id && row.data !== undefined) row.version ??= before?._version;
      const now = new Date().toISOString();
      const document = {
        created_at: now,
        ...before,
        ...validated.data,
        id,
        updated_at: now,
      } as StudioRecord;
      members.push({ collection: name, id, before, document });
      return document;
    }
    const [parent] = await addMembers(collection, [input.record], true);
    const prior = await s.db.linkSnapshots.get([collection, parent.id]);
    const groups: LinkSnapshot["groups"] = structuredClone(prior?.groups ?? []);
    const seen = new Set<string>();
    for (const group of input.relations) {
      const definition = definitions.find((d) => d.id === group.relationId);
      if (
        !definition ||
        definition.storage !== "local" ||
        (definition.sourceObject !== collection &&
          definition.targetObject !== collection) ||
        seen.has(definition.id)
      )
        throw new Error("Invalid local relation definition");
      seen.add(definition.id);
      if (
        (definition.cardinality === "one-to-one" ||
          (definition.cardinality === "one-to-many" &&
            definition.targetObject === collection)) &&
        group.rows.length > 1
      )
        throw new Error("Relation permits one record");
      if (input.record.id && !group.previousIds)
        throw new Error("Complete prior link selection is required");
      const target =
        definition.sourceObject === collection
          ? definition.targetObject
          : definition.sourceObject;
      const ids = (await addMembers(target, group.rows)).map((row) => row.id);
      // Removed links also own their records until the atomic operation completes.
      const selected = new Set(ids);
      await addMembers(
        target,
        (group.previousIds ?? [])
          .filter((id) => !selected.has(id))
          .map((id) => ({ id })),
      );
      const snapshot = { definition, ids };
      const index = groups.findIndex((g) => g.definition.id === definition.id);
      if (index < 0) groups.push(snapshot);
      else groups[index] = snapshot;
    }
    const parentMetadata = manifests.get(collection)!;
    const effective: Record<string, unknown> = Object.fromEntries(
      Object.keys(parentMetadata.object.config.fields).map((key) => [
        key,
        parent[key],
      ]),
    );
    for (const [key, field] of Object.entries(
      parentMetadata.object.config.fields,
    )) {
      if (!field.config?.collectionRelation) continue;
      const selected = groups.find(
        (g) => g.definition.id === field.config?.collectionRelation,
      )?.ids;
      if (!selected && input.record.id)
        throw new Error("Complete relation selection is unavailable locally");
      effective[key] = field.config.multiple
        ? (selected ?? [])
        : (selected?.[0] ?? null);
    }
    const parentValidation = validateRecord(parentMetadata.object, effective);
    if (Object.keys(parentValidation.errors).length)
      throw new Error(Object.values(parentValidation.errors).join(" "));
    const mutation: Mutation = {
      mutationId,
      collection,
      id: parent.id,
      action: "bundle",
      sequence:
        Math.max(0, typeof lastSequence === "number" ? lastSequence : 0) + 1,
      state: "pending",
      before: members[0].before,
      bundle: {
        input,
        definitions: structuredClone(definitions),
        members,
        groups,
      },
    };
    await writeBundleProjection(s, members, manifests, {
      collection,
      id: parent.id,
      groups,
    });
    await s.db.outbox.add(mutation);
    return {
      data: { ...parent, _localPending: true },
      input: structuredClone(input),
    };
  });
}
async function writeBundleProjection(
  s: LocalStore,
  members: BundleMember[],
  manifests: Map<string, CollectionManifest>,
  parent: LinkSnapshot,
) {
  // Keep all writes in the bundle transaction, while limiting each batch
  // and updating the collection revision only once per collection.
  for (let start = 0; start < members.length; start += BUNDLE_WRITE_SIZE) {
    const batch = members.slice(start, start + BUNDLE_WRITE_SIZE);
    const links = batch
      .filter((m) => m.collection !== parent.collection || m.id !== parent.id)
      .map((m): [string, string] => [m.collection, m.id]);
    if (links.length) await s.db.linkSnapshots.bulkDelete(links);
    const rows = await Promise.all(
      batch.map((m) => {
        const metadata = manifests.get(m.collection);
        if (!metadata) throw new Error("Unknown bundle collection");
        return s.row(m.collection, m.document, metadata);
      }),
    );
    await s.db.records.bulkPut(rows);
  }
  for (const name of manifests.keys()) await s.touch(name);
  await s.db.linkSnapshots.put(parent);
}
export async function acknowledgeBundle(
  s: LocalStore,
  mutation: Mutation,
  result: RelatedRecordBundleReceipt,
) {
  let acknowledged = false;
  await bundleTransaction(s, async () => {
    const current = await s.db.outbox.get(mutation.mutationId);
    if (!current?.bundle || current.quarantined || current.state !== "pending")
      return;
    // A response arriving after access was revoked must not reveal hidden replicas.
    const names = [...new Set(current.bundle.members.map((m) => m.collection))];
    const manifests = new Map<string, CollectionManifest>();
    for (const metadata of await s.db.collections.bulkGet(names)) {
      if (metadata?.capability !== "read-write") return;
      manifests.set(metadata.name, metadata);
    }
    const requested = current.bundle.input.relations;
    if (
      !result?.data ||
      result.data.id !== current.id ||
      !Array.isArray(result.related) ||
      result.related.length !== requested.length ||
      new Set(result.related.map((g) => g.relationId)).size !== requested.length
    )
      throw new Error("Incomplete bundle acknowledgement");
    for (const request of requested) {
      const received = result.related.find(
        (g) => g.relationId === request.relationId,
      );
      const expected = request.rows.map((r) => r.id ?? r.clientId);
      if (
        !received ||
        !Array.isArray(received.records) ||
        received.records.length !== expected.length ||
        new Set(received.records.map((r) => r.id)).size !== expected.length ||
        received.records.some((r) => !expected.includes(r.id))
      )
        throw new Error("Incomplete bundle acknowledgement");
    }
    const groups = structuredClone(current.bundle.groups);
    const members: BundleMember[] = [
      { collection: current.collection, id: current.id, document: result.data },
    ];
    for (const group of result.related) {
      const definition = current.bundle.definitions.find(
        (d) => d.id === group.relationId,
      );
      if (!definition) throw new Error("Unknown acknowledged relation");
      const target =
        definition.sourceObject === current.collection
          ? definition.targetObject
          : definition.sourceObject;
      for (const record of group.records)
        members.push({ collection: target, id: record.id, document: record });
      const snapshot = groups.find((g) => g.definition.id === definition.id);
      if (snapshot) snapshot.ids = group.records.map((r) => r.id);
    }
    await writeBundleProjection(s, members, manifests, {
      collection: current.collection,
      id: current.id,
      groups,
    });
    await s.db.outbox.delete(current.mutationId);
    await s.db.conflicts.delete(current.mutationId);
    acknowledged = true;
  });
  return acknowledged;
}
export async function resolveBundle(
  s: LocalStore,
  mutationId: string,
  mode: "server" | "local",
  masters: Array<{
    collection: string;
    id: string;
    document: StudioRecord | null;
  }>,
  groups: RecordRelationGroup[],
) {
  const validation =
    mode === "local"
      ? await import("@savia/studio-shared/record-validation")
      : undefined;
  return bundleTransaction(s, async () => {
    const mutation = await s.db.outbox.get(mutationId);
    if (!mutation?.bundle) throw new Error("Bundle is no longer available");
    if (mutation.quarantined)
      throw new Error("Pending work is quarantined after an access change");
    if (mutation.state === "pending")
      throw new Error(
        "Wait for a definitive rejection before resolving this bundle",
      );
    for (const member of mutation.bundle.members) {
      const metadata = await s.db.collections.get(member.collection);
      if (
        !metadata ||
        metadata.capability === "remote" ||
        (mode === "local" && metadata.capability !== "read-write")
      )
        throw new Error("Bundle collection access unavailable");
      const master = masters.find(
        (m) => m.collection === member.collection && m.id === member.id,
      );
      if (!master) throw new Error("Complete server records are required");
      if (
        mode === "local" &&
        member.before &&
        (!master.document || master.document.deleted_at)
      )
        throw new Error(
          "A server record was deleted; restore it online before retrying",
        );
    }
    for (const relation of mutation.bundle.input.relations) {
      const group = groups.find((g) => g.definition.id === relation.relationId);
      if (!group || group.total !== group.records.length)
        throw new Error("Complete server links are required");
    }
    const otherMutations = (await s.db.outbox.toArray()).filter(
      (m) => m.mutationId !== mutationId,
    );
    const extraMasters = masters.filter(
      (master) =>
        !mutation.bundle!.members.some(
          (m) => m.collection === master.collection && m.id === master.id,
        ),
    );
    const ownedElsewhere = (master: { collection: string; id: string }) =>
      otherMutations.some(
        (m) =>
          (m.collection === master.collection && m.id === master.id) ||
          m.bundle?.members.some(
            (r) => r.collection === master.collection && r.id === master.id,
          ),
      );
    for (const master of extraMasters) {
      const metadata = await s.db.collections.get(master.collection);
      if (
        !metadata ||
        metadata.capability === "remote" ||
        (mode === "local" && metadata.capability !== "read-write")
      )
        throw new Error("Bundle collection access unavailable");
      if (mode === "local" && ownedElsewhere(master))
        throw new Error(
          "This record has pending changes; synchronize or resolve them first",
        );
    }
    const snapshots = groups
      .filter((g) => g.total === g.records.length)
      .map((g) => ({
        definition: g.definition,
        ids: g.records.map((r) => r.id),
      }));
    await s.db.outbox.delete(mutationId);
    await s.db.conflicts.delete(mutationId);
    for (const member of mutation.bundle.members) {
      const master = masters.find(
        (m) => m.collection === member.collection && m.id === member.id,
      )!;
      if (master.document)
        await s.db.records.put(await s.row(member.collection, master.document));
      else await s.db.records.delete([member.collection, member.id]);
      await s.touch(member.collection);
    }
    for (const master of extraMasters) {
      if (ownedElsewhere(master)) continue;
      if (master.document)
        await s.db.records.put(await s.row(master.collection, master.document));
      else await s.db.records.delete([master.collection, master.id]);
      await s.touch(master.collection);
    }
    await s.db.linkSnapshots.put({
      collection: mutation.collection,
      id: mutation.id,
      groups: snapshots,
    });
    if (validation) {
      const input = structuredClone(mutation.bundle.input);
      const rebase = (
        collection: string,
        row: { id?: string; version?: number; data?: Record<string, unknown> },
      ) => {
        if (row.id && row.data !== undefined)
          row.version = masters.find(
            (m) => m.collection === collection && m.id === row.id,
          )?.document?._version;
      };
      rebase(mutation.collection, input.record);
      for (const group of input.relations) {
        group.previousIds = snapshots.find(
          (g) => g.definition.id === group.relationId,
        )!.ids;
        const definition = mutation.bundle.definitions.find(
          (d) => d.id === group.relationId,
        )!;
        for (const row of group.rows)
          rebase(
            definition.sourceObject === mutation.collection
              ? definition.targetObject
              : definition.sourceObject,
            row,
          );
      }
      await enqueueValidatedBundle(
        s,
        mutation.collection,
        input,
        mutation.bundle.definitions,
        crypto.randomUUID(),
        validation.validateRecord,
      );
    }
  });
}
