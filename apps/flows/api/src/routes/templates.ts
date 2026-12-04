import { Hono } from "hono";

import type { ApiContext } from "../context";
import type { Bindings } from "../context";
import { CloudflareNodeRegistry } from "../runtime/cloudflare-node-registry";
import { workflowTemplates } from "../templates";

const templates = new Hono<ApiContext>();

function availableTemplates(env: Bindings) {
  const registry = new CloudflareNodeRegistry(env, false);
  const availableTypes = new Set(
    registry.getCatalogNodeTypes().map((nodeType) => nodeType.type),
  );
  const registeredTypes = new Map(
    registry.getNodeTypes().map((nodeType) => [nodeType.type, nodeType]),
  );
  const strictLocal = env.SAVIA_FLOWS_LOCAL_ONLY === "true";

  return workflowTemplates.filter((template) =>
    template.nodes.every((node) => {
      if (availableTypes.has(node.type)) return true;
      if (strictLocal) return false;

      // On other runtimes preserve the existing template response except for
      // AI nodes whose runtime capability was withheld from the catalog.
      return !registeredTypes.get(node.type)?.tags?.includes("AI");
    }),
  );
}

templates.get("/", (c) => {
  return c.json({ templates: availableTemplates(c.env) });
});

templates.get("/:id", (c) => {
  const id = c.req.param("id");
  const template = availableTemplates(c.env).find(
    (candidate) => candidate.id === id,
  );

  if (!template) {
    return c.json({ error: "Template not found" }, 404);
  }

  return c.json(template);
});

export default templates;
