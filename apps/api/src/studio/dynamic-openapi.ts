import { mcpSourceInputSchema } from "./mcp-source-service";
import { mcpMappingSchema } from "@savia/studio-shared/mcp-sources";
import { pluginDevelopmentOpenApiPaths } from "./plugin-development-openapi";
import { pluginEditorOpenApiPaths } from "./plugin-editor-openapi";
import { hubspotObjects } from "../external-crm/hubspot-workspace-catalog";
import { notificationRequests } from "@savia/studio-server/notifications/routes";
import { recordPerformanceUpdateSchema } from "@savia/studio-server/schema";
import {
  documentDeliveryRequestSchema,
  documentDeliveryConfirmationSchema,
} from "@savia/studio-server/document-delivery";
import { z } from "@hono/zod-openapi";
import { databaseSourceInputSchema } from "@savia/studio-shared/database-sources";
import {
  R2_ATTACHMENT_TYPE,
  usesNativeRecordStorage,
  type StudioObject,
} from "@savia/studio-shared/metadata";
import { disabledSolutionObjects } from "@savia/studio-server/solution-state";
import { parseObject } from "@savia/studio-server/services";
import { workflowDraftSchema } from "@savia/studio-shared/workflows";
import { workflowRequests } from "@savia/flows-native/routes";

type Schema = Record<string, unknown>;
type Paths = Record<string, Record<string, unknown>>;
const json = (schema: Schema) => ({ "application/json": { schema } });
const ref = (name: string): Schema => ({
  $ref: `#/components/schemas/${name}`,
});
const envelope = (schema: Schema): Schema => ({
  type: "object",
  required: ["data"],
  properties: { data: schema },
});
const parameter = (
  name: string,
  location: "query" | "path" | "header",
  schema: Schema,
  required = false,
  description?: string,
) => ({
  name,
  in: location,
  required,
  schema,
  ...(description ? { description } : {}),
});
const recordId = parameter(
  "id",
  "path",
  { type: "string", format: "uuid" },
  true,
);
const idempotency = parameter(
  "Idempotency-Key",
  "header",
  { type: "string", minLength: 1, maxLength: 200 },
  false,
  "Reutiliza la misma clave y cuerpo al recuperar un envío. Una clave con otros datos devuelve 409.",
);
const failures = Object.fromEntries(
  [
    [400, "Solicitud inválida"],
    [401, "Sesión requerida"],
    [403, "Sin acceso a esta agencia"],
    [404, "Objeto o registro inexistente"],
    [409, "Conflicto de versión, unicidad o idempotencia"],
    [413, "Solicitud demasiado grande"],
    [422, "Validación del objeto"],
    [428, "Versión requerida"],
    [500, "Error interno"],
    [503, "Servicio no disponible"],
  ].map(([code, description]) => [
    code,
    { description, content: json(ref("CrmError")) },
  ]),
);
function operation(
  id: string,
  tag: string,
  summary: string,
  response: Schema,
  options: {
    parameters?: unknown[];
    body?: Schema;
    status?: number;
    description?: string;
    responseContentType?: string;
  } = {},
) {
  return {
    operationId: id,
    tags: [tag],
    summary,
    ...(options.description ? { description: options.description } : {}),
    ...(options.parameters ? { parameters: options.parameters } : {}),
    ...(options.body
      ? { requestBody: { required: true, content: json(options.body) } }
      : {}),
    responses: {
      ...failures,
      [options.status ?? 200]: {
        description: "Operación completada",
        content: options.responseContentType
          ? { [options.responseContentType]: { schema: response } }
          : json(response),
      },
    },
  };
}

function fieldSchema(field: StudioObject["config"]["fields"][string]): Schema {
  const c = field.config ?? {};
  let value: Schema =
    c.multiple || field.type === "MultiSelect"
      ? {
          type: "array",
          items: {
            type: "string",
            ...(field.type === "MultiSelect"
              ? { enum: (field.options ?? []).map((option) => option.value) }
              : {}),
          },
          ...(field.type === "MultiSelect" &&
          field.required &&
          !field.hidden &&
          !c.visibleWhen
            ? { minItems: 1 }
            : {}),
          maxItems: 500,
          uniqueItems: true,
        }
      : {
          type: ["Number", "Currency", "Percentage", "Rating"].includes(
            field.type,
          )
            ? (c.integer && field.type !== "Percentage") ||
              field.type === "Rating"
              ? "integer"
              : "number"
            : field.type === "Toggle"
              ? "boolean"
              : "string",
        };
  if (["Number", "Currency", "Percentage", "Rating"].includes(field.type)) {
    if (typeof c.minimum === "number") value.minimum = c.minimum;
    if (typeof c.maximum === "number") value.maximum = c.maximum;
  }
  if (field.type === "Percentage") {
    value.minimum = c.minimum ?? 0;
    value.maximum = c.maximum ?? 100;
    value.multipleOf = 10 ** -Number(c.decimals ?? 2);
  }
  if (field.type === "Rating") {
    value.minimum = 1;
    value.maximum = c.maximum ?? 5;
  }
  if (value.type === "string") {
    value.maxLength =
      typeof c.maxLength === "number"
        ? c.maxLength
        : field.type === "RichText"
          ? 100000
          : 10000;
    if (typeof c.minLength === "number") value.minLength = c.minLength;
    if (field.required && !field.hidden && !c.visibleWhen)
      value.minLength = Math.max(
        1,
        typeof c.minLength === "number" ? c.minLength : 0,
      );
    if (typeof c.pattern === "string") value.pattern = c.pattern;
    if (c.format === "email") value.format = "email";
    if (c.format === "url") value.format = "uri";
    if (field.type === "DateControl") value.format = "date";
    if (field.type === "DateTime" || c.dateTime === true)
      value.format = "date-time";
    if (field.type === "Time") value.pattern = "^([01]\\d|2[0-3]):[0-5]\\d$";
    if (
      field.type === "Dropdown" &&
      !c.relation &&
      !c.collectionOptions &&
      !c.collectionRelation
    )
      value.enum = (field.options ?? []).map((o) => o.value);
  }
  // Empty optional values normalize to null; conditional requirements are evaluated by the shared engine.
  if (!field.required || field.hidden || c.visibleWhen)
    value = {
      anyOf: [value, { type: "null" }, { const: "" }],
    };
  return {
    ...value,
    title: field.label,
    ...(field.description ? { description: field.description } : {}),
    ...(field.defaultValue !== undefined
      ? { default: field.defaultValue }
      : {}),
    ...(c.formula ? { readOnly: true, "x-crm-formula": c.formula } : {}),
    ...(c.relation ? { "x-crm-relation": c.relation } : {}),
    ...(c.collectionOptions ? { "x-crm-collection-options": true } : {}),
    ...(c.unique ? { "x-crm-unique": true } : {}),
    ...(c.visibleWhen ? { "x-crm-visible-when": c.visibleWhen } : {}),
    ...(c.requiredWhen ? { "x-crm-required-when": c.requiredWhen } : {}),
    ...(c.jsonSchema
      ? {
          description: "Texto JSON validado por el esquema indicado.",
          "x-crm-json-schema": c.jsonSchema,
        }
      : {}),
  };
}

export async function dynamicOpenApi(
  db: D1Database,
  agencyId: number | { tenant: string; apiBasePath: string },
) {
  const tenant =
    typeof agencyId === "number" ? `tenant:${agencyId}` : agencyId.tenant;
  const apiBasePath =
    typeof agencyId === "number"
      ? `/v1/studio/${agencyId}`
      : agencyId.apiBasePath;
  const isCommercialTenant = tenant !== "tenant:0";
  const { results } = await db
    .prepare("SELECT * FROM studio_objects WHERE tenant_id=? ORDER BY name")
    .bind(tenant)
    .all();
  const disabled = await disabledSolutionObjects(db, tenant);
  const objects = results
    .map(parseObject)
    .filter((object) => !disabled.has(object.name));
  const paths: Paths = isCommercialTenant
    ? {}
    : {
        "/collection-relations": {
          get: operation(
            "collection_relations_list",
            "Relaciones",
            "Listar relaciones entre colecciones",
            envelope({ type: "array", items: { type: "object" } }),
          ),
          post: operation(
            "collection_relations_create",
            "Relaciones",
            "Definir una relación local",
            envelope({ type: "object" }),
            {
              status: 201,
              body: {
                type: "object",
                required: [
                  "sourceObject",
                  "targetObject",
                  "sourceLabel",
                  "targetLabel",
                  "cardinality",
                ],
                properties: {
                  storage: { type: "string", enum: ["local", "fields"] },
                  sourceField: { type: "string" },
                  targetField: { type: "string" },
                  sourceDisplayField: { type: "string" },
                  targetDisplayField: { type: "string" },
                  sourceObject: { type: "string" },
                  targetObject: { type: "string" },
                  sourceLabel: { type: "string" },
                  targetLabel: { type: "string" },
                  cardinality: {
                    type: "string",
                    enum: ["one-to-one", "one-to-many", "many-to-many"],
                  },
                },
              },
              description:
                "Guarda la definición en Savia. No modifica esquemas ni vínculos del proveedor externo.",
            },
          ),
        },
        "/collection-relations/{relationId}": {
          put: operation(
            "collection_relations_update",
            "Relaciones",
            "Editar campos y presentación de una relación",
            envelope({ type: "object" }),
            {
              parameters: [
                parameter("relationId", "path", { type: "string" }, true),
              ],
              body: {
                type: "object",
                required: [
                  "version",
                  "sourceObject",
                  "targetObject",
                  "sourceLabel",
                  "targetLabel",
                  "cardinality",
                ],
                properties: {
                  version: { type: "integer", minimum: 1 },
                  storage: {
                    type: "string",
                    enum: ["local", "fields", "native"],
                  },
                  sourceField: { type: "string" },
                  targetField: { type: "string" },
                  sourceDisplayField: { type: "string" },
                  targetDisplayField: { type: "string" },
                  sourceObject: { type: "string" },
                  targetObject: { type: "string" },
                  sourceLabel: { type: "string" },
                  targetLabel: { type: "string" },
                  cardinality: {
                    type: "string",
                    enum: ["one-to-one", "one-to-many", "many-to-many"],
                  },
                },
              },
              description:
                "Requiere la versión vigente. Las relaciones nativas permiten presentación; su referencia pertenece al origen. Las relaciones por campos solo se guardan para fuentes y campos compatibles.",
            },
          ),
          delete: operation(
            "collection_relations_delete",
            "Relaciones",
            "Eliminar definición y vínculos locales",
            envelope({ type: "object" }),
            {
              parameters: [
                parameter("relationId", "path", { type: "string" }, true),
              ],
              description:
                "Elimina solo la relación local y sus vínculos. Conserva los registros. No elimina relaciones nativas del origen.",
            },
          ),
        },
        "/record-links/{object}/{id}": {
          get: operation(
            "record_links_list",
            "Relaciones",
            "Consultar registros relacionados",
            {
              type: "object",
              required: ["data"],
              properties: {
                data: { type: "array", items: { type: "object" } },
                hasUnavailableRelations: {
                  type: "boolean",
                  description:
                    "HubSpot could not verify one or more relations in this read.",
                },
              },
            },
            {
              parameters: [
                parameter("object", "path", { type: "string" }, true),
                parameter("id", "path", { type: "string" }, true),
                parameter("page", "query", { type: "integer", minimum: 1 }),
                parameter("perPage", "query", {
                  type: "integer",
                  minimum: 1,
                  maximum: 100,
                }),
              ],
            },
          ),
        },
        "/record-links/{object}/{id}/{relationId}": Object.fromEntries(
          ["post", "delete"].map((method) => [
            method,
            operation(
              `record_links_${method === "post" ? "create" : "delete"}`,
              "Relaciones",
              method === "post"
                ? "Vincular registros"
                : "Desvincular registros",
              envelope({ type: "object" }),
              {
                parameters: [
                  parameter("object", "path", { type: "string" }, true),
                  parameter("id", "path", { type: "string" }, true),
                  parameter("relationId", "path", { type: "string" }, true),
                ],
                body: {
                  type: "object",
                  required: ["targetId"],
                  properties: { targetId: { type: "string" } },
                },
                description:
                  "Solo relaciones locales; valida existencia y cardinalidad. No elimina ni cambia datos del registro.",
              },
            ),
          ]),
        ),
        "/sources": {
          get: operation(
            "collection_sources_list",
            "Fuentes y colecciones",
            "Listar fuentes del dominio",
            envelope({ type: "array", items: { type: "object" } }),
          ),
          post: operation(
            "collection_sources_create",
            "Fuentes y colecciones",
            "Configurar una fuente externa",
            envelope({ type: "object" }),
            {
              status: 201,
              body: {
                anyOf: [
                  z.toJSONSchema(mcpSourceInputSchema, { io: "input" }),
                  z.toJSONSchema(databaseSourceInputSchema, { io: "input" }),
                  {
                    type: "object",
                    required: ["id", "label", "kind", "baseUrl"],
                    properties: {
                      id: { type: "string" },
                      label: { type: "string" },
                      kind: { const: "jsonapi" },
                      baseUrl: { type: "string", format: "uri" },
                      token: { type: "string", writeOnly: true },
                      options: { type: "object" },
                    },
                  },
                ],
              },
            },
          ),
        },
        "/sources/{id}/oauth/start": {
          post: operation(
            "mcp_source_oauth_start",
            "Fuentes y colecciones",
            "Authorize an MCP source",
            envelope({
              type: "object",
              properties: {
                authorizationUrl: { type: "string", format: "uri" },
              },
            }),
            {
              parameters: [parameter("id", "path", { type: "string" }, true)],
              body: {
                type: "object",
                required: ["redirectUri"],
                properties: { redirectUri: { type: "string", format: "uri" } },
              },
            },
          ),
        },
        "/sources/{id}/oauth/callback": {
          get: operation(
            "mcp_source_oauth_callback",
            "Fuentes y colecciones",
            "Complete MCP OAuth authorization",
            { type: "string" },
            {
              parameters: [
                parameter("id", "path", { type: "string" }, true),
                parameter("state", "query", { type: "string" }, true),
                parameter("code", "query", { type: "string" }, true),
                parameter("iss", "query", { type: "string" }),
              ],
              responseContentType: "text/html",
            },
          ),
        },
        "/sources/{id}/test": {
          post: operation(
            "database_source_test",
            "Fuentes y colecciones",
            "Test a database or MCP connection",
            envelope({ type: "object" }),
            {
              parameters: [parameter("id", "path", { type: "string" }, true)],
            },
          ),
        },
        "/sources/{id}/inspect": {
          post: operation(
            "database_source_inspect",
            "Fuentes y colecciones",
            "Inspect database resources or read-only MCP tools",
            envelope({ type: "object" }),
            {
              parameters: [parameter("id", "path", { type: "string" }, true)],
              body: {
                type: "object",
                properties: {
                  resource: { type: "string" },
                  mcp: z.toJSONSchema(mcpMappingSchema, { io: "input" }),
                },
              },
            },
          ),
        },
        "/sources/{id}": {
          put: operation(
            "database_source_update",
            "Fuentes y colecciones",
            "Actualizar acceso y permisos de escritura",
            envelope({ type: "object" }),
            {
              parameters: [parameter("id", "path", { type: "string" }, true)],
              body: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  password: {
                    type: "string",
                    writeOnly: true,
                    nullable: true,
                  },
                  writeEnabled: { type: "boolean" },
                },
              },
            },
          ),
        },
        "/collection-bindings/{name}/sync": {
          post: operation(
            "database_source_sync",
            "Fuentes y colecciones",
            "Sincronizar campos desde la base",
            envelope({ type: "object" }),
            {
              parameters: [parameter("name", "path", { type: "string" }, true)],
              body: {
                type: "object",
                required: ["version"],
                properties: {
                  version: { type: "integer" },
                  fields: { type: "array", items: { type: "string" } },
                },
              },
            },
          ),
        },
        "/collection-catalog": {
          get: operation(
            "collection_catalog",
            "Fuentes y colecciones",
            "Consultar colecciones de negocio disponibles",
            envelope({ type: "array", items: { type: "object" } }),
          ),
        },
        "/collection-bindings/{name}/operations": {
          get: operation(
            "collection_operations_get",
            "Fuentes y colecciones",
            "Consultar endpoints y mapeos de una colección",
            envelope({ type: "object" }),
            {
              parameters: [parameter("name", "path", { type: "string" }, true)],
            },
          ),
          put: operation(
            "collection_operations_save",
            "Fuentes y colecciones",
            "Guardar operaciones y derivar capacidades",
            envelope({ type: "object" }),
            {
              parameters: [parameter("name", "path", { type: "string" }, true)],
              body: {
                type: "object",
                required: ["version", "operations"],
                properties: {
                  version: { type: "integer" },
                  operations: {
                    type: "object",
                    description:
                      "list, read, create, update y delete; cada acción es null o un endpoint con method, path, format y mapeos.",
                  },
                },
              },
            },
          ),
        },
        "/collection-bindings/{name}/operations/infer": {
          post: operation(
            "collection_operations_infer",
            "Fuentes y colecciones",
            "Detectar candidatos desde OpenAPI sin ejecutarlos",
            envelope({ type: "array", items: { type: "object" } }),
            {
              parameters: [parameter("name", "path", { type: "string" }, true)],
              body: {
                type: "object",
                required: ["document"],
                properties: {
                  document: {
                    description: "Documento OpenAPI 3 JSON o YAML",
                  },
                },
              },
            },
          ),
        },
        "/collection-bindings": {
          get: operation(
            "collection_bindings_list",
            "Fuentes y colecciones",
            "Listar colecciones conectadas",
            envelope({ type: "array", items: { type: "object" } }),
          ),
          post: operation(
            "collection_bindings_create",
            "Fuentes y colecciones",
            "Conectar una colección a una pantalla",
            envelope({ type: "object" }),
            {
              status: 201,
              body: {
                type: "object",
                required: ["name", "label"],
                properties: {
                  name: { type: "string" },
                  label: { type: "string" },
                  domain: { type: "string" },
                  collection: { type: "string" },
                  sourceId: { type: "string" },
                  resource: { type: "string" },
                  fields: { type: "object" },
                  mcp: z.toJSONSchema(mcpMappingSchema, { io: "input" }),
                  capabilities: { type: "object" },
                },
              },
              description:
                "Selecciona domain y collection para un dominio existente, o sourceId, resource y fields para JSON:API, PostgreSQL, MySQL, SQL Server, MongoDB or MCP (with an explicit read-only tool mapping). No copia los registros externos.",
            },
          ),
        },
      };
  const bundlePath = {
    post: operation(
      "record_bundle_save",
      "Relaciones",
      "Save a parent and its related records atomically",
      {
        type: "object",
        required: ["data", "related"],
        properties: {
          data: { type: "object" },
          related: {
            type: "array",
            items: {
              type: "object",
              required: ["relationId", "records"],
              properties: {
                relationId: { type: "string" },
                records: { type: "array", items: { type: "object" } },
              },
            },
          },
        },
      },
      {
        parameters: [
          parameter("object", "path", { type: "string" }, true),
          { ...idempotency, required: true },
        ],
        description:
          "Local collections only; one level, 100 total related rows, 10 relation groups and 1 MiB body. Each supplied relation replaces its selection. Existing parents require version and each group requires previousIds from the complete previously loaded selection. New rows may supply a UUID clientId without id or version to preserve an offline identity. X-Savia-Sync-Principal, when supplied, must match the authenticated principal. Edited children require version; id alone links an existing row. Unlinking never deletes a record. Replay the same key and body after a lost response.",
        body: {
          type: "object",
          required: ["record", "relations"],
          additionalProperties: false,
          properties: {
            record: {
              type: "object",
              required: ["data"],
              additionalProperties: false,
              properties: {
                id: { type: "string" },
                clientId: {
                  type: "string",
                  format: "uuid",
                  description:
                    "Optional stable create ID; requires data and forbids id and version.",
                },
                version: { type: "integer", minimum: 1 },
                data: { type: "object" },
              },
            },
            relations: {
              type: "array",
              maxItems: 10,
              items: {
                type: "object",
                required: ["relationId", "rows"],
                additionalProperties: false,
                properties: {
                  relationId: { type: "string" },
                  previousIds: {
                    type: "array",
                    maxItems: 100,
                    uniqueItems: true,
                    items: { type: "string" },
                  },
                  rows: {
                    type: "array",
                    maxItems: 100,
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        id: { type: "string" },
                        clientId: {
                          type: "string",
                          format: "uuid",
                          description:
                            "Optional stable create ID; requires data and forbids id and version.",
                        },
                        version: { type: "integer", minimum: 1 },
                        data: { type: "object" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ),
  };
  const schemas: Record<string, Schema> = {
    CrmError: {
      type: "object",
      required: ["error"],
      properties: {
        error: {
          type: "object",
          required: ["code", "message"],
          properties: { code: { type: "string" }, message: { type: "string" } },
        },
      },
    },
  };
  for (const object of objects) {
    const name = object.name;
    const binding = object.config.studio?.collection;
    const capabilities =
      object.config.studio?.capabilities ?? binding?.capabilities;
    const properties = Object.fromEntries(
      Object.entries(object.config.fields).map(([key, field]) => [
        key,
        fieldSchema(field),
      ]),
    );
    const required = Object.entries(object.config.fields)
      .filter(
        ([, f]) =>
          f.required &&
          !f.hidden &&
          !f.config?.visibleWhen &&
          !f.config?.formula &&
          f.defaultValue === undefined,
      )
      .map(([key]) => key);
    const managedAgency =
      tenant === "tenant:0" &&
      (name === "agencias" ||
        name === "tenants" ||
        name === "organizaciones" ||
        name === "organizations");
    const idSchema: Schema = binding
      ? { type: "string", minLength: 1, maxLength: 256 }
      : managedAgency
        ? { type: "string", pattern: "^[1-9][0-9]*$" }
        : { type: "string", format: "uuid" };
    const objectRecordId =
      binding || managedAgency
        ? parameter("id", "path", idSchema, true)
        : recordId;
    const base: Schema = {
      type: "object",
      additionalProperties: false,
      properties,
      "x-crm-schema-version": object.version ?? 1,
      ...(binding ? { "x-savia-collection": binding } : {}),
    };
    schemas[`${name}_Create`] = {
      ...base,
      ...(required.length ? { required } : {}),
    };
    schemas[`${name}_Update`] = {
      ...base,
      properties: { ...properties, _version: { type: "integer", minimum: 1 } },
      required: binding ? [] : ["_version"],
    };
    schemas[`${name}_Record`] = {
      ...base,
      properties: {
        ...properties,
        id: idSchema,
        ...(binding
          ? { type: { type: "string" }, _relationships: { type: "object" } }
          : {}),
        _version: { type: "integer", minimum: 1 },
        created_at: { type: "string", format: "date-time" },
        updated_at: { type: "string", format: "date-time" },
        deleted_at: { type: ["string", "null"] },
      },
      required: binding
        ? ["id"]
        : ["id", "_version", "created_at", "updated_at"],
    };
    if (!binding && !object.config.studio?.business)
      paths[`/record-bundles/${name}`] = {
        post: {
          ...bundlePath.post,
          operationId: `${name}_bundle_save`,
          tags: [object.label],
          parameters: [
            { ...idempotency, required: true },
            parameter("X-Savia-Sync-Principal", "header", { type: "string" }),
            parameter(
              "receipt",
              "query",
              { type: "string", enum: ["only"] },
              false,
              "Set to only to return an existing committed receipt without applying writes or delivering automations.",
            ),
          ],
        },
      };
    if (
      !binding &&
      usesNativeRecordStorage(object) &&
      Object.values(object.config.fields).some(
        ({ type }) => type === R2_ATTACHMENT_TYPE,
      )
    )
      paths[`/file-drafts/${name}`] = {
        get: operation(
          `${name}_pending_attachment_drafts`,
          object.label,
          "List pending attachments for saved records",
          envelope({
            type: "array",
            items: {
              type: "object",
              required: [
                "id",
                "recordId",
                "name",
                "mime",
                "size",
                "field",
                "version",
                "expiresAt",
              ],
              properties: {
                id: { type: "string" },
                recordId: idSchema,
                name: { type: "string" },
                mime: { type: "string" },
                size: { type: "integer", minimum: 0 },
                field: { type: "string" },
                version: { type: "integer", minimum: 1 },
                expiresAt: { type: "string", format: "date-time" },
              },
            },
          }),
          {
            parameters: [parameter("recordId", "query", idSchema)],
            description:
              "Lists the current uploader's unexpired drafts for the saved record. Omitting recordId lists drafts associated with confirmed creates in this collection.",
          },
        ),
      };
    const record = envelope(ref(`${name}_Record`));
    paths[`/published/${name}`] = {
      get: operation(
        `${name}_list`,
        object.label,
        `Listar ${object.label}`,
        {
          type: "object",
          required: binding ? ["data"] : ["data", "total", "page", "perPage"],
          properties: {
            data: { type: "array", items: ref(`${name}_Record`) },
            total: { type: "integer" },
            page: { type: "integer" },
            perPage: { type: "integer" },
          },
        },
        {
          parameters: [
            parameter("page", "query", {
              type: "integer",
              minimum: 1,
              default: 1,
            }),
            parameter("perPage", "query", {
              type: "integer",
              minimum: 1,
              maximum: 200,
              default: 25,
            }),
            parameter("q", "query", { type: "string", maxLength: 200 }),
            parameter("sort", "query", {
              type: "string",
              enum: [
                ...new Set([
                  "id",
                  "created_at",
                  "updated_at",
                  ...Object.keys(properties),
                ]),
              ],
              default: "updated_at",
            }),
            parameter("order", "query", {
              type: "string",
              enum: ["ASC", "DESC"],
              default: "DESC",
            }),
            parameter(
              "filters",
              "query",
              { type: "string" },
              false,
              'JSON: {"logic":"and","conditions":[{"field":"name","op":"contains","value":"Ana"}]}. Operadores: eq, ne, gt, gte, lt, lte, contains, startsWith, empty, in.',
            ),
          ],
        },
      ),
      post: operation(
        `${name}_create`,
        object.label,
        `Crear ${object.label}`,
        record,
        { body: ref(`${name}_Create`), parameters: [idempotency], status: 201 },
      ),
    };
    paths[`/published/${name}/{id}`] = {
      get: operation(
        `${name}_read`,
        object.label,
        "Consultar registro",
        record,
        { parameters: [objectRecordId] },
      ),
      patch: operation(
        `${name}_update`,
        object.label,
        "Actualizar registro",
        record,
        {
          parameters: [objectRecordId],
          body: ref(`${name}_Update`),
          description: binding
            ? "Actualización mediante el adaptador de la colección. Las reglas y garantías de concurrencia dependen del origen."
            : "Actualización parcial. _version debe coincidir con la versión leída; los campos omitidos conservan su valor.",
        },
      ),
      delete: operation(
        `${name}_delete`,
        object.label,
        "Eliminar registro",
        envelope({ type: "object" }),
        {
          parameters: [
            objectRecordId,
            parameter(
              "version",
              "query",
              { type: "integer", minimum: 1 },
              !binding,
            ),
          ],
          description: binding
            ? "Eliminación en el origen mediante su adaptador; no implica papelera local."
            : "Borrado lógico sujeto a las restricciones de relaciones.",
        },
      ),
    };
    if (managedAgency) delete paths[`/published/${name}/{id}`].delete;
    if (binding) {
      const listing = paths[`/published/${name}`].get as {
        parameters?: Array<{ name: string; schema?: Record<string, unknown> }>;
      };
      listing.parameters = listing.parameters
        ?.filter((parameter) => {
          if (parameter.name === "q") return capabilities?.search === true;
          if (["sort", "order"].includes(parameter.name))
            return capabilities?.sort === true;
          if (parameter.name === "filters")
            return capabilities?.filter === true;
          return true;
        })
        .map((parameter) =>
          parameter.name === "perPage"
            ? { ...parameter, schema: { ...parameter.schema, maximum: 100 } }
            : parameter,
        );
      if (capabilities?.filter) {
        const filter = listing.parameters?.find(
          (p) => p.name === "filters",
        ) as any;
        if (filter)
          filter.description =
            'JSON: {"logic":"and","conditions":[{"field":"name","op":"eq","value":"Ana"}]}. Solo igualdad sobre campos declarados.';
      }
    }
    if (capabilities) {
      if (!capabilities.list) delete paths[`/published/${name}`].get;
      if (!capabilities.create) delete paths[`/published/${name}`].post;
      if (!capabilities.read) delete paths[`/published/${name}/{id}`].get;
      if (!capabilities.update) delete paths[`/published/${name}/{id}`].patch;
      if (!capabilities.delete) delete paths[`/published/${name}/{id}`].delete;
    }
  }
  const workspaceScreen = {
    type: "object",
    properties: {
      name: { type: "string" },
      label: { type: "string" },
      resource: {
        type: "string",
        enum: hubspotObjects.map((item) => item.resource),
      },
      available: { type: "boolean" },
      installed: { type: "boolean" },
      reason: { type: "string" },
    },
  };
  paths["/crm-workspace"] = {
    get: operation(
      "discover_hubspot_screens",
      "Collections",
      "Discover available and installed HubSpot screens",
      envelope({
        type: "object",
        properties: {
          connected: { type: "boolean" },
          accountLabel: { type: "string" },
          objects: { type: "array", items: workspaceScreen },
        },
      }),
    ),
  };
  paths["/crm-workspace/install"] = {
    post: operation(
      "install_hubspot_screens",
      "Collections",
      "Install selected HubSpot screens",
      envelope({
        type: "object",
        properties: { objects: { type: "array", items: workspaceScreen } },
      }),
      {
        body: {
          type: "object",
          properties: {
            resources: {
              type: "array",
              minItems: 1,
              maxItems: hubspotObjects.length,
              uniqueItems: true,
              items: {
                type: "string",
                enum: hubspotObjects.map((item) => item.resource),
              },
            },
          },
        },
        description:
          "Tenant administrators select resources from the connected HubSpot catalog. Only selected available resources are installed; invalid or unavailable selections are rejected before writing screen metadata. Existing unselected screens and remote HubSpot records are unchanged. Omitting resources retains the legacy install-all behavior; interactive clients should always send an explicit selection.",
      },
    ),
  };
  for (const provider of ["salesforce", "zoho", "pipedrive"] as const) {
    const screen = {
      ...workspaceScreen,
      properties: {
        ...workspaceScreen.properties,
        resource: { type: "string", enum: ["contacts", "companies", "deals"] },
      },
    };
    const result = envelope({
      type: "object",
      properties: {
        provider: { type: "string", const: provider },
        connected: { type: "boolean" },
        accountLabel: { type: ["string", "null"] },
        objects: { type: "array", items: screen },
      },
    });
    paths[`/crm-workspace/${provider}`] = {
      get: operation(
        `discover_${provider}_screens`,
        "Collections",
        `Discover available and installed ${provider} screens`,
        result,
      ),
    };
    paths[`/crm-workspace/${provider}/install`] = {
      post: operation(
        `install_${provider}_screens`,
        "Collections",
        `Install selected ${provider} screens`,
        result,
        {
          body: {
            type: "object",
            required: ["resources"],
            additionalProperties: false,
            properties: {
              resources: {
                type: "array",
                minItems: 1,
                maxItems: 3,
                uniqueItems: true,
                items: {
                  type: "string",
                  enum: ["contacts", "companies", "deals"],
                },
              },
            },
          },
          description:
            "Tenant administrators install selected resources from their connected CRM account. Effective provider permissions control operations. Reinstallation preserves custom labels and refuses to replace another account. Records remain in the provider.",
        },
      ),
    };
  }
  paths["/objects/{name}/deletion-preview"] = {
    get: operation(
      "preview_screen_deletion",
      "Collections",
      "Preview permanent screen deletion and incoming dependencies",
      envelope({
        type: "object",
        required: ["root", "screens", "totalRecords", "token"],
        properties: {
          root: { type: "string" },
          screens: {
            type: "array",
            items: {
              type: "object",
              required: ["name", "label", "recordCount", "blockedReason"],
              properties: {
                name: { type: "string" },
                label: { type: "string" },
                recordCount: { type: "integer", minimum: 0 },
                blockedReason: { type: ["string", "null"] },
              },
            },
          },
          totalRecords: { type: "integer", minimum: 0 },
          token: { type: "string" },
        },
      }),
      {
        parameters: [parameter("name", "path", { type: "string" }, true)],
        description:
          "Tenant administrators only. Recursively includes screens referencing the selected screen, including cycles, but not independent referenced parents. Counts include trashed records. Source-backed and managed screens cannot be deleted. The token binds confirmation to the reviewed scope.",
      },
    ),
  };
  paths["/objects/{name}"] = {
    ...paths["/objects/{name}"],
    delete: operation(
      "delete_screen",
      "Collections",
      "Permanently delete a local screen",
      envelope({
        type: "object",
        properties: {
          name: { type: "string" },
          deleted: { type: "boolean" },
          deletedRecords: { type: "integer", minimum: 0 },
          deletedObjects: { type: "array", items: { type: "string" } },
        },
      }),
      {
        parameters: [parameter("name", "path", { type: "string" }, true)],
        body: {
          type: "object",
          properties: {
            deleteRecords: { type: "boolean", default: false },
            deleteRelated: { type: "boolean", default: false },
            deletionToken: { type: "string" },
          },
        },
        description:
          "Tenant administrators only. Dependent screen deletion is opt-in and requires deleteRelated=true, deleteRecords=true, and the current deletion-preview token. Deletes the reviewed set atomically. A changed preview returns 409; protected or source-backed screens block the operation.",
      },
    ),
  };
  paths["/objects/{name}/performance"] = {
    patch: operation(
      "configure_record_performance",
      "Collections",
      "Configure local collection read indexes and maintained summaries",
      envelope({ type: "object" }),
      {
        parameters: [parameter("name", "path", { type: "string" }, true)],
        body: z.toJSONSchema(recordPerformanceUpdateSchema, { io: "input" }),
        description:
          "Administrator-only SQLite/D1 configuration. Builds selected indexes and summaries atomically without rewriting record payloads. Requires the current collection version.",
      },
    ),
  };
  const workflowRoutes = [
    ["/workflows/{id}/webhook", "get", "Read webhook endpoint", null],
    ["/workflows/{id}/webhook", "post", "Create webhook endpoint", null],
    [
      "/workflows/{id}/webhook/rotate",
      "post",
      "Rotate incoming webhook secret",
      null,
    ],
    [
      "/workflow-webhook-destinations",
      "get",
      "List webhook destinations",
      null,
    ],
    [
      "/workflow-webhook-destinations",
      "post",
      "Create webhook destination",
      workflowRequests.destination,
    ],
    [
      "/workflow-webhook-destinations/{id}",
      "put",
      "Update webhook destination",
      workflowRequests.destinationUpdate,
    ],
    [
      "/workflow-webhook-destinations/{id}/secret",
      "post",
      "Rotate destination credential",
      workflowRequests.secret,
    ],
    [
      "/workflow-webhook-destinations/{id}/enabled",
      "post",
      "Enable webhook destination",
      workflowRequests.enabled,
    ],

    [
      "/access-context",
      "get",
      "Read current authenticated access policy",
      null,
    ],
    ["/workflow-bundles", "get", "List available workflow bundles", null],
    [
      "/workflow-bundles/{id}/prepare",
      "post",
      "Prepare additive relations and inactive workflow drafts",
      null,
    ],
    ["/workflows", "get", "List workflows", null],
    ["/workflows", "post", "Create workflow draft", workflowDraftSchema],
    ["/workflows/{id}", "get", "Read workflow draft", null],
    ["/workflows/{id}", "put", "Save workflow draft", workflowRequests.save],
    [
      "/workflows/{id}/publish",
      "post",
      "Publish immutable workflow version",
      workflowRequests.publish,
    ],
    [
      "/workflows/{id}/enabled",
      "post",
      "Change workflow activation",
      workflowRequests.enabled,
    ],
    [
      "/workflows/{id}/start",
      "post",
      "Start manual workflow",
      workflowRequests.start,
    ],
    ["/workflows/{id}/executions", "get", "List executions", null],
    [
      "/workflow-executions/{id}",
      "get",
      "Inspect execution and step results",
      null,
    ],
    ["/workflow-receipts", "get", "Browse inbound webhook receipts", null],
    ["/workflow-receipts/{id}", "get", "Inspect webhook structure", null],
    [
      "/workflow-receipts/{id}/resume",
      "post",
      "Resume a safe failed webhook checkpoint",
      null,
    ],
    [
      "/workflow-executions/request-health",
      "get",
      "Inspect recent Savia Request workflows",
      null,
    ],
    [
      "/workflow-executions/{id}/request-retry",
      "post",
      "Requeue a failed read-only simulation",
      null,
    ],
    [
      "/workflow-executions/{id}/request-review",
      "post",
      "Acknowledge an uncertain request delivery without replay",
      null,
    ],
    ["/workflow-executions/{id}/cancel", "post", "Cancel execution", null],
    [
      "/workflow-executions/{id}/retry",
      "post",
      "Retry failed or blocked execution",
      null,
    ],
    ["/workflow-inbox", "get", "Read assigned tasks and notifications", null],
    ["/workflow-inbox/{id}/resolve", "post", "Resolve assigned item", null],
  ] as const;
  const notificationRoutes = [
    ["/notifications", "get", "List personal notifications", null],
    ["/notifications/count", "get", "Count personal notifications", null],
    [
      "/notifications/read-all",
      "post",
      "Mark account and current workspace inbox as read",
      notificationRequests.readAllBody,
    ],
    [
      "/notifications/{id}/read",
      "post",
      "Mark notification read state",
      notificationRequests.readBody,
    ],
    ["/notifications/{id}/archive", "post", "Archive notification", null],
    [
      "/notifications/{id}/resolve",
      "post",
      "Resolve notification action",
      null,
    ],
    [
      "/notifications/action/{id}",
      "get",
      "Resolve notification action state",
      null,
    ],
    ["/notifications/follows", "get", "List followed collections", null],
    [
      "/notifications/follow",
      "post",
      "Follow a collection",
      notificationRequests.followBody,
    ],
    [
      "/notifications/follow/{collection}",
      "delete",
      "Unfollow a collection",
      null,
    ],
  ] as const;
  for (const [path, method, summary, body] of notificationRoutes) {
    paths[path] ??= {};
    paths[path][method] = {
      summary,
      tags: ["Notifications"],
      parameters:
        path === "/notifications" || path === "/notifications/count"
          ? Object.entries(notificationRequests.inboxQuery.shape)
              .filter(
                ([name]) => path === "/notifications" || name === "filter",
              )
              .map(([name, schema]) =>
                parameter(
                  name,
                  "query",
                  z.toJSONSchema(schema, { io: "input" }),
                ),
              )
          : path.includes("{id}") || path.includes("{collection}")
            ? [
                {
                  in: "path",
                  name: path.includes("{id}") ? "id" : "collection",
                  required: true,
                  schema: { type: "string" },
                },
              ]
            : [],
      ...(body
        ? {
            requestBody: {
              required: path !== "/notifications/read-all",
              content: json(z.toJSONSchema(body)),
            },
          }
        : {}),
      responses: {
        200: { description: "OK" },
        401: { description: "Unauthorized" },
      },
    };
  }
  for (const [path, method, summary, body] of workflowRoutes) {
    const workflowList = path === "/workflows" && method === "get";
    paths[path] ??= {};
    paths[path][method] = {
      summary,
      tags: ["Workflows"],
      parameters:
        workflowList ||
        path === "/workflow-receipts" ||
        path === "/workflow-executions/request-health"
          ? [
              ...(path.endsWith("/request-health")
                ? [
                    parameter(
                      "issues",
                      "query",
                      { type: "string", enum: ["0", "1"] },
                      false,
                      "Show only unresolved incidents when set to 1.",
                    ),
                  ]
                : []),
              parameter(
                "cursor",
                "query",
                z.toJSONSchema(workflowRequests.list.shape.cursor, {
                  io: "input",
                }),
                false,
                "Continue with the nextCursor returned by the previous page.",
              ),
            ]
          : path.includes("{id}")
            ? [
                {
                  in: "path",
                  name: "id",
                  required: true,
                  schema: { type: "string" },
                },
              ]
            : [],
      ...(body
        ? {
            requestBody: {
              required: true,
              content: json(z.toJSONSchema(body)),
            },
          }
        : {}),
      responses: {
        [path.endsWith("/start") ||
        path.endsWith("/request-retry") ||
        path.endsWith("/resume")
          ? 202
          : method === "post" && path === "/workflows"
            ? 201
            : 200]: {
          description: "Workspace-scoped result",
          content: json(
            workflowList
              ? {
                  type: "object",
                  required: ["data", "nextCursor"],
                  properties: {
                    data: { type: "array", items: { type: "object" } },
                    nextCursor: { type: ["string", "null"] },
                  },
                }
              : envelope({}),
          ),
        },
        ...failures,
      },
    };
  }
  const fileId = parameter("id", "path", { type: "string" }, true);
  const fileVersion = parameter(
    "version",
    "path",
    { type: "integer", minimum: 1 },
    true,
  );
  for (const [suffix, method, summary, schema] of [
    ["", "get", "Get document delivery accounts and history", undefined],
    ["/folders", "get", "List OneDrive destination folders", undefined],
    [
      "/prepare",
      "post",
      "Prepare a private five-minute document confirmation",
      documentDeliveryRequestSchema,
    ],
    [
      "/confirm",
      "post",
      "Execute a single-use document confirmation",
      documentDeliveryConfirmationSchema,
    ],
  ] as const) {
    paths[`/file/{id}/delivery${suffix}`] = {
      [method]: operation(
        `document_delivery${suffix.replaceAll("/", "_")}`,
        "Documents",
        summary,
        envelope(
          suffix === "/folders"
            ? {
                type: "array",
                items: {
                  type: "object",
                  required: ["id", "name"],
                  properties: {
                    id: { type: "string" },
                    name: { type: "string" },
                  },
                },
              }
            : { type: "object" },
        ),
        {
          parameters: [
            fileId,
            ...(suffix === "/folders"
              ? [
                  parameter(
                    "provider",
                    "query",
                    {
                      type: "string",
                      enum: ["onedrive_personal", "onedrive_business"],
                    },
                    true,
                  ),
                  parameter("parentId", "query", { type: "string" }),
                ]
              : []),
          ],
          ...(schema ? { body: z.toJSONSchema(schema) } : {}),
          description:
            "Requires current record and attachment read/export permission. External writes require a reviewed, principal-bound confirmation. An unknown outcome must be checked at the provider before retrying.",
        },
      ),
    };
  }
  const officeFile = {
    type: "object",
    required: ["id", "name", "mime", "size", "version"],
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      mime: { type: "string" },
      size: { type: "integer" },
      version: { type: "integer", minimum: 1 },
      field: { type: "string" },
      object: { type: "string" },
      recordId: { type: "string" },
      readOnly: { type: "boolean" },
      maxSize: { type: "integer" },
    },
  };
  paths["/file/{id}/office"] = {
    get: operation(
      "office_file_metadata",
      "Office attachments",
      "Read editable attachment metadata",
      envelope(officeFile),
      { parameters: [fileId] },
    ),
  };
  paths["/file/{id}/revisions"] = {
    get: operation(
      "office_file_revisions",
      "Office attachments",
      "List attachment revisions",
      envelope({
        type: "array",
        items: {
          type: "object",
          properties: {
            version: { type: "integer" },
            size: { type: "integer" },
            created_at: { type: "string", format: "date-time" },
            created_by: { type: ["string", "null"] },
          },
        },
      }),
      { parameters: [fileId] },
    ),
    post: {
      ...operation(
        "office_file_save",
        "Office attachments",
        "Save an immutable attachment revision",
        envelope(officeFile),
        {
          parameters: [fileId],
          status: 201,
          description:
            "Requires the current file version. A stale version returns 409 without overwriting the current revision. Maximum 5 MiB, subject to the attachment field policy.",
        },
      ),
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              required: ["version", "file"],
              properties: {
                version: { type: "integer", minimum: 1 },
                file: { type: "string", format: "binary" },
              },
            },
          },
        },
      },
    },
  };
  paths["/file/{id}/revisions/{version}/download"] = {
    get: {
      operationId: "office_file_revision_download",
      tags: ["Office attachments"],
      summary: "Download an attachment revision",
      parameters: [fileId, fileVersion],
      responses: {
        ...failures,
        200: {
          description: "Original Office file bytes",
          content: {
            "application/octet-stream": {
              schema: { type: "string", format: "binary" },
            },
          },
        },
      },
    },
  };
  Object.assign(
    paths,
    pluginEditorOpenApiPaths(),
    pluginDevelopmentOpenApiPaths(),
  );
  return {
    openapi: "3.1.0" as const,
    info: {
      title: "CRM de Savia",
      version: "1.0.0",
      description:
        "Contrato generado con los objetos y versiones actuales de este tenant. Las condiciones, relaciones y unicidad se validan en el servidor. Requiere permiso de administración del tenant.",
    },
    servers: [{ url: `${apiBasePath}/api` }],
    security: [{ bearerAuth: [] }],
    tags: [
      {
        name: "Office attachments",
        description: "Versioned DOCX, XLSX and PPTX attachments.",
      },
      ...objects.map((o) => ({ name: o.label, description: o.description })),
      ...(isCommercialTenant
        ? []
        : [
            {
              name: "Fuentes y colecciones",
              description:
                "Configuración del dominio; credenciales solo en el servidor.",
            },
          ]),
    ],
    paths,
    components: {
      schemas,
      securitySchemes: {
        bearerAuth: { type: "http" as const, scheme: "bearer" },
      },
    },
  };
}
