import {
  type PluginProjectFiles,
  type PluginProjectRevision,
} from "@savia/studio-shared/plugin-projects";
import {
  applyDraftPatches,
  createDraftPatch,
  fingerprint,
  type DraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";
import {
  decodePluginFilesJson,
  encodePluginFilesJson,
} from "./plugin-file-storage";
import { fail } from "./context";

export type ProjectScope = {
  tenant: string;
  principalId: string;
  id: string;
};
export type RevisionRow = {
  version: number;
  created_at: string;
  origin: PluginProjectRevision["origin"];
  restored_from: number | null;
  changed_files: string;
  kind: PluginProjectRevision["kind"];
  parent_version: number | null;
  depth: number;
  target_hash: string;
  payload: string;
  bytes: number;
};
const scopeArgs = ({ tenant, principalId, id }: ProjectScope) => [
  tenant,
  principalId,
  id,
];
const size = (text: string) => new TextEncoder().encode(text).byteLength;
export const MAX_DIFF_DEPTH = 20;
// Bound the bytes fetched for a restore as well as the number of changes.
const MAX_CHAIN_DIFF_BYTES = 1_800_000;

export function revisionMetadata(
  row: Pick<
    RevisionRow,
    | "version"
    | "created_at"
    | "origin"
    | "restored_from"
    | "changed_files"
    | "kind"
    | "bytes"
  >,
): PluginProjectRevision {
  return {
    version: row.version,
    createdAt: row.created_at,
    origin: row.origin,
    restoredFrom: row.restored_from,
    changedFiles: JSON.parse(row.changed_files) as string[],
    bytes: row.bytes,
    kind: row.kind,
  };
}

export async function findRevision(
  db: D1Database,
  scope: ProjectScope,
  version?: number,
): Promise<RevisionRow | null> {
  return db
    .prepare(
      `SELECT * FROM plugin_project_revisions
      WHERE tenant_id=? AND principal_id=? AND project_id=?${version === undefined ? " ORDER BY version DESC LIMIT 1" : " AND version=?"}`,
    )
    .bind(...scopeArgs(scope), ...(version === undefined ? [] : [version]))
    .first<RevisionRow>();
}

export type RevisionHead = Pick<
  RevisionRow,
  "version" | "depth" | "target_hash"
> & { diffBytes: number };
export async function findRevisionHead(db: D1Database, scope: ProjectScope) {
  const { results } = await db
    .prepare(
      `SELECT version,depth,target_hash,bytes FROM plugin_project_revisions
    WHERE tenant_id=? AND principal_id=? AND project_id=? ORDER BY version DESC LIMIT ?`,
    )
    .bind(...scopeArgs(scope), MAX_DIFF_DEPTH + 1)
    .all<Pick<RevisionRow, "version" | "depth" | "target_hash" | "bytes">>();
  const latest = results[0];
  if (!latest) return null;
  const diffBytes = results
    .slice(0, latest.depth)
    .reduce((sum, row) => sum + row.bytes, 0);
  return { ...latest, diffBytes } satisfies RevisionHead;
}

export async function materializeRevision(
  db: D1Database,
  scope: ProjectScope,
  row: RevisionRow,
): Promise<PluginProjectFiles> {
  if (row.depth < 0 || row.depth > MAX_DIFF_DEPTH)
    return fail("Plugin revision history is incomplete.", 409);
  const parents = row.depth
    ? (
        await db
          .prepare(
            `SELECT * FROM plugin_project_revisions
        WHERE tenant_id=? AND principal_id=? AND project_id=? AND version<?
        ORDER BY version DESC LIMIT ?`,
          )
          .bind(...scopeArgs(scope), row.version, row.depth)
          .all<RevisionRow>()
      ).results
    : [];
  const chain = [row, ...parents];
  for (let index = 0; index < chain.length; index++) {
    const current = chain[index];
    const parent = chain[index + 1];
    if (
      current.depth !== row.depth - index ||
      (parent
        ? current.kind !== "diff" || current.parent_version !== parent.version
        : current.kind !== "base" ||
          current.parent_version !== null ||
          current.depth !== 0)
    )
      return fail("Plugin revision history is incomplete.", 409);
  }
  const current = chain.pop()!;
  async function* patches() {
    for (const revision of chain.reverse()) {
      const patch = JSON.parse(await decodePluginFilesJson(revision.payload));
      if (patch.target !== revision.target_hash)
        throw new Error("Invalid revision digest.");
      yield patch;
    }
  }
  try {
    return await applyDraftPatches(
      JSON.parse(await decodePluginFilesJson(current.payload)),
      patches(),
      current.target_hash,
    );
  } catch {
    return fail("Plugin revision history failed integrity validation.", 409);
  }
}

export async function makeRevision(
  files: PluginProjectFiles,
  version: number,
  createdAt: string,
  origin: PluginProjectRevision["origin"],
  restoredFrom: number | null,
  previous?: {
    row: Pick<RevisionRow, "version" | "depth"> & { diffBytes?: number };
    files: PluginProjectFiles;
  },
  validatedPatch?: DraftPatch,
): Promise<RevisionRow> {
  const base = JSON.stringify(files);
  const hash = validatedPatch?.target ?? (await fingerprint(files));
  let stored: string | undefined;
  let kind: RevisionRow["kind"] = "base";
  let depth = 0;
  let parentVersion: number | null = null;
  let changedFiles = Object.keys(files);
  if (previous) {
    const patch =
      validatedPatch ?? (await createDraftPatch(previous.files, files));
    changedFiles = patch.edits.map((edit) => edit.file);
    const delta = JSON.stringify(patch);
    if (previous.row.depth < MAX_DIFF_DEPTH && size(delta) < size(base)) {
      const encoded = await encodePluginFilesJson(delta, {
        compressIfSmaller: true,
      });
      if (
        (previous.row.diffBytes ?? 0) + size(encoded) <=
        MAX_CHAIN_DIFF_BYTES
      ) {
        stored = encoded;
        kind = "diff";
        depth = previous.row.depth + 1;
        parentVersion = previous.row.version;
      }
    }
  }
  const changed = JSON.stringify(changedFiles);
  stored ??= await encodePluginFilesJson(base, { compressIfSmaller: true });
  // D1 limits the entire row to 2 MB, including metadata and payload.
  if (size(changed) + size(stored) > 1_950_000)
    return fail("Plugin revision exceeds the storage limit.", 413);
  return {
    version,
    created_at: createdAt,
    origin,
    restored_from: restoredFrom,
    changed_files: changed,
    kind,
    parent_version: parentVersion,
    depth,
    target_hash: hash,
    payload: stored,
    bytes: size(stored),
  };
}

export function insertRevision(
  db: D1Database,
  scope: ProjectScope,
  row: RevisionRow,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO plugin_project_revisions
    (tenant_id,principal_id,project_id,version,created_at,origin,restored_from,changed_files,
     kind,parent_version,depth,target_hash,payload,bytes)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      ...scopeArgs(scope),
      row.version,
      row.created_at,
      row.origin,
      row.restored_from,
      row.changed_files,
      row.kind,
      row.parent_version,
      row.depth,
      row.target_hash,
      row.payload,
      row.bytes,
    );
}
