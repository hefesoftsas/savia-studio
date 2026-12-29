import { expect, it } from "bun:test";
import { env } from "cloudflare:workers";
import { ensureLegacyAccountIssuerOptional } from "../src/legacy-account-issuer";

it("does not recreate an obsolete issuer index after another isolate repairs the account table", async () => {
  const database = env.AUTH_DB;
  await database.batch([
    database.prepare(
      'CREATE TABLE "account" ("id" TEXT PRIMARY KEY, "issuer" TEXT NOT NULL, "accountId" TEXT NOT NULL)',
    ),
    database.prepare(
      'CREATE UNIQUE INDEX "legacy_issuer_idx" ON "account" ("issuer", "accountId")',
    ),
    database.prepare('CREATE INDEX "keep_idx" ON "account" ("accountId")'),
  ]);

  // Pause after the first reader lists the indexes, before it reads the
  // obsolete index's columns. Let a second real D1 repair finish in that gap.
  let interleaved = false;
  const reader = {
    ...database,
    batch: database.batch.bind(database),
    prepare(query: string) {
      const statement = database.prepare(query);
      if (query !== 'PRAGMA index_info("legacy_issuer_idx")') return statement;
      const all = statement.all.bind(statement);
      statement.all = async <T>() => {
        await ensureLegacyAccountIssuerOptional(database);
        interleaved = true;
        return all<T>();
      };
      return statement;
    },
  };
  await ensureLegacyAccountIssuerOptional(reader);
  expect(interleaved).toBe(true);
  const indexes = await database
    .prepare('PRAGMA index_list("account")')
    .all<{ name: string }>();
  const names = indexes.results.map(({ name }) => name);
  expect(names).toContain("keep_idx");
  expect(names).not.toContain("legacy_issuer_idx");
});
