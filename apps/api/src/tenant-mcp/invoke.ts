import { COLLECTION_CREATION_KEY_HEADER } from "@savia/studio-shared/metadata";
import { prepareOperation } from "./prepare-operation";
import type { Tool } from "./catalog";
import { tenantMcpRequests } from "./scope";

export type InvocationResult =
  | { ok: true; text: string | null }
  | { ok: false; status: number; message: string };
const failure = (message: string, status = 422): InvocationResult => ({
  ok: false,
  status,
  message,
});
type Args = Record<string, unknown>;
export type Dispatch = (request: Request) => Promise<Response>;

/** Shared by the MCP transport and the signed-in application. Only the
 * caller-selected, server-resolved Tool can choose a method and route. */
export async function invokeOperation(
  tool: Tool,
  args: Args,
  tenantId: number,
  request: Request,
  dispatch?: Dispatch,
): Promise<InvocationResult> {
  try {
    request.signal.throwIfAborted();
    const prepared = prepareOperation(tool, args);
    if (!prepared.ok) return failure(prepared.message);
    if (tool.execute) {
      const text = JSON.stringify(await tool.execute(args));
      if (!text || text.length > 1_000_000)
        return failure("Result unavailable or too large.", 502);
      return { ok: true, text };
    }
    const authorization = request.headers.get("authorization");
    if (!dispatch || !authorization) return failure("Tool unavailable.", 403);
    const url = new URL(request.url);
    url.pathname = prepared.path;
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
      authorization,
      accept: "application/json",
    });
    if (
      !tool.wrap &&
      typeof args.idempotencyKey === "string" &&
      Object.hasOwn(tool.inputSchema.properties, "idempotencyKey")
    )
      headers.set(
        tool.method === "POST" &&
          tool.path === `/v1/studio/${tenantId}/api/objects`
          ? COLLECTION_CREATION_KEY_HEADER
          : "idempotency-key",
        args.idempotencyKey,
      );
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
        result.status >= 400 ? result.status : 502,
      );
    if (result.status === 204) return { ok: true, text: null };
    if (!result.headers.get("content-type")?.includes("application/json"))
      return failure("Expected a JSON response.", 502);
    const text = await result.text();
    if (text.length > 1_000_000)
      return failure("Result too large. Narrow your query.", 502);
    return {
      ok: true,
      text: tool.project
        ? JSON.stringify(tool.project(JSON.parse(text)))
        : text,
    };
  } catch (error) {
    if (tool.execute && error instanceof Error && "status" in error) {
      if (error.status === 409)
        return failure(
          "The record or schedule changed. Refresh before retrying.",
          409,
        );
      if (error.status === 403) return failure("Access denied.", 403);
      if (error.status === 422 || error.status === 400) {
        // Only name a declared field. Never forward exception text, provider
        // diagnostics or an applicant's value to the client.
        if (
          "inputField" in error &&
          typeof error.inputField === "string" &&
          /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.inputField) &&
          Object.hasOwn(tool.inputSchema.properties, error.inputField)
        )
          return failure(
            "Invalid input for " +
              error.inputField +
              ". Ask the user to correct this field.",
          );
        return failure("Invalid input or incomplete record.");
      }
    }
    return failure("Could not complete the Savia operation.", 502);
  }
}
