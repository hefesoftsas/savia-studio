import {
  importCurl,
  importPostman,
  documentedOperations,
  safeUrl,
} from "./request-transfer-core";
import type { RequestStep } from "./types";

export type SourceFormat = "OpenAPI" | "cURL" | "Postman" | "Documentación";
const method = /^(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)$/;
const field = (key: string) =>
  /^[a-zA-Z][a-zA-Z0-9_]{0,55}$/.test(key) &&
  !/(password|passwd|cookie|token|auth|secret|api_?key|credential|signature|prototype|constructor)/i.test(
    key,
  );
type Template = {
  method: string;
  query: string[];
  body: string[];
  status: string;
};
export function describeStep(step: RequestStep): Template {
  let body: string[] = [];
  try {
    const value = JSON.parse(step.body);
    if (value && typeof value === "object" && !Array.isArray(value))
      body = Object.keys(value).filter(field);
  } catch {
    /* Only flat JSON field names are portable. */
  }
  const query = [
    ...new Set(
      new URLSearchParams(step.url.split("?")[1]?.split("#")[0] ?? "").keys(),
    ),
  ].filter(field);
  const status =
    step.checks?.find((c) => c.kind === "status" && /^2\d\d$/.test(c.expected))
      ?.expected ?? "200";
  return { method: step.method, query, body, status };
}
export function portableTemplate(steps: RequestStep[]) {
  if (!steps.length || steps.length > 30)
    throw Error("Una plantilla debe incluir de 1 a 30 pasos.");
  const source = JSON.stringify(
    { format: "savia-request/1", steps: steps.map(describeStep) },
    null,
    2,
  );
  readTemplate(source);
  return source;
}
export function readTemplate(source: string): Template[] {
  if (source.length > 100000)
    throw Error("La plantilla supera el tamaño permitido.");
  const data = JSON.parse(source);
  const fields = (value: unknown) =>
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every((k) => typeof k === "string" && field(k));
  if (
    data?.format !== "savia-request/1" ||
    !Array.isArray(data.steps) ||
    !data.steps.length ||
    data.steps.length > 30
  )
    throw Error("Elige una plantilla Savia de 1 a 30 pasos.");
  return data.steps.map((t: Template) => {
    if (
      typeof t?.method !== "string" ||
      !method.test(t.method) ||
      !fields(t.query) ||
      !fields(t.body) ||
      typeof t.status !== "string" ||
      !/^2\d\d$/.test(t.status)
    )
      throw Error("Revisa los métodos, campos y códigos HTTP de la plantilla.");
    if (
      new Set(t.query).size !== t.query.length ||
      new Set(t.body).size !== t.body.length
    )
      throw Error("La plantilla contiene campos repetidos.");
    return { method: t.method, query: t.query, body: t.body, status: t.status };
  });
}
export function configureStep(t: Template, destination: string, index: number) {
  const parsed = new URL(destination);
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    /[{}]/.test(parsed.host) ||
    /%7[bd]/i.test(parsed.pathname)
  )
    throw Error(
      "Indica una URL HTTPS fija sin credenciales, parámetros ni fragmentos.",
    );
  const inputs = new Set<string>();
  const slot = (k: string) => {
    const name = "step" + (index + 1) + "_" + k;
    inputs.add(name);
    return "{{" + name + "}}";
  };
  const query = t.query.map((k) => k + "=" + slot(k)).join("&");
  const body = t.body.length
    ? JSON.stringify(Object.fromEntries(t.body.map((k) => [k, slot(k)])))
    : "";
  const step: RequestStep = {
    id: crypto.randomUUID(),
    name: t.method + " · Paso " + (index + 1),
    method: t.method,
    url: parsed.href + (query ? "?" + query : ""),
    headers: body ? { "content-type": "application/json" } : {},
    body,
    bodyType: body ? "json" : "none",
    pre: "",
    post: "",
    checks: [{ kind: "status", path: "$status", expected: t.status }],
  };
  return { step, inputs: [...inputs] };
}
export function sourceOperations(
  format: SourceFormat,
  source: string,
): ReturnType<typeof documentedOperations> {
  if (source.length > 500000)
    throw Error("El documento supera el tamaño permitido.");
  if (format === "OpenAPI") return documentedOperations(source);
  const steps =
    format === "Postman"
      ? importPostman(source).steps
      : format === "cURL"
        ? importCurl(source).steps
        : Array.from(
            source.matchAll(
              /\b(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+(https:\/\/[^\s`<>"']+)/gi,
            ),
            (m) =>
              ({
                method: m[1].toUpperCase(),
                url: safeUrl(m[2]).url,
                body: "",
              }) as RequestStep,
          );
  if (!steps.length || steps.length > 100)
    throw Error("Incluye de 1 a 100 operaciones con método y URL HTTPS.");
  return steps.map((original, index) => {
    const url = new URL(original.url);
    url.search = "";
    url.hash = "";
    const options = describeStep(original);
    const { step, inputs } = configureStep(options, url.href, index);
    return { step, inputs, auth: [], statuses: [] };
  });
}
