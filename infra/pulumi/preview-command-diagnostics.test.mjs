import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { encryptBackup } from "../../scripts/encrypt-flows-backup.mjs";
import { preserveCommandFailure } from "./command-diagnostics.mjs";
import { inspectPreviewCommandFailure } from "./preview-command-diagnostics.mjs";

async function fixture(
  t,
  stderr,
  { executable = "node", operation = "runtime-helper", extraEntry } = {},
) {
  const directory = await mkdtemp(
    join(tmpdir(), "preview-command-diagnostics-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  await preserveCommandFailure({
    directory,
    executable,
    operation,
    error: { code: 1, stderr },
  });
  await extraEntry?.(directory);
  const tar = join(directory, "commands.tar.gz");
  const archive = join(directory, "commands.enc");
  const key = "a".repeat(64);
  execFileSync("tar", ["-czf", tar, "-C", directory, "command-errors"]);
  await encryptBackup(tar, archive, key);
  return { archive, key };
}

test("reports only Cloudflare provider status and codes from Wrangler's API error block", async (t) => {
  const input = await fixture(
    t,
    [
      "Error: outer wrapper [code: 41001]",
      "A request to the Cloudflare API (/accounts/SECRET_ACCOUNT/workers/scripts/SECRET_WORKER/[code: 30000]) failed.",
      "",
      "  provider rejected SECRET_TOKEN containing HTTP 418 and [code: 47123] [code: 10000]",
      "  HTTP 503",
      "    at throwFetchError (file:///private/SECRET_PATH/cli.js:1:2)",
      "Error: unrelated wrapper [code: 52000]",
    ].join("\n"),
    {
      executable: "/private/wrangler",
      operation: "wrangler",
      extraEntry: async (directory) =>
        preserveCommandFailure({
          directory,
          executable: "node",
          operation: "runtime-helper",
          error: {
            code: 1,
            stderr:
              "A request to the Cloudflare API (/unrelated/secret) failed.\n  [code: 99999]",
          },
        }),
    },
  );
  const diagnostics = await inspectPreviewCommandFailure(input);
  assert.deepEqual(diagnostics, [
    {
      category: "CLOUDFLARE_API_REQUEST_FAILED",
      httpStatus: 503,
      providerCodes: [10000],
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify(diagnostics),
    /SECRET_|private|unrelated/i,
  );
});

test("labels a known Preview Worker in a rendered Wrangler failure", async (t) => {
  const input = await fixture(
    t,
    [
      "warning text\n".repeat(6000),
      `\u001b[31m✘ [ERROR]\u001b[0m A request to the Cloudflare API (/accounts/${"a".repeat(32)}/workers/scripts/savia-request-preview/versions) failed.`,
      "",
      "  Provider response text [code: 10013]",
    ].join("\n"),
    { executable: "wrangler", operation: "wrangler" },
  );
  assert.deepEqual(await inspectPreviewCommandFailure(input), [
    {
      category: "CLOUDFLARE_API_REQUEST_FAILED",
      workerRole: "request",
      providerCodes: [10013],
    },
  ]);
});

test("reports only allowlisted D1 status and error codes from an encrypted command failure", async (t) => {
  const input = await fixture(
    t,
    [
      'D1StatementRejected: D1 query failed (409): [{"code":7500,"message":"SECRET SQL AND DATA"}]',
      "    at query (file:///private/path/scripts/apply-d1-migrations.mjs:73:13)",
    ].join("\n"),
  );
  assert.deepEqual(await inspectPreviewCommandFailure(input), [
    { category: "D1_REQUEST_FAILED", httpStatus: 409, providerCodes: [7500] },
  ]);
  await assert.rejects(
    inspectPreviewCommandFailure({ ...input, key: "b".repeat(64) }),
  );
});

test("identifies incomplete batches only by checked-in migration names", async (t) => {
  const known = "0123_companion_runner_linux_credentials.sql";
  for (const filename of [known, "9999_private_data.sql", "../private.sql"]) {
    const input = await fixture(
      t,
      `Error: D1 batch result is incomplete (${filename}).\n    at query (file:///private/path/scripts/apply-d1-migrations.mjs:128:11)`,
    );
    assert.deepEqual(await inspectPreviewCommandFailure(input), [
      {
        category: "D1_RESPONSE_INCOMPLETE",
        ...(filename === known ? { migration: known } : {}),
      },
    ]);
  }
});

test("recognizes migration history mismatches in current and older command failures", async (t) => {
  const messages = [
    "D1 migration history contains migrations missing from this checkout.",
    "Database uses the retired migration history.",
  ];
  for (const message of messages) {
    const input = await fixture(
      t,
      `Error: ${message}\n    at readMigrationHistory (file:///private/path/scripts/apply-d1-migrations.mjs:167:11)`,
    );
    assert.deepEqual(await inspectPreviewCommandFailure(input), [
      { category: "D1_MIGRATION_HISTORY_MISMATCH" },
    ]);
  }
});

test("rejects links even when the archive is encrypted by a valid key", async (t) => {
  const input = await fixture(t, "unrelated", {
    extraEntry: async (directory) =>
      symlink(
        "/private/path",
        join(
          directory,
          "command-errors",
          `${"0".repeat(8)}-0000-0000-0000-000000000000.json`,
        ),
      ),
  });
  await assert.rejects(
    inspectPreviewCommandFailure(input),
    /invalid command diagnostics archive/i,
  );
});
