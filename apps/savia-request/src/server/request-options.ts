import type { Step, Variable } from "./types";

export const environments = ["development", "test", "production"] as const;
export type Environment = (typeof environments)[number];

export function environmentVariables(
  rows: Variable[],
  environment?: Environment,
) {
  if (!environment)
    return rows.filter(
      (row) => !/^env\.(development|test|production)\./.test(row.key),
    );
  const prefix = `env.${environment}.`;
  const selected = new Map<string, Variable>();
  for (const row of rows) {
    if (!/^env\.(development|test|production)\./.test(row.key))
      selected.set(row.key, row);
  }
  for (const row of rows) {
    if (!row.key.startsWith(prefix)) continue;
    const key = row.key.slice(prefix.length);
    if (!key || (selected.get(key)?.secret && !row.secret))
      throw new Error(
        "El entorno no puede sustituir un secreto por un valor público.",
      );
    selected.set(key, { ...row, key });
  }
  return [...selected.values()];
}

export function validOptions(step: Partial<Step>) {
  const { oauth, checks, mock, outputs } = step;
  if (
    mock !== undefined &&
    (!mock ||
      !Number.isInteger(mock.status) ||
      mock.status < 200 ||
      mock.status > 599 ||
      typeof mock.body !== "string" ||
      mock.body.length > 65536 ||
      !["application/json", "text/plain", "application/xml"].includes(
        mock.contentType,
      ))
  )
    return false;
  if (
    outputs !== undefined &&
    (!Array.isArray(outputs) ||
      outputs.length > 30 ||
      outputs.some(
        (o) =>
          !o ||
          typeof o.key !== "string" ||
          !/^[a-zA-Z_][\w.-]{0,119}$/.test(o.key) ||
          typeof o.path !== "string" ||
          !o.path.trim() ||
          o.path.length > 256,
      ))
  )
    return false;
  if (oauth !== undefined) {
    if (
      !oauth ||
      typeof oauth !== "object" ||
      step.auth ||
      typeof oauth.tokenUrl !== "string" ||
      typeof oauth.clientIdKey !== "string" ||
      typeof oauth.clientSecretKey !== "string" ||
      !/^[\w.-]{1,120}$/.test(oauth.clientIdKey) ||
      (!oauth.authorizationUrl &&
        !/^[\w.-]{1,120}$/.test(oauth.clientSecretKey)) ||
      (oauth.scope !== undefined && typeof oauth.scope !== "string")
    )
      return false;
    if (
      oauth.authorizationUrl !== undefined ||
      oauth.redirectUri !== undefined
    ) {
      if (
        typeof oauth.authorizationUrl !== "string" ||
        typeof oauth.redirectUri !== "string"
      )
        return false;
      for (const field of [oauth.authorizationUrl, oauth.redirectUri]) {
        const endpoint = URL.parse(field);
        if (
          !endpoint ||
          endpoint.username ||
          endpoint.password ||
          endpoint.hash ||
          endpoint.search ||
          (endpoint.protocol !== "https:" &&
            !(
              field === oauth.redirectUri &&
              endpoint.protocol === "http:" &&
              ["127.0.0.1", "localhost"].includes(endpoint.hostname)
            ))
        )
          return false;
      }
      if (!oauth.authorizationUrl.startsWith("https://")) return false;
    }
    const url = URL.parse(oauth.tokenUrl);
    if (
      url?.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      return false;
  }
  if (checks === undefined) return true;
  return (
    Array.isArray(checks) &&
    checks.length <= 30 &&
    checks.every(
      (check) =>
        check &&
        typeof check.path === "string" &&
        check.path.length <= 256 &&
        typeof check.expected === "string" &&
        check.expected.length <= 4096 &&
        ["exists", "equals", "status"].includes(check.kind) &&
        (check.kind === "status"
          ? /^[1-5]\d\d$/.test(check.expected)
          : check.path.trim().length > 0),
    )
  );
}

export function assertResponse(
  checks: Step["checks"],
  status: number,
  preview: unknown,
) {
  for (const [index, check] of (checks ?? []).entries()) {
    let value: unknown = preview;
    if (check.kind === "status") value = status;
    else
      for (const part of check.path.split(".")) {
        value =
          value !== null &&
          typeof value === "object" &&
          Object.hasOwn(value, part)
            ? (value as Record<string, unknown>)[part]
            : undefined;
      }
    if (
      value === undefined ||
      (check.kind !== "exists" &&
        (typeof value === "object" ? JSON.stringify(value) : String(value)) !==
          check.expected)
    ) {
      throw new Error(
        `Respuesta inválida en la prueba ${index + 1} (${check.kind === "status" ? "HTTP" : check.path}).`,
      );
    }
  }
}

export async function accessToken(
  oauth: NonNullable<Step["oauth"]>,
  vars: Variable[],
  signal?: AbortSignal,
) {
  const id = vars.find((v) => v.key === oauth.clientIdKey)?.value;
  const secret = vars.find(
    (v) => v.key === oauth.clientSecretKey && v.secret,
  )?.value;
  if (!id || !secret)
    throw new Error("Falta variable de cliente o secreto OAuth 2.0.");
  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: id,
    client_secret: secret,
  });
  if (oauth.scope) params.set("scope", oauth.scope);
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(
    new Request(oauth.tokenUrl, {
      method: "POST",
      redirect: "manual",
      body: params,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }),
  );
  if (!response.ok)
    throw new Error(`Proveedor OAuth respondió HTTP ${response.status}.`);
  const payload = (await response.json()) as {
    access_token?: unknown;
    token_type?: unknown;
  };
  if (
    typeof payload?.access_token !== "string" ||
    !payload.access_token ||
    (payload.token_type &&
      String(payload.token_type).toLowerCase() !== "bearer")
  )
    throw new Error("Respuesta OAuth sin token Bearer válido.");
  return payload.access_token;
}
