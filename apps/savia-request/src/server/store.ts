import { dialectFor } from "@savia/db/dialect";
import { daneCityFlow } from "./dane";
import type { Env } from "./env";
import type { Flow, Run, Variable } from "./types";
import seed from "./seed.json";
import catalog from "./catalog.json";
import { isPlatformTenant, scopeTenant, TenantPurgedError } from "./tenant";
import { isBundleFlow } from "./provider-profile";
import { prepareTenantCachePurge, tenantPurgeKey } from "./request-cache";

const exampleRequestBundleBundleId = "example-request-bundle";
const exampleRequestBundleBundleVersion = "1.1.0";

const compiledSeed = seed as Flow | null;
const compiledCatalog = catalog as unknown as Flow[];
const bytes = (value: string) =>
  Uint8Array.from(atob(value), (x) => x.charCodeAt(0));
const base64 = (value: Uint8Array) => {
  let data = "";
  for (let i = 0; i < value.length; i += 8192)
    data += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(data);
};
async function key(env: Env) {
  return crypto.subtle.importKey(
    "raw",
    bytes(env.ENCRYPTION_KEY),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(env: Env, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await key(env),
    new TextEncoder().encode(value),
  );
  return base64(iv) + "." + base64(new Uint8Array(encrypted));
}
export async function unseal(env: Env, value: string) {
  const [iv, data] = value.split(".");
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(iv) },
      await key(env),
      bytes(data),
    ),
  );
}

export { scopeTenant };

const nowIso = () => new Date().toISOString();

type StoredVariable = { key: string; value: string; secret: number };

async function baseVariables(env: Env, id: string): Promise<StoredVariable[]> {
  const rows = await env.DB.prepare(
    "SELECT key,value,secret FROM flow_variables WHERE flow_id=?",
  )
    .bind(id)
    .all<StoredVariable>();
  return rows.results;
}

async function overlayVariables(
  env: Env,
  tenant: string,
  id: string,
): Promise<StoredVariable[]> {
  const rows = await env.DB.prepare(
    "SELECT key,value,secret FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=?",
  )
    .bind(tenant, id)
    .all<StoredVariable>();
  return rows.results;
}

function effectiveVariableRow(
  base?: StoredVariable,
  override?: StoredVariable,
) {
  if (override?.secret && !override.value && base?.secret) return base;
  return override ?? base;
}

function parseFlowDefinition(
  definition: string,
): (Flow & { deleted?: boolean }) | null {
  try {
    return JSON.parse(definition) as Flow & { deleted?: boolean };
  } catch {
    return null;
  }
}

function withFolderFallback(
  flow: Flow & { deleted?: boolean },
): Flow & { deleted?: boolean } {
  const source =
    flow.steps[0]?.sourcePath ??
    compiledCatalog.find((x) => x.id === flow.id)?.steps[0]?.sourcePath;
  flow.folderPath ??=
    source?.split("/").slice(0, -1).join("/") ?? "Mis requests";
  return flow;
}

// The standalone seed can be an older copy of a shipped flow. Prefer the
// catalog on fresh installs, without replacing any persisted definition.
const initialFlows = [
  ...new Map(
    [
      ...(compiledSeed ? [compiledSeed] : []),
      ...compiledCatalog,
      daneCityFlow,
    ].map((flow) => [flow.id, flow] as const),
  ).values(),
];

export function catalogFingerprint(): string {
  return initialFlows
    .map((flow) => flow.id)
    .sort()
    .join("|");
}

let seededCatalogFingerprint: string | null = null;

/** Solo para tests: olvida la siembra conservada en memoria. */
export function resetSeedCache(): void {
  seededCatalogFingerprint = null;
}

export async function seedOnce(env: Env) {
  const fingerprint = catalogFingerprint();
  if (seededCatalogFingerprint === fingerprint) {
    // Evita trabajo de siembra repetido por petición: una sola lectura
    // ligera verifica que el catálogo siga presente (p. ej. tras un
    // vaciado en tests). Un despliegue con nuevas definiciones cambia el
    // fingerprint y vuelve a sembrar.
    const probe = await env.DB.prepare("SELECT id FROM flows LIMIT 1").first<{
      id: string;
    }>();
    if (probe) return;
  }
  // A cold isolate normally finds an installed catalog. Probe only the
  // shipped IDs so opening the editor does not write once per flow.
  const chunkSize = 50;
  for (let start = 0; start < initialFlows.length; start += chunkSize) {
    const group = initialFlows.slice(start, start + chunkSize);
    const existing = await env.DB.prepare(
      `SELECT id FROM flows WHERE id IN (${group.map(() => "?").join(",")})`,
    )
      .bind(...group.map((flow) => flow.id))
      .all<{ id: string }>();
    const seen = new Set(existing.results.map((row) => row.id));
    const missing = group.filter((flow) => !seen.has(flow.id));
    if (!missing.length) continue;
    const insert =
      dialectFor(env.DB).name === "postgres"
        ? "INSERT INTO flows(id,definition) VALUES(?,?) ON CONFLICT (id) DO NOTHING"
        : "INSERT OR IGNORE INTO flows(id,definition) VALUES(?,?)";
    const inserted = await env.DB.batch(
      missing.map((flow) =>
        env.DB.prepare(insert).bind(
          flow.id,
          JSON.stringify({ ...flow, variables: [] }),
        ),
      ),
    );
    // A concurrent installer can win after the probe. Only initialize
    // variables for definitions this batch actually created.
    const variables = missing.flatMap((flow, index) =>
      inserted[index].meta.changes
        ? flow.variables.map((value) => variableUpsert(env, "", flow.id, value))
        : [],
    );
    for (let i = 0; i < variables.length; i += chunkSize)
      await env.DB.batch(variables.slice(i, i + chunkSize));
  }
  seededCatalogFingerprint = fingerprint;
}
export function hasCompiledBundle(): boolean {
  return compiledCatalog.some(isBundleFlow);
}

function exampleRequestBundleFlows() {
  return compiledCatalog.filter(isBundleFlow);
}
function bundledVariables(flow: Flow): Variable[] {
  const declared = new Set(flow.variables.map((variable) => variable.key));
  const requestBodies = Object.keys(flow.input)
    .filter((key) => key.endsWith("_request_body") && !declared.has(key))
    .map((key) => ({ key, value: "", secret: false }));
  return [...flow.variables, ...requestBodies];
}
function bundledDefinition(flow: Flow) {
  const source = flow.steps[0]?.sourcePath;
  return {
    ...flow,
    variables: [],
    folderPath: source?.split("/").slice(0, -1).join("/") ?? "Mis requests",
  };
}

/** Deterministic JSON so definition hashes are stable across writes. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(",")}}`;
}

/**
 * Bundle content identity: folder moves and variable scaffolding never mark
 * a flow as drifted; step/input/config changes do. Exported for tests that
 * fabricate older installs.
 */
export function bundleContentHash(
  definition: Record<string, unknown> | Flow,
): string {
  const content: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(definition)) {
    if (key === "variables" || key === "deleted" || key === "folderPath")
      continue;
    content[key] = value;
  }
  const serialized = stableStringify(content);
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index++) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function recordBundleFlowState(
  env: Env,
  scope: string,
  flowId: string,
  definition: Record<string, unknown>,
) {
  return env.DB.prepare(
    dialectFor(env.DB).name === "postgres"
      ? "INSERT INTO bundle_flow_state(scope,flow_id,bundle_version,content_hash,updated_at) VALUES(?,?,?,?,?) ON CONFLICT (scope,flow_id) DO UPDATE SET bundle_version=excluded.bundle_version,content_hash=excluded.content_hash,updated_at=excluded.updated_at"
      : "INSERT INTO bundle_flow_state(scope,flow_id,bundle_version,content_hash,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(scope,flow_id) DO UPDATE SET bundle_version=excluded.bundle_version,content_hash=excluded.content_hash,updated_at=excluded.updated_at",
  ).bind(
    scope,
    flowId,
    exampleRequestBundleBundleVersion,
    bundleContentHash(definition),
    nowIso(),
  );
}

async function readBundleFlowState(
  env: Env,
  scope: string,
  flowId: string,
): Promise<{ bundle_version: string; content_hash: string } | null> {
  return env.DB.prepare(
    "SELECT bundle_version,content_hash FROM bundle_flow_state WHERE scope=? AND flow_id=?",
  )
    .bind(scope, flowId)
    .first<{ bundle_version: string; content_hash: string }>();
}

/** Raw effective definition distinguishing hidden (tombstone) from missing. */
async function rawScopeDefinition(
  env: Env,
  flowId: string,
  scope: string,
): Promise<{ definition: string } | { tombstone: true } | null> {
  if (!isPlatformTenant(scope)) {
    const overlay = await env.DB.prepare(
      "SELECT definition FROM tenant_flows WHERE tenant_id=? AND flow_id=?",
    )
      .bind(scope, flowId)
      .first<{ definition: string }>();
    if (overlay) {
      const parsed = parseFlowDefinition(overlay.definition);
      if (!parsed || parsed.deleted) return { tombstone: true };
      return { definition: overlay.definition };
    }
  }
  const row = await env.DB.prepare("SELECT definition FROM flows WHERE id=?")
    .bind(flowId)
    .first<{ definition: string }>();
  if (!row) return null;
  const parsed = parseFlowDefinition(row.definition);
  if (!parsed || parsed.deleted) return { tombstone: true };
  return { definition: row.definition };
}

async function installedBundleVersion(
  env: Env,
  scope: string,
): Promise<string | null> {
  const row = isPlatformTenant(scope)
    ? await env.DB.prepare("SELECT version FROM installed_bundles WHERE id=?")
        .bind(exampleRequestBundleBundleId)
        .first<{ version: string }>()
    : await env.DB.prepare(
        "SELECT version FROM tenant_bundles WHERE tenant_id=? AND id=?",
      )
        .bind(scope, exampleRequestBundleBundleId)
        .first<{ version: string }>();
  return row?.version ?? null;
}
/**
 * Installs the versioned Service package without changing configured
 * variables or secrets. With a tenant scope, definitions go to the tenant
 * overlay and the global catalog is left untouched.
 */
export async function ensureExampleRequestBundleBundle(env: Env, tenant = "") {
  const scope = scopeTenant(tenant);
  const flows = exampleRequestBundleFlows();
  if (isPlatformTenant(scope)) {
    const statements = flows.flatMap((flow) => [
      env.DB.prepare(
        "INSERT INTO flows(id,definition) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",
      ).bind(flow.id, JSON.stringify(bundledDefinition(flow))),
      ...bundledVariables(flow).map((variable) =>
        env.DB.prepare(
          dialectFor(env.DB).name === "postgres"
            ? "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?) ON CONFLICT (flow_id,key) DO NOTHING"
            : "INSERT OR IGNORE INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?)",
        ).bind(flow.id, variable.key, variable.value, variable.secret ? 1 : 0),
      ),
    ]);
    statements.push(
      env.DB.prepare(
        "INSERT INTO installed_bundles(id,version,installed_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,installed_at=excluded.installed_at",
      ).bind(
        exampleRequestBundleBundleId,
        exampleRequestBundleBundleVersion,
        nowIso(),
      ),
    );
    await env.DB.batch(statements);
    await env.DB.batch(
      flows.map((flow) =>
        recordBundleFlowState(
          env,
          scope,
          flow.id,
          bundledDefinition(flow) as Record<string, unknown>,
        ),
      ),
    );
    return {
      id: exampleRequestBundleBundleId,
      version: exampleRequestBundleBundleVersion,
      flowIds: flows.map((flow) => flow.id),
    };
  }
  // Installation may be retried. Existing definitions, including hidden
  // flows and their sync history, belong to this workspace. Only an
  // explicit bundle sync may update them.
  const existing = await env.DB.prepare(
    "SELECT flow_id FROM tenant_flows WHERE tenant_id=?",
  )
    .bind(scope)
    .all<{ flow_id: string }>();
  const installed = new Set(existing.results.map((row) => row.flow_id));
  // Keep each new definition, its baseline and its variables in one
  // transaction. A retry after a failed batch will only skip complete flows.
  type Statement = ReturnType<Env["DB"]["prepare"]>;
  const batches: Statement[][] = [];
  function enqueue(...statements: Statement[]) {
    const current = batches.at(-1);
    if (current && current.length + statements.length <= 50)
      current.push(...statements);
    else batches.push(statements);
  }
  for (const flow of flows) {
    if (installed.has(flow.id)) continue;
    enqueue(
      env.DB.prepare(
        "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO NOTHING",
      ).bind(scope, flow.id, JSON.stringify(bundledDefinition(flow)), nowIso()),
      recordBundleFlowState(
        env,
        scope,
        flow.id,
        bundledDefinition(flow) as Record<string, unknown>,
      ),
      ...bundledVariables(flow).map((variable) =>
        variableUpsert(env, scope, flow.id, variable),
      ),
    );
  }
  enqueue(
    env.DB.prepare(
      "INSERT INTO tenant_bundles(tenant_id,id,version,installed_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET version=excluded.version,installed_at=excluded.installed_at",
    ).bind(
      scope,
      exampleRequestBundleBundleId,
      exampleRequestBundleBundleVersion,
      nowIso(),
    ),
  );
  for (const chunk of batches) {
    await env.DB.batch(chunk);
  }
  return {
    id: exampleRequestBundleBundleId,
    version: exampleRequestBundleBundleVersion,
    flowIds: flows.map((flow) => flow.id),
  };
}

export type BundleFlowState =
  "current" | "customized" | "outdated" | "hidden" | "not-installed";

export type BundleStatus = {
  id: string;
  currentVersion: string;
  installedVersion: string | null;
  updateAvailable: boolean;
  flows: Array<{ flowId: string; state: BundleFlowState }>;
  summary: Record<BundleFlowState, number>;
};

// The sidebar reads status as the editor opens. Resolve tenant overrides
// and the corresponding scope's install history in the same bounded query.
async function readBundleDefinitions(env: Env, scope: string, flows: Flow[]) {
  type Entry = {
    flow_id: string;
    definition: string | null;
    content_hash: string | null;
  };
  const entries = new Map<string, Entry>();
  for (let offset = 0; offset < flows.length; offset += 50) {
    const group = flows.slice(offset, offset + 50);
    const { results } = await env.DB.prepare(
      `WITH requested(flow_id) AS (VALUES ${group.map(() => "(?)").join(",")})
       SELECT requested.flow_id, COALESCE(ov.definition, base.definition) AS definition, installed.content_hash
       FROM requested
       LEFT JOIN flows base ON base.id=requested.flow_id
       LEFT JOIN tenant_flows ov ON ov.tenant_id=? AND ov.tenant_id<>'' AND ov.flow_id=requested.flow_id
       LEFT JOIN bundle_flow_state installed ON installed.scope=? AND installed.flow_id=requested.flow_id`,
    )
      .bind(...group.map((flow) => flow.id), scope, scope)
      .all<Entry>();
    for (const row of results) entries.set(row.flow_id, row);
  }
  return entries;
}

/**
 * Compares the scope's effective definitions against the current bundle
 * without writing anything. `outdated` means a pristine install the bundle
 * moved past (safe to sync); `customized` means someone edited it after
 * installing (sync skips unless forced).
 */
export async function bundleStatus(
  env: Env,
  tenant = "",
): Promise<BundleStatus> {
  const scope = scopeTenant(tenant);
  const flows = exampleRequestBundleFlows();
  const installedVersion = await installedBundleVersion(env, scope);
  const states: Array<{ flowId: string; state: BundleFlowState }> = [];
  const definitions = await readBundleDefinitions(env, scope, flows);
  for (const flow of flows) {
    const raw = definitions.get(flow.id);
    if (raw?.definition == null) {
      states.push({ flowId: flow.id, state: "not-installed" });
      continue;
    }
    const effective = parseFlowDefinition(raw.definition);
    if (!effective || effective.deleted) {
      states.push({ flowId: flow.id, state: "hidden" });
      continue;
    }
    const currentHash = bundleContentHash(effective);
    if (
      currentHash ===
      bundleContentHash(bundledDefinition(flow) as Record<string, unknown>)
    ) {
      states.push({ flowId: flow.id, state: "current" });
      continue;
    }
    states.push({
      flowId: flow.id,
      state: raw.content_hash === currentHash ? "outdated" : "customized",
    });
  }
  const summary: Record<BundleFlowState, number> = {
    current: 0,
    customized: 0,
    outdated: 0,
    hidden: 0,
    "not-installed": 0,
  };
  for (const entry of states) summary[entry.state] += 1;
  return {
    id: exampleRequestBundleBundleId,
    currentVersion: exampleRequestBundleBundleVersion,
    installedVersion,
    updateAvailable:
      summary.outdated > 0 ||
      (installedVersion !== null &&
        installedVersion !== exampleRequestBundleBundleVersion),
    flows: states,
    summary,
  };
}

export type BundleSyncInput = { flowIds?: string[]; force?: boolean };

export type BundleSyncResult = {
  id: string;
  version: string;
  updated: string[];
  installed: string[];
  skippedCustomized: string[];
  hidden: string[];
  variablesAdded: number;
};

function variableUpsert(
  env: Env,
  scope: string,
  flowId: string,
  variable: Variable,
): ReturnType<Env["DB"]["prepare"]> {
  return isPlatformTenant(scope)
    ? env.DB.prepare(
        dialectFor(env.DB).name === "postgres"
          ? "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?) ON CONFLICT (flow_id,key) DO NOTHING"
          : "INSERT OR IGNORE INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?)",
      ).bind(flowId, variable.key, variable.value, variable.secret ? 1 : 0)
    : env.DB.prepare(
        dialectFor(env.DB).name === "postgres"
          ? "INSERT INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT (tenant_id,flow_id,key) DO NOTHING"
          : "INSERT OR IGNORE INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?)",
      ).bind(
        scope,
        flowId,
        variable.key,
        variable.value,
        variable.secret ? 1 : 0,
        nowIso(),
      );
}

async function missingVariableKeys(
  env: Env,
  scope: string,
  flowId: string,
  wanted: string[],
): Promise<string[]> {
  const existing = isPlatformTenant(scope)
    ? await env.DB.prepare("SELECT key FROM flow_variables WHERE flow_id=?")
        .bind(flowId)
        .all<{ key: string }>()
    : await env.DB.prepare(
        "SELECT key FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=?",
      )
        .bind(scope, flowId)
        .all<{ key: string }>();
  const known = new Set(existing.results.map((row) => row.key));
  return wanted.filter((key) => !known.has(key));
}

/**
 * Brings bundle flows up to date without ever overwriting configured
 * variables or resurrecting hidden flows. Pristine-but-outdated definitions
 * and missing flows are (re)installed; customized definitions are skipped
 * unless `force` is set. `flowIds` limits the operation to those flows.
 * Tenant folder placement is preserved on updates.
 */
export async function syncExampleRequestBundleBundle(
  env: Env,
  tenant = "",
  input: BundleSyncInput = {},
): Promise<BundleSyncResult> {
  const scope = scopeTenant(tenant);
  const requested = input.flowIds === undefined ? null : new Set(input.flowIds);
  const flows = exampleRequestBundleFlows().filter(
    (flow) => !requested || requested.has(flow.id),
  );
  const updated: string[] = [];
  const installed: string[] = [];
  const skippedCustomized: string[] = [];
  const hidden: string[] = [];
  let variablesAdded = 0;
  const pending: Array<ReturnType<Env["DB"]["prepare"]>> = [];
  const flush = async () => {
    for (let index = 0; index < pending.length; index += 50) {
      const chunk = pending.slice(index, index + 50);
      if (chunk.length) await env.DB.batch(chunk);
    }
    pending.length = 0;
  };

  for (const flow of flows) {
    const raw = await rawScopeDefinition(env, flow.id, scope);
    if (raw && "tombstone" in raw) {
      hidden.push(flow.id);
      continue;
    }
    const bundle = bundledDefinition(flow) as Record<string, unknown>;
    if (!raw) {
      // Fresh install into scope.
      if (isPlatformTenant(scope)) {
        pending.push(
          env.DB.prepare(
            "INSERT INTO flows(id,definition) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",
          ).bind(flow.id, JSON.stringify(bundle)),
        );
      } else {
        pending.push(
          env.DB.prepare(
            "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO UPDATE SET definition=excluded.definition,updated_at=excluded.updated_at",
          ).bind(scope, flow.id, JSON.stringify(bundle), nowIso()),
        );
      }
      pending.push(recordBundleFlowState(env, scope, flow.id, bundle));
      const missing = await missingVariableKeys(
        env,
        scope,
        flow.id,
        bundledVariables(flow).map((variable) => variable.key),
      );
      for (const variable of bundledVariables(flow)) {
        if (!missing.includes(variable.key)) continue;
        pending.push(variableUpsert(env, scope, flow.id, variable));
        variablesAdded += 1;
      }
      installed.push(flow.id);
      continue;
    }
    const effective = JSON.parse(raw.definition) as Record<string, unknown>;
    if (bundleContentHash(effective) === bundleContentHash(bundle)) continue;
    const record = await readBundleFlowState(env, scope, flow.id);
    const pristine =
      !!record && record.content_hash === bundleContentHash(effective);
    if (!pristine && !input.force) {
      skippedCustomized.push(flow.id);
      continue;
    }
    const next = {
      ...bundle,
      folderPath:
        typeof effective.folderPath === "string" && effective.folderPath
          ? effective.folderPath
          : bundle.folderPath,
    };
    if (isPlatformTenant(scope)) {
      pending.push(
        env.DB.prepare(
          "INSERT INTO flows(id,definition) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",
        ).bind(flow.id, JSON.stringify(next)),
      );
    } else {
      pending.push(
        env.DB.prepare(
          "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO UPDATE SET definition=excluded.definition,updated_at=excluded.updated_at",
        ).bind(scope, flow.id, JSON.stringify(next), nowIso()),
      );
    }
    pending.push(recordBundleFlowState(env, scope, flow.id, next));
    const missing = await missingVariableKeys(
      env,
      scope,
      flow.id,
      bundledVariables(flow).map((variable) => variable.key),
    );
    for (const variable of bundledVariables(flow)) {
      if (!missing.includes(variable.key)) continue;
      pending.push(variableUpsert(env, scope, flow.id, variable));
      variablesAdded += 1;
    }
    updated.push(flow.id);
  }
  await flush();
  const marker = isPlatformTenant(scope)
    ? env.DB.prepare(
        "INSERT INTO installed_bundles(id,version,installed_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,installed_at=excluded.installed_at",
      ).bind(
        exampleRequestBundleBundleId,
        exampleRequestBundleBundleVersion,
        nowIso(),
      )
    : env.DB.prepare(
        "INSERT INTO tenant_bundles(tenant_id,id,version,installed_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET version=excluded.version,installed_at=excluded.installed_at",
      ).bind(
        scope,
        exampleRequestBundleBundleId,
        exampleRequestBundleBundleVersion,
        nowIso(),
      );
  await env.DB.batch([marker]);
  return {
    id: exampleRequestBundleBundleId,
    version: exampleRequestBundleBundleVersion,
    updated,
    installed,
    skippedCustomized,
    hidden,
    variablesAdded,
  };
}

async function readPlatformFlow(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT definition FROM flows WHERE id=?")
    .bind(id)
    .first<{ definition: string }>();
  if (!row) return null;
  const flow = parseFlowDefinition(row.definition);
  return flow && !flow.deleted ? { definition: row.definition, flow } : null;
}

/** Effective definition: tenant overlay wins, otherwise the global catalog. */
export async function getFlow(
  env: Env,
  id: string,
  tenant = "",
): Promise<Flow | null> {
  const scope = scopeTenant(tenant);
  if (!isPlatformTenant(scope)) {
    const overlay = await env.DB.prepare(
      "SELECT definition FROM tenant_flows WHERE tenant_id=? AND flow_id=?",
    )
      .bind(scope, id)
      .first<{ definition: string }>();
    if (overlay) {
      const flow = parseFlowDefinition(overlay.definition);
      if (!flow || flow.deleted) return null;
      return { ...(withFolderFallback(flow) as Flow), customized: true };
    }
  }
  const base = await readPlatformFlow(env, id);
  if (!base) return null;
  return { ...(withFolderFallback(base.flow) as Flow), customized: false };
}

/** Every visible flow id in scope (global + tenant overlays, minus tombstones). */
export async function listScopedFlowIds(
  env: Env,
  tenant = "",
): Promise<string[]> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    const rows = await env.DB.prepare("SELECT id FROM flows ORDER BY id").all<{
      id: string;
    }>();
    return rows.results.map((row) => row.id);
  }
  const globals = await env.DB.prepare("SELECT id FROM flows").all<{
    id: string;
  }>();
  const overlays = await env.DB.prepare(
    "SELECT flow_id FROM tenant_flows WHERE tenant_id=?",
  )
    .bind(scope)
    .all<{ flow_id: string }>();
  const ids = new Set<string>([
    ...globals.results.map((row) => row.id),
    ...overlays.results.map((row) => row.flow_id),
  ]);
  return [...ids].sort();
}

/** Every visible flow definition in scope (batched, no N+1). */
export async function listScopedFlows(env: Env, tenant = ""): Promise<Flow[]> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    // Una sola consulta conjunta de definiciones globales.
    const rows = await env.DB.prepare(
      "SELECT definition FROM flows ORDER BY id",
    ).all<{ definition: string }>();
    const flows: Flow[] = [];
    for (const row of rows.results) {
      const flow = parseFlowDefinition(row.definition);
      if (!flow || flow.deleted) continue;
      flows.push({ ...(withFolderFallback(flow) as Flow), customized: false });
    }
    return flows;
  }
  // Dos consultas conjuntas (globales + overlays del tenant) y resolución
  // en memoria de precedencia, eliminaciones y orden estable. Misma forma
  // de respuesta y semántica que el patrón anterior por IDs.
  const [globals, overlays] = await Promise.all([
    env.DB.prepare("SELECT id, definition FROM flows").all<{
      id: string;
      definition: string;
    }>(),
    env.DB.prepare(
      "SELECT flow_id, definition FROM tenant_flows WHERE tenant_id=?",
    )
      .bind(scope)
      .all<{ flow_id: string; definition: string }>(),
  ]);
  const globalById = new Map(
    globals.results.map((row) => [row.id, row.definition] as const),
  );
  const overlayById = new Map(
    overlays.results.map((row) => [row.flow_id, row.definition] as const),
  );
  const ids = [
    ...new Set([...globalById.keys(), ...overlayById.keys()]),
  ].sort();
  const flows: Flow[] = [];
  for (const id of ids) {
    const overlayDefinition = overlayById.get(id);
    if (overlayDefinition !== undefined) {
      const overlay = parseFlowDefinition(overlayDefinition);
      if (!overlay || overlay.deleted) continue;
      flows.push({
        ...(withFolderFallback(overlay) as Flow),
        customized: true,
      });
      continue;
    }
    const globalDefinition = globalById.get(id);
    if (!globalDefinition) continue;
    const flow = parseFlowDefinition(globalDefinition);
    if (!flow || flow.deleted) continue;
    flows.push({ ...(withFolderFallback(flow) as Flow), customized: false });
  }
  return flows;
}

/**
 * The tenant overlay wins per key. An empty secret can inherit a platform
 * secret. Reads and reveals never expose base secrets to tenant scopes
 * (`value: ""`, `configured` from either layer); only tenant-owned secrets
 * can be revealed. Server-side execution (`decryptBaseSecrets`) resolves
 * base secrets too, so shared catalog flows run for tenants — values stay
 * in memory, hooks can never touch secrets, and response previews redact
 * them before anything is persisted or returned.
 */
export async function getVariables(
  env: Env,
  id: string,
  privateValues = false,
  tenant = "",
  decryptBaseSecrets = false,
): Promise<Variable[]> {
  const scope = scopeTenant(tenant);
  const base = await baseVariables(env, id);
  if (isPlatformTenant(scope)) {
    return Promise.all(
      base.map(async (row) => ({
        key: row.key,
        secret: !!row.secret,
        configured: !!row.value,
        overridden: false,
        value: row.secret
          ? privateValues && row.value
            ? await unseal(env, row.value)
            : ""
          : row.value,
      })),
    );
  }
  const overlay = await overlayVariables(env, scope, id);
  const baseByKey = new Map(base.map((row) => [row.key, row]));
  const overlayByKey = new Map(overlay.map((row) => [row.key, row]));
  const keys = [
    ...new Set([...baseByKey.keys(), ...overlayByKey.keys()]),
  ].sort();
  return Promise.all(
    keys.map(async (key) => {
      const baseRow = baseByKey.get(key);
      const overlayRow = overlayByKey.get(key);
      const effective = effectiveVariableRow(baseRow, overlayRow);
      const secret = Boolean(effective?.secret);
      const storedValue = effective?.value ?? "";
      const canReadSecret =
        privateValues && (effective === overlayRow || decryptBaseSecrets);
      return {
        key,
        secret,
        configured: Boolean(storedValue),
        overridden: Boolean(overlayRow),
        ...(!privateValues ? { hasPlatformDefault: Boolean(baseRow) } : {}),
        ...(!privateValues && secret && storedValue && effective === baseRow
          ? { inheritedSecret: true as const }
          : {}),
        value: !secret
          ? storedValue
          : canReadSecret && storedValue
            ? await unseal(env, storedValue)
            : "",
      };
    }),
  );
}

/** Return only the names and flags of missing declarations for the editor. */
export function missingBundledVariables(
  flowId: string,
  variables: Pick<Variable, "key">[],
): Array<{ key: string; secret: boolean }> {
  const template = compiledCatalog.find(
    (flow) => flow.id === flowId && isBundleFlow(flow),
  );
  if (!template) return [];
  const storedKeys = new Set(variables.map((variable) => variable.key));
  return template.variables
    .filter((variable) => !storedKeys.has(variable.key))
    .map(({ key, secret }) => ({ key, secret }));
}

export class SecretReplacementRequiredError extends Error {
  constructor(markingSecret: boolean) {
    super(
      markingSecret
        ? "Para marcar una variable como secreta debes reemplazar su valor."
        : "Para desmarcar un secreto debes reemplazar su valor.",
    );
    this.name = "SecretReplacementRequiredError";
  }
}

function preserveStoredSecret(row: Variable, previous?: StoredVariable) {
  if (row.value || !previous) return false;
  const wasSecret = Boolean(previous.secret);
  if (previous.value && row.secret !== wasSecret)
    throw new SecretReplacementRequiredError(row.secret);
  return row.secret && wasSecret;
}

async function prepareVariableWrites(
  env: Env,
  id: string,
  rows: Variable[],
  scope: string,
): Promise<D1PreparedStatement[]> {
  if (isPlatformTenant(scope)) {
    const existing = await baseVariables(env, id);
    const statements = [];
    for (const row of rows) {
      const old = existing.find((x) => x.key === row.key);
      if (preserveStoredSecret(row, old)) continue;
      const value =
        row.secret && row.value ? await seal(env, row.value) : row.value;
      statements.push(
        env.DB.prepare(
          "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?) ON CONFLICT(flow_id,key) DO UPDATE SET value=excluded.value,secret=excluded.secret",
        ).bind(id, row.key, value, row.secret ? 1 : 0),
      );
    }
    for (const row of existing)
      if (!rows.some((x) => x.key === row.key))
        statements.push(
          env.DB.prepare(
            "DELETE FROM flow_variables WHERE flow_id=? AND key=?",
          ).bind(id, row.key),
        );
    return statements;
  }
  const existing = await overlayVariables(env, scope, id);
  const existingByKey = new Map(existing.map((row) => [row.key, row]));
  const needsDefaults = rows.some((row) => !row.value);
  const defaults = needsDefaults ? await baseVariables(env, id) : [];
  const defaultsByKey = new Map(defaults.map((row) => [row.key, row]));
  const statements = [];
  for (const row of rows) {
    const previous = effectiveVariableRow(
      defaultsByKey.get(row.key),
      existingByKey.get(row.key),
    );
    if (preserveStoredSecret(row, previous)) continue;
    const value =
      row.secret && row.value ? await seal(env, row.value) : row.value;
    statements.push(
      env.DB.prepare(
        "INSERT INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,flow_id,key) DO UPDATE SET value=excluded.value,secret=excluded.secret,updated_at=excluded.updated_at",
      ).bind(scope, id, row.key, value, row.secret ? 1 : 0, nowIso()),
    );
  }
  for (const row of existing)
    if (!rows.some((x) => x.key === row.key))
      statements.push(
        env.DB.prepare(
          "DELETE FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=? AND key=?",
        ).bind(scope, id, row.key),
      );
  return statements;
}

/**
 * Platform scope replaces `flow_variables`. Tenant scope replaces its overlay.
 * Empty masked secrets preserve the stored value or inherit the platform value.
 */
export async function saveVariables(
  env: Env,
  id: string,
  rows: Variable[],
  tenant = "",
) {
  const statements = await prepareVariableWrites(
    env,
    id,
    rows,
    scopeTenant(tenant),
  );
  if (statements.length) await env.DB.batch(statements);
}

/**
 * Merges transferred variables without deleting anything: nonempty file
 * values win (sealed when secret); empty values keep the stored value.
 * Tenant scope writes to the overlay and never touches the global catalog.
 */
export async function importVariables(
  env: Env,
  id: string,
  rows: Variable[],
  tenant = "",
): Promise<{ applied: number; skipped: number }> {
  const scope = scopeTenant(tenant);
  const statements = [];
  let applied = 0;
  let skipped = 0;
  for (const row of rows) {
    if (!row.value) {
      skipped += 1;
      continue;
    }
    const value =
      row.secret && row.value ? await seal(env, row.value) : row.value;
    statements.push(
      isPlatformTenant(scope)
        ? env.DB.prepare(
            "INSERT INTO flow_variables(flow_id,key,value,secret) VALUES(?,?,?,?) ON CONFLICT(flow_id,key) DO UPDATE SET value=excluded.value,secret=excluded.secret",
          ).bind(id, row.key, value, row.secret ? 1 : 0)
        : env.DB.prepare(
            "INSERT INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,flow_id,key) DO UPDATE SET value=excluded.value,secret=excluded.secret,updated_at=excluded.updated_at",
          ).bind(scope, id, row.key, value, row.secret ? 1 : 0, nowIso()),
    );
    applied += 1;
  }
  if (statements.length) await env.DB.batch(statements);
  return { applied, skipped };
}

function prepareFlowWrite(
  env: Env,
  flow: Flow,
  scope: string,
): D1PreparedStatement {
  const definition = {
    id: flow.id,
    name: flow.name,
    description: flow.description,
    steps: flow.steps,
    input: flow.input,
    variables: [],
    provider: flow.provider,
    kind: flow.kind,
    resultPrefix: flow.resultPrefix,
    allowedOrigins: flow.allowedOrigins,
    folderPath: flow.folderPath,
  };
  if (isPlatformTenant(scope)) {
    return env.DB.prepare(
      "INSERT INTO flows(id,definition) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",
    ).bind(flow.id, JSON.stringify(definition));
  }
  return env.DB.prepare(
    "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO UPDATE SET definition=excluded.definition,updated_at=excluded.updated_at",
  ).bind(scope, flow.id, JSON.stringify(definition), nowIso());
}

/** Persists an effective definition in scope (tenant overlay or global). */
export async function saveFlow(
  env: Env,
  flow: Flow,
  tenant = "",
): Promise<void> {
  await prepareFlowWrite(env, flow, scopeTenant(tenant)).run();
}

export async function saveFlowAndVariables(
  env: Env,
  flow: Flow,
  rows: Variable[],
  tenant = "",
): Promise<void> {
  const scope = scopeTenant(tenant);
  const variables = await prepareVariableWrites(env, flow.id, rows, scope);
  await env.DB.batch([prepareFlowWrite(env, flow, scope), ...variables]);
}

/** Soft-delete in scope: tenant tombstones hide the global flow. */
export async function deleteFlow(
  env: Env,
  id: string,
  tenant = "",
): Promise<boolean> {
  const scope = scopeTenant(tenant);
  const flow = await getFlow(env, id, scope);
  if (!flow) return false;
  if (isPlatformTenant(scope)) {
    await env.DB.prepare(
      dialectFor(env.DB).name === "postgres"
        ? "UPDATE flows SET definition=jsonb_set(definition::jsonb,'{deleted}','true'::jsonb)::text WHERE id=?"
        : "UPDATE flows SET definition=json_set(definition,'$.deleted',json('true')) WHERE id=?",
    )
      .bind(id)
      .run();
    return true;
  }
  await env.DB.prepare(
    "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO UPDATE SET definition=excluded.definition,updated_at=excluded.updated_at",
  )
    .bind(
      scope,
      id,
      JSON.stringify({ ...flow, variables: [], deleted: true }),
      nowIso(),
    )
    .run();
  return true;
}

export type ResetStatus =
  | "unknown-flow"
  | "unknown-key"
  | "platform-default-unavailable"
  | "unchanged"
  | "reverted";

function requireTenantScope(scope: string): void {
  if (isPlatformTenant(scope))
    throw new Error("El restablecido solo aplica a scopes de tenant.");
}

/**
 * Reverts a tenant customization back to the platform catalog by removing
 * its definition and variable overlays. Tenant-only flows (no global
 * counterpart) disappear; versions and runs are kept as history.
 */
export async function resetFlow(
  env: Env,
  id: string,
  tenant: string,
  requirePlatformDefault = false,
): Promise<ResetStatus> {
  const scope = scopeTenant(tenant);
  requireTenantScope(scope);
  if (!(await getFlow(env, id, scope))) return "unknown-flow";
  const platformFlow = requirePlatformDefault
    ? await readPlatformFlow(env, id)
    : null;
  if (requirePlatformDefault && !platformFlow)
    return "platform-default-unavailable";
  const overlay = await env.DB.prepare(
    "SELECT 1 FROM tenant_flows WHERE tenant_id=? AND flow_id=?",
  )
    .bind(scope, id)
    .first();
  const variables = await env.DB.prepare(
    "SELECT 1 FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=? LIMIT 1",
  )
    .bind(scope, id)
    .first();
  if (!overlay && !variables) return "unchanged";
  // PostgreSQL holds the platform row through both deletes in the batch.
  const lock = dialectFor(env.DB).name === "postgres" ? " FOR SHARE" : "";
  const guard = platformFlow
    ? ` AND EXISTS (SELECT 1 FROM flows WHERE id=? AND definition=?${lock})`
    : "";
  const bindings = platformFlow
    ? [scope, id, id, platformFlow.definition]
    : [scope, id];
  const deleted = await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM tenant_flows WHERE tenant_id=? AND flow_id=?" + guard,
    ).bind(...bindings),
    env.DB.prepare(
      "DELETE FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=?" +
        guard,
    ).bind(...bindings),
  ]);
  if (platformFlow && !deleted.some((result) => result.meta.changes)) {
    const current = await readPlatformFlow(env, id);
    return current?.definition === platformFlow.definition
      ? "unchanged"
      : "platform-default-unavailable";
  }
  return "reverted";
}

/**
 * Reverts a single variable override back to the platform default by
 * removing its overlay row.
 */
export async function resetVariable(
  env: Env,
  id: string,
  key: string,
  tenant: string,
  requirePlatformDefault = false,
): Promise<ResetStatus> {
  const scope = scopeTenant(tenant);
  requireTenantScope(scope);
  if (!(await getFlow(env, id, scope))) return "unknown-flow";
  const base = await baseVariables(env, id);
  const overlay = await overlayVariables(env, scope, id);
  const hasDefault = base.some((row) => row.key === key);
  const hasOverride = overlay.some((row) => row.key === key);
  if (!hasDefault && !hasOverride) return "unknown-key";
  if (requirePlatformDefault && !hasDefault)
    return "platform-default-unavailable";
  if (!hasOverride) return "unchanged";
  const lock = dialectFor(env.DB).name === "postgres" ? " FOR SHARE" : "";
  const guard = requirePlatformDefault
    ? ` AND EXISTS (SELECT 1 FROM flow_variables WHERE flow_id=? AND key=?${lock})`
    : "";
  const bindings = requirePlatformDefault
    ? [scope, id, key, id, key]
    : [scope, id, key];
  const deleted = await env.DB.prepare(
    "DELETE FROM tenant_flow_variables WHERE tenant_id=? AND flow_id=? AND key=?" +
      guard,
  )
    .bind(...bindings)
    .run();
  if (requirePlatformDefault && !deleted.meta.changes)
    return (await baseVariables(env, id)).some((row) => row.key === key)
      ? "unchanged"
      : "platform-default-unavailable";
  return "reverted";
}

/** Duplicates an effective flow inside the same scope. */
export async function duplicateFlow(
  env: Env,
  sourceId: string,
  tenant = "",
): Promise<{ id: string; name: string } | null> {
  const scope = scopeTenant(tenant);
  const source = await getFlow(env, sourceId, scope);
  if (!source) return null;
  const id = "request-" + crypto.randomUUID();
  const copy = {
    ...source,
    id,
    name: source.name + " (copia)",
    steps: source.steps.map((step) => ({ ...step, id: crypto.randomUUID() })),
  };
  if (isPlatformTenant(scope)) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO flows(id,definition) VALUES(?,?)").bind(
        id,
        JSON.stringify(copy),
      ),
      env.DB.prepare(
        "INSERT INTO flow_variables(flow_id,key,value,secret) SELECT ?,key,value,secret FROM flow_variables WHERE flow_id=?",
      ).bind(id, source.id),
    ]);
    return { id, name: copy.name };
  }
  // Copy tenant-owned values and public defaults. Keep inherited secret keys
  // as empty fields for configuration in the copy.
  const base = await baseVariables(env, source.id);
  const overlay = await overlayVariables(env, scope, source.id);
  const overlayKeys = new Set(overlay.map((row) => row.key));
  const batch = [
    env.DB.prepare(
      "INSERT INTO tenant_flows(tenant_id,flow_id,definition,updated_at) VALUES(?,?,?,?)",
    ).bind(scope, id, JSON.stringify({ ...copy, variables: [] }), nowIso()),
    ...overlay.map((row) =>
      env.DB.prepare(
        "INSERT INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?)",
      ).bind(scope, id, row.key, row.value, row.secret, nowIso()),
    ),
    ...base
      .filter((row) => !overlayKeys.has(row.key))
      .map((row) =>
        env.DB.prepare(
          "INSERT INTO tenant_flow_variables(tenant_id,flow_id,key,value,secret,updated_at) VALUES(?,?,?,?,?,?)",
        ).bind(
          scope,
          id,
          row.key,
          row.secret ? "" : row.value,
          row.secret,
          nowIso(),
        ),
      ),
  ];
  await env.DB.batch(batch);
  return { id, name: copy.name };
}

export async function listFolders(env: Env, tenant = ""): Promise<string[]> {
  const scope = scopeTenant(tenant);
  const globals = await env.DB.prepare(
    "SELECT path FROM folders ORDER BY path",
  ).all<{ path: string }>();
  if (isPlatformTenant(scope)) return globals.results.map((r) => r.path);
  const overlays = await env.DB.prepare(
    "SELECT path FROM tenant_folders WHERE tenant_id=? ORDER BY path",
  )
    .bind(scope)
    .all<{ path: string }>();
  return [
    ...new Set([...globals.results, ...overlays.results].map((r) => r.path)),
  ].sort();
}

export async function folderExists(
  env: Env,
  path: string,
  tenant = "",
): Promise<boolean> {
  const scope = scopeTenant(tenant);
  if (
    await env.DB.prepare("SELECT path FROM folders WHERE path=?")
      .bind(path)
      .first()
  )
    return true;
  if (isPlatformTenant(scope)) return false;
  return Boolean(
    await env.DB.prepare(
      "SELECT path FROM tenant_folders WHERE tenant_id=? AND path=?",
    )
      .bind(scope, path)
      .first(),
  );
}

export async function createFolder(
  env: Env,
  path: string,
  tenant = "",
): Promise<void> {
  const scope = scopeTenant(tenant);
  const parts = path.split("/");
  if (isPlatformTenant(scope)) {
    await env.DB.batch(
      parts.map((_, index) =>
        env.DB.prepare(
          dialectFor(env.DB).name === "postgres"
            ? "INSERT INTO folders(path) VALUES(?) ON CONFLICT (path) DO NOTHING"
            : "INSERT OR IGNORE INTO folders(path) VALUES(?)",
        ).bind(parts.slice(0, index + 1).join("/")),
      ),
    );
    return;
  }
  await env.DB.batch(
    parts.map((_, index) =>
      env.DB.prepare(
        dialectFor(env.DB).name === "postgres"
          ? "INSERT INTO tenant_folders(tenant_id,path) VALUES(?,?) ON CONFLICT (tenant_id,path) DO NOTHING"
          : "INSERT OR IGNORE INTO tenant_folders(tenant_id,path) VALUES(?,?)",
      ).bind(scope, parts.slice(0, index + 1).join("/")),
    ),
  );
}

export async function deleteFolder(
  env: Env,
  path: string,
  tenant = "",
): Promise<void> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    await env.DB.prepare(
      "DELETE FROM folders WHERE path=? OR substr(path,1,length(?)+1)=?",
    )
      .bind(path, path, path + "/")
      .run();
    return;
  }
  await env.DB.prepare(
    "DELETE FROM tenant_folders WHERE tenant_id=? AND (path=? OR substr(path,1,length(?)+1)=?)",
  )
    .bind(scope, path, path, path + "/")
    .run();
}

export type VersionRow = { id: string; created_at: string };

export async function listVersions(
  env: Env,
  flowId: string,
  tenant = "",
): Promise<VersionRow[]> {
  const scope = scopeTenant(tenant);
  const globals = await env.DB.prepare(
    "SELECT id,created_at FROM flow_versions WHERE flow_id=? ORDER BY created_at DESC",
  )
    .bind(flowId)
    .all<VersionRow>();
  if (isPlatformTenant(scope)) return globals.results;
  const overlays = await env.DB.prepare(
    "SELECT id,created_at FROM tenant_flow_versions WHERE tenant_id=? AND flow_id=? ORDER BY created_at DESC",
  )
    .bind(scope, flowId)
    .all<VersionRow>();
  return [...overlays.results, ...globals.results].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
}

export async function publishFlow(
  env: Env,
  flowId: string,
  tenant = "",
): Promise<{ id: string } | null> {
  const scope = scopeTenant(tenant);
  const flow = await getFlow(env, flowId, scope);
  if (!flow) return null;
  const id = crypto.randomUUID();
  if (isPlatformTenant(scope)) {
    await env.DB.prepare(
      "INSERT INTO flow_versions(id,flow_id,definition,created_at) VALUES(?,?,?,?)",
    )
      .bind(id, flow.id, JSON.stringify(flow), nowIso())
      .run();
    return { id };
  }
  await env.DB.prepare(
    "INSERT INTO tenant_flow_versions(id,tenant_id,flow_id,definition,created_at) VALUES(?,?,?,?,?)",
  )
    .bind(id, scope, flow.id, JSON.stringify(flow), nowIso())
    .run();
  return { id };
}

export type ResolvedVersion = { id: string | null; definition: string } | null;

/** Tenant versions win; otherwise the latest platform version applies. */
export async function resolveVersion(
  env: Env,
  flowId: string,
  versionId: string | undefined,
  tenant = "",
): Promise<ResolvedVersion> {
  const scope = scopeTenant(tenant);
  if (versionId) {
    if (!isPlatformTenant(scope)) {
      const overlay = await env.DB.prepare(
        "SELECT id,definition FROM tenant_flow_versions WHERE tenant_id=? AND flow_id=? AND id=?",
      )
        .bind(scope, flowId, versionId)
        .first<{ id: string; definition: string }>();
      if (overlay) return overlay;
    }
    const row = await env.DB.prepare(
      "SELECT id,definition FROM flow_versions WHERE id=? AND flow_id=?",
    )
      .bind(versionId, flowId)
      .first<{ id: string; definition: string }>();
    return row;
  }
  if (!isPlatformTenant(scope)) {
    const overlay = await env.DB.prepare(
      "SELECT id,definition FROM tenant_flow_versions WHERE tenant_id=? AND flow_id=? ORDER BY created_at DESC LIMIT 1",
    )
      .bind(scope, flowId)
      .first<{ id: string; definition: string }>();
    if (overlay) return overlay;
  }
  const row = await env.DB.prepare(
    "SELECT id,definition FROM flow_versions WHERE flow_id=? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(flowId)
    .first<{ id: string; definition: string }>();
  return row;
}

export async function getVersionDefinition(
  env: Env,
  flowId: string,
  versionId: string,
  tenant = "",
): Promise<string | null> {
  const scope = scopeTenant(tenant);
  if (!isPlatformTenant(scope)) {
    const overlay = await env.DB.prepare(
      "SELECT definition FROM tenant_flow_versions WHERE tenant_id=? AND flow_id=? AND id=?",
    )
      .bind(scope, flowId, versionId)
      .first<{ definition: string }>();
    if (overlay) return overlay.definition;
  }
  const row = await env.DB.prepare(
    "SELECT definition FROM flow_versions WHERE flow_id=? AND id=?",
  )
    .bind(flowId, versionId)
    .first<{ definition: string }>();
  return row?.definition ?? null;
}

export async function createRun(
  env: Env,
  run: Run,
  tenant: string,
  requestStartedAt: number,
): Promise<void> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    await env.DB.prepare(
      "INSERT INTO flow_runs(id,flow_id,version_id,mode,status,created_at,summary) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        run.id,
        run.flowId,
        run.versionId,
        run.mode,
        run.status,
        run.createdAt,
        JSON.stringify(run),
      )
      .run();
    return;
  }
  const created = await env.DB.prepare(
    `INSERT INTO tenant_flow_runs(id,tenant_id,flow_id,version_id,mode,status,created_at,summary)
     SELECT ?,?,?,?,?,?,?,?
     WHERE NOT EXISTS (
       SELECT 1 FROM savia_request_cache WHERE cache_key=? AND created_at>=?
     )`,
  )
    .bind(
      run.id,
      scope,
      run.flowId,
      run.versionId,
      run.mode,
      run.status,
      run.createdAt,
      JSON.stringify(run),
      tenantPurgeKey(scope),
      new Date(requestStartedAt).toISOString(),
    )
    .run();
  if (created.meta.changes === 0) throw new TenantPurgedError();
}

export async function persistRun(
  env: Env,
  run: Run,
  tenant = "",
): Promise<void> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    await env.DB.prepare("UPDATE flow_runs SET status=?,summary=? WHERE id=?")
      .bind(run.status, JSON.stringify(run), run.id)
      .run();
    return;
  }
  const updated = await env.DB.prepare(
    "UPDATE tenant_flow_runs SET status=?,summary=? WHERE tenant_id=? AND id=?",
  )
    .bind(run.status, JSON.stringify(run), scope, run.id)
    .run();
  // A tenant purge removes the run receipt along with the tenant's history.
  if (updated.meta.changes === 0) throw new TenantPurgedError();
}

export async function listRuns(
  env: Env,
  flowId: string,
  tenant = "",
  offset = 0,
): Promise<Run[]> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    const rows = await env.DB.prepare(
      "SELECT summary FROM flow_runs WHERE flow_id=? ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET ?",
    )
      .bind(flowId, offset)
      .all<{ summary: string }>();
    return rows.results.map((row) => JSON.parse(row.summary) as Run);
  }
  const rows = await env.DB.prepare(
    "SELECT summary FROM tenant_flow_runs WHERE tenant_id=? AND flow_id=? ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET ?",
  )
    .bind(scope, flowId, offset)
    .all<{ summary: string }>();
  return rows.results.map((row) => JSON.parse(row.summary) as Run);
}

export async function getRun(
  env: Env,
  flowId: string,
  runId: string,
  tenant = "",
): Promise<{ summary: string; version_id: string | null } | null> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope)) {
    return env.DB.prepare(
      "SELECT summary,version_id FROM flow_runs WHERE flow_id=? AND id=?",
    )
      .bind(flowId, runId)
      .first<{ summary: string; version_id: string | null }>();
  }
  return env.DB.prepare(
    "SELECT summary,version_id FROM tenant_flow_runs WHERE tenant_id=? AND flow_id=? AND id=?",
  )
    .bind(scope, flowId, runId)
    .first<{ summary: string; version_id: string | null }>();
}

/**
 * Removes every tenant overlay row so a deleted tenant leaves no flows,
 * variables (including sealed secrets), versions, runs, folders or bundle
 * markers behind. The platform catalog is never touched: purging "" throws.
 */
export async function purgeTenant(
  env: Env,
  tenant: string,
): Promise<Record<string, number>> {
  const scope = scopeTenant(tenant);
  if (isPlatformTenant(scope))
    throw new Error("El catálogo de plataforma no se puede purgar.");
  const tables: Array<[string, string]> = [
    ["variables", "DELETE FROM tenant_flow_variables WHERE tenant_id=?"],
    ["versions", "DELETE FROM tenant_flow_versions WHERE tenant_id=?"],
    ["runs", "DELETE FROM tenant_flow_runs WHERE tenant_id=?"],
    ["folders", "DELETE FROM tenant_folders WHERE tenant_id=?"],
    ["bundles", "DELETE FROM tenant_bundles WHERE tenant_id=?"],
    ["bundleFlowStates", "DELETE FROM bundle_flow_state WHERE scope=?"],
    ["flows", "DELETE FROM tenant_flows WHERE tenant_id=?"],
    ["connections", "DELETE FROM savia_request_connections WHERE tenant_id=?"],
  ];
  const results = await env.DB.batch([
    ...tables.map(([, sql]) => env.DB.prepare(sql).bind(scope)),
    env.DB.prepare("DELETE FROM savia_request_private WHERE tenant_id=?").bind(
      scope,
    ),
    env.DB.prepare(
      "DELETE FROM savia_request_connectors WHERE tenant_id=?",
    ).bind(scope),
    ...[
      "savia_request_monitor_snapshots",
      "savia_request_contract_state",
      "savia_request_contract_events",
      "savia_request_provider_contract_state",
      "savia_request_provider_contract_events",
    ].map((table) =>
      env.DB.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).bind(scope),
    ),
    ...prepareTenantCachePurge(env.DB, scope),
  ]);
  const purged = Object.fromEntries(
    tables.map(([key], index) => [key, results[index].meta?.changes ?? 0]),
  );
  return { ...purged, cache: results.at(-1)?.meta?.changes ?? 0 };
}

export type AuditAction =
  | "connector.button"
  | "connector.publish"
  | "connector.remove"
  | "connector.execute"
  | "connection.create"
  | "connection.update"
  | "connection.delete"
  | "flow.save"
  | "flow.delete"
  | "flow.duplicate"
  | "flow.publish"
  | "flow.reset"
  | "variables.save"
  | "variables.import"
  | "variable.reveal"
  | "variable.reset"
  | "folder.create"
  | "folder.delete"
  | "bundle.ensure"
  | "bundle.sync"
  | "tenant.purge";

export type AuditEvent = {
  id: string;
  tenant: string;
  actor: string;
  action: AuditAction;
  flowId: string | null;
  detail: unknown;
  createdAt: string;
};

/**
 * Best-effort audit trail: who changed what, per scope. Never throws, so a
 * logging failure can't break the operation it describes. Secret VALUES are
 * never recorded, only keys and counts. Reads (except secret reveals) and
 * flow executions (already in flow_runs) are not logged.
 */
export async function recordAudit(
  env: Env,
  event: {
    tenant?: string;
    actor?: string;
    action: AuditAction;
    flowId?: string | null;
    detail?: unknown;
  },
): Promise<void> {
  try {
    await env.DB.prepare(
      "INSERT INTO savia_request_audit(id,tenant_id,actor,action,flow_id,detail,created_at) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        crypto.randomUUID(),
        scopeTenant(event.tenant ?? ""),
        String(event.actor ?? "").slice(0, 200),
        event.action,
        event.flowId ?? null,
        event.detail === undefined ? null : JSON.stringify(event.detail),
        new Date().toISOString(),
      )
      .run();
  } catch (error) {
    console.error(
      "audit write failed:",
      error instanceof Error ? error.message : error,
    );
  }
}

function parseAuditCursor(
  cursor: string | undefined,
): { createdAt: string; id: string } | null {
  if (!cursor) return null;
  const separator = cursor.lastIndexOf("|");
  if (separator < 0) return null;
  const createdAt = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1);
  if (!createdAt || !id || id.length > 80) return null;
  return { createdAt, id };
}

export async function listAuditEvents(
  env: Env,
  tenant = "",
  input: { limit?: number; cursor?: string } = {},
): Promise<{ events: AuditEvent[]; nextCursor: string | null }> {
  const scope = scopeTenant(tenant);
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 50) || 50, 1), 200);
  const cursor = parseAuditCursor(input.cursor);
  const rows = cursor
    ? await env.DB.prepare(
        "SELECT id,tenant_id,actor,action,flow_id,detail,created_at FROM savia_request_audit WHERE tenant_id=? AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?",
      )
        .bind(scope, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1)
        .all<{
          id: string;
          tenant_id: string;
          actor: string;
          action: AuditAction;
          flow_id: string | null;
          detail: string | null;
          created_at: string;
        }>()
    : await env.DB.prepare(
        "SELECT id,tenant_id,actor,action,flow_id,detail,created_at FROM savia_request_audit WHERE tenant_id=? ORDER BY created_at DESC,id DESC LIMIT ?",
      )
        .bind(scope, limit + 1)
        .all<{
          id: string;
          tenant_id: string;
          actor: string;
          action: AuditAction;
          flow_id: string | null;
          detail: string | null;
          created_at: string;
        }>();
  const page = rows.results.slice(0, limit);
  const last = page[page.length - 1];
  return {
    events: page.map((row) => ({
      id: row.id,
      tenant: row.tenant_id,
      actor: row.actor,
      action: row.action,
      flowId: row.flow_id,
      detail: row.detail === null ? null : JSON.parse(row.detail),
      createdAt: row.created_at,
    })),
    nextCursor:
      rows.results.length > limit && last
        ? `${last.created_at}|${last.id}`
        : null,
  };
}
