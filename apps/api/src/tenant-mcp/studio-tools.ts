import { z } from "@hono/zod-openapi";
import type { SaviaAgentScreen } from "@savia/release-catalog/agent-tools";
import {
  migrationSchema,
  screenMetaPatchSchema,
} from "@savia/studio-server/schema";
import { objectSchema } from "@savia/studio-shared/metadata";
import type { Tool } from "./catalog";
import { object, type Schema } from "./tool-input";
import { toolName } from "./tool-name";

const identity = {
  version: z.number().int().positive(),
  created_at: z.string().min(1),
};
const path = z.strictObject({ name: objectSchema.shape.name });
const definition = objectSchema.omit({ name: true }).extend(identity).strict();
const migration = migrationSchema.optional();
const options = { io: "input", target: "draft-7" } as const;
function input(schema: z.ZodObject) {
  const { $schema, ...json } = z.toJSONSchema(schema, options);
  return json as Schema;
}

// Generate the relatively large field schemas once. Keep the mutable catalog,
// per-user authorizations and data outside these shared definitions.
function authoringInputs() {
  const create = input(
    z.strictObject({
      idempotencyKey: z
        .uuid()
        .describe(
          "A fresh UUID for this creation. Reuse only for an identical retry.",
        ),
      body: objectSchema.omit({ version: true }).strict(),
    }),
  );
  const publish = input(
    z.strictObject({
      path,
      body: definition.extend({ migration }),
    }),
  );
  const preview = input(
    z.strictObject({
      path,
      body: z.strictObject({ object: definition, migration }),
    }),
  );
  const screen = input(
    z.strictObject({
      path,
      body: screenMetaPatchSchema.extend(identity).strict(),
    }),
  );
  const restore = input(
    z.strictObject({
      path,
      body: z.strictObject({ ...identity, targetVersion: identity.version }),
    }),
  );
  const versions = input(z.strictObject({ path }));
  return { create, publish, preview, screen, restore, versions };
}
let authoring: ReturnType<typeof authoringInputs> | undefined;
const audit = input(
  z.strictObject({
    query: z
      .strictObject({ object: objectSchema.shape.name.optional() })
      .optional(),
  }),
);

/** Bind local collection design to the existing Studio handlers. Managers
 * submit the version and creation timestamp from the current definition. */
export function studioTools(
  prefix: string,
  manager: boolean,
  focus?: SaviaAgentScreen,
): Tool[] {
  if (focus && focus !== "page-administrator" && focus !== "domain-history")
    return [];
  function tool(
    method: string,
    route: string,
    action: string,
    description: string,
    inputSchema: Schema,
  ): Tool {
    const path = prefix + route;
    const id = method + " " + path;
    return {
      id,
      name: toolName(action, id),
      description,
      group: "Studio",
      method,
      path,
      write: method !== "GET",
      inputSchema,
    };
  }
  const history =
    manager && focus !== "page-administrator"
      ? [
          tool(
            "GET",
            "/audit",
            "read_studio_audit",
            "Read recent Studio activity, optionally filtered by collection.",
            audit,
          ),
        ]
      : [];
  if (focus === "domain-history") return history;
  const list = tool(
    "GET",
    "/objects",
    "list_workspace_collections",
    "List visible Studio collections, their fields, screen metadata, current version and creation timestamp.",
    object(),
  );
  if (!manager) return [list];
  const { create, publish, preview, screen, restore, versions } = (authoring ??=
    authoringInputs());
  return [
    list,
    tool(
      "POST",
      "/objects",
      "create_collection",
      "Create a local collection and screen with a name, label, config.version 2, fields and fieldOrder.",
      create,
    ),
    tool(
      "GET",
      "/objects/{name}/versions",
      "collection_versions",
      "Read version history for a local collection definition.",
      versions,
    ),
    tool(
      "POST",
      "/objects/{name}/preview",
      "preview_collection",
      "Check a proposed local schema migration. Inspect validation errors before publishing.",
      preview,
    ),
    tool(
      "PUT",
      "/objects/{name}",
      "publish_collection",
      "Publish a complete local collection definition and migration. Review the preview before approving.",
      publish,
    ),
    tool(
      "PATCH",
      "/objects/{name}/screen",
      "edit_collection_screen",
      "Change a collection screen's label, section, icon, visibility, order or editor layout.",
      screen,
    ),
    tool(
      "POST",
      "/objects/{name}/restore",
      "restore_collection",
      "Restore an earlier collection definition as a new version.",
      restore,
    ),
    ...history,
  ];
}
