import { Hono } from "hono";
import type { Env } from "./env";
import { recordAudit, unseal, seal } from "./store";
import { tenantFromRequest } from "./tenant";

export type RequestConnectionSummary = {
  id: string;
  name: string;
  allowedHosts: string[];
  headerNames: string[];
  configured: true;
  updatedAt: string;
  expiresAt: string | null;
  environment: ConnectionEnvironment;
};

export type ConnectionEnvironment =
  "base" | "development" | "test" | "production";
const connectionEnvironments: ConnectionEnvironment[] = [
  "base",
  "development",
  "test",
  "production",
];
const storageId = (id: string, environment: ConnectionEnvironment) =>
  environment === "base" ? id : `${environment}::${id}`;

type StoredConnection = {
  tenant_id: string;
  id: string;
  name: string;
  allowed_hosts: string;
  credentials: string;
  updated_at: string;
  expires_at: string | null;
};

const idPattern = /^[a-z0-9-]{1,80}$/;
const headerPattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/;
const forbiddenHeaders = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function normalizeHost(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 255) return null;
  const host = value.trim().toLowerCase();
  if (
    !host ||
    host.includes("*") ||
    host.includes("/") ||
    host.includes("@") ||
    host.includes("?") ||
    host.includes("#") ||
    host.includes("\\")
  )
    return null;
  const url = URL.parse(`https://${host}`);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".localhost") ||
    url.hostname.endsWith(".local") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname) ||
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
      url.hostname,
    )
  )
    return null;
  return url.host;
}

function parseAllowedHosts(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 100) return null;
  const hosts = value.map(normalizeHost);
  if (hosts.some((host) => !host) || new Set(hosts).size !== hosts.length)
    return null;
  return hosts as string[];
}

function parseHeaders(value: unknown): Record<string, string> | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length > 50
  )
    return null;
  const result: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [name, secret] of Object.entries(value)) {
    const normalized = name.toLowerCase();
    if (
      !headerPattern.test(name) ||
      forbiddenHeaders.has(normalized) ||
      seen.has(normalized) ||
      typeof secret !== "string" ||
      secret.length > 8192 ||
      /[\r\n\0]/.test(secret)
    )
      return null;
    seen.add(normalized);
    result[name] = secret;
  }
  return result;
}

function caller(request: Request) {
  const tenant = tenantFromRequest(request);
  const actor = request.headers.get("x-savia-actor") ?? "";
  return {
    tenant,
    actor,
    admin: request.headers.get("x-savia-connector-admin") === "1",
    employee: request.headers.get("x-savia-employee"),
  };
}

function summary(
  row: StoredConnection,
  headerNames: string[],
  environment: ConnectionEnvironment,
): RequestConnectionSummary {
  return {
    id: row.id,
    name: row.name,
    allowedHosts: JSON.parse(row.allowed_hosts) as string[],
    headerNames,
    configured: true,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    environment,
  };
}

export const connectionRoutes = new Hono<{ Bindings: Env }>();
connectionRoutes.use("*", async (c, next) => {
  try {
    const user = caller(c.req.raw);
    if (
      !/^tenant:[1-9]\d*$/.test(user.tenant) ||
      !user.actor ||
      user.actor.length > 200 ||
      !user.admin ||
      user.employee
    )
      return c.json(
        { error: "Solo administradores pueden gestionar conexiones." },
        403,
      );
  } catch {
    return c.json({ error: "Se requiere una organización y una sesión." }, 403);
  }
  await next();
});

connectionRoutes.get("/", async (c) => {
  const { tenant } = caller(c.req.raw);
  const environment = c.req.query("environment") ?? "base";
  if (!connectionEnvironments.includes(environment as ConnectionEnvironment))
    return c.json({ error: "Entorno inválido." }, 400);
  const rows = await c.env.DB.prepare(
    "SELECT tenant_id,id,name,allowed_hosts,credentials,updated_at,expires_at FROM savia_request_connections WHERE tenant_id=? ORDER BY id",
  )
    .bind(tenant)
    .all<StoredConnection>();
  const result: RequestConnectionSummary[] = [];
  const prefix = environment === "base" ? "" : `${environment}::`;
  for (const row of rows.results) {
    if (
      environment === "base"
        ? row.id.includes("::")
        : !row.id.startsWith(prefix)
    )
      continue;
    const visibleRow = {
      ...row,
      id: environment === "base" ? row.id : row.id.slice(prefix.length),
    };
    try {
      const credentials = JSON.parse(
        await unseal(c.env, row.credentials),
      ) as Record<string, string>;
      result.push(
        summary(
          visibleRow,
          Object.keys(credentials).sort(),
          environment as ConnectionEnvironment,
        ),
      );
    } catch {
      result.push(
        summary(visibleRow, [], environment as ConnectionEnvironment),
      );
    }
  }
  return c.json(result);
});

connectionRoutes.put("/:id", async (c) => {
  const { tenant, actor } = caller(c.req.raw);
  const id = c.req.param("id");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Envía una conexión válida." }, 400);
  }
  if (
    !idPattern.test(id) ||
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  )
    return c.json({ error: "Identificador o conexión inválida." }, 400);
  const value = body as Record<string, unknown>;
  const environment = value.environment ?? "base";
  if (!connectionEnvironments.includes(environment as ConnectionEnvironment))
    return c.json({ error: "Entorno inválido." }, 400);
  const key = storageId(id, environment as ConnectionEnvironment);
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const hosts = parseAllowedHosts(value.allowedHosts);
  const requestedExpiry =
    value.expiresAt === undefined ||
    value.expiresAt === null ||
    value.expiresAt === ""
      ? null
      : typeof value.expiresAt === "string" &&
          Number.isFinite(Date.parse(value.expiresAt)) &&
          new Date(value.expiresAt).toISOString() === value.expiresAt
        ? value.expiresAt
        : undefined;
  const incoming =
    value.headers === undefined ? undefined : parseHeaders(value.headers);
  if (
    !name ||
    name.length > 120 ||
    !hosts ||
    requestedExpiry === undefined ||
    (value.headers !== undefined && !incoming) ||
    (value.removeHeaders !== undefined &&
      (!Array.isArray(value.removeHeaders) ||
        value.removeHeaders.length > 50 ||
        !value.removeHeaders.every(
          (header) => typeof header === "string" && headerPattern.test(header),
        )))
  )
    return c.json(
      {
        error: "Revisa el nombre, los hosts HTTPS y los encabezados secretos.",
      },
      400,
    );

  const existing = await c.env.DB.prepare(
    "SELECT tenant_id,id,name,allowed_hosts,credentials,updated_at,expires_at FROM savia_request_connections WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, key)
    .first<StoredConnection>();
  const expiresAt =
    value.expiresAt === undefined
      ? (existing?.expires_at ?? null)
      : requestedExpiry;
  let credentials: Record<string, string> = {};
  if (existing) {
    try {
      credentials = JSON.parse(
        await unseal(c.env, existing.credentials),
      ) as Record<string, string>;
    } catch {
      return c.json(
        { error: "No se pudo actualizar la conexión guardada." },
        409,
      );
    }
  }
  if (incoming) {
    for (const [header, secret] of Object.entries(incoming)) {
      const oldName = Object.keys(credentials).find(
        (key) => key.toLowerCase() === header.toLowerCase(),
      );
      if (secret) {
        if (oldName) delete credentials[oldName];
        credentials[header] = secret;
      } else if (!oldName) {
        return c.json({ error: `Agrega un valor para ${header}.` }, 400);
      }
    }
  }
  for (const header of (value.removeHeaders as string[] | undefined) ?? []) {
    for (const key of Object.keys(credentials))
      if (key.toLowerCase() === header.toLowerCase()) delete credentials[key];
  }
  if (Object.keys(credentials).length > 50)
    return c.json(
      { error: "La conexión supera el límite de encabezados." },
      400,
    );
  const updatedAt = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO savia_request_connections(tenant_id,id,name,allowed_hosts,credentials,updated_at,expires_at)
     VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id,id) DO UPDATE SET name=excluded.name,allowed_hosts=excluded.allowed_hosts,credentials=excluded.credentials,updated_at=excluded.updated_at,expires_at=excluded.expires_at`,
  )
    .bind(
      tenant,
      key,
      name,
      JSON.stringify(hosts),
      await seal(c.env, JSON.stringify(credentials)),
      updatedAt,
      expiresAt,
    )
    .run();
  await recordAudit(c.env, {
    tenant,
    actor,
    action: existing ? "connection.update" : "connection.create",
    detail: { connectionId: id, headerCount: Object.keys(credentials).length },
  });
  return c.json({
    id,
    name,
    allowedHosts: hosts,
    headerNames: Object.keys(credentials).sort(),
    configured: true,
    updatedAt,
    expiresAt,
    environment: environment as ConnectionEnvironment,
  });
});

// This diagnostic only decrypts local configuration and checks the requested
// URL against its allowlist. It never sends a request to the destination.
connectionRoutes.post("/:id/check", async (c) => {
  const id = c.req.param("id");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Indica un destino válido." }, 400);
  }
  if (
    !idPattern.test(id) ||
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  )
    return c.json({ error: "Identificador o destino inválido." }, 400);
  const value = body as Record<string, unknown>;
  const environment = value.environment ?? "base";
  if (
    !connectionEnvironments.includes(environment as ConnectionEnvironment) ||
    typeof value.url !== "string" ||
    value.url.length > 2048
  )
    return c.json({ error: "Indica un entorno y destino válidos." }, 400);
  let destination: URL;
  try {
    destination = new URL(value.url);
  } catch {
    return c.json({ error: "El destino debe ser una URL HTTPS válida." }, 400);
  }
  try {
    const { headers, expiresAt } = await readConnection(
      c.env,
      caller(c.req.raw).tenant,
      id,
      destination,
      environment as ConnectionEnvironment,
    );
    return c.json({
      ok: true,
      environment,
      host: destination.host,
      headerNames: Object.keys(headers).sort(),
      sentRequest: false,
      expiresAt,
    });
  } catch (error) {
    return c.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "No se pudo verificar la conexión.",
      },
      400,
    );
  }
});

connectionRoutes.delete("/:id", async (c) => {
  const { tenant, actor } = caller(c.req.raw);
  const id = c.req.param("id");
  const environment = c.req.query("environment") ?? "base";
  if (!connectionEnvironments.includes(environment as ConnectionEnvironment))
    return c.json({ error: "Entorno inválido." }, 400);
  if (!idPattern.test(id))
    return c.json({ error: "Identificador inválido." }, 400);
  const result = await c.env.DB.prepare(
    "DELETE FROM savia_request_connections WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, storageId(id, environment as ConnectionEnvironment))
    .run();
  if (!result.meta.changes)
    return c.json({ error: "Conexión no encontrada." }, 404);
  await recordAudit(c.env, {
    tenant,
    actor,
    action: "connection.delete",
    detail: { connectionId: id },
  });
  return c.json({ ok: true });
});

export async function connectionHeaders(
  env: Env,
  tenant: string,
  id: string,
  destination: URL,
  environment: ConnectionEnvironment = "base",
): Promise<Record<string, string>> {
  return (await readConnection(env, tenant, id, destination, environment))
    .headers;
}

async function readConnection(
  env: Env,
  tenant: string,
  id: string,
  destination: URL,
  environment: ConnectionEnvironment,
) {
  const row = await env.DB.prepare(
    "SELECT allowed_hosts,credentials,expires_at FROM savia_request_connections WHERE tenant_id=? AND id=?",
  )
    .bind(tenant, storageId(id, environment))
    .first<
      Pick<StoredConnection, "allowed_hosts" | "credentials" | "expires_at">
    >();
  if (!row) throw new Error("La conexión seleccionada ya no está disponible.");
  if (row.expires_at && !(Date.parse(row.expires_at) > Date.now()))
    throw new Error(
      "La credencial de la conexión expiró; rótala antes de ejecutar.",
    );
  if (
    destination.username ||
    destination.password ||
    destination.protocol !== "https:" ||
    !(JSON.parse(row.allowed_hosts) as string[]).includes(
      destination.host.toLowerCase(),
    )
  )
    throw new Error(
      "La conexión no está autorizada para el host de este request.",
    );
  const values = JSON.parse(await unseal(env, row.credentials)) as unknown;
  const headers = parseHeaders(values);
  if (!headers) throw new Error("La conexión seleccionada no se puede leer.");
  return { headers, expiresAt: row.expires_at };
}
