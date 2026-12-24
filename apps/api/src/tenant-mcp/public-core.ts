import { dialectFor } from "@savia/db/dialect";
import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import { comparisonOperation, readComparison } from "./quote-comparison";
import { quoteAgentLinks, quoteHandoffUrl } from "../public-forms/agent-links";
import { activePublicForm } from "../public-forms/service";
import { publicLinkUrl } from "../public-links/lifecycle";
import { readPublicQuoteReport } from "../public-quotes/service";
import type { PublicTool } from "./public";
import { toolName } from "./tool-name";

/**
 * Only the administrator's selected form can be returned. Do not expose the
 * directory of links, bypass the form's CAPTCHA, or collect answers in chat.
 */
export async function publicCoreTools(
  db: D1Database,
  tenant: string,
  origin: string,
) {
  const tenantId = Number(tenant.slice("tenant:".length));
  if (
    !Number.isSafeInteger(tenantId) ||
    tenantId <= 0 ||
    tenant !== "tenant:" + tenantId
  )
    return [];
  const now = new Date().toISOString();
  const [forms, report] = await Promise.all([
    db
      .prepare(
        // Trial links are available only through their own consent-scoped
        // assistant endpoint. Never advertise them as tenant tools.
        `SELECT id,title,kind,return_result FROM public_forms
         WHERE tenant_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)
           AND (kind <> 'quote' OR ${dialectFor(db).jsonType("snapshot", "$.previewTrial")} IS NULL)
         ORDER BY id`,
      )
      .bind(tenant, now)
      .all<{
        id: string;
        title: string;
        kind: string;
        return_result: number;
      }>(),
    db
      .prepare(
        "SELECT 1 FROM public_quote_links WHERE tenant_id=? AND revoked_at IS NULL AND expires_at>? LIMIT 1",
      )
      .bind(tenantId, now)
      .first(),
  ]);
  const tools: PublicTool[] = [];
  for (const form of forms.results) {
    const id = "public:form:" + form.id + ":read";
    const quote = form.kind === "quote";
    const title = sanitizeAssistantCopy(form.title, 120) || "Published form";
    tools.push({
      id,
      name: toolName(quote ? "open_quote_form" : "open_public_form", id),
      description:
        (quote ? "Start a quote" : "Open the published form") +
        " — " +
        title +
        ". Send this link to the visitor to complete privately. Do not collect answers in chat.",
      group: "Published forms",
      public: true,
      write: false,
      method: "POST",
      path: "",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        const row = await db
          .prepare(
            "SELECT token FROM public_forms WHERE tenant_id=? AND id=? AND kind=? AND revoked_at IS NULL",
          )
          .bind(tenant, form.id, form.kind)
          .first<{ token: string }>();
        if (!row) throw new Error("Unavailable form");
        const active = await activePublicForm(db, row.token);
        if (active.tenant_id !== tenant || active.id !== form.id)
          throw new Error("Unavailable form");
        return {
          title: sanitizeAssistantCopy(active.title, 80) || "Savia",
          kind: active.kind,
          expiresAt: active.expires_at,
          url: publicLinkUrl(origin, "/public/forms/" + row.token),
          ...(quote && active.agent_enabled && active.return_result
            ? {
                handoffUrl: quoteHandoffUrl(origin, row.token),
                ...quoteAgentLinks(origin, row.token),
              }
            : {}),
          nextStep:
            "Open the form and complete verification there. No submission has been made.",
        };
      },
    });
    if (quote && form.return_result) {
      const compare = comparisonOperation(form.id);
      tools.push({
        id: compare,
        name: toolName("compare_quote_prices", compare),
        description:
          "Compare premiums returned by " +
          title +
          ". Ask the visitor to generate a temporary comparison code on their completed quote. Use only a code they explicitly choose to share. Never collect application details.",
        group: "Published quotes",
        public: true,
        write: false,
        method: "POST",
        path: "",
        inputSchema: {
          type: "object",
          required: ["code", "consent"],
          additionalProperties: false,
          properties: {
            code: {
              type: "string",
              pattern: "^[a-f0-9]{64}$",
              description:
                "Short-lived price comparison code from the quote receipt.",
            },
            consent: {
              type: "boolean",
              enum: [true],
              description:
                "The user agreed to share prices with this assistant.",
            },
          },
        },
        execute: ({ code, consent }) =>
          readComparison(db, tenant, form.id, code, consent),
      });
    }
  }
  if (report || forms.results.some((form) => form.kind === "quote")) {
    const id = "public:quotes:compare-shared-report:read";
    tools.push({
      id,
      name: toolName("compare_published_quotes", id),
      description:
        "Compare verified premiums in a published report supplied by the user. Only use an active Savia share URL they explicitly agree to share. Never request personal information.",
      group: "Published quotes",
      public: true,
      write: false,
      method: "POST",
      path: "",
      inputSchema: {
        type: "object",
        required: ["reportUrl", "consent"],
        properties: {
          reportUrl: {
            type: "string",
            maxLength: 2048,
            description:
              "The complete public report link supplied by its owner.",
          },
          consent: {
            type: "boolean",
            enum: [true],
            description:
              "The user explicitly agreed to share this report with the client.",
          },
        },
        additionalProperties: false,
      },
      execute: async ({ reportUrl, consent }) => {
        const prefix = publicLinkUrl(origin, "/public/quotes/");
        if (
          consent !== true ||
          typeof reportUrl !== "string" ||
          !reportUrl.startsWith(prefix)
        )
          throw new Error("Unavailable report");
        // The service accepts only exact, unexpired bearer tokens. No HTTP
        // fetch, redirect, global token lookup or report enumeration.
        const result = await readPublicQuoteReport(
          db,
          reportUrl.slice(prefix.length),
          new Date().toISOString(),
          tenantId,
        );
        if (!result) throw new Error("Unavailable report");
        const prices = result.report.proposals
          .flatMap((offer) =>
            offer.state === "priced" && offer.premium !== undefined
              ? [
                  {
                    provider: offer.provider,
                    product: offer.product,
                    premium: offer.premium,
                    currency: offer.currency,
                  },
                ]
              : [],
          )
          .sort((left, right) => left.premium - right.premium);
        return {
          source: "published_report",
          createdAt: result.report.createdAt,
          expiresAt: result.expiresAt,
          prices,
          excludedWithoutVerifiedPrice:
            result.report.proposals.length - prices.length,
          comparison:
            "Ordered by premium only. Check coverage and exclusions in the report before choosing.",
        };
      },
    });
  }
  return tools;
}
