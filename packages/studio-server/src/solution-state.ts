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
  return /(?:no such (?:table|column):|(?:table|relation) ["']?(?:studio_extension_installations|plugin_store_artifacts)["']? does not exist|column ["']?store_json["']? does not exist)/i.test(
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
    const [installations, artifacts] = await Promise.all([
      db
        .prepare(
          "SELECT id,version,enabled FROM studio_extension_installations WHERE tenant_id=?",
        )
        .bind(tenant)
        .all<{ id: string; version: string; enabled: number }>(),
      db
        .prepare(
          "SELECT id,version,store_json FROM plugin_store_artifacts WHERE tenant_id=?",
        )
        .bind(tenant)
        .all<{ id: string; version: string; store_json: string | null }>(),
    ]);

    if (installations.results.length && artifacts.results.length) {
      const byVersion = new Map<string, string | null>();
      const latestById = new Map<
        string,
        { version: string; storeJson: string | null }
      >();
      for (const row of artifacts.results) {
        byVersion.set(`${row.id}\0${row.version}`, row.store_json);
        const prev = latestById.get(row.id);
        if (!prev || compareSolutionVersions(row.version, prev.version) > 0) {
          latestById.set(row.id, {
            version: row.version,
            storeJson: row.store_json,
          });
        }
      }

      for (const inst of installations.results) {
        const key = `${inst.id}\0${inst.version}`;
        const storeJson = byVersion.has(key)
          ? byVersion.get(key)
          : latestById.get(inst.id)?.storeJson;
        for (const objectName of parseOwnedStoreCollectionNames(storeJson)) {
          if (inst.enabled === 1) enabledObjects.add(objectName);
          else if (inst.enabled === 0) disabledObjects.add(objectName);
        }
      }
    }
  } catch (error) {
    if (!isMissingStoreMetadataError(error)) throw error;
  }

  return new Set(
    [...disabledObjects].filter((name) => !enabledObjects.has(name)),
  );
}
