import { compareSolutionVersions } from "@savia/studio-shared/solution-package";

export async function isSolutionEnabled(
  db: D1Database,
  tenant: string,
  id: string,
) {
  return Boolean(
    await db
      .prepare(
        "SELECT 1 FROM studio_solution_installations WHERE tenant_id=? AND id=? AND enabled=1",
      )
      .bind(tenant, id)
      .first(),
  );
}

function isMissingStoreMetadataError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:no such (?:table|column):|(?:table|relation) ["']?(?:studio_extension_installations|plugin_store_artifacts)["']? does not exist|column (?:a\.)?["']?store_json["']? does not exist)/i.test(
    message,
  );
}

function parseOwnedStoreCollectionNames(
  storeJson: string | null | undefined,
): string[] {
  if (!storeJson) return [];
  try {
    const parsed = JSON.parse(storeJson) as {
      collections?: Array<{ object?: { name?: unknown } | null }>;
    };
    if (!Array.isArray(parsed?.collections)) return [];
    const names: string[] = [];
    for (const collection of parsed.collections) {
      const name = collection?.object?.name;
      if (typeof name === "string" && name.length > 0) names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

export async function disabledSolutionObjects(
  db: D1Database,
  tenant: string,
): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      "SELECT o.object_name,s.enabled FROM studio_solution_objects o JOIN studio_solution_installations s ON s.tenant_id=o.tenant_id AND s.id=o.solution_id WHERE o.tenant_id=?",
    )
    .bind(tenant)
    .all<{ object_name: string; enabled: number }>();
  const enabledObjects = new Set<string>();
  const disabledObjects = new Set<string>();
  for (const row of results) {
    if (row.enabled === 1) enabledObjects.add(row.object_name);
    else if (row.enabled === 0) disabledObjects.add(row.object_name);
  }

  try {
    // Keep the version comparison in JS, but only load historical versions
    // when the installation has no exact match. A null store_json still matches.
    // CROSS JOIN keeps installations in the outer loop on SQLite so both
    // branches probe the artifact primary key instead of scanning tenant history.
    type StoreRow = {
      id: string;
      version: string;
      enabled: number;
      store_json: string | null;
    };
    const { results: candidates } = await db
      .prepare(
        `SELECT i.id, a.version, i.enabled, a.store_json
         FROM studio_extension_installations i
         CROSS JOIN plugin_store_artifacts a
        WHERE i.tenant_id=? AND a.tenant_id=i.tenant_id AND a.id=i.id AND a.version=i.version
        UNION ALL
       SELECT i.id, a.version, i.enabled, a.store_json
         FROM studio_extension_installations i
         CROSS JOIN plugin_store_artifacts a
        WHERE i.tenant_id=? AND a.tenant_id=i.tenant_id AND a.id=i.id
          AND NOT EXISTS (
          SELECT 1 FROM plugin_store_artifacts pinned
           WHERE pinned.tenant_id=i.tenant_id AND pinned.id=i.id AND pinned.version=i.version
        )`,
      )
      .bind(tenant, tenant)
      .all<StoreRow>();
    const selected = new Map<string, StoreRow>();
    for (const row of candidates) {
      const previous = selected.get(row.id);
      if (
        !previous ||
        compareSolutionVersions(row.version, previous.version) > 0
      )
        selected.set(row.id, row);
    }
    for (const row of selected.values()) {
      for (const objectName of parseOwnedStoreCollectionNames(row.store_json)) {
        if (row.enabled === 1) enabledObjects.add(objectName);
        else if (row.enabled === 0) disabledObjects.add(objectName);
      }
    }
  } catch (error) {
    if (!isMissingStoreMetadataError(error)) throw error;
  }

  return new Set(
    [...disabledObjects].filter((name) => !enabledObjects.has(name)),
  );
}
