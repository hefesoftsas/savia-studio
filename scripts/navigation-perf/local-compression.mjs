// Local static fixture only. Never add these files to the application build.
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

export function localCompressionQuality(
  value = process.env.SAVIA_PERF_BROTLI_QUALITY ?? "5",
) {
  if (value !== "5" && value !== "11")
    throw new Error("SAVIA_PERF_BROTLI_QUALITY must be 5 or 11");
  return Number(value);
}

export function compressFixtureAsset(source, quality) {
  const compress = (level) =>
    brotliCompressSync(source, {
      params: { [constants.BROTLI_PARAM_QUALITY]: level },
    });
  const baseline = compress(5);
  // Bound preparation time for thousands of tiny icons and large IDE bundles.
  if (quality === 5 || source.length < 4096 || source.length > 1024 * 1024)
    return baseline;
  const candidate = compress(quality);
  return candidate.length < baseline.length ? candidate : baseline;
}

export async function prepareLocalCompression(directory, quality) {
  const output = await mkdtemp(join(tmpdir(), "savia-perf-br-"));
  async function visit(relative) {
    for (const item of await readdir(join(directory, relative), {
      withFileTypes: true,
    })) {
      const name = join(relative, item.name);
      if (item.isDirectory()) {
        if (resolve(directory, name) !== resolve(output)) await visit(name);
        continue;
      }
      if (!item.isFile() || !/\.(?:m?js|css|html|json|svg|wasm)$/.test(name))
        continue;
      const source = await readFile(join(directory, name));
      if (source.length < 256) continue;
      const encoded = compressFixtureAsset(source, quality);
      if (encoded.length >= source.length) continue;
      if (!brotliDecompressSync(encoded).equals(source))
        throw new Error("Failed to verify " + name);
      const target = join(output, name + ".br");
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, encoded, { flag: "wx" });
    }
  }
  try {
    await visit("");
    return output;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(
    await prepareLocalCompression(
      process.argv[2] ?? "apps/admin/dist",
      localCompressionQuality(),
    ),
  );
