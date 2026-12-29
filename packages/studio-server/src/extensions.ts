import type { StoreMcpAction } from "@savia/studio-shared/plugin-store";
import { dialectFor } from "@savia/db/dialect";
import { z } from "zod";
import { pluginDigestSchema } from "@savia/studio-shared/plugin-development";
import {
  canonicalJson,
  compareSolutionVersions,
} from "@savia/studio-shared/solution-package";
import {
  createExtensionObjectRequirements,
  createExtensionRegistry,
  type ExtensionObjectRequirement,
  type ExtensionManifest,
  type ExtensionRegistry,
} from "@savia/studio-shared/extension-package";
import type { ExtensionActionExecutor } from "@savia/studio-shared/extension-runtime";
import type { SaviaRequestService } from "@savia/studio-shared/savia-request-quotes";
import { type Env, fail } from "./context";
import type { ExtensionConnectionRepository } from "./extension-connections";
import { prepareExtensionObjectProvisioning } from "./extension-object-requirements";
import type { ExtensionSettingsRepository } from "./extension-settings";
import {
  storeObjectRequirements,
  storeConfigFor,
  validAdminOptions,
  storePluginCatalogWithConfigs,
  storePluginManifest,
  storePluginManifestRecord,
} from "./plugin-store";
import { audit, guard, transaction } from "./services";
import {
  accessDenied,
  canReadCollectionPage,
  queryAccessFields,
  policyFor,
} from "./access-authorization";
import type { Hono } from "hono";
import type { ExtensionSummaryProvider } from "./extension-summaries";

const emptyExtensionRegistry = createExtensionRegistry([]);

export type ExtensionOptions = {
  extensionRegistry?: ExtensionRegistry;
  extensionSummaryProviders?: readonly ExtensionSummaryProvider[];
  extensionObjectRequirements?: readonly ExtensionObjectRequirement[];
  connectionRepository?: ExtensionConnectionRepository;
  settingsRepository?: ExtensionSettingsRepository;
  actionExecutor?: ExtensionActionExecutor;
  saviaRequestService?: SaviaRequestService;
  executeMcpAction?: (request: {
    tenantId: string;
    principalId: string;
    extensionId: string;
    action: StoreMcpAction;
    input: Record<string, unknown>;
  }) => Promise<unknown>;
  canManageExtension?: (input: {
    tenantId: string;
    principalId: string;
    extensionId: string;
  }) => Promise<boolean> | boolean;
};

type StoredInstallation = {
  id: string;
  version: string;
  enabled: number;
  manifest: string;
};

export type ExtensionInstallation = {
  version: string;
  enabled: boolean;
};

function registryFor(options: ExtensionOptions): ExtensionRegistry {
  return options.extensionRegistry ?? emptyExtensionRegistry;
}

export function extensionObjectRequirementsFor(options: ExtensionOptions) {
  return createExtensionObjectRequirements(
    registryFor(options),
    options.extensionObjectRequirements ?? [],
  );
}

export async function isExtensionAvailable(
  db: D1Database,
  tenant: string,
  id: string,
  registry?: ExtensionRegistry,
): Promise<boolean> {
  const resolvedRegistry = registryFor({ extensionRegistry: registry });
  if (resolvedRegistry.get(id)) {
    if (resolvedRegistry.isBuiltIn(id)) return true;
    return Boolean(
      await db
        .prepare(
          "SELECT 1 FROM studio_extension_installations WHERE tenant_id=? AND id=? AND enabled=1",
        )
        .bind(tenant, id)
        .first(),
    );
  }
  // Plugin del store por tenant: vive en D1, no en el registry compilado.
  try {
    const installed = await db
      .prepare(
        "SELECT 1 FROM studio_extension_installations WHERE tenant_id=? AND id=? AND enabled=1",
      )
      .bind(tenant, id)
      .first();
    if (!installed) return false;
    return (await storePluginManifest(db, tenant, id)) !== null;
  } catch {
    return false;
  }
}

export async function enabledExtensionIds(
  db: D1Database,
  tenant: string,
  registry?: ExtensionRegistry,
): Promise<string[]> {
  const resolvedRegistry = registryFor({ extensionRegistry: registry });
  const rows = await db
    .prepare(
      "SELECT id FROM studio_extension_installations WHERE tenant_id=? AND enabled=1 ORDER BY id",
    )
    .bind(tenant)
    .all<{ id: string }>();
  return [
    ...new Set([
      ...resolvedRegistry.ids().filter((id) => resolvedRegistry.isBuiltIn(id)),
      ...rows.results
        .filter((row) => resolvedRegistry.get(row.id))
        .map((row) => row.id),
      // Plugins del store habilitados (viven en D1, no en el registry).
      ...(await storeEnabledIds(db, tenant)),
    ]),
  ].sort((left, right) => left.localeCompare(right));
}

async function storeEnabledIds(
  db: D1Database,
  tenant: string,
): Promise<string[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT i.id AS id FROM studio_extension_installations i
         INNER JOIN plugin_store_artifacts s ON s.tenant_id=i.tenant_id AND s.id=i.id
         WHERE i.tenant_id=? AND i.enabled=1 GROUP BY i.id`,
      )
      .bind(tenant)
      .all<{ id: string }>();
    return rows.results.map((row) => row.id);
  } catch {
    return [];
  }
}

async function installation(
  db: D1Database,
  tenant: string,
  id: string,
): Promise<StoredInstallation | null> {
  return db
    .prepare(
      "SELECT id,version,enabled,manifest FROM studio_extension_installations WHERE tenant_id=? AND id=?",
    )
    .bind(tenant, id)
    .first<StoredInstallation>();
}

async function assertDependencies(
  db: D1Database,
  tenant: string,
  manifest: ExtensionManifest,
  registry: ExtensionRegistry,
) {
  for (const dependency of manifest.requires)
    if (!(await isExtensionAvailable(db, tenant, dependency, registry)))
      fail(`Dependencia no disponible: ${dependency}.`, 409);
}

async function assertCanDisable(db: D1Database, tenant: string, id: string) {
  const dependentExtension = await db
    .prepare(
      `SELECT e.id FROM studio_extension_installations e,${dialectFor(db).jsonEach("e.manifest", "$.requires", "d")} WHERE e.tenant_id=? AND e.enabled=1 AND e.id!=? AND d.value=? LIMIT 1`,
    )
    .bind(tenant, id, id)
    .first<{ id: string }>();
  if (dependentExtension)
    fail(
      `Desactiva primero la extensión dependiente ${dependentExtension.id}.`,
      409,
    );
  const dependentSolution = await db
    .prepare(
      `SELECT s.id FROM studio_solution_installations s,${dialectFor(db).jsonEach("s.manifest", "$.requires", "d")} WHERE s.tenant_id=? AND s.enabled=1 AND d.value=? LIMIT 1`,
    )
    .bind(tenant, id)
    .first<{ id: string }>();
  if (dependentSolution)
    fail(
      `Desactiva primero el paquete dependiente ${dependentSolution.id}.`,
      409,
    );
}

function activeDependencyGuards(
  db: D1Database,
  tenant: string,
  manifest: ExtensionManifest,
  registry: ExtensionRegistry,
) {
  return manifest.requires
    .filter((id) => !registry.isBuiltIn(id))
    .map((id) =>
      guard(
        db,
        "SELECT enabled=1 FROM studio_extension_installations WHERE tenant_id=? AND id=?",
        [tenant, id],
      ),
    );
}

function noActiveDependentsGuards(db: D1Database, tenant: string, id: string) {
  return [
    guard(
      db,
      `SELECT count(*)=0 FROM studio_extension_installations e,${dialectFor(db).jsonEach("e.manifest", "$.requires", "d")} WHERE e.tenant_id=? AND e.enabled=1 AND e.id!=? AND d.value=?`,
      [tenant, id, id],
    ),
    guard(
      db,
      `SELECT count(*)=0 FROM studio_solution_installations s,${dialectFor(db).jsonEach("s.manifest", "$.requires", "d")} WHERE s.tenant_id=? AND s.enabled=1 AND d.value=?`,
      [tenant, id],
    ),
  ];
}

function publicInstallation(
  row: StoredInstallation | null,
): ExtensionInstallation | null {
  return row ? { version: row.version, enabled: row.enabled === 1 } : null;
}

export function registerExtensions(
  app: Hono<Env>,
  options: ExtensionOptions = {},
) {
  const registry = registryFor(options);
  const objectRequirements = extensionObjectRequirementsFor(options);

  async function effectiveObjectRequirements(
    db: D1Database,
    tenant: string,
    extensionId: string,
    version?: string,
  ) {
    if (!version && objectRequirements.has(extensionId))
      return objectRequirements;
    const declared = await storeObjectRequirements(
      db,
      tenant,
      extensionId,
      version,
    );
    if (!declared.length) return objectRequirements;
    return new Map([
      ...objectRequirements,
      ...declared.map(
        (requirement) =>
          [
            `${requirement.id}:${requirement.object.name}`,
            requirement,
          ] as const,
      ),
    ]);
  }

  async function resolveExtension(
    db: D1Database,
    tenant: string,
    id: string,
    version?: string,
  ): Promise<{
    manifest: ExtensionManifest;
    builtIn: boolean;
    storeArtifact: {
      version: string;
      storedManifest: string;
      sha256: string;
    } | null;
  } | null> {
    // Lo subido por el tenant prevalece sobre lo compilado: permite
    // migrar un plugin fuera del release sin cambiar su id.
    const stored = await storePluginManifestRecord(db, tenant, id, version);
    if (stored)
      return {
        manifest: stored.manifest,
        builtIn: false,
        storeArtifact: {
          version: stored.version,
          storedManifest: stored.storedManifest,
          sha256: stored.sha256,
        },
      };
    if (version) return null;
    const compiled = registry.get(id);
    if (compiled)
      return {
        manifest: compiled.manifest,
        builtIn: compiled.builtIn === true,
        storeArtifact: null,
      };
    return null;
  }

  async function assertStoreManager(
    db: D1Database,
    tenant: string,
    principalId: string,
    extensionId: string,
  ): Promise<void> {
    // Solo lo subido al store exige administración; las compiladas
    // conservan su conducta histórica.
    if (!options.canManageExtension) return;
    if (
      registry.get(extensionId) &&
      !(await storePluginManifest(db, tenant, extensionId))
    )
      return;
    const allowed = await options.canManageExtension({
      tenantId: tenant,
      principalId: principalId,
      extensionId,
    });
    if (!allowed)
      fail("Se requiere permiso de administración del espacio.", 403);
  }

  app.get("/api/extensions", async (c) => {
    const tenant = c.get("tenant");
    const rows = await c.env.DB.prepare(
      "SELECT id,version,enabled,manifest FROM studio_extension_installations WHERE tenant_id=?",
    )
      .bind(tenant)
      .all<StoredInstallation>();
    const installed = new Map(rows.results.map((row) => [row.id, row]));
    const catalog = await storePluginCatalogWithConfigs(
      c.env.DB,
      tenant,
      new Map(rows.results.map((row) => [row.id, row.version])),
    );
    const policy = policyFor(c.env.DB);
    if (policy) {
      const data = catalog.flatMap(({ manifest, config }) => {
        const installation = publicInstallation(
          installed.get(manifest.id) ?? null,
        );
        if (!installation?.enabled) return [];
        const screens =
          config?.screens
            .filter((screen) =>
              Boolean(
                screen.object && canReadCollectionPage(policy, screen.object),
              ),
            )
            .map((screen) => {
              if ("id" in screen || screen.view !== "records") return screen;
              const readable = queryAccessFields(policy, screen.object);
              const writable = new Set(
                policy.grants
                  .filter(
                    (grant) =>
                      grant.resource === `collection:${screen.object}` &&
                      grant.action === "update" &&
                      "all" in grant.predicate &&
                      grant.predicate.all,
                  )
                  .flatMap((grant) => grant.fields),
              );
              const dayTask = screen.dayTask;
              if (!dayTask)
                return {
                  ...screen,
                  dayTaskWritableFields: readable.filter((field) =>
                    writable.has(field),
                  ),
                };
              const { dayTask: _declaration, ...rest } = screen;
              if (
                ![
                  dayTask.titleField,
                  dayTask.dueField,
                  dayTask.completedField,
                ].every((field) => readable.includes(field))
              )
                return { ...rest, dayTask: null, dayTaskWritableFields: [] };
              const parent = dayTask.parent;
              const parentAllowed =
                parent &&
                readable.includes(parent.field) &&
                canReadCollectionPage(policy, parent.collection);
              return {
                ...rest,
                dayTask: {
                  ...dayTask,
                  parent: parentAllowed ? parent : undefined,
                },
                dayTaskWritableFields: readable.filter((field) =>
                  writable.has(field),
                ),
              };
            }) ?? [];
        if (screens.length === 0) return [];
        return [
          {
            manifest,
            builtIn: false,
            store: true,
            screens,
            hasSettings:
              config?.settings !== undefined ||
              registry.get(manifest.id)?.runtime?.settings !== undefined,
            installed: installation,
          },
        ];
      });
      // A data-only grant does not grant discovery of the extension catalog.
      if (data.length === 0) accessDenied();
      return c.json({ data });
    }
    const shadowed = new Set(catalog.map(({ manifest }) => manifest.id));
    const compiledEntries = registry.ids().map((id) => {
      const extension = registry.get(id)!;
      return {
        manifest: extension.manifest,
        builtIn: extension.builtIn === true,
        installed: publicInstallation(installed.get(id) ?? null),
      };
    });
    // Lo subido al store reemplaza a lo compilado con el mismo id.
    const storeEntries = [];
    for (const { manifest, config } of catalog) {
      storeEntries.push({
        manifest,
        builtIn: false,
        store: true as const,
        shadowed: registry.get(manifest.id) !== undefined,
        hasSettings:
          config?.settings !== undefined ||
          registry.get(manifest.id)?.runtime?.settings !== undefined,
        screens: config?.screens ?? [],
        widgets: config?.widgets ?? [],
        installed: publicInstallation(installed.get(manifest.id) ?? null),
      });
    }
    return c.json({
      data: [
        ...compiledEntries.filter((entry) => !shadowed.has(entry.manifest.id)),
        ...storeEntries,
      ],
    });
  });

  app.post("/api/extensions/:id/install", async (c) => {
    const tenant = c.get("tenant");
    const id = c.req.param("id");
    const rawText = await c.req.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return fail("Datos de instalación no válidos.", 400);
      }
    }
    const body = z
      .object({
        version: z
          .string()
          .regex(
            /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
          )
          .optional(),
        adminOptions: z.record(z.string(), z.string()).optional(),
        allowDowngrade: z.boolean().optional(),
        sha256: pluginDigestSchema.optional(),
      })
      .strict()
      .safeParse(rawBody);
    if (!body.success) return fail("Datos de instalación no válidos.", 400);
    if (body.data.sha256 && !body.data.version)
      return fail("La huella del paquete requiere una versión explícita.", 400);
    if (body.data.allowDowngrade && !body.data.version)
      return fail("El rollback requiere una versión explícita.", 400);
    if (body.data.allowDowngrade && !options.canManageExtension)
      return fail("Se requiere permiso de administración del espacio.", 403);
    const extension = await resolveExtension(
      c.env.DB,
      tenant,
      id,
      body.data.version,
    );
    if (!extension) return fail("La extensión no existe en este espacio.", 404);
    if (extension.builtIn)
      return c.json({
        data: {
          id,
          version: extension.manifest.version,
          enabled: true,
          builtIn: true,
        },
      });
    await assertStoreManager(c.env.DB, tenant, c.get("principalId"), id);
    if (
      body.data.sha256 &&
      body.data.sha256 !== extension.storeArtifact?.sha256
    )
      return fail(
        "La copia del espacio no coincide con el paquete del catálogo. Recarga la página y revisa la versión.",
        409,
      );
    await assertDependencies(c.env.DB, tenant, extension.manifest, registry);
    const current = await installation(c.env.DB, tenant, id);
    const order = current
      ? compareSolutionVersions(extension.manifest.version, current.version)
      : 0;
    // Deployment updates must never install an optional plugin or re-enable it.
    if (c.req.query("update") === "enabled" && current?.enabled !== 1)
      return fail("Deployment updates require an enabled installation.", 409);
    const optionWrites: D1PreparedStatement[] = [];
    if (body.data.adminOptions) {
      if (current || !options.canManageExtension || !extension.storeArtifact)
        return fail(
          "Solo puedes definir opciones durante la instalación inicial.",
          400,
        );
      const config = await storeConfigFor(c.env.DB, tenant, id, {
        version: extension.manifest.version,
      });
      const fields = config?.settings?.adminOptions;
      const value = {
        ...config?.settings?.defaults,
        ...body.data.adminOptions,
      };
      if (
        !config?.settings ||
        !fields ||
        Object.keys(body.data.adminOptions).some(
          (k) => !fields.some((f) => f.key === k),
        ) ||
        !validAdminOptions(config.settings, value)
      )
        return fail("Opciones de instalación no válidas.", 400);
      const now = new Date().toISOString();
      const who = c.get("principalId");
      optionWrites.push(
        c.env.DB.prepare(
          "INSERT INTO extension_settings (tenant_id,extension_id,value,version,created_by_principal_id,updated_by_principal_id,created_at,updated_at) VALUES(?,?,?,1,?,?,?,?) ON CONFLICT(tenant_id,extension_id) DO UPDATE SET value=excluded.value,version=extension_settings.version+1,updated_by_principal_id=excluded.updated_by_principal_id,updated_at=excluded.updated_at",
        ).bind(tenant, id, JSON.stringify(value), who, who, now, now),
      );
    }
    const currentGuard = current
      ? guard(
          c.env.DB,
          "SELECT version=? AND enabled=? AND manifest=? FROM studio_extension_installations WHERE tenant_id=? AND id=?",
          [current.version, current.enabled, current.manifest, tenant, id],
        )
      : guard(
          c.env.DB,
          "SELECT count(*)=0 FROM studio_extension_installations WHERE tenant_id=? AND id=?",
          [tenant, id],
        );
    const manifest = canonicalJson(extension.manifest);
    const storeArtifactGuard = extension.storeArtifact
      ? guard(
          c.env.DB,
          "SELECT count(*)=1 FROM plugin_store_artifacts WHERE tenant_id=? AND id=? AND version=? AND manifest=? AND sha256=?",
          [
            tenant,
            id,
            extension.storeArtifact.version,
            extension.storeArtifact.storedManifest,
            extension.storeArtifact.sha256,
          ],
        )
      : null;
    if (current) {
      if (order < 0 && !body.data.allowDowngrade)
        return fail("No se puede instalar una versión anterior.", 409);
      if (
        order === 0 &&
        canonicalJson(JSON.parse(current.manifest)) !== manifest
      )
        return fail(
          "Esta versión ya está instalada con otro contenido. Publica una versión nueva.",
          409,
        );
      if (order === 0 && current.enabled === 1) {
        const provisioning = await prepareExtensionObjectProvisioning(
          c.env.DB,
          tenant,
          await effectiveObjectRequirements(
            c.env.DB,
            tenant,
            id,
            extension.manifest.version,
          ),
          id,
        );
        if (provisioning.starts.length)
          await transaction(c.env.DB, [
            ...(storeArtifactGuard ? [storeArtifactGuard.start] : []),
            currentGuard.start,
            ...provisioning.starts,
            ...provisioning.writes,
            ...provisioning.ends,
            currentGuard.end,
            ...(storeArtifactGuard ? [storeArtifactGuard.end] : []),
          ]);
        return c.json({
          data: { id, version: current.version, enabled: true, builtIn: false },
        });
      }
    }
    const dependencyGuards = activeDependencyGuards(
      c.env.DB,
      tenant,
      extension.manifest,
      registry,
    );
    const provisioning = await prepareExtensionObjectProvisioning(
      c.env.DB,
      tenant,
      await effectiveObjectRequirements(
        c.env.DB,
        tenant,
        id,
        extension.manifest.version,
      ),
      id,
      current && order > 0
        ? await storeObjectRequirements(c.env.DB, tenant, id, current.version)
        : [],
    );
    await transaction(c.env.DB, [
      ...(storeArtifactGuard ? [storeArtifactGuard.start] : []),
      currentGuard.start,
      ...dependencyGuards.map((dependency) => dependency.start),
      ...provisioning.starts,
      ...provisioning.writes,
      ...optionWrites,
      c.env.DB.prepare(
        `INSERT INTO studio_extension_installations(tenant_id,id,version,enabled,manifest) VALUES (?,?,?,1,?) ON CONFLICT(tenant_id,id) DO UPDATE SET version=excluded.version,enabled=1,manifest=excluded.manifest,updated_at=${dialectFor(c.env.DB).utcNow()}`,
      ).bind(tenant, id, extension.manifest.version, manifest),
      audit(
        c.env.DB,
        tenant,
        current ? "extension.enabled" : "extension.installed",
        id,
        null,
        { version: extension.manifest.version },
      ),
      ...provisioning.ends,
      ...dependencyGuards.map((dependency) => dependency.end),
      currentGuard.end,
      ...(storeArtifactGuard ? [storeArtifactGuard.end] : []),
    ]);
    return c.json({
      data: {
        id,
        version: extension.manifest.version,
        enabled: true,
        builtIn: false,
      },
    });
  });

  app.patch("/api/extensions/:id", async (c) => {
    const input = z
      .object({ enabled: z.boolean() })
      .strict()
      .parse(await c.req.json());
    const tenant = c.get("tenant");
    const id = c.req.param("id");
    const extension = await resolveExtension(c.env.DB, tenant, id);
    if (!extension) return fail("La extensión no existe en este espacio.", 404);
    if (extension.builtIn)
      return c.json({
        data: {
          id,
          version: extension.manifest.version,
          enabled: true,
          builtIn: true,
        },
      });
    const current = await installation(c.env.DB, tenant, id);
    if (!current)
      return fail("La extensión no está instalada en este espacio.", 404);
    await assertStoreManager(c.env.DB, tenant, c.get("principalId"), id);
    if (input.enabled)
      await assertDependencies(c.env.DB, tenant, extension.manifest, registry);
    else await assertCanDisable(c.env.DB, tenant, id);
    if ((current.enabled === 1) === input.enabled)
      return c.json({
        data: {
          id,
          version: current.version,
          enabled: input.enabled,
          builtIn: false,
        },
      });
    const currentGuard = guard(
      c.env.DB,
      "SELECT version=? AND enabled=? AND manifest=? FROM studio_extension_installations WHERE tenant_id=? AND id=?",
      [current.version, current.enabled, current.manifest, tenant, id],
    );
    const stateGuards = input.enabled
      ? activeDependencyGuards(c.env.DB, tenant, extension.manifest, registry)
      : noActiveDependentsGuards(c.env.DB, tenant, id);
    await transaction(c.env.DB, [
      currentGuard.start,
      ...stateGuards.map((state) => state.start),
      c.env.DB.prepare(
        `UPDATE studio_extension_installations SET enabled=?,updated_at=${dialectFor(c.env.DB).utcNow()} WHERE tenant_id=? AND id=?`,
      ).bind(input.enabled ? 1 : 0, tenant, id),
      audit(
        c.env.DB,
        tenant,
        input.enabled ? "extension.enabled" : "extension.disabled",
        id,
        null,
        { version: current.version },
      ),
      ...stateGuards.map((state) => state.end),
      currentGuard.end,
    ]);
    return c.json({
      data: {
        id,
        version: current.version,
        enabled: input.enabled,
        builtIn: false,
      },
    });
  });
}
