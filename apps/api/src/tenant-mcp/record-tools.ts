import { queryAccessFields } from "@savia/studio-server/access-authorization";
import { MAX_BULK_RECORDS } from "@savia/studio-shared/record-runtime";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import type { Tool } from "./catalog";
import { object, pathId, recordId, type Json, type Schema } from "./tool-input";
import { toolName } from "./tool-name";
import { savedViewTools } from "./record-views";

const number = { type: "integer", minimum: 1 };
const record = object({ id: recordId }, ["id"]);
const version = object(
  {
    id: recordId,
    version: { type: "string", pattern: "^[1-9][0-9]{0,15}$" },
  },
  ["id", "version"],
);
const paged = object({ path: record, query: object({ page: number }) }, [
  "path",
]);

/** Bind each collection before advertising an operation. Only the published
 * relation read is shared with external collections. Studio enforces row checks. */
export function collectionTools(
  prefix: string,
  collection: string,
  properties: Json,
  policy: AccessPolicy | undefined,
  local: boolean,
): Tool[] {
  const grants = policy?.grants.filter(
    (g) => g.resource === `collection:${collection}`,
  );
  const read = grants?.filter((g) => g.action === "read");
  if (read && !read.length) return [];
  const update = grants?.filter((g) => g.action === "update");
  const fields = Object.keys(properties).filter(
    (key) =>
      !["id", "_version", "created_at", "updated_at", "deleted_at"].includes(
        key,
      ) &&
      (!read || read.some((grant) => grant.fields.includes(key))),
  );
  const writable = fields.filter(
    (key) =>
      !(properties[key] as Json).readOnly &&
      (!update || update.some((grant) => grant.fields.includes(key))),
  );
  const result: Tool[] = [];
  function add(
    method: "GET" | "POST" | "PUT",
    route: string,
    action: string,
    description: string,
    inputSchema: Schema,
  ) {
    const path = prefix + route;
    const id = method + " " + path;
    result.push({
      id,
      name: toolName(collection + "_" + action, id),
      description: `${description} (${id})`,
      group: "Studio records",
      collection,
      write: method !== "GET",
      method,
      path,
      inputSchema,
    });
  }

  add(
    "GET",
    `/record-links/${collection}/{id}`,
    "links",
    `Read related records for a ${collection} record`,
    object(
      {
        path: record,
        query: object({
          page: number,
          perPage: { ...number, maximum: 100 },
          relationId: pathId,
          direction: { type: "string", enum: ["incoming", "outgoing"] },
          includeRecords: { type: "boolean" },
        }),
      },
      ["path"],
    ),
  );

  if (!local) return result;

  const can = (action: string) =>
    !grants || grants.some((grant) => grant.action === action);
  const actions = [
    ...(can("update") && writable.length ? ["update"] : []),
    ...(can("delete") ? ["delete"] : []),
    ...(can("restore") ? ["restore"] : []),
  ];
  if (actions.length) {
    const rows = {
      type: "array",
      minItems: 1,
      maxItems: MAX_BULK_RECORDS,
      items: object(
        {
          id: recordId,
          version: { ...number, maximum: Number.MAX_SAFE_INTEGER },
        },
        ["id", "version"],
      ),
    };
    const data = {
      ...object(
        Object.fromEntries(writable.map((key) => [key, properties[key]])),
      ),
      minProperties: 1,
    };
    add(
      "POST",
      `/records/${collection}/bulk`,
      "bulk",
      `Update, delete or restore selected ${collection} records using their current versions. Each row returns its own outcome.`,
      object(
        {
          body: {
            oneOf: actions.map((action) =>
              object(
                {
                  action: { type: "string", enum: [action] },
                  records: rows,
                  ...(action === "update" ? { data } : {}),
                },
                action === "update"
                  ? ["action", "records", "data"]
                  : ["action", "records"],
              ),
            ),
          },
        },
        ["body"],
      ),
    );
  }

  const queryable = policy ? queryAccessFields(policy, collection) : fields;
  const groups = fields.filter((key) => queryable.includes(key));
  const amounts = groups.filter((key) =>
    ["integer", "number"].includes(String((properties[key] as Json).type)),
  );
  if (groups.length)
    add(
      "GET",
      `/records/${collection}/summary`,
      "summary",
      `Group ${collection} records, count rows and optionally sum a numeric field`,
      object(
        {
          query: object(
            {
              group: { type: "string", enum: groups },
              ...(amounts.length
                ? { amountField: { type: "string", enum: amounts } }
                : {}),
              q: { type: "string", maxLength: 200 },
              filters: {
                type: "string",
                description: "JSON record filter, as in the list operation",
              },
            },
            ["group"],
          ),
        },
        ["query"],
      ),
    );

  if (!grants || grants.some((grant) => grant.action === "restore"))
    add(
      "POST",
      `/records/${collection}/{id}/restore`,
      "restore",
      `Restore a deleted ${collection} record at the specified version`,
      object({ path: record, body: object({ version: number }, ["version"]) }, [
        "path",
        "body",
      ]),
    );
  add(
    "GET",
    `/record-detail/${collection}/{id}`,
    "detail",
    `Read ${collection} record details`,
    paged,
  );
  const history = `/record-history/${collection}/{id}`;
  add(
    "GET",
    history,
    "history",
    `List ${collection} record history`,
    object(
      {
        path: record,
        query: object({
          limit: { ...number, maximum: 100 },
          cursor: { type: "string", maxLength: 16384 },
        }),
      },
      ["path"],
    ),
  );
  add(
    "GET",
    history + "/{version}",
    "history_version",
    `Read ${collection} record history version`,
    object({ path: version }, ["path"]),
  );
  if (
    !policy ||
    policy.grants.some(
      (g) => g.resource === `page:${collection}` && g.action === "read",
    )
  )
    add(
      "GET",
      `/views/${collection}`,
      "views",
      `List ${collection} saved views`,
      object(),
    );
  if (!policy) result.push(...savedViewTools(prefix, collection, fields));

  // The activity and notes handlers do not apply custom row predicates.
  if (!policy) {
    add(
      "GET",
      `/record-activity/${collection}/{id}`,
      "activity",
      `Read ${collection} record activity`,
      paged,
    );
    add(
      "POST",
      `/record-notes/${collection}/{id}`,
      "note",
      `Add a note to a ${collection} record`,
      object(
        {
          path: record,
          body: object(
            {
              body: { type: "string", minLength: 1, maxLength: 10000 },
              kind: { type: "string", enum: ["note", "call", "meeting"] },
            },
            ["body"],
          ),
        },
        ["path", "body"],
      ),
    );
  }
  if (writable.length) {
    const restore = history + "/{version}/restore";
    add(
      "GET",
      restore,
      "restore_preview",
      `Preview ${collection} history fields`,
      object({ path: version }, ["path"]),
    );
    add(
      "PUT",
      restore,
      "restore_fields",
      `Restore ${collection} history fields`,
      object(
        {
          path: version,
          body: object(
            {
              expectedVersion: number,
              side: { type: "string", enum: ["before", "after"] },
              fields: {
                type: "array",
                minItems: 1,
                maxItems: 50,
                uniqueItems: true,
                items: { type: "string", enum: writable },
              },
            },
            ["expectedVersion", "side", "fields"],
          ),
        },
        ["path", "body"],
      ),
    );
  }
  return result;
}
