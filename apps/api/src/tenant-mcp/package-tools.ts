import { z } from "@hono/zod-openapi";
import type { SaviaAgentScreen } from "@savia/release-catalog/agent-tools";
import { solutionIdSchema } from "@savia/studio-shared/solution-id";
import type { Tool } from "./catalog";
import { object } from "./tool-input";
import { toolName } from "./tool-name";

const id = solutionIdSchema;
const manifest = z.object({
  id,
  label: z.string().max(100),
  version: z.string().max(30),
  requires: z.array(id).max(30).optional(),
});
const installation = z.object({
  version: z.string().max(30),
  enabled: z.boolean(),
});
const entries = z.object({
  data: z.array(
    z.object({
      manifest,
      installed: installation.nullable(),
      builtIn: z.boolean().optional(),
    }),
  ),
});
const toggleResult = z.object({
  data: z.object({
    id,
    version: z.string().max(30),
    enabled: z.boolean(),
    builtIn: z.boolean().optional(),
  }),
});
const { $schema, ...idInput } = z.toJSONSchema(id, {
  target: "draft-7",
  io: "input",
});

/** Package management uses the current workspace's Studio handlers. Never
 * return complete manifests, package contents, settings or connection data. */
export function packageTools(
  prefix: string,
  manager: boolean,
  screen?: SaviaAgentScreen,
): Tool[] {
  if (!manager || (screen && screen !== "domain-packages")) return [];
  const tools: Tool[] = [];
  for (const kind of ["solutions", "extensions"] as const) {
    const singular = kind === "solutions" ? "solution" : "extension";
    const path = `${prefix}/${kind}`;
    const listId = `GET ${path}`;
    tools.push({
      id: listId,
      name: toolName(`list_domain_${kind}`, listId),
      description: `List installed workspace ${kind} and built-in extensions, with their activation status.`,
      group: "Domain packages",
      method: "GET",
      path,
      write: false,
      inputSchema: object(),
      project: (data) => ({
        data: entries.parse(data).data.flatMap((entry) => {
          if (!entry.installed && !entry.builtIn) return [];
          return [
            {
              id: entry.manifest.id,
              label: entry.manifest.label,
              version: entry.installed?.version ?? entry.manifest.version,
              enabled: entry.builtIn || entry.installed?.enabled === true,
              canToggle: !entry.builtIn && Boolean(entry.installed),
              requires: entry.manifest.requires ?? [],
            },
          ];
        }),
      }),
    });
    const togglePath = `${path}/{id}`;
    const toggleId = `PATCH ${togglePath}`;
    tools.push({
      id: toggleId,
      name: toolName(`set_domain_${singular}_enabled`, toggleId),
      description: `Enable or disable an installed workspace ${singular}. This changes availability of its screens and operations. Dependencies and built-in restrictions are enforced by Studio.`,
      group: "Domain packages",
      method: "PATCH",
      path: togglePath,
      write: true,
      inputSchema: object(
        {
          path: object({ id: idInput }, ["id"]),
          body: object({ enabled: { type: "boolean" } }, ["enabled"]),
        },
        ["path", "body"],
      ),
      project: (data) => toggleResult.parse(data),
    });
  }
  return tools;
}
