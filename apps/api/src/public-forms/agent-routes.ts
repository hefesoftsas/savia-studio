import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  activeAgentForm,
  authorizationSchema,
  authorizeQuote,
  requestQuoteSchema,
  runQuoteOperation,
  statusSchema,
} from "./agent-quotes";
import { quoteInstructions, serveQuoteAgent } from "./quote-agent-mcp";
import {
  PublicSubmissionDailyLimitError,
  PublicSubmissionReplayConflict,
  type PublicFormOptions,
} from "./service";

const base = "/api/public/forms/{token}/agent";
const params = z.object({ token: z.string() });
const json = (schema: z.ZodType, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const metadata = json(
  z.record(z.string(), z.unknown()),
  "Instructions and authorized quotation endpoints",
);
const error = json(
  z.record(z.string(), z.unknown()),
  "Unavailable or invalid request",
);
const status = json(
  z.object({
    state: z.enum(["ready", "processing", "complete", "cancelled", "failed"]),
    simulated: z.literal(true).optional(),
    prices: z
      .array(
        z.object({
          provider: z.string(),
          product: z.string(),
          premium: z.number(),
          currency: z.literal("COP"),
        }),
      )
      .optional(),
    unavailable: z.number().int().optional(),
  }),
  "Authorization state and, if complete, prices only",
);

export function registerQuoteAgentRoutes(
  app: OpenAPIHono,
  db: D1Database,
  options: PublicFormOptions,
) {
  app.openapi(
    createRoute({
      method: "get",
      path: base,
      security: [],
      tags: ["Public forms"],
      summary:
        "Read the private customer handoff link and quotation tool instructions",
      request: { params },
      responses: { 200: metadata, 404: error },
    }),
    async (c) => {
      const form = await activeAgentForm(
        db,
        options,
        c.req.valid("param").token,
      );
      const instructions = quoteInstructions(form, options.publicOrigin!);
      c.header(
        "Link",
        "<" + instructions.agentMcpUrl + '>; rel="related"; title="MCP"',
      );
      return c.json(instructions, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: `${base}/authorize`,
      security: [],
      tags: ["Public forms"],
      summary: "Verify a customer and reserve one agent-assisted quotation",
      request: {
        params,
        body: {
          required: true,
          content: { "application/json": { schema: authorizationSchema } },
        },
      },
      responses: {
        200: json(
          z.object({
            authorizationCode: z.string(),
            expiresAt: z.string().datetime(),
            agentUrl: z.string().url(),
            agentMcpUrl: z.string().url(),
          }),
          "Private, single-use authorization",
        ),
        403: error,
        404: error,
        409: error,
        422: error,
        429: error,
      },
    }),
    async (c) => {
      const form = await activeAgentForm(
        db,
        options,
        c.req.valid("param").token,
      );
      try {
        return c.json(
          await authorizeQuote(
            db,
            options,
            form,
            c.req.valid("json"),
            c.req.header("cf-connecting-ip") ?? "unknown",
          ),
          200,
        );
      } catch (err) {
        if (err instanceof PublicSubmissionDailyLimitError)
          return c.json(
            { error: { code: err.code, message: err.message } },
            429,
            { "Retry-After": err.retryAfter },
          );
        if (err instanceof PublicSubmissionReplayConflict)
          return c.json(
            { error: { code: err.code, message: err.message } },
            409,
          );
        throw err;
      }
    },
  );

  for (const [operation, summary] of [
    ["quote", "Request a single quotation with the customer's consent"],
    ["status", "Read authorized prices or progress"],
    ["cancel", "Cancel an unused quotation authorization"],
  ] as const) {
    app.openapi(
      createRoute({
        method: "post",
        path: `${base}/${operation}`,
        security: [],
        tags: ["Public forms"],
        summary,
        request: {
          params,
          body: {
            required: true,
            content: {
              "application/json": {
                schema:
                  operation === "quote" ? requestQuoteSchema : statusSchema,
              },
            },
          },
        },
        responses: { 200: status, 404: error, 429: error },
      }),
      async (c) => {
        const form = await activeAgentForm(
          db,
          options,
          c.req.valid("param").token,
        );
        return c.json(
          await runQuoteOperation(
            db,
            options,
            form,
            operation,
            c.req.valid("json").authorizationCode,
          ),
          200,
        );
      },
    );
  }

  // The SDK owns the MCP wire format. Never parse, log or replay its JSON-RPC body here.
  app.get("/api/public/forms/:token/agent/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json(
      { error: "Use an MCP client supporting Streamable HTTP." },
      405,
    );
  });
  app.post("/api/public/forms/:token/agent/mcp", async (c) => {
    const origin = c.req.header("origin");
    if (origin && origin !== options.publicOrigin)
      return c.json({ error: "Invalid origin" }, 403);
    const form = await activeAgentForm(db, options, c.req.param("token"));
    return serveQuoteAgent(c.req.raw, db, options, form);
  });
}
