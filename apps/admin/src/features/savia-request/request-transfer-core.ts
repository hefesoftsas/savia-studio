import type { RequestStep } from "./types";
import { parse as parseYaml } from "yaml";

export type TransferResult = { steps: RequestStep[]; skipped: string[] };

const sensitiveName =
  /(?:authorization|cookie|password|passwd|secret|token|api[-_]?key|access[-_]?key|client[-_]?secret|credential)/i;
const methods = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);
const httpMethods = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
]);

function freshStep(
  name: string,
  url: string,
  method: string,
  headers: Record<string, string> = {},
  body = "",
): RequestStep {
  return {
    id: crypto.randomUUID(),
    name,
    url,
    method: method.toUpperCase(),
    headers,
    body,
    bodyType: !body
      ? "none"
      : headers["content-type"]?.includes("json") || /^[{[]/.test(body.trim())
        ? "json"
        : "text",
    pre: "",
    post: "",
  };
}

export function safeUrl(input: string): { url: string; removed: number } {
  try {
    const absolute = /^[a-z][a-z\d+.-]*:\/\//i.test(input);
    const parsed = new URL(input, "https://transfer.invalid");
    let removed = 0;
    for (const key of [...parsed.searchParams.keys()]) {
      if (sensitiveName.test(key)) {
        parsed.searchParams.delete(key);
        removed += 1;
      }
    }
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      removed += 1;
    }
    const value = absolute
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return {
      url: value.replaceAll("%7B", "{").replaceAll("%7D", "}"),
      removed,
    };
  } catch {
    return { url: "", removed: 1 };
  }
}

function safeHeaders(input: Record<string, string>): {
  headers: Record<string, string>;
  removed: number;
} {
  const headers: Record<string, string> = {};
  let removed = 0;
  for (const [key, value] of Object.entries(input)) {
    if (
      sensitiveName.test(key) ||
      /^(?:set-cookie|proxy-authorization)$/i.test(key)
    )
      removed++;
    else headers[key.toLowerCase()] = value;
  }
  return { headers, removed };
}

function makeSafeStep(
  name: string,
  url: string,
  method: string,
  headers: Record<string, string> = {},
  body = "",
): { step: RequestStep; removed: number } {
  const safe = safeUrl(url);
  const filtered = safeHeaders(headers);
  const safeBody = safeBodyContent(body);
  return {
    step: freshStep(name, safe.url, method, filtered.headers, safeBody.body),
    removed: safe.removed + filtered.removed + safeBody.removed,
  };
}

function safeBodyContent(body: string): { body: string; removed: number } {
  if (!body) return { body, removed: 0 };
  try {
    const parsed = JSON.parse(body);
    let removed = 0;
    const scrub = (value: any): any => {
      if (Array.isArray(value)) return value.map(scrub);
      if (!value || typeof value !== "object") return value;
      const result: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
      >;
      for (const [key, item] of Object.entries(value)) {
        if (sensitiveName.test(key)) {
          removed++;
          continue;
        }
        result[key] = scrub(item);
      }
      return result;
    };
    return { body: JSON.stringify(scrub(parsed), null, 2), removed };
  } catch {
    /* non-JSON payloads are handled below */
  }
  if (body.includes("=") && !/[\r\n]/.test(body)) {
    const params = new URLSearchParams(body);
    let removed = 0;
    for (const key of [...params.keys()])
      if (sensitiveName.test(key)) {
        params.delete(key);
        removed++;
      }
    return { body: params.toString(), removed };
  }
  return { body: "", removed: 1 };
}

function shellTokens(source: string): string[] {
  const tokens: string[] = [];
  let token = "",
    quote = "",
    escaped = false,
    started = false;
  for (const char of source) {
    if (escaped) {
      token += char;
      escaped = false;
      started = true;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      started = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      else token += char;
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        tokens.push(token);
        token = "";
        started = false;
      }
      continue;
    }
    if (["|", ";", "&", "<", ">", "`", "$"].includes(char))
      throw new Error("El comando contiene sintaxis de shell no admitida.");
    token += char;
    started = true;
  }
  if (escaped || quote)
    throw new Error("El comando tiene comillas incompletas.");
  if (started) tokens.push(token);
  return tokens;
}

export function importCurl(source: string): TransferResult {
  const tokens = shellTokens(source.trim().replace(/\\\r?\n/g, " "));
  if (tokens.shift()?.toLowerCase() !== "curl")
    throw new Error("Pega un comando cURL que comience con curl.");
  let method = "GET",
    url = "",
    body = "",
    explicitMethod = false,
    getData = false;
  const data: string[] = [];
  const headers: Record<string, string> = {};
  const skipped: string[] = [];
  const take = (index: number, option: string) => {
    const value = tokens[index + 1];
    if (!value) throw new Error(`Falta el valor de ${option}.`);
    return value;
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "-X" || token === "--request") {
      method = take(i++, token);
      explicitMethod = true;
    } else if (token === "-H" || token === "--header") {
      const header = take(i++, token),
        colon = header.indexOf(":");
      if (colon > 0)
        headers[header.slice(0, colon).trim()] = header.slice(colon + 1).trim();
      else skipped.push("Una cabecera sin formato válido");
    } else if (
      [
        "-d",
        "--data",
        "--data-raw",
        "--data-binary",
        "--data-urlencode",
      ].includes(token)
    ) {
      const value = take(i++, token);
      data.push(token === "--data-urlencode" ? encodeCurlData(value) : value);
    } else if (
      [
        "-u",
        "--user",
        "--proxy-user",
        "-b",
        "--cookie",
        "--oauth2-bearer",
        "--cert",
        "--key",
      ].includes(token)
    ) {
      take(i++, token);
      skipped.push("Credencial cURL omitida");
    } else if (token === "--url") url = take(i++, token);
    else if (["-I", "--head"].includes(token)) {
      if (!explicitMethod) method = "HEAD";
    } else if (token === "-G" || token === "--get") getData = true;
    else if (
      token === "-k" ||
      token === "--insecure" ||
      token === "-L" ||
      token === "--location" ||
      token === "-s" ||
      token === "--silent" ||
      token === "-S" ||
      token === "--show-error" ||
      token === "-i" ||
      token === "--include" ||
      token === "--compressed"
    ) {
      /* transport-only option */
    } else if (token.startsWith("-"))
      throw new Error(
        "Hay una opción cURL no compatible. Retírala antes de importar.",
      );
    else if (!url) url = token;
    else throw new Error("Importa un solo request por comando cURL.");
  }
  if (!url) throw new Error("No se encontró una URL en el comando.");
  if (getData) {
    if (data.length) {
      const parsedUrl = new URL(url, "https://transfer.invalid");
      for (const part of data)
        for (const [key, value] of new URLSearchParams(part))
          parsedUrl.searchParams.append(key, value);
      url = /^[a-z][a-z\d+.-]*:\/\//i.test(url)
        ? parsedUrl.toString()
        : `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`;
    }
  } else if (data.length) {
    body = data.join("&");
    if (!explicitMethod) method = "POST";
  }
  if (!methods.has(method.toUpperCase())) {
    throw new Error("Método HTTP no compatible.");
  }
  const result = makeSafeStep("Request importado", url, method, headers, body);
  if (!/^https?:\/\//i.test(result.step.url))
    throw new Error("Usa una URL HTTP o HTTPS válida.");
  if (result.removed)
    skipped.push(`${result.removed} credencial(es) omitida(s)`);
  return { steps: [result.step], skipped };
}

function encodeCurlData(value: string): string {
  const equals = value.indexOf("=");
  if (equals < 0) return encodeURIComponent(value);
  return `${value.slice(0, equals)}=${encodeURIComponent(value.slice(equals + 1))}`;
}

const obj = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

export function importPostman(source: string): TransferResult {
  let root: Record<string, any>;
  try {
    root = obj(JSON.parse(source));
  } catch {
    throw new Error("El JSON de Postman no es válido.");
  }
  if (!String(root.info?.schema ?? "").includes("collection/v2"))
    throw new Error("El archivo no parece una colección Postman v2.");
  const steps: RequestStep[] = [],
    skipped: string[] = [];
  const visit = (items: any[]) =>
    items.forEach((item) => {
      const request = obj(item?.request);
      if (Array.isArray(item?.item)) {
        visit(item.item);
        return;
      }
      if (!Object.keys(request).length) {
        skipped.push(`Elemento ${String(item?.name ?? "sin nombre")}`);
        return;
      }
      let url =
        typeof request.url === "string"
          ? request.url
          : String(request.url?.raw ?? "");
      if (typeof request.url === "object" && request.url?.query) {
        try {
          const parsed = new URL(url);
          for (const q of request.url.query)
            if (q?.key && !q.disabled && !sensitiveName.test(q.key))
              parsed.searchParams.set(q.key, q.value ?? "");
          url = parsed.toString();
        } catch {
          /* raw URL remains */
        }
      }
      const headers: Record<string, string> = {};
      for (const h of list(request.header))
        if (h?.key && !h.disabled) headers[h.key] = String(h.value ?? "");
      const rawBody =
        request.body?.mode === "raw" ? String(request.body.raw ?? "") : "";
      if (request.body && request.body.mode !== "raw")
        skipped.push(
          `${item?.name ?? "Request"}: cuerpo ${request.body.mode} omitido`,
        );
      if (!url || !methods.has(String(request.method ?? "GET").toUpperCase())) {
        skipped.push("Request sin URL o método compatible");
        return;
      }
      const safe = makeSafeStep(
        String(item?.name ?? "Request"),
        url,
        String(request.method ?? "GET"),
        headers,
        rawBody,
      );
      if (safe.removed)
        skipped.push(
          `${item?.name ?? "Request"}: ${safe.removed} credencial(es) omitida(s)`,
        );
      if (request.auth || request.auth === null)
        skipped.push(
          `${item?.name ?? "Request"}: configuración de autenticación omitida`,
        );
      steps.push(safe.step);
    });
  visit(list(root.item));
  if (!steps.length)
    throw new Error("La colección no contiene requests compatibles.");
  return { steps, skipped };
}

function parseOpenApi(source: string): Record<string, any> {
  try {
    const document = parseYaml(source, { uniqueKeys: true });
    if (!document || typeof document !== "object" || Array.isArray(document))
      throw new Error("El documento debe ser un objeto OpenAPI.");
    return document as Record<string, any>;
  } catch (yamlError) {
    throw new Error(
      yamlError instanceof Error
        ? `No se pudo leer OpenAPI YAML/JSON: ${yamlError.message}`
        : "No se pudo leer la especificación OpenAPI YAML/JSON.",
    );
  }
}

function resolveLocalRef(
  input: unknown,
  document: Record<string, any>,
  refs: string[] = [],
): any {
  const value = obj(input);
  if (typeof value.$ref !== "string") return input;
  const ref = value.$ref as string;
  if (!ref.startsWith("#/")) throw new Error("referencia remota no admitida");
  if (refs.includes(ref)) throw new Error("referencia local circular");
  let pointer: string[];
  try {
    pointer = decodeURIComponent(ref.slice(2))
      .split("/")
      .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
  } catch {
    throw new Error(`referencia local mal formada: ${ref}`);
  }
  let target: any = document;
  for (const segment of pointer) {
    if (
      !target ||
      typeof target !== "object" ||
      !Object.hasOwn(target, segment)
    )
      throw new Error(`referencia local inexistente: ${ref}`);
    target = target[segment];
  }
  const resolved = resolveLocalRef(target, document, [...refs, ref]);
  if (value && Object.keys(value).some((key) => key !== "$ref")) {
    if (!resolved || typeof resolved !== "object" || Array.isArray(resolved))
      throw new Error(`referencia local no es un objeto: ${ref}`);
    return {
      ...resolved,
      ...Object.fromEntries(
        Object.entries(value).filter(([key]) => key !== "$ref"),
      ),
    };
  }
  return resolved;
}

function schemaExample(
  schemaValue: unknown,
  document: Record<string, any>,
): unknown {
  const schema = resolveLocalRef(schemaValue, document);
  return schema?.example ?? schema?.default;
}

export function importOpenApi(source: string): TransferResult {
  const root = parseOpenApi(source);
  if (!root.openapi && !root.swagger)
    throw new Error("No se encontró una versión OpenAPI o Swagger.");
  const server = String(
    root.servers?.[0]?.url ??
      (root.host
        ? `${root.schemes?.[0] ?? "https"}://${root.host}${root.basePath ?? ""}`
        : (root.basePath ?? "")),
  ).replace(/\/$/, "");
  const steps: RequestStep[] = [],
    skipped: string[] = [];
  for (const [path, pathItemValue] of Object.entries(obj(root.paths))) {
    let pathItem: Record<string, any>;
    try {
      pathItem = obj(resolveLocalRef(pathItemValue, root));
    } catch (error) {
      skipped.push(
        `${path}: ${error instanceof Error ? error.message : "referencia no compatible"}`,
      );
      continue;
    }
    for (const [verb, operationValue] of Object.entries(pathItem)) {
      if (!httpMethods.has(verb.toLowerCase())) continue;
      let operation: Record<string, any>;
      try {
        operation = obj(resolveLocalRef(operationValue, root));
      } catch (error) {
        skipped.push(
          `${verb.toUpperCase()} ${path}: ${error instanceof Error ? error.message : "referencia no compatible"}`,
        );
        continue;
      }
      let url = `${server}${path}`;
      const headers: Record<string, string> = {};
      const query: Array<[string, string]> = [];
      const parameters = [
        ...list(pathItem.parameters),
        ...list(operation.parameters),
      ];
      for (const paramValue of parameters) {
        let param: Record<string, any>;
        try {
          param = obj(resolveLocalRef(paramValue, root));
        } catch (error) {
          skipped.push(
            `${verb.toUpperCase()} ${path}: parámetro ${error instanceof Error ? error.message : "referenciado no compatible"}`,
          );
          continue;
        }
        const name = String(param.name ?? "");
        if (!name || sensitiveName.test(name)) {
          if (name)
            skipped.push(
              `${verb.toUpperCase()} ${path}: parámetro sensible omitido`,
            );
          continue;
        }
        let value: string;
        try {
          value = String(
            param.example ??
              schemaExample(param.schema, root) ??
              param.default ??
              `{{${name}}}`,
          );
        } catch (error) {
          skipped.push(
            `${verb.toUpperCase()} ${path}: parámetro ${error instanceof Error ? error.message : "no compatible"}`,
          );
          continue;
        }
        if (param.in === "header") headers[name] = value;
        else if (param.in === "query") query.push([name, value]);
        else if (param.in === "path")
          url = url.replaceAll(`{${name}}`, encodeURIComponent(value));
      }
      if (query.length) {
        const joiner = url.includes("?") ? "&" : "?";
        url +=
          joiner +
          query
            .map(
              ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
            )
            .join("&");
      }
      url = url.replace(/(?<!{){([^{}]+)}(?!})/g, "{{$1}}");
      let requestBody: Record<string, any> = obj(operation.requestBody);
      if (operation.requestBody) {
        try {
          requestBody = obj(resolveLocalRef(operation.requestBody, root));
        } catch (error) {
          skipped.push(
            `${verb.toUpperCase()} ${path}: cuerpo ${error instanceof Error ? error.message : "referenciado no compatible"}`,
          );
        }
      }
      const json = requestBody.content?.["application/json"];
      let example = json?.example ?? schemaExample(json?.schema, root);
      if (example && typeof example === "object" && "$ref" in example) {
        try {
          example = resolveLocalRef(example, root);
        } catch (error) {
          skipped.push(
            `${verb.toUpperCase()} ${path}: ejemplo ${error instanceof Error ? error.message : "referenciado no compatible"}`,
          );
          example = undefined;
        }
      }
      let body = "";
      if (example !== undefined) {
        try {
          body = JSON.stringify(example);
        } catch {
          skipped.push(
            `${verb.toUpperCase()} ${path}: ejemplo de cuerpo no serializable omitido`,
          );
        }
      }
      if (body) headers["content-type"] = "application/json";
      if (
        !body &&
        (operation.requestBody ||
          list(operation.parameters).some((p) => p?.in === "body"))
      )
        skipped.push(
          `${verb.toUpperCase()} ${path}: ejemplo de cuerpo omitido`,
        );
      const safe = makeSafeStep(
        String(
          operation.summary ??
            operation.operationId ??
            `${verb.toUpperCase()} ${path}`,
        ),
        url,
        verb,
        headers,
        body,
      );
      if (safe.removed)
        skipped.push(
          `${verb.toUpperCase()} ${path}: ${safe.removed} credencial(es) omitida(s)`,
        );
      steps.push(safe.step);
    }
  }
  if (!steps.length)
    throw new Error("La especificación no contiene operaciones compatibles.");
  return { steps, skipped };
}

export function generateRequestCode(
  step: RequestStep,
  format: "curl" | "python" | "javascript",
): string {
  const safe = makeSafeStep(
    step.name,
    step.url,
    step.method,
    step.headers,
    step.body,
  ).step;
  const headers = safe.headers;
  if (format === "curl")
    return [
      "curl",
      `  --request ${shellQuote(safe.method)}`,
      ...Object.entries(headers).map(
        ([k, v]) => `  --header ${shellQuote(`${k}: ${v}`)}`,
      ),
      ...(safe.body ? [`  --data-raw ${shellQuote(safe.body)}`] : []),
      "  --url " + shellQuote(safe.url),
    ].join(" \\\n");
  if (format === "python")
    return [
      "import requests",
      "",
      `response = requests.request(${JSON.stringify(safe.method)}, ${JSON.stringify(safe.url)},`,
      `    headers=${JSON.stringify(headers, null, 4)},`,
      ...(safe.body ? [`    data=${JSON.stringify(safe.body)},`] : []),
      ")",
      "print(response.status_code)",
      "print(response.text)",
    ].join("\n");
  return [
    `const response = await fetch(${JSON.stringify(safe.url)}, {`,
    `  method: ${JSON.stringify(safe.method)},`,
    `  headers: ${JSON.stringify(headers, null, 2)},`,
    ...(safe.body ? [`  body: ${JSON.stringify(safe.body)},`] : []),
    "});",
    "console.log(response.status, await response.text());",
  ].join("\n");
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

// Build templates locally. Provider examples, descriptions and credentials are never model input.
export function documentedOperations(source: string) {
  if (source.length > 500000) throw Error("La especificación supera 500 KB.");
  const root = parseOpenApi(source);
  if (!root.openapi && !root.swagger)
    throw Error("Usa un documento OpenAPI o Swagger.");
  const base = new URL(
    root.servers?.[0]?.url ??
      "https://" + (root.host ?? "") + (root.basePath ?? ""),
  );
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    /[{}]/.test(base.hostname) ||
    /%7[bd]/i.test(base.pathname)
  )
    throw Error("Usa un servidor HTTPS fijo sin credenciales ni parámetros.");
  const operations = [];
  const field = (key: string) =>
    /^[A-Za-z][A-Za-z0-9_]{0,55}$/.test(key) &&
    !sensitiveName.test(key) &&
    !["prototype", "constructor"].includes(key);
  const resolve = (v: unknown) => obj(resolveLocalRef(v, root));
  for (const [path, raw] of Object.entries(obj(root.paths))) {
    if (!path.startsWith("/") || /[?#\\]|\{\{|\}\}/.test(path)) continue;
    const item = resolve(raw);
    for (const [verb, value] of Object.entries(item)) {
      if (!httpMethods.has(verb)) continue;
      const operation = resolve(value);
      const inputs = new Set<string>();
      const slot = (key: string) => {
        inputs.add(key);
        return "{{" + key + "}}";
      };
      const route = path.replace(/\{([^{}]+)\}/g, (_, key: string) =>
        field(key) ? slot(key) : "{invalid}",
      );
      if (route.replace(/\{\{\w+\}\}/g, "").match(/[{}]/)) continue;
      const query = new Map<string, string>();
      for (const raw of [
        ...list(item.parameters),
        ...list(operation.parameters),
      ]) {
        const p = resolve(raw);
        if (p.in === "query" && typeof p.name === "string" && field(p.name))
          query.set(p.name, slot(p.name));
      }
      const schema = resolve(
        resolve(operation.requestBody).content?.["application/json"]?.schema,
      );
      const keys = Object.keys(obj(schema.properties)).filter(field);
      const body = keys.length
        ? JSON.stringify(
            Object.fromEntries(keys.map((key) => [key, slot(key)])),
          )
        : "";
      const url =
        base.href.replace(/\/$/, "") +
        route +
        (query.size
          ? "?" + Array.from(query, ([k, v]) => k + "=" + v).join("&")
          : "");
      const operationId = String(operation.operationId ?? "");
      const step = freshStep(
        field(operationId) ? operationId : verb.toUpperCase() + " " + path,
        url,
        verb,
        body ? { "content-type": "application/json" } : {},
        body,
      );
      const auth = list(operation.security ?? root.security)
        .flatMap((rule) => Object.keys(obj(rule)))
        .map((key) => {
          const scheme = resolve(
            root.components?.securitySchemes?.[key] ??
              root.securityDefinitions?.[key],
          );
          return scheme.type === "apiKey"
            ? "Clave API"
            : scheme.type === "oauth2"
              ? "OAuth 2.0"
              : scheme.scheme === "bearer"
                ? "Bearer"
                : scheme.scheme === "basic"
                  ? "Basic"
                  : "Autenticación requerida";
        });
      const statuses = Object.keys(obj(operation.responses)).filter((s) =>
        /^2\d\d$/.test(s),
      );
      operations.push({
        step,
        inputs: [...inputs],
        auth: [...new Set(auth)],
        statuses,
      });
      if (operations.length > 100)
        throw Error("Selecciona un documento con hasta 100 operaciones.");
    }
  }
  if (!operations.length)
    throw Error("Sin operaciones compatibles con un servidor HTTPS fijo.");
  return operations;
}
