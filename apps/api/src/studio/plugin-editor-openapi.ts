import { z } from "@hono/zod-openapi";
import {
  installedEditorExtensionSchema,
  editorExtensionMetadataSchema,
  projectEditorExtensionReferencesSchema,
} from "@savia/studio-shared/plugin-editor-extensions";

// The tenant OpenAPI endpoint renders these schemas at request time.
export function pluginEditorOpenApiPaths() {
  const json = (schema: unknown) => ({ "application/json": { schema } });
  const object = (
    properties: Record<string, unknown>,
    required = Object.keys(properties),
  ) => ({
    type: "object",
    properties,
    required,
  });
  const installation = z.toJSONSchema(installedEditorExtensionSchema);
  const metadata = z.toJSONSchema(editorExtensionMetadataSchema);
  const coordinate = { type: "string", minLength: 1, maxLength: 100 };
  const path = (name: string) => ({
    name,
    in: "path",
    required: true,
    schema: coordinate,
  });
  const item = object({
    publisher: coordinate,
    name: coordinate,
    version: coordinate,
    displayName: { type: ["string", "null"] },
    description: { type: ["string", "null"] },
    license: { type: ["string", "null"] },
  });
  const operation = (
    operationId: string,
    summary: string,
    schema: unknown,
    status = 200,
  ) => ({
    operationId,
    tags: ["Plugin editor extensions"],
    summary,
    responses: {
      [status]: { description: "Success", content: json(schema) },
      ...Object.fromEntries(
        [400, 401, 403, 404, 409, 413, 422, 502].map((code) => [
          code,
          {
            description:
              "Extension administration, package validation, registry, or version conflict error",
          },
        ]),
      ),
    },
  });
  return {
    "/plugin-editor-extensions/marketplace": {
      get: {
        ...operation(
          "plugin_editor_marketplace_search",
          "Browse or search Open VSX",
          object({
            results: { type: "array", maxItems: 20, items: item },
            offset: { type: "integer", minimum: 0 },
            totalSize: { type: "integer", minimum: 0 },
            nextOffset: { type: ["integer", "null"] },
          }),
        ),
        parameters: [
          {
            name: "q",
            in: "query",
            description: "Omit or leave blank to browse popular extensions.",
            schema: { type: "string", maxLength: 200 },
          },
          {
            name: "offset",
            in: "query",
            schema: { type: "integer", minimum: 0 },
          },
        ],
      },
    },
    "/plugin-editor-extensions/marketplace/{publisher}/{name}/{version}": {
      get: {
        ...operation(
          "plugin_editor_marketplace_version",
          "Get an exact Open VSX version",
          item,
        ),
        parameters: [path("publisher"), path("name"), path("version")],
      },
    },
    "/plugin-editor-extensions/inspect": {
      post: {
        ...operation(
          "plugin_editor_inspect",
          "Inspect an Open VSX package or uploaded VSIX",
          object({
            inspectionId: { type: "string", format: "uuid" },
            metadata,
            manifestSummary: { type: "object" },
          }),
          201,
        ),
        parameters: [
          { name: "source", in: "query", schema: { const: "vsix" } },
          {
            name: "fileName",
            in: "query",
            schema: { type: "string", maxLength: 255 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            ...json(
              object({
                source: { const: "open-vsx" },
                publisher: coordinate,
                name: coordinate,
                version: coordinate,
              }),
            ),
            "application/octet-stream": {
              schema: {
                type: "string",
                format: "binary",
                description:
                  "VSIX bytes; maximum 20 MiB. Requires source=vsix and fileName query parameters.",
              },
            },
          },
        },
      },
    },
    "/plugin-editor-extensions/install": {
      post: {
        ...operation(
          "plugin_editor_install",
          "Install an inspected compatible package",
          object({ installation }),
          201,
        ),
        requestBody: {
          required: true,
          content: json(
            object({ inspectionId: { type: "string", format: "uuid" } }),
          ),
        },
      },
    },
    "/plugin-editor-extensions/installed": {
      get: operation(
        "plugin_editor_installed",
        "List caller-owned installations",
        object({ installations: { type: "array", items: installation } }),
      ),
    },
    "/plugin-editor-extensions/installed/{installationId}/package": {
      get: {
        ...operation(
          "plugin_editor_package",
          "Download caller-owned immutable VSIX bytes",
          {},
        ),
        parameters: [path("installationId")],
        responses: {
          200: {
            description:
              "Immutable package with X-Content-SHA256 digest header",
            content: {
              "application/zip": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          404: { description: "Installation or package not found" },
        },
      },
    },
    "/plugin-editor-extensions/installed/{installationId}": {
      delete: {
        ...operation(
          "plugin_editor_uninstall",
          "Remove an unreferenced installation",
          {},
          204,
        ),
        responses: {
          200: {
            description: "Removed and detached from the current project",
            content: json(
              object({
                projectVersion: {
                  type: "integer",
                  minimum: 2,
                  maximum: Number.MAX_SAFE_INTEGER,
                },
              }),
            ),
          },
          204: { description: "Removed" },
          409: {
            description:
              "The project version is stale or another project references the installation",
            content: json(
              object(
                {
                  error: { type: "string" },
                  projectIds: {
                    type: "array",
                    items: { type: "string", format: "uuid" },
                  },
                },
                ["error"],
              ),
            ),
          },
        },
        parameters: [
          path("installationId"),
          {
            name: "projectId",
            in: "query",
            required: false,
            description:
              "Provide with projectVersion to detach this project atomically with removal.",
            schema: { type: "string", format: "uuid" },
          },
          {
            name: "projectVersion",
            in: "query",
            required: false,
            description:
              "Provide with projectId; the next project version must remain a safe integer.",
            schema: {
              type: "integer",
              minimum: 1,
              maximum: Number.MAX_SAFE_INTEGER - 1,
            },
          },
        ],
      },
    },
  };
}

export const pluginEditorProjectReferencesOpenApiSchema = () =>
  z.toJSONSchema(projectEditorExtensionReferencesSchema);
