import {
  createMcpHandler,
  Server,
  type Tool as McpTool,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import type { Tool } from "./catalog";
import { invokeOperation, type Dispatch } from "./invoke";
import { needsWorkspaceMember } from "./scope";

const failure = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});

function reconnect(request: Request, write: boolean): CallToolResult {
  // The gateway has already validated the canonical origin and full audience.
  const { origin, pathname } = new URL(request.url);
  const metadata = origin + "/.well-known/oauth-protected-resource" + pathname;
  const scope = write ? "savia.api.read savia.api.write" : "savia.api.read";
  const message =
    "Reconnect this server with the Savia account you use in this workspace. The connected account is not a member and cannot access personal tools.";
  return {
    ...failure(message),
    _meta: {
      "mcp/www_authenticate": [
        `Bearer resource_metadata="${metadata}", scope="${scope}", error="invalid_token", error_description="Reconnect with your Savia workspace account."`,
      ],
    },
  };
}

export function serveTenantMcp(
  request: Request,
  tenantId: number,
  title: string,
  tools: Tool[],
  dispatch?: Dispatch,
  workspaceMember = false,
) {
  const anonymous = dispatch === undefined;
  const available = anonymous
    ? tools.filter((tool) => tool.public && !tool.write && tool.execute)
    : tools;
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
      tools: available.map(({ name, description, inputSchema, write }) => {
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
          description,
          inputSchema: inputSchema as McpTool["inputSchema"],
          securitySchemes,
          _meta: { securitySchemes },
          annotations: {
            readOnlyHint: !write,
            destructiveHint: write,
            openWorldHint: !anonymous,
            ...(anonymous ? { idempotentHint: true } : {}),
          },
        };
      }),
    }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      const tool = available.find((t) => t.name === params.name);
      if (!tool) return failure("Tool unavailable.");
      if (
        !anonymous &&
        !workspaceMember &&
        needsWorkspaceMember(tenantId, tool.id)
      )
        return reconnect(request, tool.write);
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
