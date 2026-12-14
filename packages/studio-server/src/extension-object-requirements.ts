import { configSchema } from "@savia/studio-shared/metadata";
import type { ExtensionObjectRequirement } from "@savia/studio-shared/extension-package";
import { canonicalJson } from "@savia/studio-shared/solution-package";
import { fail } from "./context";
import { audit, guard } from "./services";

type StoredObject = {
  name: string;
  label: string;
  description: string;
  config: string;
  version: number;
};

type PreparedProvisioning = {
  starts: D1PreparedStatement[];
  writes: D1PreparedStatement[];
  ends: D1PreparedStatement[];
};

function fieldsAreCompatible(
  config: unknown,
  requirement: ExtensionObjectRequirement,
) {
  if (!config || typeof config !== "object" || Array.isArray(config))
    return false;
  const fields = (config as { fields?: unknown }).fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    return false;
  for (const [name, expected] of Object.entries(requirement.requiredFields)) {
    const field = (fields as Record<string, unknown>)[name];
    if (!field || typeof field !== "object" || Array.isArray(field))
      return false;
    const type = (field as { type?: unknown }).type;
    if (typeof type !== "string" || !expected.types.includes(type))
      return false;
    if (
      expected.required &&
      (field as { required?: unknown }).required !== true
    )
      return false;
    if (expected.optionValues) {
      const options = (field as { options?: unknown }).options;
      if (!Array.isArray(options)) return false;
      const values = new Set(
        options.flatMap((option) =>
          option &&
          typeof option === "object" &&
          typeof (option as { value?: unknown }).value === "string"
            ? [(option as { value: string }).value]
            : [],
        ),
      );
      if (expected.optionValues.some((value) => !values.has(value)))
        return false;
    }
  }
  return true;
}

async function storedObject(
  db: D1Database,
  tenant: string,
  name: string,
): Promise<StoredObject | null> {
  return db
    .prepare(
      "SELECT name,label,description,config,version FROM studio_objects WHERE tenant_id=? AND name=?",
    )
    .bind(tenant, name)
    .first<StoredObject>();
}

function readConfig(object: StoredObject) {
  try {
    return JSON.parse(object.config);
  } catch {
    return null;
  }
}

/** Checks whether a collection meets the extension's requirements and identifies optional fields to add. */
export function extensionObjectProvisioningState(
  configValue: unknown,
  requirement: ExtensionObjectRequirement,
) {
  let parsed = configValue;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return { compatible: false, optionalFieldAdditions: [] as string[] };
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return { compatible: false, optionalFieldAdditions: [] as string[] };
  const config = parsed as { fields?: Record<string, unknown> };
  if (
    !config.fields ||
    typeof config.fields !== "object" ||
    Array.isArray(config.fields)
  )
    return { compatible: false, optionalFieldAdditions: [] as string[] };
  const optionalFieldAdditions = Object.entries(
    requirement.object.config.fields,
  )
    .filter(
      ([name, field]) =>
        !Object.hasOwn(config.fields!, name) &&
        !field.required &&
        !field.config?.requiredWhen,
    )
    .map(([name]) => name);
  // Only provisioning may consider optional fields about to be added.
  // Runtime access still requires the installed schema to satisfy the contract.
  const fields = { ...config.fields };
  for (const name of optionalFieldAdditions)
    fields[name] = requirement.object.config.fields[name];
  // Validate the post-upgrade schema consistently for preview and install,
  // while preserving the rest of the collection config for compatibility.
  const compatible = fieldsAreCompatible({ ...config, fields }, requirement);
  return {
    compatible,
    optionalFieldAdditions: compatible ? optionalFieldAdditions : [],
  };
}

export async function prepareExtensionObjectProvisioning(
  db: D1Database,
  tenant: string,
  requirements: ReadonlyMap<string, ExtensionObjectRequirement>,
  extensionId: string,
  previousRequirements: readonly ExtensionObjectRequirement[] = [],
): Promise<PreparedProvisioning> {
  const combined: PreparedProvisioning = { starts: [], writes: [], ends: [] };
  for (const requirement of requirements.values()) {
    if (requirement.id !== extensionId) continue;
    const prepared = await prepareObjectProvisioning(
      db,
      tenant,
      requirement,
      extensionId,
      previousRequirements.find(
        (previous) =>
          previous.id === extensionId &&
          previous.object.name === requirement.object.name,
      ),
    );
    combined.starts.push(...prepared.starts);
    combined.writes.push(...prepared.writes);
    combined.ends.push(...prepared.ends);
  }
  return combined;
}

async function prepareObjectProvisioning(
  db: D1Database,
  tenant: string,
  requirement: ExtensionObjectRequirement,
  extensionId: string,
  previous?: ExtensionObjectRequirement,
): Promise<PreparedProvisioning> {
  const existing = await storedObject(db, tenant, requirement.object.name);
  if (existing) {
    const incompatible = () =>
      fail(
        `La colección ${requirement.object.name} no cumple el contrato de la extensión.`,
        409,
      );
    const config = readConfig(existing);
    if (
      !config?.fields ||
      typeof config.fields !== "object" ||
      Array.isArray(config.fields)
    )
      return incompatible();
    const fields = config.fields;
    const expandedDropdowns: string[] = [];
    // Only expand options that still match the previous plugin version.
    for (const [name, before] of Object.entries(
      previous?.object.config.fields ?? {},
    )) {
      const current = fields[name];
      const after = requirement.object.config.fields[name];
      if (
        before.type !== "Dropdown" ||
        current?.type !== "Dropdown" ||
        after?.type !== "Dropdown" ||
        !Array.isArray(current.options) ||
        !before.options ||
        !after.options ||
        after.options.length <= before.options.length ||
        canonicalJson(current.options) !== canonicalJson(before.options)
      )
        continue;
      const nextOptions = new Map(
        after.options.map((option) => [option.value, canonicalJson(option)]),
      );
      if (
        nextOptions.size !== after.options.length ||
        !before.options.every(
          (option) => nextOptions.get(option.value) === canonicalJson(option),
        )
      )
        continue;
      fields[name] = { ...current, options: after.options };
      expandedDropdowns.push(name);
    }
    const state = extensionObjectProvisioningState(config, requirement);
    if (!state.compatible) return incompatible();
    const unchanged = guard(
      db,
      "SELECT version=? AND label=? AND description=? AND config=? FROM studio_objects WHERE tenant_id=? AND name=?",
      [
        existing.version,
        existing.label,
        existing.description,
        existing.config,
        tenant,
        requirement.object.name,
      ],
    );
    const additions = state.optionalFieldAdditions.map(
      (name) => [name, requirement.object.config.fields[name]] as const,
    );
    // Add optional fields without changing the workspace's field order.
    const nextConfig = additions.length
      ? {
          ...config,
          fields: { ...fields, ...Object.fromEntries(additions) },
          fieldOrder: [
            ...new Set([
              ...(config.fieldOrder ?? Object.keys(fields)),
              ...additions.map(([name]) => name),
            ]),
          ],
        }
      : config;
    if (!fieldsAreCompatible(nextConfig, requirement)) return incompatible();
    if (!additions.length && !expandedDropdowns.length)
      return { starts: [unchanged.start], writes: [], ends: [unchanged.end] };
    configSchema.parse(nextConfig);
    const next = {
      ...existing,
      config: nextConfig,
      version: existing.version + 1,
    };
    return {
      starts: [unchanged.start],
      writes: [
        db
          .prepare(
            "UPDATE studio_objects SET config=?,version=? WHERE tenant_id=? AND name=?",
          )
          .bind(
            JSON.stringify(nextConfig),
            next.version,
            tenant,
            existing.name,
          ),
        db
          .prepare(
            "INSERT INTO studio_schema_versions(tenant_id,object_name,version,definition) VALUES (?,?,?,?)",
          )
          .bind(tenant, existing.name, next.version, JSON.stringify(next)),
        audit(
          db,
          tenant,
          "extension.collection.upgraded",
          existing.name,
          null,
          {
            previousVersion: existing.version,
            extensionId,
            version: next.version,
            addedFields: additions.map(([name]) => name),
            ...(expandedDropdowns.length ? { expandedDropdowns } : {}),
          },
        ),
      ],
      ends: [unchanged.end],
    };
  }
  const object = { ...requirement.object, version: 1 };
  const absent = guard(
    db,
    "SELECT count(*)=0 FROM studio_objects WHERE tenant_id=? AND name=?",
    [tenant, object.name],
  );
  return {
    starts: [absent.start],
    writes: [
      db
        .prepare(
          "INSERT INTO studio_objects(tenant_id,name,label,description,config,version) VALUES (?,?,?,?,?,1)",
        )
        .bind(
          tenant,
          object.name,
          object.label,
          object.description,
          JSON.stringify(object.config),
        ),
      db
        .prepare(
          "INSERT INTO studio_schema_versions(tenant_id,object_name,version,definition) VALUES (?,?,1,?)",
        )
        .bind(tenant, object.name, JSON.stringify(object)),
      audit(db, tenant, "extension.collection.provisioned", object.name, null, {
        extensionId,
      }),
    ],
    ends: [absent.end],
  };
}

export async function assertExtensionObjectRequirement(
  db: D1Database,
  tenant: string,
  requirement: ExtensionObjectRequirement,
) {
  const object = await storedObject(db, tenant, requirement.object.name);
  if (!object)
    return fail(
      `Falta la colección ${requirement.object.name} requerida por esta extensión. Reinstálala o revisa su configuración.`,
      404,
    );
  if (!fieldsAreCompatible(readConfig(object), requirement))
    return fail(
      `La colección ${requirement.object.name} requerida por esta extensión no cumple su contrato. Reinstálala o revisa su configuración.`,
      409,
    );
}
