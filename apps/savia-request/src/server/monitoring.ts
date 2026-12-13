import { dialectFor } from "@savia/db/dialect";
import type { Env } from "./env";
import { tenantWasPurgedSince } from "./request-cache";

type ContractChange = {
  flowId: string;
  versionId: string;
  added: string[];
  removed: string[];
  changed: { path: string; from: string; to: string }[];
  consumers: {
    connectorId: string;
    connectorName: string;
    actions: string[];
  }[];
};

type ProviderWatch = {
  id: string;
  tenantId: string;
  url: string;
  flowIds: string[];
};
type ProviderChange = {
  providerId: string;
  eventId: string;
  flowIds: string[];
  added: string[];
  removed: string[];
  changed: { path: string; from: string; to: string }[];
  consumers: ContractChange["consumers"];
};

function inferredSchema(value: unknown): Record<string, unknown> {
  if (value === null) return { type: "null" };
  if (Array.isArray(value))
    return {
      type: "array",
      ...(value.length ? { items: inferredSchema(value[0]) } : {}),
    };
  if (typeof value === "object")
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          inferredSchema(entry),
        ]),
      ),
    };
  return { type: typeof value };
}

function contractOf(definition: string): Record<string, unknown> {
  const flow = JSON.parse(definition) as {
    input?: Record<string, string>;
  };
  const fields: Record<string, unknown> = {};
  for (const key of Object.keys(flow.input ?? {}).sort()) {
    let schema: Record<string, unknown> = { type: "string" };
    if (key.endsWith("_request_body")) {
      try {
        schema = {
          ...schema,
          contentSchema: inferredSchema(JSON.parse(flow.input![key])),
        };
      } catch {
        // Non-JSON request bodies are represented as strings in OpenAPI.
      }
    }
    fields[key] = schema;
  }
  return fields;
}

function schemaPaths(
  value: unknown,
  path = "",
  out = new Map<string, string>(),
) {
  if (!value || typeof value !== "object") {
    out.set(path || "$", JSON.stringify(value));
    return out;
  }
  const entries = Array.isArray(value)
    ? value.map((child, index) => [String(index), child] as const)
    : Object.entries(value as Record<string, unknown>);
  const children = entries.filter(
    ([, child]) => child && typeof child === "object",
  );
  const shape = Object.fromEntries(
    entries
      .filter(([, child]) => !child || typeof child !== "object")
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  out.set(path || "$", JSON.stringify(shape));
  for (const [key, child] of children)
    schemaPaths(
      child,
      `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
      out,
    );
  return out;
}

function compareContracts(before: unknown, after: unknown) {
  const oldPaths = schemaPaths(before);
  const newPaths = schemaPaths(after);
  const added = [...newPaths.keys()].filter((path) => !oldPaths.has(path));
  const removed = [...oldPaths.keys()].filter((path) => !newPaths.has(path));
  const changed = [...newPaths.keys()]
    .filter(
      (path) => oldPaths.has(path) && oldPaths.get(path) !== newPaths.get(path),
    )
    .map((path) => ({
      path,
      from: oldPaths.get(path) ?? "",
      to: newPaths.get(path) ?? "",
    }));
  return { added, removed, changed };
}

async function contractChanges(env: Env, tenant: string, now: string) {
  const versions = await env.DB.prepare(
    `SELECT id,flow_id,definition FROM tenant_flow_versions
      WHERE tenant_id=? AND id IN (
        SELECT id FROM (
          SELECT id,ROW_NUMBER() OVER(PARTITION BY flow_id ORDER BY created_at DESC,id DESC) AS rank
          FROM tenant_flow_versions WHERE tenant_id=?
        ) ranked WHERE rank=1
      ) ORDER BY flow_id`,
  )
    .bind(tenant, tenant)
    .all<{ id: string; flow_id: string; definition: string }>();
  const changes: ContractChange[] = [];
  for (const version of versions.results) {
    const contract = contractOf(version.definition);
    const encoded = JSON.stringify(contract);
    const previous = await env.DB.prepare(
      "SELECT version_id,contract FROM savia_request_contract_state WHERE tenant_id=? AND flow_id=?",
    )
      .bind(tenant, version.flow_id)
      .first<{ version_id: string | null; contract: string }>();
    if (previous && previous.contract !== encoded) {
      const { added, removed, changed } = compareContracts(
        JSON.parse(previous.contract),
        contract,
      );
      const rows = await env.DB.prepare(
        "SELECT id,definition FROM savia_request_connectors WHERE tenant_id=? ORDER BY id",
      )
        .bind(tenant)
        .all<{ id: string; definition: string }>();
      const consumers = rows.results.flatMap((row) => {
        const connector = JSON.parse(row.definition) as {
          name?: string;
          actions?: { flowId: string; name: string }[];
          buttons?: { actionId: string; name: string }[];
        };
        const actions = (connector.actions ?? [])
          .filter((action) => action.flowId === version.flow_id)
          .map((action) => action.name);
        const buttons = (connector.buttons ?? [])
          .filter((button) => button.actionId === version.flow_id)
          .map((button) => button.name);
        return actions.length || buttons.length
          ? [
              {
                connectorId: row.id,
                connectorName: connector.name ?? row.id,
                actions: [...actions, ...buttons],
              },
            ]
          : [];
      });
      const change = {
        flowId: version.flow_id,
        versionId: version.id,
        added,
        removed,
        changed,
        consumers,
      };
      await env.DB.prepare(
        `INSERT INTO savia_request_contract_events(tenant_id,flow_id,version_id,change_json,created_at,acknowledged_at)
         VALUES(?,?,?,?,?,NULL) ON CONFLICT(tenant_id,flow_id,version_id) DO NOTHING`,
      )
        .bind(tenant, version.flow_id, version.id, JSON.stringify(change), now)
        .run();
    }
    await env.DB.prepare(
      `INSERT INTO savia_request_contract_state(tenant_id,flow_id,version_id,contract,updated_at)
       VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,flow_id) DO UPDATE SET
       version_id=excluded.version_id,contract=excluded.contract,updated_at=excluded.updated_at`,
    )
      .bind(tenant, version.flow_id, version.id, encoded, now)
      .run();
  }
  const active = await env.DB.prepare(
    "SELECT change_json FROM savia_request_contract_events WHERE tenant_id=? AND acknowledged_at IS NULL ORDER BY created_at DESC,flow_id",
  )
    .bind(tenant)
    .all<{ change_json: string }>();
  return active.results.map((row) => JSON.parse(row.change_json));
}

function providerWatches(raw: string | undefined): ProviderWatch[] {
  if (!raw) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || value.length > 50)
    throw new Error("Invalid provider OpenAPI watch configuration");
  return value.map((entry) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.id !== "string" ||
      !/^[a-z0-9-]{1,80}$/.test(entry.id) ||
      typeof entry.tenantId !== "string" ||
      !/^tenant:[1-9]\d*$/.test(entry.tenantId) ||
      typeof entry.url !== "string" ||
      !Array.isArray(entry.flowIds) ||
      entry.flowIds.length > 100 ||
      entry.flowIds.some(
        (id: unknown) =>
          typeof id !== "string" || !/^[a-z0-9-]{1,80}$/.test(id),
      )
    )
      throw new Error("Invalid provider OpenAPI watch configuration");
    const url = new URL(entry.url);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (
      !loopback ||
      url.protocol !== "http:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        "Provider OpenAPI watches must use configured loopback HTTP URLs",
      );
    return {
      id: entry.id,
      tenantId: entry.tenantId,
      url: url.href,
      flowIds: [...new Set(entry.flowIds as string[])],
    };
  });
}

const schemaKeys = new Set([
  "$ref",
  "type",
  "properties",
  "required",
  "items",
  "contentSchema",
  "additionalProperties",
  "enum",
  "const",
  "format",
  "nullable",
  "oneOf",
  "anyOf",
  "allOf",
  "not",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
]);
function schemaOnly(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaOnly);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => schemaKeys.has(key))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => [
        key,
        key === "properties" && child && typeof child === "object"
          ? Object.fromEntries(
              Object.entries(child)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([name, property]) => [name, schemaOnly(property)]),
            )
          : schemaOnly(child),
      ]),
  );
}

function openApiContract(document: unknown): Record<string, unknown> {
  if (!document || typeof document !== "object")
    throw new Error("Invalid OpenAPI document");
  const spec = document as Record<string, unknown>;
  if (
    (typeof spec.openapi !== "string" && typeof spec.swagger !== "string") ||
    !spec.paths ||
    typeof spec.paths !== "object"
  )
    throw new Error("Invalid OpenAPI document");
  const paths: Record<string, unknown> = {};
  const methods = new Set([
    "get",
    "put",
    "post",
    "delete",
    "patch",
    "options",
    "head",
    "trace",
  ]);
  for (const [path, item] of Object.entries(
    spec.paths as Record<string, unknown>,
  ).sort(([a], [b]) => a.localeCompare(b))) {
    if (!item || typeof item !== "object") continue;
    const operations: Record<string, unknown> = {};
    for (const [method, operation] of Object.entries(
      item as Record<string, unknown>,
    )) {
      if (!methods.has(method) || !operation || typeof operation !== "object")
        continue;
      const op = operation as Record<string, unknown>;
      const endpoints: Record<string, unknown> = {};
      if (Array.isArray(op.parameters))
        endpoints.parameters = op.parameters.map((parameter) => {
          const value = parameter as Record<string, unknown>;
          return {
            name: value.name,
            in: value.in,
            required: value.required,
            schema: schemaOnly(value.schema),
          };
        });
      const requestBody = op.requestBody as Record<string, unknown> | undefined;
      if (requestBody?.content && typeof requestBody.content === "object")
        endpoints.requestBody = Object.fromEntries(
          Object.entries(requestBody.content as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([media, content]) => [
              media,
              schemaOnly((content as Record<string, unknown>)?.schema),
            ]),
        );
      if (op.responses && typeof op.responses === "object") {
        endpoints.responses = Object.fromEntries(
          Object.entries(op.responses as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([code, response]) => {
              const content = (response as Record<string, unknown>)?.content;
              return [
                code,
                content && typeof content === "object"
                  ? Object.fromEntries(
                      Object.entries(content as Record<string, unknown>)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([media, schema]) => [
                          media,
                          schemaOnly(
                            (schema as Record<string, unknown>)?.schema,
                          ),
                        ]),
                    )
                  : {},
              ];
            }),
        );
      }
      operations[method] = endpoints;
    }
    paths[path] = operations;
  }
  const schemas = (spec.components as Record<string, unknown> | undefined)
    ?.schemas;
  return {
    paths,
    schemas:
      schemas && typeof schemas === "object"
        ? Object.fromEntries(
            Object.entries(schemas as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([name, schema]) => [name, schemaOnly(schema)]),
          )
        : {},
  };
}

async function fetchProviderContracts(env: Env, tenants: Set<string>) {
  const watches = providerWatches(env.PROVIDER_OPENAPI_SPECS).filter((watch) =>
    tenants.has(watch.tenantId),
  );
  return Promise.all(
    watches.map(async (watch) => {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 5000);
      try {
        const response = await fetch(watch.url, {
          method: "GET",
          headers: { accept: "application/json" },
          redirect: "manual",
          signal: abort.signal,
        });
        if (!response.ok || response.status >= 300)
          throw new Error(`OpenAPI endpoint returned ${response.status}`);
        const length = Number(response.headers.get("content-length"));
        if (Number.isFinite(length) && length > 1_000_000)
          throw new Error("OpenAPI document exceeds the monitoring limit");
        const reader = response.body?.getReader();
        if (!reader) throw new Error("OpenAPI response has no body");
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          total += chunk.value.byteLength;
          if (total > 1_000_000) {
            await reader.cancel();
            throw new Error("OpenAPI document exceeds the monitoring limit");
          }
          chunks.push(chunk.value);
        }
        const body = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const encoded = new TextDecoder().decode(body);
        return {
          watch,
          contract: openApiContract(JSON.parse(encoded)),
          error: null,
        };
      } catch {
        return {
          watch,
          contract: null,
          error: "No se pudo consultar el OpenAPI local.",
        };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

async function providerChanges(
  env: Env,
  tenant: string,
  now: string,
  checks: Awaited<ReturnType<typeof fetchProviderContracts>>,
) {
  const scoped = checks.filter((check) => check.watch.tenantId === tenant);
  const status: { providerId: string; ok: boolean; error?: string }[] = [];
  for (const check of scoped) {
    status.push({
      providerId: check.watch.id,
      ok: !check.error,
      ...(check.error ? { error: check.error } : {}),
    });
    if (!check.contract) continue;
    const encoded = JSON.stringify(check.contract);
    const previous = await env.DB.prepare(
      "SELECT contract FROM savia_request_provider_contract_state WHERE tenant_id=? AND provider_id=?",
    )
      .bind(tenant, check.watch.id)
      .first<{ contract: string }>();
    if (previous && previous.contract !== encoded) {
      const { added, removed, changed } = compareContracts(
        JSON.parse(previous.contract),
        check.contract,
      );
      const rows = await env.DB.prepare(
        "SELECT id,definition FROM savia_request_connectors WHERE tenant_id=? ORDER BY id",
      )
        .bind(tenant)
        .all<{ id: string; definition: string }>();
      const flowIds = new Set(check.watch.flowIds);
      const consumers = rows.results.flatMap((row) => {
        const connector = JSON.parse(row.definition) as {
          name?: string;
          actions?: { flowId: string; name: string }[];
          buttons?: { actionId: string; name: string }[];
        };
        const actions = (connector.actions ?? [])
          .filter((item) => flowIds.has(item.flowId))
          .map((item) => item.name);
        const buttons = (connector.buttons ?? [])
          .filter((item) => flowIds.has(item.actionId))
          .map((item) => item.name);
        return actions.length || buttons.length
          ? [
              {
                connectorId: row.id,
                connectorName: connector.name ?? row.id,
                actions: [...actions, ...buttons],
              },
            ]
          : [];
      });
      const change: ProviderChange = {
        providerId: check.watch.id,
        eventId: now,
        flowIds: check.watch.flowIds,
        added,
        removed,
        changed,
        consumers,
      };
      await env.DB.prepare(
        `INSERT INTO savia_request_provider_contract_events(tenant_id,provider_id,change_json,created_at,acknowledged_at)
         VALUES(?,?,?,?,NULL) ON CONFLICT(tenant_id,provider_id,created_at) DO NOTHING`,
      )
        .bind(tenant, check.watch.id, JSON.stringify(change), now)
        .run();
    }
    await env.DB.prepare(
      `INSERT INTO savia_request_provider_contract_state(tenant_id,provider_id,contract,updated_at)
       VALUES(?,?,?,?) ON CONFLICT(tenant_id,provider_id) DO UPDATE SET contract=excluded.contract,updated_at=excluded.updated_at`,
    )
      .bind(tenant, check.watch.id, encoded, now)
      .run();
  }
  const active = await env.DB.prepare(
    "SELECT change_json FROM savia_request_provider_contract_events WHERE tenant_id=? AND acknowledged_at IS NULL ORDER BY created_at DESC,provider_id",
  )
    .bind(tenant)
    .all<{ change_json: string }>();
  return {
    status,
    changes: active.results.map((row) => JSON.parse(row.change_json)),
  };
}

/** Run one background check. Provider requests are restricted to deployment-configured loopback endpoints. */
export async function runBackgroundMonitoring(env: Env, at = Date.now()) {
  const now = new Date(at).toISOString();
  const tenants = await env.DB.prepare(
    `SELECT tenant_id FROM tenant_flow_runs
     UNION SELECT tenant_id FROM tenant_flow_versions
     UNION SELECT tenant_id FROM savia_request_connections
     UNION SELECT tenant_id FROM savia_request_connectors
     ORDER BY tenant_id`,
  ).all<{ tenant_id: string }>();
  const dueTenants: string[] = [];
  for (const { tenant_id: tenant } of tenants.results) {
    const state = await env.DB.prepare(
      "SELECT checked_at FROM savia_request_monitor_snapshots WHERE tenant_id=?",
    )
      .bind(tenant)
      .first<{ checked_at: string }>();
    if (!state || at - Date.parse(state.checked_at) >= 60 * 60 * 1000)
      dueTenants.push(tenant);
  }
  const providerChecks = await fetchProviderContracts(env, new Set(dueTenants));
  const duration =
    dialectFor(env.DB).name === "postgres"
      ? `COALESCE((summary::jsonb->>'durationMs')::numeric,
         (SELECT SUM((entry->>'durationMs')::numeric) FROM jsonb_array_elements(summary::jsonb->'steps') AS entry))`
      : `CASE WHEN json_valid(summary) THEN COALESCE(json_extract(summary,'$.durationMs'),
         (SELECT SUM(json_extract(value,'$.durationMs')) FROM json_each(summary,'$.steps'))) END`;
  for (const tenant of dueTenants) {
    const since = new Date(at - 24 * 60 * 60 * 1000).toISOString();
    const [groups, expiring, contracts, providers] = await Promise.all([
      env.DB.prepare(
        `WITH runs AS (
          SELECT id,flow_id,mode,status,created_at,
            CASE WHEN status IN ('success','failed') THEN ${duration} END AS duration
          FROM tenant_flow_runs WHERE tenant_id=? AND created_at>=?
        ), ranked AS (
          SELECT *,ROW_NUMBER() OVER(PARTITION BY flow_id,mode,status ORDER BY created_at DESC,id DESC) AS position
          FROM runs
        )
        SELECT flow_id AS flow,mode,status,COUNT(*) AS total,MAX(created_at) AS latest,
          ROUND(AVG(duration)) AS averageMs,MAX(duration) AS peakMs,COUNT(duration) AS timed,
          AVG(CASE WHEN position<=5 THEN duration END) AS recent,
          AVG(CASE WHEN position BETWEEN 6 AND 10 THEN duration END) AS baseline,
          COUNT(CASE WHEN position<=10 THEN duration END) AS samples
        FROM ranked GROUP BY flow_id,mode,status ORDER BY latest DESC`,
      )
        .bind(tenant, since)
        .all(),
      env.DB.prepare(
        "SELECT id,name,expires_at FROM savia_request_connections WHERE tenant_id=? AND expires_at IS NOT NULL AND expires_at<=? ORDER BY expires_at,id LIMIT 50",
      )
        .bind(tenant, new Date(at + 7 * 24 * 60 * 60 * 1000).toISOString())
        .all<{ id: string; name: string; expires_at: string }>(),
      contractChanges(env, tenant, now),
      providerChanges(env, tenant, now, providerChecks),
    ]);
    const snapshot = {
      checkedAt: now,
      windowHours: 24,
      groups: groups.results.map((row) => ({
        ...row,
        total: Number(row.total),
        timed: Number(row.timed),
        averageMs: row.averageMs == null ? null : Number(row.averageMs),
        peakMs: row.peakMs == null ? null : Number(row.peakMs),
        recurrent: row.status === "failed" && Number(row.total) >= 3,
        degraded:
          Number(row.samples) === 10 &&
          Number(row.recent) >= Math.max(500, Number(row.baseline) * 2),
      })),
      expiring: expiring.results.map((row) => ({
        name: row.name,
        environment: row.id.includes("::") ? row.id.split("::")[0] : "base",
        expiresAt: row.expires_at,
      })),
      contracts,
      providers: providers.status,
      providerContracts: providers.changes,
    };
    await env.DB.prepare(
      `INSERT INTO savia_request_monitor_snapshots(tenant_id,checked_at,snapshot)
       VALUES(?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET
       checked_at=excluded.checked_at,snapshot=excluded.snapshot`,
    )
      .bind(tenant, now, JSON.stringify(snapshot))
      .run();
  }
  for (const { tenant_id: tenant } of tenants.results) {
    if (!(await tenantWasPurgedSince(env.DB, tenant, at))) continue;
    await env.DB.batch(
      [
        "savia_request_monitor_snapshots",
        "savia_request_contract_state",
        "savia_request_contract_events",
        "savia_request_provider_contract_state",
        "savia_request_provider_contract_events",
      ].map((table) =>
        env.DB.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).bind(tenant),
      ),
    );
  }
  return { checkedAt: now, tenants: dueTenants.length };
}

export async function readMonitoringSnapshot(env: Env, tenant: string) {
  const row = await env.DB.prepare(
    "SELECT checked_at,snapshot FROM savia_request_monitor_snapshots WHERE tenant_id=?",
  )
    .bind(tenant)
    .first<{ checked_at: string; snapshot: string }>();
  return row ? JSON.parse(row.snapshot) : null;
}
