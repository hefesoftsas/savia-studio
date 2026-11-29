import { dialectFor } from "@savia/db/dialect";
import {
  policyFor,
  requireRecordAccess,
  requireWriteAccess,
  projectCrmRecord,
  accessDenied,
} from "@savia/studio-server/access-authorization";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import { z } from "@hono/zod-openapi";
import {
  fieldEntries,
  validateRecord,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import {
  assertLocalCollection,
  audit,
  checkRelations,
  getObject,
  parseRecord,
  guard,
  transaction,
  uniqueStatements,
} from "@savia/studio-server/services";
import {
  runAutomations,
  type AutomationRuleSnapshot,
} from "@savia/studio-server/operations";
const rowSchema = z
  .object({
    clientId: z.string().uuid().optional(),
    id: z.string().min(1).max(512).optional(),
    version: z.number().int().positive().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const schema = z
  .object({
    record: rowSchema.extend({ data: z.record(z.string(), z.unknown()) }),
    relations: z
      .array(
        z
          .object({
            relationId: z.string().min(1).max(512),
            previousIds: z
              .array(z.string().min(1).max(512))
              .max(100)
              .optional(),
            rows: z.array(rowSchema).max(100),
          })
          .strict(),
      )
      .max(10),
  })
  .strict();
function fail(
  message: string,
  status: 400 | 403 | 404 | 409 | 422 | 428 = 422,
): never {
  throw new HTTPException(status, { message });
}
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : value;
export function createRecordBundlesApp({
  db,
  tenant,
  principalId,
}: {
  db: D1Database;
  tenant: string;
  principalId?: string;
}) {
  const policy = policyFor(db);
  const app = new Hono();
  app.onError((error, c) =>
    error instanceof HTTPException
      ? c.json({ error: error.message }, error.status)
      : c.json({ error: "Unable to save related records." }, 500),
  );
  app.use(
    "*",
    bodyLimit({
      maxSize: 1024 * 1024,
      onError: (c) => c.json({ error: "Record bundle exceeds 1 MiB." }, 413),
    }),
  );
  app.post("/api/record-bundles/:object", async (c) => {
    const receiptValues = new URL(c.req.url).searchParams.getAll("receipt");
    if (receiptValues.includes("only") && receiptValues.length !== 1)
      fail("The receipt query may only be supplied once.", 400);
    const receiptOnly = receiptValues[0] === "only";
    const expectedRevision = c.req.header("X-Savia-Policy-Revision");
    if (
      policy &&
      expectedRevision !== undefined &&
      expectedRevision !== String(policy.revision)
    )
      fail(
        "Permissions changed. Refresh the workspace before submitting pending work.",
        403,
      );
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) fail("Invalid record bundle.");
    const input = parsed.data,
      name = c.req.param("object"),
      key = c.req.header("Idempotency-Key");
    if (!key?.trim() || key.length > 200)
      fail("Idempotency-Key is required (1–200 characters).", 428);
    if (input.relations.reduce((n, g) => n + g.rows.length, 0) > 100)
      fail("At most 100 related rows are supported.");
    if (
      new Set(input.relations.map((g) => g.relationId)).size !==
      input.relations.length
    )
      fail("Duplicate relation group.");
    for (const row of [
      input.record,
      ...input.relations.flatMap((group) => group.rows),
    ]) {
      if (
        row.clientId !== undefined &&
        (row.id !== undefined ||
          row.version !== undefined ||
          row.data === undefined)
      )
        fail(
          "clientId is allowed only on new rows with data and no id or version.",
        );
    }
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            JSON.stringify(
              canonical({ operation: "record-bundle", name, input }),
            ),
          ),
        ),
      ),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    async function deliver(
      events: {
        name: string;
        before: StudioRecord | null;
        after: StudioRecord;
      }[],
      rules: Record<string, AutomationRuleSnapshot[]>,
    ) {
      let complete = true;
      for (const event of events)
        try {
          const delivery = await runAutomations(
            db,
            tenant,
            event.name,
            event.before,
            event.after,
            { rules: rules[event.name] ?? [] },
          );
          if (!delivery.delivered) complete = false;
        } catch (error) {
          complete = false;
          await audit(
            db,
            tenant,
            "automation.failed",
            event.name,
            event.after.id,
            { error: String(error) },
          ).run();
        }
      return complete;
    }
    async function deliverSaved(saved: {
      result: unknown;
      events: typeof events;
      rules: Record<string, AutomationRuleSnapshot[]>;
      deliveryComplete?: boolean;
    }) {
      if (saved.deliveryComplete) return;
      if (await deliver(saved.events ?? [], saved.rules ?? {})) {
        await db
          .prepare(
            "UPDATE studio_requests SET response=? WHERE tenant_id=? AND request_key=? AND fingerprint=?",
          )
          .bind(
            JSON.stringify({ ...saved, deliveryComplete: true }),
            tenant,
            key,
            hash,
          )
          .run();
      }
    }
    async function authorizeResult(result: {
      data: StudioRecord;
      related: { relationId: string; records: StudioRecord[] }[];
    }) {
      if (!policy) return;
      const authorize = async (objectName: string, record: StudioRecord) => {
        const current = await db
          .prepare(
            "SELECT * FROM studio_records WHERE tenant_id=? AND object_name=? AND id=? AND deleted_at IS NULL",
          )
          .bind(tenant, objectName, record.id)
          .first();
        if (!current) accessDenied();
        requireRecordAccess(db, objectName, "read", parseRecord(current));
        requireRecordAccess(db, objectName, "read", record);
      };
      await authorize(name, result.data);
      for (const group of result.related) {
        const definition = await db
          .prepare(
            "SELECT source_object,target_object FROM studio_collection_relations WHERE tenant_id=? AND id=?",
          )
          .bind(tenant, group.relationId)
          .first<{ source_object: string; target_object: string }>();
        if (
          !definition ||
          ![definition.source_object, definition.target_object].includes(name)
        )
          accessDenied();
        const target =
          definition.source_object === name
            ? definition.target_object
            : definition.source_object;
        for (const record of group.records) await authorize(target, record);
      }
    }
    async function projectResult(result: {
      data: StudioRecord;
      related: { relationId: string; records: StudioRecord[] }[];
    }) {
      if (!policy) return result;
      const related = [];
      for (const group of result.related) {
        const definition = await db
          .prepare(
            "SELECT source_object,target_object FROM studio_collection_relations WHERE tenant_id=? AND id=?",
          )
          .bind(tenant, group.relationId)
          .first<{ source_object: string; target_object: string }>();
        if (!definition) accessDenied();
        const target =
          definition.source_object === name
            ? definition.target_object
            : definition.source_object;
        related.push({
          ...group,
          records: group.records.map((record) =>
            projectCrmRecord(policy, target, record),
          ),
        });
      }
      return { data: projectCrmRecord(policy, name, result.data), related };
    }
    const replay = async () => {
      const old = await db
        .prepare(
          "SELECT fingerprint,response FROM studio_requests WHERE tenant_id=? AND request_key=?",
        )
        .bind(tenant, key)
        .first<{ fingerprint: string; response: string }>();
      if (!old) {
        if (receiptOnly)
          fail("The committed bundle receipt was not found.", 404);
        return null;
      }
      if (old.fingerprint !== hash)
        fail("This idempotency key was used with other data.", 409);
      const saved = JSON.parse(old.response);
      const result = saved.result ?? saved;
      await authorizeResult(result);
      if (!receiptOnly) await deliverSaved(saved);
      return projectResult(result);
    };
    // Replays return the original committed result even when a later edit changed versions.
    const guards: ReturnType<typeof guard>[] = [],
      writes: D1PreparedStatement[] = [],
      events: {
        name: string;
        before: StudioRecord | null;
        after: StudioRecord;
      }[] = [];
    const touched = new Set<string>();
    const objectCache = new Map<
      string,
      Awaited<ReturnType<typeof getObject>>
    >();
    async function local(
      objectName: string,
      action: "read" | "create" | "update",
    ) {
      const cached = objectCache.get(objectName);
      if (cached) {
        const caps =
          cached.config.studio?.capabilities ??
          cached.config.studio?.collection?.capabilities;
        if (caps && (caps.read === false || caps[action] === false))
          fail(`Collection ${objectName} does not allow ${action}.`, 403);
        return cached;
      }
      if (
        policy &&
        !policy.grants.some(
          (g) =>
            g.resource === `collection:${objectName}` && g.action === action,
        )
      )
        accessDenied();
      await assertLocalCollection(db, tenant, objectName);
      const object = await getObject(db, tenant, objectName),
        studio = object.config.studio;
      if (studio?.business || studio?.collection)
        fail("Related editing supports local collections only.");
      const caps = studio?.capabilities ?? studio?.collection?.capabilities;
      if (caps && (caps.read === false || caps[action] === false))
        fail(`Collection ${objectName} does not allow ${action}.`, 403);
      guards.push(
        guard(
          db,
          "SELECT version=? FROM studio_objects WHERE tenant_id=? AND name=?",
          [object.version ?? 1, tenant, objectName],
        ),
      );
      guards.push(
        guard(
          db,
          "SELECT NOT EXISTS(SELECT 1 FROM crm_collection_bindings WHERE tenant_id=? AND object_name=?)",
          [tenant, objectName],
        ),
      );
      guards.push(
        guard(
          db,
          "SELECT NOT EXISTS(SELECT 1 FROM studio_solution_objects o JOIN studio_solution_installations s ON s.tenant_id=o.tenant_id AND s.id=o.solution_id WHERE o.tenant_id=? AND o.object_name=? AND s.enabled=0)",
          [tenant, objectName],
        ),
      );
      objectCache.set(objectName, object);
      return object;
    }
    async function prepare(
      objectName: string,
      row: z.infer<typeof rowSchema>,
      child = false,
    ) {
      const editing = !!row.id,
        object = await local(
          objectName,
          row.data === undefined ? "read" : editing ? "update" : "create",
        );
      if (!row.id && row.data === undefined) fail("A new row requires data.");
      const existing = row.id
        ? await db
            .prepare(
              "SELECT * FROM studio_records WHERE tenant_id=? AND object_name=? AND id=? AND deleted_at IS NULL",
            )
            .bind(tenant, objectName, row.id)
            .first()
        : null;
      if (row.id && !existing) fail("The related record does not exist.", 404);
      const before = existing ? parseRecord(existing) : null;
      if (before) requireRecordAccess(db, objectName, "read", before);
      if (before)
        guards.push(
          guard(
            db,
            "SELECT version=? AND deleted_at IS NULL FROM studio_records WHERE tenant_id=? AND object_name=? AND id=?",
            [before._version, tenant, objectName, row.id],
          ),
        );
      if (row.data === undefined) {
        if (row.version !== undefined)
          fail("A link-only row must contain only id.");
        return before!;
      }
      if (before && (!row.version || row.version !== before._version))
        fail("Record version is missing or changed.", row.version ? 409 : 428);
      const identity = `${objectName}:${row.id ?? row.clientId ?? crypto.randomUUID()}`;
      if (touched.has(identity))
        fail("A record can be edited only once per bundle.");
      touched.add(identity);
      if (child)
        for (const [field, value] of Object.entries(row.data)) {
          const f = object.config.fields[field];
          if (
            value !== undefined &&
            (f?.config?.relation ||
              f?.config?.collectionRelation ||
              f?.type === "R2Attachment")
          )
            fail(
              `Nested relations and attachments cannot be edited (${field}).`,
            );
        }
      for (const [field, value] of Object.entries(row.data)) {
        const f = object.config.fields[field];
        if (
          f?.readOnly &&
          JSON.stringify(value) !== JSON.stringify(before?.[field])
        )
          fail(`Field ${field} is read-only.`, 403);
      }
      const stored = before
        ? Object.fromEntries(fieldEntries(object).map(([k]) => [k, before[k]]))
        : {};
      const { data, errors } = validateRecord(
        {
          ...object,
          config: {
            ...object.config,
            fields: Object.fromEntries(
              fieldEntries(object).filter(
                ([, f]) => !f.config?.collectionRelation,
              ),
            ),
            fieldOrder: fieldEntries(object)
              .filter(([, f]) => !f.config?.collectionRelation)
              .map(([k]) => k),
          },
        },
        Object.fromEntries(
          Object.entries({ ...stored, ...row.data }).filter(
            ([key]) => !object.config.fields[key]?.config?.collectionRelation,
          ),
        ),
      );
      if (Object.keys(errors).length) fail(Object.values(errors).join(". "));
      if (child && !before) {
        const nested = validateRecord(object, {
          ...data,
          ...Object.fromEntries(
            fieldEntries(object)
              .filter(([, field]) => field.config?.collectionRelation)
              .map(([key, field]) => [key, field.config?.multiple ? [] : null]),
          ),
        });
        if (Object.keys(nested.errors).length)
          fail(
            "A required nested relation cannot be supplied in a one-level bundle: " +
              Object.values(nested.errors).join(". "),
          );
      }
      writes.push(...(await checkRelations(db, tenant, object, data)));
      const id = before?.id ?? identity.slice(objectName.length + 1),
        now = new Date().toISOString(),
        creator = before
          ? (before.created_by ?? null)
          : (policy?.principalId ?? principalId ?? null);
      if (before)
        writes.push(
          db
            .prepare(
              "UPDATE studio_records SET data=?,version=version+1,updated_at=? WHERE tenant_id=? AND object_name=? AND id=?",
            )
            .bind(JSON.stringify(data), now, tenant, objectName, id),
          db
            .prepare(
              "DELETE FROM studio_unique_values WHERE tenant_id=? AND record_id=?",
            )
            .bind(tenant, id),
        );
      else {
        if (
          row.clientId &&
          (await db
            .prepare("SELECT 1 FROM studio_records WHERE tenant_id=? AND id=?")
            .bind(tenant, id)
            .first())
        )
          fail("The client-generated record ID already exists.", 409);
        writes.push(
          db
            .prepare(
              "INSERT INTO studio_records(id,tenant_id,object_name,data,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?)",
            )
            .bind(
              id,
              tenant,
              objectName,
              JSON.stringify(data),
              now,
              now,
              creator,
            ),
        );
      }
      writes.push(
        ...uniqueStatements(db, tenant, object, id, data),
        audit(
          db,
          tenant,
          before ? "record.updated" : "record.created",
          objectName,
          id,
          { before: stored, after: data },
        ),
      );
      const after = {
        ...data,
        id,
        created_at: before?.created_at ?? now,
        updated_at: now,
        _version: (before?._version ?? 0) + 1,
        deleted_at: null,
        created_by: creator,
      } as StudioRecord;
      requireWriteAccess(
        db,
        objectName,
        before ? "update" : "create",
        before,
        after,
        Object.keys(row.data),
      );
      requireRecordAccess(db, objectName, "read", after);
      events.push({ name: objectName, before, after });
      return after;
    }
    await local(name, "read");
    for (const group of input.relations) {
      const relation = await db
        .prepare(
          "SELECT source_object,target_object FROM studio_collection_relations WHERE tenant_id=? AND id=?",
        )
        .bind(tenant, group.relationId)
        .first<{ source_object: string; target_object: string }>();
      if (
        !relation ||
        ![relation.source_object, relation.target_object].includes(name)
      )
        fail("Relation not found.", 404);
      await local(
        relation.source_object === name
          ? relation.target_object
          : relation.source_object,
        "read",
      );
    }
    const old = await replay();
    if (old) return c.json(old);
    const parent = await prepare(name, input.record),
      related: { relationId: string; records: StudioRecord[] }[] = [];
    const affectedCollections = new Set([name]);
    for (const group of input.relations) {
      try {
        const relation = await db
          .prepare(
            "SELECT * FROM studio_collection_relations WHERE tenant_id=? AND id=?",
          )
          .bind(tenant, group.relationId)
          .first<any>();
        if (
          !relation ||
          ![relation.source_object, relation.target_object].includes(name)
        )
          fail("Relation not found.", 404);
        if (relation.storage !== "local")
          fail("Only local relations support related editing.");
        guards.push(
          guard(
            db,
            "SELECT version=? AND storage='local' FROM studio_collection_relations WHERE tenant_id=? AND id=?",
            [relation.version, tenant, group.relationId],
          ),
        );
        const outgoing = relation.source_object === name,
          target = outgoing ? relation.target_object : relation.source_object,
          field = outgoing ? "source_id" : "target_id",
          other = outgoing ? "target_id" : "source_id";
        affectedCollections.add(target);
        await local(target, "read");
        const ids = (
          await db
            .prepare(
              `SELECT ${other} id FROM studio_record_links WHERE tenant_id=? AND relation_id=? AND ${field}=? ORDER BY ${other}`,
            )
            .bind(tenant, group.relationId, parent.id)
            .all<{ id: string }>()
        ).results.map((r) => r.id);
        if (input.record.id && !group.previousIds)
          fail("The previous relation selection is required.", 428);
        if (
          group.previousIds &&
          JSON.stringify([...new Set(group.previousIds)].sort()) !==
            JSON.stringify(ids)
        )
          fail("The relation selection changed. Reload before saving.", 409);
        guards.push(
          guard(
            db,
            `SELECT ${dialectFor(db).name === "postgres" ? "COALESCE(jsonb_agg(id),'[]'::jsonb)=?::jsonb" : "COALESCE(json_group_array(id),'[]')=?"} FROM (SELECT ${other} id FROM studio_record_links WHERE tenant_id=? AND relation_id=? AND ${field}=? ORDER BY ${other})`,
            [JSON.stringify(ids), tenant, group.relationId, parent.id],
          ),
        );
        if (
          group.rows.length > 1 &&
          (relation.cardinality === "one-to-one" ||
            (!outgoing && relation.cardinality === "one-to-many"))
        )
          fail("Relation cardinality allows only one record.", 409);
        const bindings = fieldEntries(objectCache.get(name)!).filter(
          ([, f]) => f.config?.collectionRelation === group.relationId,
        );
        for (const [, binding] of bindings) {
          const options = binding.config ?? {};
          if (
            binding.readOnly &&
            (group.rows.some((r) => r.data !== undefined) ||
              JSON.stringify(group.rows.map((r) => r.id).sort()) !==
                JSON.stringify(ids))
          )
            fail("This relation field is read-only.", 403);
          if (
            options.relationAllowCreate === false &&
            group.rows.some((r) => !r.id)
          )
            fail("Creating related rows is disabled.", 403);
          if (
            options.relationAllowEdit === false &&
            group.rows.some((r) => r.id && r.data !== undefined)
          )
            fail("Editing related rows is disabled.", 403);
          if (
            options.relationAllowLink === false &&
            group.rows.some((r) => r.id && !ids.includes(r.id))
          )
            fail("Linking existing rows is disabled.", 403);
          if (
            options.relationAllowUnlink === false &&
            ids.some((id) => !group.rows.some((r) => r.id === id))
          )
            fail("Unlinking rows is disabled.", 403);
        }
        // Relation selections require the parent action and every bound field grant.
        requireWriteAccess(
          db,
          name,
          input.record.id ? "update" : "create",
          events[0].before,
          parent,
          bindings.map(([field]) => field),
        );
        for (const id of ids) {
          const previous = await db
            .prepare(
              "SELECT * FROM studio_records WHERE tenant_id=? AND object_name=? AND id=? AND deleted_at IS NULL",
            )
            .bind(tenant, target, id)
            .first();
          if (!previous && policy) accessDenied();
          if (previous) {
            requireRecordAccess(db, target, "read", parseRecord(previous));
            if (policy)
              guards.push(
                guard(
                  db,
                  "SELECT version=? AND deleted_at IS NULL FROM studio_records WHERE tenant_id=? AND object_name=? AND id=?",
                  [parseRecord(previous)._version, tenant, target, id],
                ),
              );
          }
        }
        const records: StudioRecord[] = [];
        for (const [index, row] of group.rows.entries())
          try {
            const record = await prepare(target, row, true);
            if (records.some((r) => r.id === record.id))
              fail("Duplicate related record.");
            records.push(record);
          } catch (error) {
            if (error instanceof HTTPException)
              fail(`row ${index + 1}: ${error.message}`, error.status as 422);
            throw error;
          }
        writes.push(
          db
            .prepare(
              `DELETE FROM studio_record_links WHERE tenant_id=? AND relation_id=? AND ${field}=?`,
            )
            .bind(tenant, group.relationId, parent.id),
        );
        for (const record of records)
          writes.push(
            db
              .prepare(
                "INSERT INTO studio_record_links(tenant_id,relation_id,source_id,target_id) VALUES(?,?,?,?)",
              )
              .bind(
                tenant,
                group.relationId,
                outgoing ? parent.id : record.id,
                outgoing ? record.id : parent.id,
              ),
          );
        writes.push(
          audit(db, tenant, "relation.updated", name, parent.id, {
            relationId: group.relationId,
            before: ids,
            after: records.map((r) => r.id),
          }),
        );
        related.push({ relationId: group.relationId, records });
      } catch (error) {
        if (error instanceof HTTPException)
          fail(
            `Relation ${group.relationId}: ${error.message}`,
            error.status as 422,
          );
        throw error;
      }
    }
    // Bound relation fields are virtual: validate their effective selections without persisting them.
    const parentObject = objectCache.get(name)!,
      validationData: Record<string, unknown> = Object.fromEntries(
        fieldEntries(parentObject).map(([key]) => [key, parent[key]]),
      );
    for (const [field, binding] of fieldEntries(parentObject))
      if (binding.config?.collectionRelation) {
        const relationId = binding.config.collectionRelation,
          submitted = related.find((g) => g.relationId === relationId);
        let selected = submitted?.records.map((r) => r.id);
        if (!selected) {
          const definition = await db
            .prepare(
              "SELECT * FROM studio_collection_relations WHERE tenant_id=? AND id=?",
            )
            .bind(tenant, relationId)
            .first<any>();
          if (
            !definition ||
            ![definition.source_object, definition.target_object].includes(name)
          )
            fail(`Relation ${relationId} is unavailable.`, 404);
          guards.push(
            guard(
              db,
              "SELECT version=? FROM studio_collection_relations WHERE tenant_id=? AND id=?",
              [definition.version, tenant, relationId],
            ),
          );
          const fieldName =
              definition.source_object === name ? "source_id" : "target_id",
            otherName =
              definition.source_object === name ? "target_id" : "source_id";
          selected = (
            await db
              .prepare(
                `SELECT ${otherName} id FROM studio_record_links WHERE tenant_id=? AND relation_id=? AND ${fieldName}=? ORDER BY ${otherName}`,
              )
              .bind(tenant, relationId, parent.id)
              .all<{ id: string }>()
          ).results.map((r) => r.id);
          guards.push(
            guard(
              db,
              `SELECT ${dialectFor(db).name === "postgres" ? "COALESCE(jsonb_agg(id),'[]'::jsonb)=?::jsonb" : "COALESCE(json_group_array(id),'[]')=?"} FROM (SELECT ${otherName} id FROM studio_record_links WHERE tenant_id=? AND relation_id=? AND ${fieldName}=? ORDER BY ${otherName})`,
              [JSON.stringify(selected), tenant, relationId, parent.id],
            ),
          );
        }
        validationData[field] = binding.config.multiple
          ? selected
          : (selected[0] ?? null);
      }
    const finalValidation = validateRecord(parentObject, validationData);
    if (Object.keys(finalValidation.errors).length)
      fail(Object.values(finalValidation.errors).join(". "));
    const result = { data: parent, related };
    const rules: Record<string, AutomationRuleSnapshot[]> = {};
    for (const objectName of new Set(events.map((event) => event.name))) {
      rules[objectName] = (
        await db
          .prepare(
            "SELECT id,version,name,config FROM studio_automations WHERE tenant_id=? AND object_name=? AND enabled=1 ORDER BY id",
          )
          .bind(tenant, objectName)
          .all<AutomationRuleSnapshot>()
      ).results;
      guards.push(
        guard(
          db,
          dialectFor(db).name === "postgres"
            ? "SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'version',version)), '[]'::jsonb)=?::jsonb FROM (SELECT id,version FROM studio_automations WHERE tenant_id=? AND object_name=? AND enabled=1 ORDER BY id)"
            : "SELECT COALESCE(json_group_array(json_object('id',id,'version',version)), '[]')=? FROM (SELECT id,version FROM studio_automations WHERE tenant_id=? AND object_name=? AND enabled=1 ORDER BY id)",
          [
            JSON.stringify(
              rules[objectName].map(({ id, version }) => ({ id, version })),
            ),
            tenant,
            objectName,
          ],
        ),
      );
    }
    const saved = { result, events, rules, deliveryComplete: false };
    const now = new Date().toISOString();
    try {
      await transaction(db, [
        ...guards.map((g) => g.start),
        ...writes,
        ...Array.from(affectedCollections)
          .sort()
          .map((collection) =>
            db
              .prepare(
                `INSERT INTO studio_collection_versions(tenant_id, collection, version, updated_at)
                 VALUES(?, ?, 1, ?) ON CONFLICT(tenant_id, collection) DO UPDATE
                 SET version=studio_collection_versions.version+1, updated_at=excluded.updated_at`,
              )
              .bind(tenant, collection, now),
          ),
        ...guards.map((g) => g.end),
        db
          .prepare(
            "INSERT INTO studio_requests(tenant_id,request_key,fingerprint,response) VALUES(?,?,?,?)",
          )
          .bind(tenant, key, hash, JSON.stringify(saved)),
      ]);
    } catch (error) {
      const saved = await replay();
      if (saved) return c.json(saved);
      if (String(error).includes("UNIQUE constraint failed: studio_records"))
        fail("The client-generated record ID already exists.", 409);
      if (String(error).includes("relation_cardinality_conflict"))
        fail("Relation cardinality does not allow this selection.", 409);
      throw error;
    }
    await deliverSaved(saved);
    return c.json(await projectResult(result));
  });
  return app;
}
