import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  amplifyDatabaseConfiguration,
  type AmplifyPgPoolConfig,
} from "../src/database-config";
import { openPostgresDatabase } from "../src/postgres/database";
import {
  migratePostgres,
  withPostgresDeploymentLock,
} from "../src/postgres/migrations";
import { postgresPoolOptions } from "../src/postgres/pool";
import { postgresTestUrl, withPostgresFixture } from "./postgres-fixture";

function connectorConfig(): AmplifyPgPoolConfig {
  return {
    host: "database.example.com",
    port: 5432,
    user: "app",
    database: "savia",
    password: async () => "token",
    ssl: { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  };
}

it("retains the lazy credential provider across pool configurations", async () => {
  const password = vi
    .fn()
    .mockResolvedValueOnce("first")
    .mockResolvedValueOnce("second");
  const database = amplifyDatabaseConfiguration({
    ...connectorConfig(),
    password,
  });
  expect(database.driver).toBe("postgres");
  expect(database.maxConnections).toBe(5);
  expect(password).not.toHaveBeenCalled();
  if (!database.poolConfig) throw new Error("Missing connector configuration.");
  const options = postgresPoolOptions(database);
  expect(options.ssl).toEqual({ rejectUnauthorized: true });
  expect(options.connectionString).toBeUndefined();
  expect(await database.poolConfig.password()).toBe("first");
  expect(await database.poolConfig.password()).toBe("second");
  expect(password).toHaveBeenCalledTimes(2);
});

it("requires verified TLS outside loopback and rejects invalid limits", async () => {
  const config = connectorConfig();
  expect(() => amplifyDatabaseConfiguration({ ...config, ssl: false })).toThrow(
    /TLS/,
  );
  expect(() =>
    amplifyDatabaseConfiguration({
      ...config,
      ssl: { rejectUnauthorized: false },
    }),
  ).toThrow(/TLS/);
  expect(() =>
    amplifyDatabaseConfiguration({ ...config, host: "localhost", ssl: false }),
  ).not.toThrow();
  expect(() =>
    amplifyDatabaseConfiguration({ ...config, host: "postgres", ssl: false }),
  ).toThrow(/TLS/);
  expect(() => amplifyDatabaseConfiguration({ ...config, max: 21 })).toThrow(
    /limits/,
  );
  expect(() => amplifyDatabaseConfiguration({ ...config, port: 0 })).toThrow(
    /configuration/,
  );
  const invalid = amplifyDatabaseConfiguration({
    ...config,
    password: async () => "",
  });
  await expect(invalid.poolConfig!.password()).rejects.toThrow(
    /credential provider/,
  );
});

const live = postgresTestUrl ? describe : describe.skip;
live("Amplify-style PostgreSQL connections", () => {
  it("uses the provider for locks, migrations and schema-specific pools", async () => {
    await withPostgresFixture(async (_fixture, url) => {
      const target = new URL(url);
      const password = vi.fn(async () => decodeURIComponent(target.password));
      const config = amplifyDatabaseConfiguration({
        ...connectorConfig(),
        host: target.hostname,
        port: Number(target.port || 5432),
        user: decodeURIComponent(target.username),
        database: decodeURIComponent(target.pathname.slice(1)),
        password,
        ssl: ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
          target.hostname,
        )
          ? false
          : { rejectUnauthorized: true },
        max: 1,
      });
      if (!config.poolConfig)
        throw new Error("Missing connector configuration.");
      const directory = await mkdtemp(
        join(tmpdir(), "savia-amplify-migration-"),
      );
      const db = openPostgresDatabase({ ...config, schema: "savia_core" });
      const auth = openPostgresDatabase({ ...config, schema: "savia_auth" });
      try {
        await writeFile(
          join(directory, "0001.sql"),
          "CREATE TABLE example(id INTEGER PRIMARY KEY);",
        );
        const options = {
          poolConfig: config.poolConfig,
          schema: "savia_core" as const,
          directory,
          seed: true,
        };
        const results = await Promise.all([
          migratePostgres(options),
          migratePostgres(options),
        ]);
        expect(results.flat()).toEqual(["0001.sql"]);
        expect(
          await db.prepare("SELECT current_schema() AS name").first(),
        ).toEqual({ name: "savia_core" });
        expect(
          await auth.prepare("SELECT current_schema() AS name").first(),
        ).toEqual({ name: "savia_auth" });
        await withPostgresDeploymentLock(config.poolConfig, async (client) => {
          expect((await client.query("SELECT 1 AS ok")).rows[0].ok).toBe(1);
        });
        expect(password.mock.calls.length).toBeGreaterThanOrEqual(4);
      } finally {
        await Promise.all([db.close(), auth.close()]);
        await rm(directory, { recursive: true, force: true });
      }
    });
  }, 120_000);
});
