import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { html } from "hono/html";
import { publicLinkUrl } from "../public-links/lifecycle";
import { quoterCatalogPath, quoterDirectoryPath } from "./agent-links";
import { activeAgentForm } from "./agent-quotes";
import { quoteSummary } from "./quote-agent-mcp";
import type { PublicFormOptions } from "./service";

const query = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  lang: z.enum(["es", "en", "pt"]).default("es"),
});
const pageSize = 8;
type Search = z.infer<typeof query>;

function address(origin: string, path: string, { page, q, lang }: Search) {
  const url = new URL(publicLinkUrl(origin, path));
  if (q) url.searchParams.set("q", q);
  if (page > 1) url.searchParams.set("page", String(page));
  if (lang !== "es") url.searchParams.set("lang", lang);
  return url.href;
}

/** Only fetch the page of explicitly advertised, currently usable forms.
 * Revalidate the frozen adapter as well as the link's expiry before inclusion. */
async function directory(
  db: D1Database,
  options: PublicFormOptions,
  origin: string,
  search: Search,
) {
  const pattern = "%" + (search.q ?? "").replace(/[!%_]/g, "!$&") + "%";
  const { results } = await db
    .prepare(
      `SELECT f.token FROM public_forms f
      WHERE f.kind='quote' AND f.discoverable=1 AND f.agent_enabled=1 AND f.return_result=1
        AND f.revoked_at IS NULL AND (f.expires_at IS NULL OR f.expires_at>?)
        AND lower(f.title) LIKE lower(?) ESCAPE '!'
      ORDER BY f.title, f.id LIMIT ? OFFSET ?`,
    )
    .bind(
      new Date().toISOString(),
      pattern,
      pageSize + 1,
      (search.page - 1) * pageSize,
    )
    .all<{ token: string }>();
  const visible = await Promise.all(
    results.slice(0, pageSize).map(async ({ token }) => {
      try {
        const form = await activeAgentForm(db, options, token);
        return form.discoverable ? [quoteSummary(form, origin)] : [];
      } catch {
        return [];
      }
    }),
  );
  const url = (path: string, offset: number) =>
    address(origin, path, { ...search, page: search.page + offset });
  return {
    items: visible.flat(),
    directory: url(quoterDirectoryPath, 0),
    catalog: url(quoterCatalogPath, 0),
    previous: search.page > 1 ? url(quoterCatalogPath, -1) : null,
    next: results.length > pageSize ? url(quoterCatalogPath, 1) : null,
  };
}

const messages = {
  es: {
    title: "Cotizadores públicos",
    lead: "Elige el cotizador de tu agencia. Puedes cotizar por tu cuenta o autorizar a un asistente de IA para que consulte precios.",
    find: "Nombre del cotizador",
    search: "Buscar",
    reset: "Ver todos",
    start: "Cotizar",
    assist: "Cotizar con IA",
    agent: "Instrucciones para agentes",
    empty: "No hay cotizadores disponibles en esta página.",
    previous: "Anterior",
    next: "Siguiente",
    private:
      "Completa tus datos en el formulario de Savia. Comparte con tu asistente únicamente el código temporal si quieres que solicite la cotización.",
    catalog: "Catálogo para agentes",
  },
  en: {
    title: "Public quote forms",
    lead: "Choose your agency’s form. Request a quote yourself or authorize an AI assistant to check prices.",
    find: "Quote form name",
    search: "Search",
    reset: "Show all",
    start: "Get a quote",
    assist: "Quote with AI",
    agent: "Agent instructions",
    empty: "There are no available quote forms on this page.",
    previous: "Previous",
    next: "Next",
    private:
      "Enter your details on Savia. Share only the temporary code with your assistant if you want it to request the quote.",
    catalog: "Agent catalog",
  },
  pt: {
    title: "Cotadores públicos",
    lead: "Escolha o cotador da sua agência. Faça uma cotação por conta própria ou autorize um assistente de IA a consultar preços.",
    find: "Nome do cotador",
    search: "Buscar",
    reset: "Ver todos",
    start: "Cotar",
    assist: "Cotar com IA",
    agent: "Instruções para agentes",
    empty: "Não há cotadores disponíveis nesta página.",
    previous: "Anterior",
    next: "Próxima",
    private:
      "Preencha seus dados no formulário da Savia. Compartilhe apenas o código temporário com seu assistente se quiser que ele solicite a cotação.",
    catalog: "Catálogo para agentes",
  },
};

function renderDirectory(
  data: Awaited<ReturnType<typeof directory>>,
  search: Search,
  origin: string,
) {
  const t = messages[search.lang];
  const location = (page: number) =>
    address(origin, quoterDirectoryPath, { ...search, page });
  return html`<!doctype html>
    <html lang="${search.lang}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>${t.title} · Savia</title>
        <meta name="description" content="${t.lead}" />
        <link rel="canonical" href="${data.directory}" />
        <link
          rel="alternate"
          type="application/json"
          title="${t.catalog}"
          href="${data.catalog}"
        />
        <style>
          * {
            box-sizing: border-box;
          }
          body {
            margin: 0;
            background: #f6f9f8;
            color: #14332f;
            font:
              1rem/1.5 system-ui,
              sans-serif;
          }
          main {
            max-width: 64rem;
            margin: auto;
            padding: clamp(1rem, 4vw, 3rem);
          }
          header,
          nav,
          .actions,
          form {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 0.6rem 1rem;
          }
          header {
            justify-content: space-between;
            border-bottom: 1px solid #d4e2df;
            padding-bottom: 0.6rem;
          }
          strong {
            font-size: 1.45rem;
            letter-spacing: -0.04em;
          }
          h1 {
            font-size: clamp(1.85rem, 5vw, 2.65rem);
            line-height: 1.12;
            letter-spacing: -0.035em;
            margin: 2rem 0 0.75rem;
          }
          h2 {
            font-size: 1.24rem;
            line-height: 1.3;
            overflow-wrap: anywhere;
            margin: 0 auto 0 0;
            flex: 1 1 15rem;
          }
          p {
            max-width: 66ch;
            color: #435d58;
            margin: 0.65rem 0 1.25rem;
          }
          a,
          button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-height: 44px;
            color: #07665e;
            text-underline-offset: 4px;
            font-weight: 600;
          }
          input,
          button,
          .button {
            font: inherit;
            min-height: 46px;
            border: 1px solid #93ada7;
            border-radius: 0.65rem;
            padding: 0.6rem 1rem;
            background: white;
            color: inherit;
          }
          input {
            flex: 1 1 14rem;
            width: 100%;
            min-width: 0;
          }
          label {
            width: 100%;
            font-size: 0.9rem;
            font-weight: 600;
          }
          button,
          .button {
            cursor: pointer;
            text-decoration: none;
            font-weight: 600;
            border-color: #096b60;
            color: #065f56;
          }
          button,
          .primary {
            background: #086a60;
            color: white;
          }
          a:hover,
          button:hover {
            filter: brightness(0.85);
            text-decoration: underline;
          }
          :focus-visible {
            outline: 3px solid #317bce;
            outline-offset: 3px;
          }
          ul {
            padding: 0;
            list-style: none;
            margin: 1.5rem 0;
          }
          li {
            background: white;
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 1rem;
            border: 1px solid #d1dfdb;
            border-radius: 0.9rem;
            padding: 1.25rem;
            margin-bottom: 0.85rem;
          }
          details {
            width: 100%;
            font-size: 0.9rem;
          }
          summary {
            cursor: pointer;
            color: #106257;
            padding: 0.65rem 0;
          }
          details nav {
            gap: 1rem;
          }
          code {
            overflow-wrap: anywhere;
            min-width: 0;
            user-select: all;
          }
          footer {
            border-top: 1px solid #d4e2df;
            padding-top: 0.65rem;
            margin-top: 1rem;
            font-size: 0.94rem;
          }
          @media (max-width: 36rem) {
            .actions {
              flex: 1 1 100%;
            }
            .actions a {
              flex: auto;
            }
            li {
              padding: 1rem;
            }
            form button {
              flex: auto;
            }
            form input {
              flex-basis: 100%;
            }
          }
        </style>
      </head>
      <body>
        <main>
          <header>
            <strong>Savia</strong>
            <nav>
              ${(["es", "en", "pt"] as const).map(
                (lang) =>
                  html`<a
                    lang="${lang}"
                    href="${address(origin, quoterDirectoryPath, { ...search, lang })}"
                    aria-current="${search.lang === lang ? "page" : "false"}"
                    >${lang.toUpperCase()}</a
                  >`,
              )}
            </nav>
          </header>
          <h1>${t.title}</h1>
          <p>${t.lead}</p>
          <form role="search" action="${quoterDirectoryPath}" method="get">
            <label for="query">${t.find}</label
            ><input
              id="query"
              name="q"
              type="search"
              maxlength="80"
              value="${search.q ?? ""}"
            />
            <input type="hidden" name="lang" value="${search.lang}" /><button
              type="submit"
            >
              ${t.search}
            </button>
            ${search.q ? html`<a href="${address(origin, quoterDirectoryPath, { page: 1, lang: search.lang })}">${t.reset}</a>` : ""}
          </form>
          ${
            data.items.length
              ? html`<ul itemscope itemtype="https://schema.org/ItemList">
                  ${data.items.map(
                    (item) =>
                      html`<li
                        itemprop="itemListElement"
                        itemscope
                        itemtype="https://schema.org/Service"
                      >
                        <h2 itemprop="name">${item.title}</h2>
                        <div class="actions">
                          <a
                            class="button primary"
                            itemprop="url"
                            href="${item.url}"
                            >${t.start}</a
                          >
                          <a class="button" href="${item.handoffUrl}"
                            >${t.assist}</a
                          >
                        </div>
                        <details>
                          <summary>${t.agent}</summary>
                          <nav>
                            <a type="application/json" href="${item.agentUrl}"
                              >JSON</a
                            >
                            <code dir="ltr">MCP · ${item.agentMcpUrl}</code>
                          </nav>
                        </details>
                      </li>`,
                  )}
                </ul>`
              : html`<p>${t.empty}</p>`
          }
          <nav>
            ${data.previous ? html`<a rel="prev" href="${location(search.page - 1)}">${t.previous}</a>` : ""}
            ${data.next ? html`<a rel="next" href="${location(search.page + 1)}">${t.next}</a>` : ""}
          </nav>
          <footer>
            <p>${t.private}</p>
            <a type="application/json" href="${data.catalog}"
              >${t.catalog} (JSON)</a
            >
          </footer>
        </main>
      </body>
    </html>`;
}

export function registerQuoterDirectory(
  app: OpenAPIHono,
  db: D1Database,
  options: PublicFormOptions,
) {
  const origin = options.publicOrigin;
  app.get("/llms.txt", (c) => {
    if (!origin) throw new HTTPException(404);
    c.header("Cache-Control", "no-store");
    return c.text(
      [
        "# Savia",
        "",
        "## Public quote forms",
        "- [Directory](" + publicLinkUrl(origin, quoterDirectoryPath) + ")",
        "- [Machine-readable quote catalog](" +
          publicLinkUrl(origin, quoterCatalogPath) +
          ")",
        "Search by public title with ?q= and follow next for more results. A shared form URL has a JSON definition at /api/public/forms/{token}. Use only agentUrl values explicitly returned by Savia.",
        "Follow each agentUrl for its JSON instructions and agentMcpUrl for its MCP endpoint. Provide the handoffUrl to the customer. Only use the temporary authorization code with explicit consent. Never collect customer details in chat.",
      ].join("\n"),
    );
  });
  app.openapi(
    createRoute({
      method: "get",
      path: quoterCatalogPath,
      security: [],
      tags: ["Public forms"],
      summary: "Discover active public quote forms and their agent endpoints",
      request: { query },
      responses: {
        200: {
          description: "Opt-in catalog",
          content: {
            "application/json": {
              schema: z.object({
                items: z.array(
                  z.object({
                    title: z.string(),
                    url: z.string().url(),
                    handoffUrl: z.string().url(),
                    agentUrl: z.string().url(),
                    agentMcpUrl: z.string().url(),
                    expiresAt: z.string().nullable(),
                  }),
                ),
                directory: z.string(),
                catalog: z.string(),
                previous: z.string().nullable(),
                next: z.string().nullable(),
              }),
            },
          },
        },
      },
    }),
    async (c) => {
      if (!origin) throw new HTTPException(404);
      const data = await directory(db, options, origin, c.req.valid("query"));
      c.header(
        "Link",
        "<" + data.directory + '>; rel="alternate"; type="text/html"',
      );
      return c.json(data, 200);
    },
  );
  app.get(quoterDirectoryPath, async (c) => {
    if (!origin) throw new HTTPException(404);
    const search = query.safeParse(c.req.query());
    if (!search.success) return c.text("Invalid search.", 400);
    const data = await directory(db, options, origin, search.data);
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    c.header(
      "Link",
      "<" + data.catalog + '>; rel="alternate"; type="application/json"',
    );
    return c.html(renderDirectory(data, search.data, origin));
  });
}
