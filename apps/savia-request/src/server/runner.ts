import {
  environmentVariables,
  assertResponse,
  validOptions,
  accessToken,
  type Environment,
} from "./request-options";
import { pkce } from "./pkce";
import { lookupDaneCity } from "./dane";
import type { Env } from "./env";
import type { Flow, Run, Trace } from "./types";
import { createRun, getVariables, persistRun } from "./store";
import { scopeTenant, TenantPurgedError } from "./tenant";
import { hook } from "./hooks";
import { readPreview } from "./trace-preview";
import { responsePreview } from "./response-preview";
import { cacheRequest } from "./request-cache";
import {
  isSimulatedQuote,
  legacyResultPrefix,
  simulateProviderResponse,
  simulateProviderVariable,
  simulateQuote,
} from "./provider-profile";
export const escapeXml = (v: string) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
function interpolate(
  text: string,
  values: Record<string, string>,
  encode: (value: string) => string = (v) => v,
) {
  return text.replace(/\{\{([^}]+)\}\}/g, (_, key: string) => {
    if (values[key] === undefined) throw new Error(`Falta variable: ${key}`);
    return encode(String(values[key]));
  });
}
const invalidDestination =
  "URL o método inválido. Usa HTTP o HTTPS sin credenciales en la URL.";

function requestDestination(template: string, values: Record<string, string>) {
  const wholeUrl = /^\{\{[^}]+\}\}$/.test(template);
  // A whole-URL variable already contains a URL, not a path segment.
  const destination = URL.parse(
    interpolate(template, values, wholeUrl ? undefined : encodeURIComponent),
  );
  if (
    !destination ||
    !["https:", "http:"].includes(destination.protocol) ||
    destination.username ||
    destination.password
  )
    throw new Error(invalidDestination);
  return destination;
}

function requestBody(
  template: string,
  values: Record<string, string>,
  type: string,
) {
  if (type === "xml") return interpolate(template, values, escapeXml);
  if (type === "json") {
    // Current collection uses whole JSON payloads supplied by pre-request hooks.
    // Also support string placeholders without corrupting quotes or backslashes.
    let quoted = false,
      escaped = false,
      result = "";
    for (let i = 0; i < template.length; i++) {
      if (template.startsWith("{{", i)) {
        const end = template.indexOf("}}", i + 2);
        if (end < 0) throw new Error("Falta variable: template incompleto");
        const key = template.slice(i + 2, end);
        if (values[key] === undefined)
          throw new Error("Falta variable: " + key);
        result += quoted
          ? JSON.stringify(values[key]).slice(1, -1)
          : values[key];
        i = end + 1;
        continue;
      }
      const char = template[i];
      result += char;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\" && quoted) {
        escaped = true;
        continue;
      }
      if (char === '"') quoted = !quoted;
    }
    JSON.parse(result);
    return result;
  }
  return interpolate(template, values);
}
import { providerFetch, type RetryPolicy } from "./provider-retry";
import { connectionHeaders } from "./connections";
export async function execute(
  env: Env,
  flow: Flow,
  input: Record<string, string>,
  mode: "mock" | "live",
  versionId: string | null,
  tenant = "",
  requestStartedAt = Date.now(),
  {
    environment,
    actor = "",
    signal,
    retryPolicy = "off",
    debugThrough,
    inspectMock = false,
    scenario,
  }: {
    actor?: string;
    environment?: Environment;
    signal?: AbortSignal;
    retryPolicy?: RetryPolicy;
    debugThrough?: number;
    inspectMock?: boolean;
    scenario?: {
      stepId: string;
      status: number | "timeout" | "baseline";
      delayMs: number;
      json?: string;
    };
  } = {},
) {
  const scope = scopeTenant(tenant);
  const run: Run = {
    id: crypto.randomUUID(),
    flowId: flow.id,
    mode,
    versionId,
    environment,
    status: "running",
    createdAt: new Date().toISOString(),
    steps: [],
    result: null,
  };
  if (debugThrough !== undefined) {
    if (
      mode !== "mock" ||
      !Number.isInteger(debugThrough) ||
      debugThrough < 1 ||
      debugThrough > flow.steps.length
    )
      throw new Error("Paso de simulación inválido.");
  } else await createRun(env, run, scope, requestStartedAt);
  const start = Date.now();
  const persist = () => {
    run.durationMs = Date.now() - start;
    if (debugThrough === undefined) return persistRun(env, run, scope);
  };
  const send = (request: Request) =>
    providerFetch(request, retryPolicy, () => {
      run.retries = (run.retries ?? 0) + 1;
    });
  try {
    signal?.throwIfAborted();
    if (flow.steps.some((step) => !validOptions(step)))
      throw new Error("Configuración de autenticación o pruebas inválida.");
    if (flow.id === "dane-city-lookup") {
      if (mode !== "live")
        throw new Error(
          "La consulta DANE usa el catálogo oficial. Selecciona modo live; es una consulta de solo lectura.",
        );
      const traceStartedAt = new Date().toISOString();
      const result = await lookupDaneCity(
        input.city,
        input.department || undefined,
        (input, init) => {
          const request = new Request(input, init);
          return fetch(request, {
            signal: signal
              ? AbortSignal.any([signal, request.signal])
              : request.signal,
          });
        },
        env,
        flow.steps[0]?.cache,
        scope,
        requestStartedAt,
      );
      signal?.throwIfAborted();
      assertResponse(flow.steps[0]?.checks, 200, result);
      run.result = result;
      run.status = "success";
      const trace: Trace = {
        name: "Consulta oficial DIVIPOLA",
        status: "success",
        durationMs: Date.now() - start,
        startedAt: traceStartedAt,
        endedAt: new Date().toISOString(),
        httpStatus: 200,
        responseJson: run.result,
      };
      if (result.cacheStatus) trace.cacheStatus = result.cacheStatus;
      if (result.cacheAgeMs !== undefined) trace.cacheAgeMs = result.cacheAgeMs;
      run.steps = [trace];
      await persist();
      return run;
    }
    const mockProviderQuote =
      mode === "mock" &&
      !flow.steps.some((step) => step.mock) &&
      isSimulatedQuote(flow);
    const vars = environmentVariables(
      await getVariables(env, flow.id, true, scope, true),
      environment,
    );
    const values: Record<string, string> = Object.create(null);
    const secretKeys = new Set(vars.filter((v) => v.secret).map((v) => v.key));
    for (const variable of vars)
      values[variable.key] =
        mode === "live"
          ? variable.value
          : variable.secret
            ? "SIMULADO"
            : simulateProviderVariable(flow, variable);
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(flow.input, key))
        throw new Error(`Entrada no declarada: ${key}`);
      if (vars.some((v) => v.key === key))
        throw new Error(`La entrada no puede reemplazar configuración: ${key}`);
      values[key] = String(value);
    }
    const produced = new Set(
      flow.steps.flatMap((step) =>
        [
          ...`${step.pre}\n${step.post}`.matchAll(
            /bru\.setVar\(["']([^"']+)["']/g,
          ),
        ]
          .map((m) => m[1])
          .concat((step.outputs ?? []).map((o) => o.key)),
      ),
    );
    const referenced = new Set(
      flow.steps.flatMap((step) => {
        const keys = [
          ...JSON.stringify([
            step.body,
            step.url,
            step.headers,
            step.auth,
          ]).matchAll(/\{\{([^}]+)\}\}/g),
        ].map((m) => m[1]);
        for (const m of step.pre.matchAll(
          /(?:getEnvVar|getGlobalEnvVar|getVar|environmentValue|requiredInput)\(["']([^"']+)["']/g,
        ))
          keys.push(m[1]);
        return keys;
      }),
    );
    const missing = [...referenced].filter(
      (key) =>
        !produced.has(key) &&
        (values[key] === undefined ||
          (values[key] === "" && !key.endsWith("secondSurname"))),
    );
    if (missing.length && !mockProviderQuote)
      throw new Error("Completa las variables: " + missing.join(", "));

    // Validate the configured origins and methods before sending any requests.
    // Hook outputs can fill paths and queries once their steps have run.
    const initialUrlValues: Record<string, string> = Object.assign(
      Object.create(null),
      values,
    );
    for (const key of produced) initialUrlValues[key] ??= "savia-variable";
    const origins = flow.steps.map((step) => {
      if (
        !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(
          step.method,
        )
      )
        throw new Error(invalidDestination);
      if (mockProviderQuote) return undefined;
      const destination = requestDestination(step.url, initialUrlValues);
      if (
        mode === "live" &&
        destination.hostname.replace(/\.$/, "") === "example.invalid"
      )
        throw new Error("Cambia el destino de ejemplo o elige Simulado.");
      return destination.origin;
    });
    let latestResponse: unknown = null;
    const producerByVariable = new Map<string, string>();
    for (let index = 0; index < flow.steps.length; index++) {
      signal?.throwIfAborted();
      if (debugThrough !== undefined && index >= debugThrough) break;
      const step = flow.steps[index];
      if (Date.now() - start > 300000)
        throw new Error("Se agotó el tiempo total del flujo.");
      const trace: Trace = {
        stepId: step.id,
        name: step.name,
        status: "running",
        durationMs: 0,
        startedAt: new Date().toISOString(),
      };
      const sensitiveVariableName = (key: string) =>
        secretKeys.has(key) ||
        /(token|session|password|secret|authorization|credential|api.?key)/i.test(
          key,
        );
      const usedVariables = new Set<string>();
      const templates = JSON.stringify([
        step.url,
        step.headers,
        step.body,
        step.auth,
      ]);
      for (const match of templates.matchAll(/\{\{([^}]+)\}\}/g))
        if (Object.hasOwn(values, match[1]) && !sensitiveVariableName(match[1]))
          usedVariables.add(match[1]);
      for (const match of `${step.pre}\n${step.post}`.matchAll(
        /(?:getEnvVar|getGlobalEnvVar|getVar|environmentValue|requiredInput)\(["']([^"']+)["']/g,
      ))
        if (Object.hasOwn(values, match[1]) && !sensitiveVariableName(match[1]))
          usedVariables.add(match[1]);
      trace.usedVariables = [...usedVariables].sort();
      trace.dependencyStepIds = [
        ...new Set(
          [...usedVariables]
            .map((key) => producerByVariable.get(key))
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      run.steps.push(trace);
      const stepStart = Date.now();
      try {
        let response: Response;
        let token = "";
        let connectionSecrets: string[] = [];
        const secrets = () => [
          token,
          ...connectionSecrets,
          ...vars.filter((v) => v.secret).map((v) => v.value),
          ...Object.entries(values)
            .filter(([key]) => /(token|session_id)/i.test(key))
            .map(([, v]) => v),
        ];

        if (mockProviderQuote) response = Response.json(simulateQuote(flow));
        else {
          const publicValues = Object.fromEntries(
            Object.entries(values).filter(([key]) => !secretKeys.has(key)),
          );
          const before = await hook(env, step.pre, {
            body: step.body,
            values: publicValues,
          });
          for (const [key, value] of Object.entries(before.variables)) {
            if (secretKeys.has(key))
              throw new Error("Un hook no puede reemplazar secretos.");
            values[key] = value;
          }
          const destination = requestDestination(step.url, values);
          if (destination.origin !== origins[index])
            throw new Error("El hook no puede cambiar el origen del request.");
          const headers = Object.fromEntries(
            Object.entries(step.headers).map(([key, value]) => [
              key,
              interpolate(value, values),
            ]),
          );
          if (step.auth) {
            const user = interpolate(step.auth.username, values),
              password = interpolate(step.auth.password, values);
            headers.authorization =
              "Basic " +
              btoa(
                String.fromCharCode(
                  ...new TextEncoder().encode(user + ":" + password),
                ),
              );
          }
          if (mode === "live" && step.connectionId) {
            const credentials = await connectionHeaders(
              env,
              scope,
              step.connectionId,
              destination,
              environment ?? "base",
            );
            for (const [name, value] of Object.entries(credentials)) {
              const collision = Object.keys(headers).some(
                (key) => key.toLowerCase() === name.toLowerCase(),
              );
              if (collision)
                throw new Error(
                  "El encabezado de la conexión ya está configurado en el paso.",
                );
              headers[name] = value;
              connectionSecrets.push(value);
            }
          }
          const contentType =
            Object.entries(headers).find(
              ([k]) => k.toLowerCase() === "content-type",
            )?.[1] ?? "";
          const type = contentType.includes("json")
            ? "json"
            : contentType.includes("xml")
              ? "xml"
              : (step.bodyType ?? "xml");
          const emptyDeleteBody =
            step.method === "DELETE" && !before.body.trim();
          const body =
            step.bodyType === "none" ||
            ["GET", "HEAD"].includes(step.method) ||
            emptyDeleteBody
              ? undefined
              : requestBody(before.body, values, type);
          trace.debug = {
            method: step.method,
            origin: secrets().some(
              (secret) => secret && destination.origin.includes(secret),
            )
              ? "[oculto]"
              : destination.origin,
            headerNames: Object.keys(headers).sort(),
            requestBytes: new TextEncoder().encode(body ?? "").length,
            responseBytes: 0,
            contentType: "",
            headersMs: 0,
          };
          if (mode === "mock") {
            response = step.mock
              ? new Response(
                  [204, 205, 304].includes(step.mock.status)
                    ? null
                    : step.mock.body,
                  {
                    status: step.mock.status,
                    headers: { "content-type": step.mock.contentType },
                  },
                )
              : Response.json(
                  simulateProviderResponse(flow, step, index, values) ?? {
                    simulated: true,
                    message:
                      "Respuesta de demostración. No valida el contrato del proveedor.",
                    method: step.method,
                    requestReceived: true,
                  },
                );
          } else {
            signal?.throwIfAborted();
            if (step.oauth) {
              if (destination.protocol !== "https:")
                throw new Error("Proveedor OAuth requiere HTTPS.");
              token = step.oauth.authorizationUrl
                ? await (
                    await pkce(
                      env,
                      scope,
                      actor,
                      requestStartedAt,
                      flow.id,
                      step,
                      vars,
                      environment,
                    )
                  ).token(signal)
                : await accessToken(step.oauth, vars, signal);
              for (const name of Object.keys(headers))
                if (name.toLowerCase() === "authorization")
                  delete headers[name];
              headers.authorization = "Bearer " + token;
            }
            const timeout = AbortSignal.timeout(30000);
            const request = new Request(destination, {
              method: step.method,
              headers,
              body,
              redirect: "manual",
              signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            if (["GET", "HEAD"].includes(step.method.toUpperCase())) {
              const revision = JSON.stringify({
                flowId: flow.id,
                flowKind: flow.kind,
                step: {
                  id: step.id,
                  url: step.url,
                  connectionId: step.connectionId,
                  method: step.method,
                  headers: step.headers,
                  body: step.body,
                  bodyType: step.bodyType,
                  auth: step.auth,
                  pre: step.pre,
                  post: step.post,
                  cache: step.cache,
                  checks: step.checks,
                },
              });
              response = await cacheRequest(
                env,
                request,
                flow.kind === "auth" || step.oauth ? undefined : step.cache,
                {
                  tenant: scope,
                  revision,
                  requestStartedAt,
                  validateResponse: step.checks?.length
                    ? async (response) => {
                        assertResponse(
                          step.checks,
                          response.status,
                          responsePreview(await response.text(), secrets()),
                        );
                        return true;
                      }
                    : undefined,
                },
                send,
              );
              const status = response.headers.get("x-savia-cache");
              if (
                status === "hit" ||
                status === "miss" ||
                status === "coalesced" ||
                status === "bypass"
              )
                trace.cacheStatus = status;
              const age = response.headers.get("x-savia-cache-age-ms");
              if (age !== null && Number.isFinite(Number(age)))
                trace.cacheAgeMs = Number(age);
            } else response = await send(request);
          }
        }
        if (
          scenario &&
          mode === "mock" &&
          debugThrough === index + 1 &&
          step.id === scenario.stepId
        ) {
          if (scenario.delayMs) {
            signal?.throwIfAborted();
            await new Promise<void>((resolve, reject) => {
              const abort = () => {
                clearTimeout(timer);
                reject(new Error("Simulación cancelada."));
              };
              const timer = setTimeout(() => {
                signal?.removeEventListener("abort", abort);
                resolve();
              }, scenario.delayMs);
              signal?.addEventListener("abort", abort, { once: true });
            });
          }
          trace.scenarioApplied = true;
          if (scenario.status === "timeout")
            throw new Error("Tiempo de espera simulado agotado.");
          if (scenario.status !== "baseline") {
            response = new Response(
              scenario.status === 204 ? null : (scenario.json ?? "{}"),
              {
                status: scenario.status,
                headers: { "content-type": "application/json" },
              },
            );
          }
        }
        trace.httpStatus = response.status;
        if (trace.debug) trace.debug.headersMs = Date.now() - stepStart;
        const raw = await readPreview(response, trace, secrets());
        signal?.throwIfAborted();
        trace.responseJson = responsePreview(raw, secrets());
        latestResponse = trace.responseJson;
        if (!response.ok)
          throw new Error(`Proveedor respondió HTTP ${response.status}.`);
        if (/<(?:[\w-]+:)?Fault\b/i.test(raw))
          throw new Error(
            "Proveedor devolvió un SOAP Fault. Consulta el JSON de respuesta.",
          );
        assertResponse(step.checks, response.status, trace.responseJson);
        if (!mockProviderQuote) {
          const after = await hook(env, step.post, {
            body: step.body,
            values: Object.fromEntries(
              Object.entries(values).filter(([key]) => !secretKeys.has(key)),
            ),
            response: secrets()
              .filter(Boolean)
              .reduce(
                (text, secret) => text.replaceAll(secret, "[oculto]"),
                raw,
              ),
          });
          for (const [key, value] of Object.entries(after.variables)) {
            if (secretKeys.has(key))
              throw new Error("Un hook no puede reemplazar secretos.");
            values[key] = value;
          }
          trace.extracted = Object.keys(after.variables).filter(
            (key) => !sensitiveVariableName(key),
          );
          for (const { key, path } of step.outputs ?? []) {
            if (
              vars.some((v) => v.key === key) ||
              Object.hasOwn(flow.input, key)
            )
              throw new Error(
                "Respuesta inválida: el destino sustituye configuración o entrada.",
              );
            let value: unknown = trace.responseJson;
            for (const part of path.split("."))
              value =
                value !== null &&
                typeof value === "object" &&
                Object.hasOwn(value, part)
                  ? (value as Record<string, unknown>)[part]
                  : undefined;
            if (
              !["string", "number", "boolean"].includes(typeof value) ||
              String(value).includes("[oculto]")
            )
              throw new Error(
                "Respuesta inválida: se requiere un valor público escalar.",
              );
            values[key] = String(value);
            if (!sensitiveVariableName(key)) trace.extracted.push(key);
          }
          trace.producedVariables = [...new Set(trace.extracted)]
            .filter((key) => !sensitiveVariableName(key))
            .sort();
          if (debugThrough !== undefined)
            trace.inspectedVariables = (step.outputs ?? [])
              .filter(
                ({ key }) =>
                  trace.producedVariables?.includes(key) &&
                  !secretKeys.has(key) &&
                  !sensitiveVariableName(key),
              )
              .map(({ key }) => key);
          if (
            debugThrough !== undefined &&
            inspectMock &&
            step.mock?.contentType === "application/json" &&
            trace.inspectedVariables?.length
          ) {
            // Only literal, low-cardinality fixture fields. Never inspect inputs, hooks or substituted output.
            const entries: [string, string | number | boolean][] = [];
            for (const { key, path } of step.outputs ?? []) {
              if (
                !trace.inspectedVariables.includes(key) ||
                key !== path ||
                !["ok", "success", "status", "state", "count"].includes(key)
              )
                continue;
              const value = (
                trace.responseJson as Record<string, unknown> | null
              )?.[key];
              if (
                ((key === "ok" || key === "success") &&
                  typeof value === "boolean") ||
                (key === "count" &&
                  typeof value === "number" &&
                  Number.isInteger(value) &&
                  value >= 0 &&
                  value <= 100) ||
                ((key === "status" || key === "state") &&
                  typeof value === "string" &&
                  /^(ok|pending|ready|failed|success|completed|cancelled)$/.test(
                    value,
                  ))
              ) {
                if (!secrets().includes(String(value)))
                  entries.push([key, value]);
              }
            }
            if (entries.length)
              trace.publicMockValues = Object.fromEntries(entries);
          }
          for (const key of trace.producedVariables)
            producerByVariable.set(key, step.id);
        }
        signal?.throwIfAborted();
        trace.status = "success";
      } catch (error) {
        if (signal?.aborted) {
          trace.status = "cancelled";
          trace.error = "Ejecución cancelada.";
          throw error;
        }
        trace.status = "failed";
        trace.error =
          error instanceof Error &&
          /^(Proveedor |El hook|Un hook|Falta variable|Respuesta|SAMPLE |URL o método|La credencial de la conexión expiró)/.test(
            error.message,
          )
            ? error.message
            : "No se pudo completar el paso (conexión, timeout, JSON o script).";
        throw new Error(trace.error);
      } finally {
        trace.durationMs = Date.now() - stepStart;
        trace.endedAt = new Date().toISOString();
        await persist();
      }
    }
    if (debugThrough !== undefined && debugThrough < flow.steps.length) {
      run.status = "success";
      return run;
    }
    const prefix = flow.resultPrefix ?? legacyResultPrefix(flow);
    if (mockProviderQuote) run.result = simulateQuote(flow);
    else if (prefix) {
      const quote = values[prefix + "_quote_number"],
        premium = values[prefix + "_premium_total"];
      if (!quote || !premium)
        throw new Error(
          "La respuesta no contiene número de cotización y precio.",
        );
      run.result = {
        quoteNumber: quote,
        premiumTotal: premium,
        currency: "COP",
        simulated: mode === "mock",
        documentUrl: null,
      };
    } else
      run.result = {
        simulated: mode === "mock",
        response: latestResponse,
        note:
          flow.kind === "auth"
            ? "Token obtenido; oculto en la respuesta."
            : "Requests completados. Revisa en la respuesta JSON si el proveedor aceptó la operación.",
      };
    run.status = "success";
  } catch (error) {
    if (error instanceof TenantPurgedError) throw error;
    run.status = signal?.aborted ? "cancelled" : "failed";
    run.error = signal?.aborted
      ? "Ejecución cancelada."
      : error instanceof Error
        ? error.message
        : "Falló la ejecución.";
  }
  await persist();
  return run;
}
