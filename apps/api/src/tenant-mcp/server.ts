import {
  pluginMcpInputValidator,
  type StoreMcpInputSchema,
} from "@savia/studio-shared/plugin-mcp";
import { Validator, type Schema } from "@cfworker/json-schema";
import {
  createMcpHandler,
  Server,
  type Tool as McpTool,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import type { Tool } from "./catalog";
import { tenantMcpRequests } from "./scope";

const failure = (text: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
type Args = Record<string, unknown>;
type Dispatch = (request: Request) => Promise<Response>;

async function invoke(
  tool: Tool,
  args: Args,
  tenantId: number,
  request: Request,
  dispatch?: Dispatch,
): Promise<CallToolResult> {
  try {
    if (
      tool.wrap === "plugin" &&
      !tool.inputSchema.additionalProperties &&
      !pluginMcpInputValidator(
        tool.inputSchema as StoreMcpInputSchema,
        tool.clientDraft
          ? 12000
          : Math.min(tool.maxStringLength ?? 1000, 12000),
      ).safeParse(args).success
    )
      return failure("Invalid plugin arguments.");
    if (
      !new Validator(tool.inputSchema as Schema, "2020-12").validate(args).valid
    )
      return failure("Invalid tool arguments. Check the input schema.");
    if (tool.execute) {
      const text = JSON.stringify(await tool.execute(args));
      if (!text || text.length > 1_000_000)
        return failure("Result unavailable or too large.");
      return { content: [{ type: "text", text }] };
    }
    if (!dispatch) return failure("Tool unavailable.");
    const url = new URL(request.url);
    const values = args.path as Args | undefined;
    url.pathname = tool.path.replace(/\{(\w+)\}/g, (_, key) => {
      const value = values?.[key];
      if (
        typeof value !== "string" ||
        !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value)
      )
        throw new Error("Invalid path value");
      return encodeURIComponent(value);
    });
    // A parameter must never redirect one grant into a sibling static route.
    if (
      tool.path.includes("{") &&
      (/^\/v1\/(?:pages|office-documents)\/(?:members|search|export|import|capture|source)(?:\/|$)/.test(
        url.pathname,
      ) ||
        url.pathname.endsWith("/workflow-executions/request-health"))
    )
      return failure("Invalid resource identifier.");
    url.search = "";
    if (!tool.wrap)
      for (const [key, value] of Object.entries({
        ...(args.query as Args),
        ...tool.fixedQuery,
      })) {
        if (Array.isArray(value))
          for (const item of value) url.searchParams.append(key, String(item));
        else url.searchParams.set(key, String(value));
      }
    const body =
      tool.wrap === "plugin"
        ? { input: args }
        : tool.wrap === "employee"
          ? args
          : args.body === undefined
            ? undefined
            : tool.fixedBody && Object.keys(tool.fixedBody).length
              ? { ...(args.body as Args), ...tool.fixedBody }
              : args.body;
    const headers = new Headers({
      authorization: request.headers.get("authorization")!,
      accept: "application/json",
    });
    if (
      !tool.wrap &&
      typeof args.idempotencyKey === "string" &&
      Object.hasOwn(tool.inputSchema.properties, "idempotencyKey")
    )
      headers.set("idempotency-key", args.idempotencyKey);
    if (body !== undefined) headers.set("content-type", "application/json");
    const target = new Request(url, {
      method: tool.method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: request.signal,
    });
    tenantMcpRequests.set(target, tenantId);
    const result = await dispatch(target);
    if (!result.ok)
      return failure(
        "Savia rejected this operation (HTTP " + result.status + ").",
      );
    if (result.status === 204)
      return { content: [{ type: "text", text: "Completed." }] };
    if (!result.headers.get("content-type")?.includes("application/json"))
      return failure("Expected a JSON response.");
    const text = await result.text();
    if (text.length > 1_000_000)
      return failure("Result too large. Narrow your query.");
    return { content: [{ type: "text", text }] };
  } catch (error) {
    if (tool.execute && error instanceof Error && "status" in error) {
      if (error.status === 409)
        return failure(
          "The record or schedule changed. Refresh before retrying.",
        );
      if (error.status === 403) return failure("Access denied.");
      if (error.status === 422 || error.status === 400)
        return failure("Invalid input or incomplete record.");
    }
    return failure("Could not complete the Savia operation.");
  }
}

export function serveTenantMcp(
  request: Request,
  tenantId: number,
  title: string,
  tools: Tool[],
  dispatch?: Dispatch,
) {
  const anonymous = dispatch === undefined;
  const available = anonymous
    ? tools.filter((tool) => tool.public && !tool.write && tool.execute)
    : tools;
  const handler = createMcpHandler(() => {
    const server = new Server(
      { name: "savia-tenant", title, version: "1.0.0" },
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
      return tool
        ? invoke(tool, params.arguments ?? {}, tenantId, request, dispatch)
        : failure("Tool unavailable.");
    });
    return server;
  });
  return handler.fetch(request);
}
