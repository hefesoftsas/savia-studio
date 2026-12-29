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
    const title =
      sanitizeAssistantCopy(form.title, 120) || "Formulario publicado";
    tools.push({
      id,
      name: toolName(quote ? "open_quote_form" : "open_public_form", id),
      description:
        (quote
          ? "Abre la cotización de seguro"
          : "Abre el formulario publicado") +
        " «" +
        title +
        "». Comparte el enlace para que la persona complete el formulario en privado. No pidas respuestas ni datos personales en el chat.",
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
          "Compara las primas de «" +
          title +
          "». Pide el código temporal que la persona puede generar al completar la cotización. Úsalo solo con su autorización expresa. No solicites datos personales ni del vehículo.",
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
                "Código temporal del comprobante de cotización para comparar precios.",
            },
            consent: {
              type: "boolean",
              enum: [true],
              description:
                "La persona autorizó compartir estos precios con el asistente.",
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
        "Compara las primas verificadas de un informe publicado en Savia. Usa únicamente un enlace vigente que la persona haya autorizado compartir. No solicites datos personales.",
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
              "Enlace completo del informe compartido por su titular.",
          },
          consent: {
            type: "boolean",
            enum: [true],
            description:
              "La persona autorizó compartir este informe con el asistente.",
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
