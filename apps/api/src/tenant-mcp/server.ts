import {
  createMcpHandler,
  Server,
  type Tool as McpTool,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import type { Tool } from "./catalog";
import { invokeOperation, type Dispatch } from "./invoke";
import { needsWorkspaceMember } from "./scope";
import { toolDisplayTitle } from "./tool-title";
import { indexTenantTools, toolDescription } from "./tool-directory";

const failure = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});

// ChatGPT can render activity copy separately from the MCP tool title. Keep
// the end label neutral: the actual result determines success or failure.
const activity = new Map<string, [string, string]>([
  [
    "Listar mis reuniones grabadas",
    ["Buscando tus reuniones grabadas…", "Tus reuniones grabadas"],
  ],
  [
    "Consultar una reunión grabada",
    ["Consultando la reunión grabada…", "Detalles de la reunión"],
  ],
  [
    "Renombrar una reunión grabada",
    ["Cambiando el nombre de la reunión…", "Nombre de la reunión"],
  ],
  ["Listar mis grabaciones", ["Buscando tus grabaciones…", "Tus grabaciones"]],
  [
    "Consultar las notas de una grabación",
    ["Buscando las notas de la grabación…", "Notas de la grabación"],
  ],
  ["Ver mis citas", ["Consultando tus citas…", "Tus citas"]],
  [
    "Consultar formularios públicos",
    ["Buscando formularios públicos…", "Formularios públicos"],
  ],
  [
    "Publicar un formulario",
    ["Publicando el formulario…", "Publicación del formulario"],
  ],
]);

function activityMetadata(title: string, alias?: string) {
  const [invoking, invoked] = (!alias && activity.get(title)) || [
    title.length === 64 ? title : title + "…",
    title,
  ];
  if (invoking.length > 64 || invoked.length > 64) return {};
  return {
    "openai/toolInvocation/invoking": invoking,
    "openai/toolInvocation/invoked": invoked,
  };
}

function oauthChallenge(
  request: Request,
  write: boolean,
  reason: "membership" | "scope",
): CallToolResult {
  // The gateway has already validated the canonical origin and full audience.
  const { origin, pathname } = new URL(request.url);
  const metadata = origin + "/.well-known/oauth-protected-resource" + pathname;
  const scope = write ? "savia.api.read savia.api.write" : "savia.api.read";
  const needsScope = reason === "scope";
  const message = needsScope
    ? "Authorize write access for this Savia server to continue. No changes were made."
    : "Reconnect this server with the Savia account you use in this workspace. The connected account is not a member and cannot access personal tools.";
  const error = needsScope ? "insufficient_scope" : "invalid_token";
  const description = needsScope
    ? "Grant write access to this Savia server to continue."
    : "Reconnect with your Savia workspace account.";
  return {
    ...failure(message),
    _meta: {
      "mcp/www_authenticate": [
        `Bearer resource_metadata="${metadata}", scope="${scope}", error="${error}", error_description="${description}"`,
      ],
    },
  };
}

export function serveTenantMcp(
  request: Request,
  tenantId: number,
  title: string,
  tools: Tool[],
  aliases: Readonly<Record<string, string>>,
  dispatch?: Dispatch,
  access?: {
    workspaceMember: boolean;
    write: "disabled" | "request" | "granted";
  },
) {
  const anonymous = dispatch === undefined;
  const available = anonymous
    ? tools.filter((tool) => tool.public && !tool.write && tool.execute)
    : tools.filter(
        (tool) =>
          !tool.write ||
          access?.write === "granted" ||
          (access?.write === "request" && tool.requestWriteScope === true),
      );
  const directory = indexTenantTools(available, aliases);
  // The gateway builds the resource URL from the configured public origin.
  const websiteUrl = new URL(request.url).origin;
  const handler = createMcpHandler(() => {
    const server = new Server(
      {
        name: "savia-tenant",
        title,
        version: "1.0.0",
        description: "Use the tools shared by this Savia workspace.",
        websiteUrl,
        icons: [
          {
            src: websiteUrl + "/savia-icon-192-v6.png",
            mimeType: "image/png",
            sizes: ["192x192"],
          },
        ],
      },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler("tools/list", async () => ({
      tools: directory.list.map(({ name, alias, tool }) => {
        const { inputSchema, write } = tool;
        const title = alias || toolDisplayTitle(tool);
        const securitySchemes = anonymous
          ? [{ type: "noauth" }]
          : [
              {
                type: "oauth2",
                scopes: [
                  "savia.api.read",
                  ...(write ? ["savia.api.write"] : []),
                ],
              },
            ];
        return {
          name,
          title,
          description: toolDescription(tool),
          inputSchema: inputSchema as McpTool["inputSchema"],
          securitySchemes,
          _meta: { securitySchemes, ...activityMetadata(title, alias) },
          annotations: {
            title,
            readOnlyHint: !write,
            destructiveHint: write,
            openWorldHint: !anonymous,
            ...(anonymous ? { idempotentHint: true } : {}),
          },
        };
      }),
    }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      const tool = directory.resolve(params.name);
      if (!tool) return failure("Tool unavailable.");
      if (
        !anonymous &&
        !access?.workspaceMember &&
        needsWorkspaceMember(tenantId, tool.id)
      )
        return oauthChallenge(request, tool.write, "membership");
      // A descriptor allows OAuth discovery only. Challenge before reading
      // arguments, dispatching requests or invoking the trusted handler.
      if (tool.write && access?.write !== "granted")
        return oauthChallenge(request, true, "scope");
      const result = await invokeOperation(
        tool,
        params.arguments ?? {},
        tenantId,
        request,
        dispatch,
      );
      return result.ok
        ? {
            content: [
              { type: "text" as const, text: result.text ?? "Completed." },
            ],
          }
        : failure(result.message);
    });
    return server;
  });
  return handler.fetch(request);
}
