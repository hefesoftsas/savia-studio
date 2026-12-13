import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import {
  compressFixtureAsset,
  localCompressionQuality,
  prepareLocalCompression,
} from "./local-compression.mjs";

test("validates the fixture setting and preserves the baseline for small chunks", () => {
  assert.equal(localCompressionQuality("5"), 5);
  assert.equal(localCompressionQuality("11"), 11);
  for (const invalid of ["", "10", "11x", "0"])
    assert.throws(() => localCompressionQuality(invalid));
  const tiny = Buffer.from("export const icon = 'test';".repeat(40));
  assert.deepEqual(
    compressFixtureAsset(tiny, 11),
    compressFixtureAsset(tiny, 5),
  );
});

test("uses the smaller encoding and keeps verified copies outside the application", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "savia-encoding-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, "dist");
  await mkdir(join(dir, "assets"), { recursive: true });
  const data = Buffer.from(
    Array.from(
      { length: 400 },
      (_, i) => "export const feature" + i + " = " + i + ";",
    ).join("\n"),
  );
  await writeFile(join(dir, "assets", "app.js"), data);
  await writeFile(join(dir, "tiny.css"), "a{}");
  await writeFile(join(dir, "image.png"), data);
  await symlink(join(dir, "assets"), join(dir, "alias"), "dir");
  const output = await prepareLocalCompression(dir, 11);
  t.after(() => rm(output, { recursive: true, force: true }));
  assert.deepEqual(await readdir(output), ["assets"]);
  assert.deepEqual(await readdir(join(dir, "assets")), ["app.js"]);
  const br = await readFile(join(output, "assets", "app.js.br"));
  const sizes = [5, 11].map(
    (q) =>
      brotliCompressSync(data, {
        params: { [constants.BROTLI_PARAM_QUALITY]: q },
      }).length,
  );
  assert.equal(br.length, Math.min(...sizes));
  assert.deepEqual(brotliDecompressSync(br), data);
  assert.deepEqual(await readFile(join(dir, "assets", "app.js")), data);
});
