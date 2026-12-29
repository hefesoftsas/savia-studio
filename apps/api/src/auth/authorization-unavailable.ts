const messages = {
  es: [
    "No pudimos iniciar sesión",
    "El servicio de acceso no está disponible temporalmente. Espera unos segundos y vuelve a intentarlo.",
    "Volver a intentar",
  ],
  en: [
    "We couldn’t start sign-in",
    "The sign-in service is temporarily unavailable. Wait a few seconds and try again.",
    "Try again",
  ],
  pt: [
    "Não foi possível iniciar a sessão",
    "O serviço de acesso está temporariamente indisponível. Aguarde alguns segundos e tente novamente.",
    "Tentar novamente",
  ],
} as const;

/** Only the initial GET can be restarted. Do not replay codes or token exchanges. */
export function authorizationUnavailable(request: Request, timing: string) {
  const headers = new Headers({
    "cache-control": "no-store",
    vary: "Accept, Accept-Language, Sec-Fetch-Dest",
    "x-content-type-options": "nosniff",
  });
  if (timing) headers.set("server-timing", timing);
  const destination = request.headers.get("sec-fetch-dest");
  const accepts = request.headers.get("accept") ?? "";
  const html = accepts.split(",").some((entry) => {
    const [type, ...params] = entry.trim().toLowerCase().split(";");
    return (
      type.trim() === "text/html" &&
      !params.some((p) => /^q=0(?:\.0*)?$/.test(p.trim()))
    );
  });
  if (!html || (destination && destination !== "document")) {
    return Response.json(
      {
        error: {
          code: "AUTHENTICATION_UNAVAILABLE",
          message: "Authentication service is unavailable",
        },
      },
      { status: 503, headers },
    );
  }

  const language = request.headers
    .get("accept-language")
    ?.trim()
    .toLowerCase()
    .split(/[-,;]/, 1)[0];
  const locale = language === "en" || language === "pt" ? language : "es";
  const [title, detail, retry] = messages[locale];
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("referrer-policy", "no-referrer");
  headers.set(
    "content-security-policy",
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
  );
  // An empty relative link reloads this same GET, including the resume query.
  // No request parameters or provider messages are inserted into the document.
  return new Response(
    `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Savia</title>
<style>
body{margin:0;display:grid;place-items:center;min-height:100dvh;background:#f5f8f7;color:#15302e;font:1rem/1.55 system-ui,sans-serif}
main{width:min(25rem,calc(100% - 3rem));padding-block:2rem}
strong{color:#08665b}h1{font-size:1.6rem;line-height:1.2;margin:.75rem 0}p{margin:.75rem 0 1.5rem}
a{display:inline-block;background:#08665b;color:white;text-decoration:none;font-weight:600;padding:.7rem 1.25rem;border-radius:.5rem}
a:focus-visible{outline:3px solid currentColor;outline-offset:-5px}
</style></head>
<body><main><strong>Savia</strong><h1>${title}</h1><p>${detail}</p><a href="">${retry}</a></main></body></html>`,
    { status: 503, headers },
  );
}
