import { isPreviewTrial, quoteForForm } from "./preview-trial";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { daneLookupRequest } from "@savia/studio-server/dane-lookup";
import {
  comparisonEnabled,
  issueComparison,
} from "../tenant-mcp/quote-comparison";
import {
  quoteAgentLinks,
  quoterCatalogPath,
  quoterDirectoryPath,
} from "./agent-links";
import { registerQuoterDirectory } from "./quoter-directory";
import { discardPendingQuoteAuthorizations } from "./agent-cleanup";
import { registerQuoteAgentRoutes } from "./agent-routes";
import { actorFromContext } from "../auth/middleware";
import type { AppActor } from "../auth/types";
import { assertWorkspaceTenant } from "../auth/workspace-scope";
import {
  activePublicForm,
  canPublishAgentQuotes,
  digest,
  tenantIdSchema,
  managedForm,
  objectNameSchema,
  publishPublicForm,
  publishSchema,
  PublicSubmissionPendingConflict,
  PublicSubmissionReplayConflict,
  PublicSubmissionDailyLimitError,
  submissionSchema,
  submitPublicForm,
  tenantKey,
  persistPublicFormShortUrl,
  type PublicFormOptions,
  type PublicFormRow,
} from "./service";
import { captchaConfiguration, publicFormChallenge } from "./captcha";
import { publicLinkUrl, revokePublicLink } from "../public-links/lifecycle";
export type PublicFormsOptions = PublicFormOptions;
const jsonResponse = {
  description: "Public form response",
  content: {
    "application/json": { schema: z.record(z.string(), z.unknown()) },
  },
};
async function requireFormManager(
  db: D1Database,
  actor: AppActor,
  scope: string,
) {
  const denied = () =>
    new HTTPException(403, {
      message: "A tenant administrator for this form is required.",
    });
  if (!actor.principal.isActive) throw denied();
  assertWorkspaceTenant(actor, scope);
  if (actor.globalRoles.includes("platform_admin")) return;
  const membership = actor.memberships.find((entry) => {
    const tenantId = entry.tenantId ?? entry.agencyId;
    return (
      entry.isActive &&
      tenantId > 0 &&
      tenantKey(tenantId) === scope &&
      ["tenant_admin", "agency_admin"].includes(entry.role)
    );
  });
  if (!membership) throw denied();
  const tenant = await db
    .prepare(
      "SELECT id FROM tenants WHERE id=? AND kind='commercial' AND is_active=1",
    )
    .bind(membership.tenantId ?? membership.agencyId)
    .first();
  if (!tenant) throw denied();
}

export function registerPublicFormRoutes(
  app: OpenAPIHono,
  db: D1Database,
  options: PublicFormsOptions = {},
) {
  const publicGuard =
    (searchable: boolean, post = false): MiddlewareHandler =>
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      if (!searchable) c.header("X-Robots-Tag", "noindex, nofollow");
      c.header("Referrer-Policy", "no-referrer");
      if (c.req.method !== "GET" && !(post && c.req.method === "POST"))
        return c.json({ error: "Method not allowed" }, 405);
      if (options.rateLimiter) {
        const key = await digest(c.req.header("cf-connecting-ip") ?? "unknown");
        if (!(await options.rateLimiter.limit({ key })).success)
          return c.json({ error: "Too many requests" }, 429, {
            "Retry-After": "60",
          });
      }
      await next();
    };
  app.use("/api/public/forms/*", publicGuard(false, true));
  app.use("/api/public/forms/*", bodyLimit({ maxSize: 32768 }));
  for (const path of [quoterDirectoryPath, quoterCatalogPath, "/llms.txt"])
    app.use(path, publicGuard(true));
  registerQuoterDirectory(app, db, options);
  registerQuoteAgentRoutes(app, db, options);
  app.use("/s/*", publicGuard(false));
  app.openapi(
    createRoute({
      method: "post",
      path: "/v1/public-forms/{id}/short-url",
      tags: ["Public forms"],
      request: { params: z.object({ id: z.string().uuid() }) },
      responses: { 200: jsonResponse, 404: jsonResponse, 503: jsonResponse },
    }),
    async (c) => {
      const id = c.req.valid("param").id;
      const now = new Date().toISOString();
      const form = await db
        .prepare(
          "SELECT id,tenant_id,token,expires_at,revoked_at,short_url FROM public_forms WHERE id=?",
        )
        .bind(id)
        .first<{
          id: string;
          tenant_id: string;
          token: string;
          expires_at: string | null;
          revoked_at: string | null;
          short_url: string | null;
        }>();
      if (!form) return c.json({ error: "Public form unavailable." }, 404);
      await requireFormManager(db, actorFromContext(c), form.tenant_id);
      if (
        form.revoked_at !== null ||
        (form.expires_at !== null && form.expires_at <= now)
      )
        return c.json({ error: "Public form unavailable." }, 404);

      if (form.short_url)
        return c.json({ data: { shortUrl: form.short_url } }, 200);
      if (options.shortener) {
        const destination = publicLinkUrl(
          options.publicOrigin ?? new URL(c.req.url).origin,
          "/public/forms/" + form.token,
        );
        try {
          const shortUrl = await options.shortener.shorten(destination);
          const persistedShortUrl = await persistPublicFormShortUrl(
            db,
            id,
            shortUrl,
          );
          return c.json({ data: { shortUrl: persistedShortUrl } }, 200);
        } catch {
          // Provider failures fall through to the Savia-hosted short code,
          // matching the documented "fallback links stay usable" behavior.
        }
      }

      let row = await db
        .prepare("SELECT code FROM public_form_short_links WHERE form_id=?")
        .bind(id)
        .first<{ code: string }>();
      for (let attempt = 0; !row && attempt < 8; attempt++) {
        const code = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
        const inserted = await db
          .prepare(
            "INSERT INTO public_form_short_links(code,form_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING",
          )
          .bind(code, id, now)
          .run();
        if (inserted.meta.changes > 0) row = { code };
        else
          row = await db
            .prepare("SELECT code FROM public_form_short_links WHERE form_id=?")
            .bind(id)
            .first<{ code: string }>();
      }
      if (!row)
        throw new HTTPException(503, {
          message: "Could not create a short URL.",
        });

      const shortUrl = publicLinkUrl(
        options.publicOrigin ?? new URL(c.req.url).origin,
        "/s/" + row.code,
      );
      return c.json({ data: { shortUrl } }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/s/{code}",
      security: [],
      tags: ["Public forms"],
      request: { params: z.object({ code: z.string() }) },
      responses: {
        302: { description: "Redirect to the published public form" },
      },
    }),
    async (c) => {
      const { code } = c.req.valid("param");
      if (!/^[a-f0-9]{16}$/.test(code))
        return c.json({ error: "Public form unavailable." }, 404);
      const form = await db
        .prepare(
          "SELECT f.token FROM public_form_short_links s JOIN public_forms f ON f.id=s.form_id WHERE s.code=? AND f.revoked_at IS NULL AND (f.expires_at IS NULL OR f.expires_at>?)",
        )
        .bind(code, new Date().toISOString())
        .first<{ token: string }>();
      if (!form) return c.json({ error: "Public form unavailable." }, 404);
      const destination = publicLinkUrl(
        options.publicOrigin ?? new URL(c.req.url).origin,
        "/public/forms/" + form.token,
      );
      return c.redirect(destination, 302);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/v1/public-forms",
      summary: "Publish a public form for a collection in this workspace",
      tags: ["Public forms"],
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: publishSchema } },
        },
      },
      responses: { 201: jsonResponse },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const actor = actorFromContext(c);
      await requireFormManager(db, actor, tenantKey(input.tenantId));
      return c.json(
        {
          data: await publishPublicForm(db, options, actor.principal.id, input),
        },
        201,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/v1/public-forms",
      summary: "List public forms for a collection in this workspace",
      tags: ["Public forms"],
      request: {
        query: z.object({
          tenantId: tenantIdSchema,
          objectName: objectNameSchema,
        }),
      },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const q = c.req.valid("query");
      await requireFormManager(db, actorFromContext(c), tenantKey(q.tenantId));
      const result = await db
        .prepare(
          "SELECT f.*, s.code AS short_code FROM public_forms f LEFT JOIN public_form_short_links s ON s.form_id=f.id WHERE f.tenant_id=? AND f.object_name=? ORDER BY f.created_at DESC",
        )
        .bind(tenantKey(q.tenantId), q.objectName)
        .all<PublicFormRow>();
      return c.json(
        {
          data: result.results.map((row) =>
            managedForm(row, options.publicOrigin),
          ),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: "/v1/public-forms/{id}",
      tags: ["Public forms"],
      request: {
        params: z.object({ id: z.string().uuid() }),
        query: z.object({ hard: z.string().optional() }),
      },
      responses: { 200: jsonResponse, 404: jsonResponse },
    }),
    async (c) => {
      const id = c.req.valid("param").id;
      const row = await db
        .prepare(
          "SELECT tenant_id,revoked_at,expires_at FROM public_forms WHERE id=?",
        )
        .bind(id)
        .first<{
          tenant_id: string;
          revoked_at: string | null;
          expires_at: string | null;
        }>();
      const actor = actorFromContext(c);
      if (!row) {
        if (
          actor.principal.isActive &&
          actor.globalRoles.includes("platform_admin")
        )
          return c.json({ ok: true }, 200);
        return c.json({ error: "Public form unavailable." }, 404);
      }
      await requireFormManager(db, actor, row.tenant_id);
      // Hard deletion is only for dead links: removing an active link would
      // silently drop its deduplication reservations. Revoke first.
      if (c.req.valid("query").hard === "true") {
        const dead =
          row.revoked_at !== null ||
          (row.expires_at !== null &&
            row.expires_at <= new Date().toISOString());
        if (!dead)
          throw new HTTPException(409, {
            message: "Revoca el enlace antes de eliminarlo.",
          });
        await db.batch([
          db
            .prepare("DELETE FROM public_form_submissions WHERE form_id=?")
            .bind(id),
          db.prepare("DELETE FROM public_forms WHERE id=?").bind(id),
        ]);
        return c.json({ ok: true }, 200);
      }
      await revokePublicLink(db, { type: "form", id });
      await discardPendingQuoteAuthorizations(db, id);
      return c.json({ ok: true }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/public/forms/{token}/challenge",
      security: [],
      tags: ["Public forms"],
      request: { params: z.object({ token: z.string() }) },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      return c.json(await publicFormChallenge(options, row.id), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/public/forms/{token}",
      security: [],
      tags: ["Public forms"],
      request: { params: z.object({ token: z.string() }) },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const config = captchaConfiguration(options);
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      const previewTrial = isPreviewTrial(row);
      let presentation: unknown;
      let vehicleLookupEnabled: boolean | undefined;
      if (row.kind === "quote") {
        const quote = quoteForForm(options, row);
        if (!quote)
          throw new HTTPException(503, { message: "Public form unavailable." });
        const snapshot = JSON.parse(row.snapshot);
        const capabilities = await quote.assertAvailable?.({
          db,
          tenant: row.tenant_id,
          tenantId: Number(row.tenant_id.slice("tenant:".length)),
          objectName: row.object_name,
          snapshot,
        });
        vehicleLookupEnabled = capabilities?.vehicleLookupEnabled;
        if (quote.presentation) {
          presentation = await quote.presentation({
            objectName: row.object_name,
            snapshot,
          });
        }
      }
      const agentLinks =
        row.kind === "quote" &&
        row.agent_enabled &&
        row.return_result &&
        options.publicOrigin &&
        (await canPublishAgentQuotes(
          db,
          Number(row.tenant_id.slice("tenant:".length)),
        ))
          ? quoteAgentLinks(options.publicOrigin, row.token)
          : undefined;
      if (agentLinks)
        c.header(
          "Link",
          "<" +
            agentLinks.agentUrl +
            '>; rel="describedby"; type="application/json"',
        );
      return c.json(
        {
          id: row.id,
          title: row.title,
          ...(row.description ? { description: row.description } : {}),
          kind: row.kind,
          fields: JSON.parse(row.fields),
          ...(vehicleLookupEnabled !== undefined
            ? { vehicleLookupEnabled }
            : {}),
          ...(agentLinks ? { agentEnabled: true, ...agentLinks } : {}),
          ...(previewTrial ? { previewTrial: true } : {}),
          ...(!previewTrial && (await comparisonEnabled(db, row))
            ? { mcpComparison: true }
            : {}),
          ...(row.logo_image ? { logoImage: row.logo_image } : {}),
          ...(presentation !== undefined ? { presentation } : {}),
          captchaProvider: config.provider,
          ...(config.provider === "turnstile"
            ? { siteKey: config.siteKey }
            : {}),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/public/forms/{token}/mcp-comparison",
      summary: "Share only prices from a completed quote for up to 15 minutes",
      security: [],
      tags: ["Public forms"],
      request: {
        params: z.object({ token: z.string() }),
        body: {
          required: true,
          content: {
            "application/json": {
              schema: z
                .object({
                  submissionId: z.string().uuid(),
                  consent: z.literal(true),
                })
                .strict(),
            },
          },
        },
      },
      responses: {
        200: {
          description: "Temporary code for the price comparison tool",
          content: {
            "application/json": {
              schema: z.object({
                code: z.string().regex(/^[a-f0-9]{64}$/),
                expiresAt: z.string().datetime(),
              }),
            },
          },
        },
        404: jsonResponse,
      },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      if (
        row.kind !== "quote" ||
        isPreviewTrial(row) ||
        !row.return_result ||
        !options.quote
      )
        throw new HTTPException(404, { message: "Comparison unavailable." });
      await options.quote.assertAvailable?.({
        db,
        tenant: row.tenant_id,
        tenantId: Number(row.tenant_id.slice("tenant:".length)),
        objectName: row.object_name,
        snapshot: JSON.parse(row.snapshot),
      });
      const result = await issueComparison(
        db,
        row,
        c.req.valid("json").submissionId,
      );
      if (!result)
        throw new HTTPException(404, { message: "Comparison unavailable." });
      return c.json(result, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/public/forms/{token}/cities",
      security: [],
      tags: ["Public forms"],
      request: {
        params: z.object({ token: z.string() }),
        query: z.object({ search: z.string().min(2).max(100) }),
      },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      if (row.kind !== "quote" || isPreviewTrial(row))
        throw new HTTPException(404, { message: "Public form unavailable." });
      if (!options.saviaRequest)
        throw new HTTPException(503, { message: "Public form unavailable." });
      await options.quote?.assertAvailable?.({
        db,
        tenant: row.tenant_id,
        tenantId: Number(row.tenant_id.slice("tenant:".length)),
        objectName: row.object_name,
        snapshot: JSON.parse(row.snapshot),
      });
      const search = c.req.valid("query").search.trim();
      if (search.length < 2)
        throw new HTTPException(400, { message: "Indica una ciudad válida." });
      const upstream = await options.saviaRequest.fetch(
        daneLookupRequest(search),
      );
      if (!upstream.ok)
        throw new HTTPException(503, { message: "Public form unavailable." });
      const body = (await upstream.json().catch(() => undefined)) as
        { matches?: unknown } | undefined;
      // DANE codes are public reference data: project a bounded list with
      // only code/city/department, never upstream internals.
      const matches = Array.isArray(body?.matches)
        ? body.matches
            .filter(
              (match): match is Record<string, unknown> =>
                !!match && typeof match === "object" && !Array.isArray(match),
            )
            .map((match) => ({
              code: typeof match.code === "string" ? match.code : "",
              city: typeof match.city === "string" ? match.city : "",
              department:
                typeof match.department === "string" ? match.department : "",
            }))
            .filter((match) => match.code && match.city)
            .slice(0, 20)
        : [];
      return c.json({ matches }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/public/forms/{token}/status/{submissionId}",
      security: [],
      tags: ["Public forms"],
      request: {
        params: z.object({
          token: z.string(),
          submissionId: z.string().uuid(),
        }),
      },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      const quote = quoteForForm(options, row);
      if (row.kind !== "quote" || !quote?.quoteStatus)
        throw new HTTPException(404, { message: "Public form unavailable." });
      // The submission id is an unguessable capability: unknown ids 404
      // without revealing whether the link itself exists beyond the token.
      const submission = await db
        .prepare(
          `SELECT state,response,agent_expires_at,CASE WHEN agent_payload IS NULL THEN 0 ELSE 1 END AS unclaimed
           FROM public_form_submissions WHERE form_id=? AND submission_id=?`,
        )
        .bind(row.id, c.req.valid("param").submissionId)
        .first<{
          state: string;
          response: string | null;
          agent_expires_at: string | null;
          unclaimed: number;
        }>();
      if (!submission)
        throw new HTTPException(404, { message: "Public form unavailable." });
      if (submission.unclaimed && submission.agent_expires_at)
        return c.json(
          {
            state:
              submission.agent_expires_at <= new Date().toISOString()
                ? "failed"
                : "ready",
          },
          200,
        );
      if (submission.state === "failed")
        return c.json({ state: "failed" }, 200);
      // Progress is optional after the public receipt has been committed.
      const completed =
        submission.state === "complete" && submission.response
          ? { state: "complete", receipt: JSON.parse(submission.response) }
          : undefined;
      try {
        const { items } = await quote.quoteStatus({
          db,
          tenant: row.tenant_id,
          tenantId: Number(row.tenant_id.slice("tenant:".length)),
          objectName: row.object_name,
          snapshot: JSON.parse(row.snapshot),
          submission: c.req.valid("param").submissionId,
        });
        return c.json(
          {
            items: row.return_result
              ? items
              : items.map(({ flowId, label, provider, status }) => ({
                  flowId,
                  label,
                  provider,
                  status,
                })),
            ...completed,
          },
          200,
        );
      } catch (error) {
        if (!completed) throw error;
        return c.json(completed, 200);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/public/forms/{token}/vehicle-lookup",
      security: [],
      tags: ["Public forms"],
      request: {
        params: z.object({ token: z.string() }),
        body: {
          required: true,
          content: {
            "application/json": {
              schema: z.object({ plate: z.string().min(1).max(20) }).strict(),
            },
          },
        },
      },
      responses: { 200: jsonResponse },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      if (row.kind !== "quote" || isPreviewTrial(row))
        throw new HTTPException(404, { message: "Public form unavailable." });
      if (!options.quote?.lookupVehicle)
        throw new HTTPException(503, { message: "Public form unavailable." });
      await options.quote.assertAvailable?.({
        db,
        tenant: row.tenant_id,
        tenantId: Number(row.tenant_id.slice("tenant:".length)),
        objectName: row.object_name,
        snapshot: JSON.parse(row.snapshot),
      });
      return c.json(
        await options.quote.lookupVehicle({
          db,
          tenant: row.tenant_id,
          tenantId: Number(row.tenant_id.slice("tenant:".length)),
          objectName: row.object_name,
          snapshot: JSON.parse(row.snapshot),
          plate: c.req.valid("json").plate,
        }),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/public/forms/{token}",
      security: [],
      tags: ["Public forms"],
      request: {
        params: z.object({ token: z.string() }),
        body: {
          required: true,
          content: { "application/json": { schema: submissionSchema } },
        },
      },
      responses: { 200: jsonResponse, 409: jsonResponse, 429: jsonResponse },
    }),
    async (c) => {
      const row = await activePublicForm(
        db,
        c.req.valid("param").token,
        options,
      );
      try {
        return c.json(
          await submitPublicForm(
            db,
            options,
            row,
            c.req.valid("json"),
            c.req.header("cf-connecting-ip") ?? "unknown",
          ),
          200,
        );
      } catch (error) {
        if (error instanceof PublicSubmissionDailyLimitError)
          return c.json(
            { error: { code: error.code, message: error.message } },
            429,
            { "Retry-After": error.retryAfter },
          );
        if (
          !(error instanceof PublicSubmissionReplayConflict) &&
          !(error instanceof PublicSubmissionPendingConflict)
        )
          throw error;
        return c.json(
          { error: { code: error.code, message: error.message } },
          409,
        );
      }
    },
  );
}
