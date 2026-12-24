import { resolve } from "node:path";
import type { AuthDependencies } from "../../auth/src/index";
import { registerDialect } from "@savia/db/dialect";
import { postgresDialect } from "@savia/db/postgres-dialect";
import { SqliteDatabase } from "./sqlite";
import { openPostgresDatabase } from "./postgres/database";
import { ensurePostgresRecordIndexes } from "./postgres/record-indexes";
import {
  migratePostgres,
  withPostgresDeploymentLock,
} from "./postgres/migrations";
import type { Configuration } from "./config";

async function makeLegacyAuthAccountIssuerOptional(
  client: import("pg").PoolClient,
): Promise<void> {
  const column = await client.query<{ is_nullable: string }>(
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2 AND column_name = $3`,
    ["savia_auth", "account", "issuer"],
  );
  if (column.rows[0]?.is_nullable === "NO")
    await client.query(
      'ALTER TABLE "savia_auth"."account" ALTER COLUMN "issuer" DROP NOT NULL',
    );
}

export interface DatabaseSet {
  core: D1Database;
  auth: D1Database;
  request: D1Database;
  authDatabase: AuthDependencies["database"];
  /** Core pool for adapters that need native PostgreSQL object storage. */
  objectPool?: import("pg").Pool;
  initialize(authenticate: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
}
export function openDatabases(
  config: Pick<Configuration, "database" | "dataDirectory">,
  root: string,
): DatabaseSet {
  const opened: Array<{ close(): void | Promise<void> }> = [];
  if (config.database.driver === "postgres") {
    const options = config.database;
    const core = openPostgresDatabase({ ...options, schema: "savia_core" });
    opened.push(core);
    const auth = openPostgresDatabase({ ...options, schema: "savia_auth" });
    opened.push(auth);
    const request = openPostgresDatabase({
      ...options,
      schema: "savia_request",
    });
    opened.push(request);
    for (const db of [core, auth, request])
      registerDialect(db, postgresDialect);
    return {
      core,
      auth,
      request,
      authDatabase: auth.pool,
      objectPool: core.pool,
      initialize: (authenticate) =>
        withPostgresDeploymentLock(
          options.connectionString ?? options.poolConfig,
          async (client) => {
            await migratePostgres({
              ...options,
              schema: "savia_core",
              directory: resolve(root, "packages/db/postgres"),
              seed: true,
              client,
            });
            await client.query(
              "BEGIN; SET LOCAL search_path TO savia_core, pg_catalog",
            );
            try {
              await ensurePostgresRecordIndexes(client);
              await client.query("COMMIT");
            } catch (error) {
              await client.query("ROLLBACK");
              throw error;
            }
            await client.query("CREATE SCHEMA IF NOT EXISTS savia_request");
            await migratePostgres({
              ...options,
              schema: "savia_request",
              directory: resolve(root, "apps/savia-request/postgres"),
              seed: true,
              client,
            });
            await client.query("CREATE SCHEMA IF NOT EXISTS savia_auth");
            await makeLegacyAuthAccountIssuerOptional(client);
            await authenticate();
          },
        ),
      close: async () => {
        await Promise.all(opened.map((db) => db.close()));
      },
    };
  }
  try {
    const core = new SqliteDatabase(
      resolve(config.dataDirectory, "core.sqlite"),
    );
    opened.push(core);
    const auth = new SqliteDatabase(
      resolve(config.dataDirectory, "auth.sqlite"),
    );
    opened.push(auth);
    const request = new SqliteDatabase(
      resolve(config.dataDirectory, "request.sqlite"),
    );
    opened.push(request);
    return {
      core,
      auth,
      request,
      authDatabase: auth,
      initialize: async (authenticate) => {
        await core.migrate(resolve(root, "packages/db/migrations"));
        await request.migrate(resolve(root, "apps/savia-request/migrations"));
        await authenticate();
      },
      close: async () => {
        for (const db of opened) await db.close();
      },
    };
  } catch (error) {
    for (const db of opened) void db.close();
    throw error;
  }
}
