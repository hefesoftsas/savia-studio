import { getRevisionedCounts, type FilteredCount } from "./record-read-state";
import { paginationScope } from "./record-pagination";
import { dialectFor } from "@savia/db/dialect";
import type { Hono } from "hono";
import type { Env } from "./context";
import type {
  AccessAction,
  AccessPolicy,
} from "@savia/studio-shared/access-control";
import {
  usesNativeRecordStorage,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import { getObject, getRecord, parseObject, parseRecord } from "./services";
import {
  accessRecord,
  accessDenied,
  projectCrmRecord,
  accessColumns,
  requireQueryAccess,
  queryAccessFields,
  requireRecordAccess,
} from "./access-authorization";
import { decideRecord } from "@savia/studio-shared/access-evaluator";
import { compileAccessWhere } from "./access-query";
import { buildWhere } from "./query";
import { csvLine } from "@savia/studio-shared/csv";
import { parseCsvExportColumns } from "@savia/studio-shared/records-csv-export";
import { disabledSolutionObjects } from "./solution-state";
import {
  storeConfigFor,
  storePluginSidebarNavigation,
} from "./plugin-store";

function exportAccessFields(policy: AccessPolicy, name: string): string[] {
  const grants = policy.grants.filter(
    (grant) =>
      grant.resource === `collection:${name}` && grant.action === "export",
  );
  return grants.length
    ? queryAccessFields(policy, name).filter((field) =>
        grants.every((grant) => grant.fields.includes(field)),
      )
    : [];
}

export function visibleAccessObject(
  policy: AccessPolicy,
  object: StudioObject,
): StudioObject {
  const grants = policy.grants.filter(
    (g) => g.resource === `collection:${object.name}`,
  );
  const fields = new Set(
    grants.filter((g) => g.action === "read").flatMap((g) => g.fields),
  );
  const can = (action: AccessAction) => grants.some((g) => g.action === action);
  const native = usesNativeRecordStorage(object);
  return {
    ...object,
    exportFields: native ? exportAccessFields(policy, object.name) : [],
    config: {
      ...object.config,
      performance: undefined,
      fields: Object.fromEntries(
        Object.entries(object.config.fields).filter(([key]) => fields.has(key)),
      ),
      fieldOrder: object.config.fieldOrder?.filter((f) => fields.has(f)),
      studio: {
        screen: {
          ...object.config.studio?.screen,
          hidden: !policy.grants.some(
            (g) => g.resource === `page:${object.name}` && g.action === "read",
          ),
        },
        capabilities: {
          list: can("read"),
          read: can("read"),
          create: can("create"),
          update: can("update"),
          delete: native && can("delete"),
          restore: native && can("read") && can("restore"),
          schema: false,
          customFields: false,
          search: true,
          filter: true,
          sort: true,
        },
      },
    },
  };
}
export function registerAccessMiddleware(app: Hono<Env>, policy: AccessPolicy) {
  app.use("/api/*", async (c, next) => {
    const db = c.env.DB,
      tenant = c.get("tenant"),
      path = c.req.path,
      method = c.req.method;
    c.header("cache-control", "no-store");
    if (path === "/api/access-context" && method === "GET")
      return c.json({ data: policy });
    if (path === "/api/health") return next();
    // Store handlers filter the MCP catalog to actor-readable projections,
    // project accessible screens, and authorize the selected binding.
    // DANE returns public geographic reference data, independent of workspace records.
    if (
      method === "GET" &&
      (path === "/api/extensions" ||
        path === "/api/plugin-store/mcp-catalog" ||
        /^\/api\/plugin-store\/[^/]+\/shell$/.test(path) ||
        path === "/api/lookups/dane")
    )
      return next();
    if (path === "/api/bootstrap" && method === "POST")
      return c.json({ ok: true });
    if (path === "/api/objects" && method === "GET") {
      const rows = await db
        .prepare("SELECT * FROM studio_objects WHERE tenant_id=? ORDER BY name")
        .bind(tenant)
        .all();
      const disabled = await disabledSolutionObjects(db, tenant);
      const data = [];
      const filtered: Promise<FilteredCount>[] = [];
      const filteredEntries: { count: number }[] = [];
      const wholeCollections = new Map<string, { count: number }>();
      for (const row of rows.results) {
        const object = parseObject(row);
        if (
          !policy.grants.some(
            (g) => g.resource === `page:${object.name}` && g.action === "read",
          )
        )
          continue;
        if (
          disabled.has(object.name) ||
          !policy.grants.some(
            (g) =>
              g.resource === `collection:${object.name}` && g.action === "read",
          )
        )
          continue;
        const where = compileAccessWhere(
          policy,
          `collection:${object.name}`,
          "read",
          accessColumns(object, dialectFor(db)),
          dialectFor(db),
        );
        const unrestricted = policy.grants.some(
          (g) =>
            g.resource === `collection:${object.name}` &&
            g.action === "read" &&
            "all" in g.predicate &&
            g.predicate.all === true,
        );
        const entry = { ...visibleAccessObject(policy, object), count: 0 };
        data.push(entry);
        if (unrestricted) {
          wholeCollections.set(object.name, entry);
          continue;
        }
        const countSql = `SELECT count(*) AS count FROM studio_records WHERE tenant_id=? AND object_name=? AND deleted_at IS NULL AND ${where.sql}`;
        const bindings = [tenant, object.name, ...where.bindings];
        filteredEntries.push(entry);
        filtered.push(
          paginationScope([
            "menu-count",
            countSql,
            bindings,
            policy.principalId,
            policy.revision,
          ]).then((fingerprint) => ({
            objectName: object.name,
            fingerprint,
            statement: db.prepare(countSql).bind(...bindings),
          })),
        );
      }
      if (filtered.length) {
        const totals = await getRevisionedCounts(
          db,
          tenant,
          await Promise.all(filtered),
        );
        filteredEntries.forEach((entry, i) => {
          entry.count = totals[i];
        });
      }
      // Reserve one D1 parameter for the tenant. Only include collections
      // that passed both grants and have an unconditional read predicate.
      const names = [...wholeCollections.keys()];
      for (let start = 0; start < names.length; start += 99) {
        const group = names.slice(start, start + 99);
        const totals = await db
          .prepare(
            `SELECT object_name, active_count FROM studio_record_counts
           WHERE tenant_id=? AND object_name IN (${group.map(() => "?").join(",")})`,
          )
          .bind(tenant, ...group)
          .all<{ object_name: string; active_count: number }>();
        for (const row of totals.results) {
          const entry = wholeCollections.get(row.object_name);
          if (entry) entry.count = Number(row.active_count);
        }
      }
      const visibleNames = new Set(
        data
          .filter((object) => !object.config.studio?.screen?.hidden)
          .map((object) => object.name),
      );
      const pluginNavigation = await storePluginSidebarNavigation(
        db,
        tenant,
        visibleNames,
        { readableObjects: new Set(data.map((object) => object.name)) },
      );
      return c.json({
        data,
        menuLayout: null,
        ...(pluginNavigation ? { pluginNavigation } : {}),
      });
    }
    if (path.startsWith("/api/local-sync/")) return next();
    // Native store record reads are POST-shaped only because the action
    // payload carries its record id. Permit that declared read action and
    // let its handler enforce row and field grants. Other extension actions
    // remain blocked by the custom ACL middleware.
    const storeRecordReadAction =
      method === "POST" &&
      /^\/api\/extensions\/(custom\.[^/]+)\/(?:actions|record-reads)\/([^/]+)$/.exec(path);
    if (storeRecordReadAction) {
      const config = await storeConfigFor(
        db,
        tenant,
        decodeURIComponent(storeRecordReadAction[1]),
      );
      const action = config?.actions.find(
        (candidate) => candidate.id === decodeURIComponent(storeRecordReadAction[2]),
      );
      if (action?.kind === "record-read") return next();
    }
    // The history reader rechecks record access and stable historical field grants.
    if (
      method === "GET" &&
      /^\/api\/record-history\/[^/]+\/[^/]+(?:\/[^/]+)?$/.test(path)
    )
      return next();
    if (
      (method === "GET" || method === "PUT") &&
      /^\/api\/record-history\/[^/]+\/[^/]+\/[^/]+\/restore$/.test(path)
    )
      return next();
    if (
      method === "GET" &&
      /^\/api\/records\/[^/]+\/[^/]+\/document-delivery\/(?:connections|history)$/.test(
        path,
      )
    )
      return next();
    // Document delivery performs read/export row and field checks on every request.
    if (
      /^\/api\/file\/[^/]+\/delivery(?:\/(folders|prepare|confirm))?$/.test(
        path,
      )
    )
      return next();
    // Attachment handlers check the draft owner or the saved row and field grants.
    if (
      (method === "POST" &&
        (/^\/api\/file-drafts\/[^/]+(?:\/attach)?$/.test(path) ||
          /^\/api\/file\/[^/]+\/revisions$/.test(path))) ||
      (method === "GET" && /^\/api\/file-drafts\/[^/]+$/.test(path)) ||
      (method === "DELETE" && /^\/api\/file\/[^/]+$/.test(path)) ||
      (method === "GET" &&
        /^\/api\/file\/[^/]+\/(?:download|office|revisions(?:\/[^/]+\/download)?)$/.test(
          path,
        ))
    )
      return next();
    const recordMatch =
      /^\/api\/records\/([^/]+)(?:\/([^/]+))?(?:\/(restore|bulk))?$/.exec(path);
    const viewMatch = /^\/api\/views\/([^/]+)$/.exec(path);
    const detailMatch = /^\/api\/record-detail\/([^/]+)\/([^/]+)$/.exec(path);
    const importMatch = /^\/api\/import\/([^/]+)\/(preview|commit)$/.exec(path);
    const exportMatch = /^\/api\/export\/([^/]+)$/.exec(path);
    const objectMatch = /^\/api\/objects\/([^/]+)$/.exec(path);
    const filesMatch = /^\/api\/files\/([^/]+)\/([^/]+)$/.exec(path);
    const match =
      recordMatch ??
      viewMatch ??
      detailMatch ??
      exportMatch ??
      importMatch ??
      objectMatch ??
      filesMatch;
    if (!match) accessDenied();
    const name = decodeURIComponent(match[1]);
    const bulk =
      recordMatch && (recordMatch[2] === "bulk" || recordMatch[3] === "bulk");
    if (bulk) {
      const input = (await c.req.raw.clone().json()) as { action?: string };
      if (
        method !== "POST" ||
        !input.action ||
        !["update", "delete", "restore"].includes(input.action) ||
        !policy.grants.some(
          (g) =>
            g.resource === `collection:${name}` && g.action === input.action,
        )
      )
        accessDenied();
      return next();
    }
    const action: AccessAction = importMatch
      ? "import"
      : filesMatch && method !== "GET"
        ? "update"
        : exportMatch
          ? "export"
          : method === "GET"
            ? "read"
            : method === "DELETE"
              ? "delete"
              : method === "PATCH"
                ? "update"
                : recordMatch?.[3] === "restore"
                  ? "restore"
                  : "create";
    if (
      !policy.grants.some(
        (g) => g.resource === `collection:${name}` && g.action === action,
      )
    )
      accessDenied();

    if (
      (viewMatch || objectMatch || detailMatch || exportMatch) &&
      method !== "GET"
    )
      accessDenied();
    const object = await getObject(db, tenant, name);
    if (objectMatch) {
      if (
        !policy.grants.some(
          (g) => g.resource === `page:${name}` && g.action === "read",
        )
      )
        accessDenied();
      return c.json({ data: visibleAccessObject(policy, object) });
    }
    if (viewMatch) return c.json({ data: [] });
    if (detailMatch) {
      const record = await getRecord(
        db,
        tenant,
        name,
        decodeURIComponent(detailMatch[2]),
      );
      return c.json({
        data: {
          record: projectCrmRecord(policy, name, record),
          relations: [],
          page: 1,
          perPage: 20,
        },
      });
    }
    if (filesMatch) {
      const record = await getRecord(
        db,
        tenant,
        name,
        decodeURIComponent(filesMatch[2]),
      );
      requireRecordAccess(
        db,
        name,
        method === "GET" ? "read" : "update",
        record,
      );
      const fields = decideRecord(
        policy,
        `collection:${name}`,
        method === "GET" ? "read" : "update",
        accessRecord(record),
      ).fields;
      if (method === "GET") {
        await next();
        if (c.res.ok) {
          const payload = (await c.res.clone().json()) as {
            data: Array<{ field?: string }>;
          };
          payload.data = payload.data.filter(
            (f) => !f.field || fields.includes(f.field),
          );
          c.res = new Response(JSON.stringify(payload), {
            status: c.res.status,
            headers: c.res.headers,
          });
        }
        return;
      }
      const form = await c.req.raw.clone().formData();
      const field = form.get("field");
      if (typeof field === "string" && field && !fields.includes(field))
        accessDenied();
      return next();
    }
    if (importMatch) {
      if (method !== "POST") accessDenied();
      return next();
    }
    const params = { ...c.req.query() };
    requireQueryAccess(
      policy,
      name,
      params,
      object.config.studio?.pipeline?.field ?? "stage",
    );
    if (exportMatch) {
      const allowed = exportAccessFields(policy, name);
      let columns: string[] = allowed;
      if (params.columns) {
        try {
          columns = JSON.parse(params.columns);
        } catch {
          return c.json({ error: "Invalid export columns." }, 422);
        }
      }
      if (
        !Array.isArray(columns) ||
        columns.some((f) => typeof f !== "string" || !allowed.includes(f))
      )
        accessDenied();
      let headers = columns;
      if (params.headers !== undefined) {
        try {
          const custom = parseCsvExportColumns(params, object);
          if (!custom) return c.json({ error: "Invalid export headers." }, 422);
          headers = custom.headers;
        } catch {
          return c.json({ error: "Invalid export headers." }, 422);
        }
      }
      const dialect = dialectFor(db);
      const sort = params.sort || "id";
      const order = params.sort && params.order !== "ASC" ? "DESC" : "ASC";
      const systemSort = ["created_at", "updated_at", "id"].includes(sort);
      if (!systemSort && !Object.hasOwn(object.config.fields, sort))
        return c.json({ error: "Invalid export sort field." }, 422);
      const sortSql = systemSort ? sort : dialect.jsonSort("data", `$.${sort}`);
      const read = buildWhere(object, tenant, params, policy, dialect),
        exp = compileAccessWhere(
          policy,
          `collection:${name}`,
          "export",
          accessColumns(object, dialect),
          dialect,
        );
      const rows = await db
        .prepare(
          `SELECT * FROM studio_records WHERE ${read.where} AND ${exp.sql} ORDER BY ${sortSql} ${order}, id ASC LIMIT 10001`,
        )
        .bind(...read.args, ...exp.bindings)
        .all();
      if (rows.results.length > 10000)
        return c.json({ error: "Export exceeds 10000 records." }, 422);
      return new Response(
        "\uFEFF" +
          csvLine(headers) +
          rows.results
            .map((row) => {
              const r = projectCrmRecord(policy, name, parseRecord(row));
              return csvLine(columns.map((f) => r[f] ?? ""));
            })
            .join(""),
        {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "cache-control": "no-store",
          },
        },
      );
    }
    await next();
    if (
      c.res.ok &&
      c.res.headers.get("content-type")?.includes("application/json") &&
      recordMatch
    ) {
      const payload = (await c.res.clone().json()) as {
        data?: StudioRecord | StudioRecord[];
      };
      if (payload.data && recordMatch[2] !== "summary")
        payload.data = Array.isArray(payload.data)
          ? payload.data.map((r) => projectCrmRecord(policy, name, r))
          : projectCrmRecord(policy, name, payload.data);
      c.res = new Response(JSON.stringify(payload), {
        status: c.res.status,
        headers: c.res.headers,
      });
    }
  });
}
