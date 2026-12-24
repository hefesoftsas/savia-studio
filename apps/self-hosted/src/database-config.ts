/** Structural subset of the Amplify database connector's PgPoolConfig. */
export interface AmplifyPgPoolConfig {
  host: string;
  port: number;
  user: string;
  database: string;
  password: () => Promise<string>;
  ssl: { rejectUnauthorized: boolean } | false;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}

export type PostgresConnection =
  | { connectionString: string; poolConfig?: never }
  | { poolConfig: AmplifyPgPoolConfig; connectionString?: never };

export type DatabaseConfiguration =
  | { driver: "sqlite" }
  | ({ driver: "postgres"; maxConnections: number } & PostgresConnection);

/** Accept only verified remote TLS and keep the connector's password lazy. */
export function amplifyDatabaseConfiguration(
  config: AmplifyPgPoolConfig,
): Extract<DatabaseConfiguration, { driver: "postgres" }> {
  const local =
    typeof config.host === "string" &&
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
      config.host.toLowerCase(),
    );
  if (
    typeof config.host !== "string" ||
    !config.host ||
    /[\s/\\@?#]/.test(config.host) ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535 ||
    typeof config.user !== "string" ||
    !config.user.trim() ||
    typeof config.database !== "string" ||
    !config.database.trim() ||
    typeof config.password !== "function"
  )
    throw new Error("Invalid Amplify PostgreSQL connection configuration.");
  if (
    (config.ssl === false && !local) ||
    (config.ssl !== false && config.ssl?.rejectUnauthorized !== true)
  )
    throw new Error("External PostgreSQL connections require verified TLS.");
  if (
    !Number.isInteger(config.max) ||
    config.max < 1 ||
    config.max > 20 ||
    !Number.isInteger(config.idleTimeoutMillis) ||
    config.idleTimeoutMillis < 0 ||
    !Number.isInteger(config.connectionTimeoutMillis) ||
    config.connectionTimeoutMillis < 0
  )
    throw new Error("Invalid Amplify PostgreSQL pool limits.");
  return {
    driver: "postgres",
    maxConnections: config.max,
    poolConfig: {
      host: config.host,
      port: config.port,
      user: config.user,
      database: config.database,
      password: async () => {
        const password = await config.password();
        if (typeof password !== "string" || !password)
          throw new Error(
            "Invalid PostgreSQL password from credential provider.",
          );
        return password;
      },
      ssl: config.ssl === false ? false : { rejectUnauthorized: true },
      max: config.max,
      idleTimeoutMillis: config.idleTimeoutMillis,
      connectionTimeoutMillis: config.connectionTimeoutMillis,
    },
  };
}

export function databaseConfiguration(
  env: Record<string, string | undefined>,
): DatabaseConfiguration {
  const driver = env.SAVIA_DATABASE_DRIVER ?? "sqlite";
  if (driver === "sqlite") return { driver };
  if (driver !== "postgres") throw new Error("Unsupported database driver.");
  let url: URL;
  try {
    url = new URL(env.SAVIA_POSTGRES_URL ?? "");
  } catch {
    throw new Error("SAVIA_POSTGRES_URL must be a valid PostgreSQL URL.");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    url.pathname.length < 2 ||
    url.hash
  )
    throw new Error(
      "SAVIA_POSTGRES_URL requires a host, database and credentials.",
    );
  const local = ["localhost", "127.0.0.1", "[::1]", "postgres"].includes(
    url.hostname,
  );
  const mode = url.searchParams.get("sslmode");
  if (
    (!local && mode !== "verify-full") ||
    (mode && !["verify-full", ...(local ? ["disable"] : [])].includes(mode))
  )
    throw new Error(
      "External PostgreSQL connections require verified TLS (sslmode=verify-full).",
    );
  const allowed = new Set(["sslmode", "sslrootcert"]);
  if ([...url.searchParams.keys()].some((key) => !allowed.has(key)))
    throw new Error("Unsupported PostgreSQL connection URL options.");
  const maxConnections = Number(env.SAVIA_POSTGRES_POOL_SIZE ?? 5);
  if (
    !Number.isInteger(maxConnections) ||
    maxConnections < 1 ||
    maxConnections > 20
  )
    throw new Error(
      "PostgreSQL pool size must be between 1 and 20 per schema.",
    );
  return { driver, connectionString: url.toString(), maxConnections };
}
