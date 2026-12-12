// Run inside the offline regression container. Never bind a public interface.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, realpath } from "node:fs/promises";
import { basename, extname, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";

const [webRoot, soakBundle, outputPath, baselinePath] = process.argv.slice(2);
if (!outputPath)
  throw new Error(
    "Expected web root, soak bundle, output directory and optional baseline report.",
  );
const root = await realpath(webRoot);
const output = resolve(outputPath);
await mkdir(output, { recursive: true });
const contentTypes = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const server = createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD")
      return res.writeHead(405).end();
    const path = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    if (/^\/(?:api|v1)(?:\/|$)/.test(path)) return res.writeHead(404).end();
    const file = await realpath(
      resolve(root, extname(path) ? "." + path : "index.html"),
    );
    if (!file.startsWith(root + sep)) return res.writeHead(403).end();
    const bytes = await readFile(file);
    res.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done, reject) =>
  server.once("error", reject).listen(0, "127.0.0.1", done),
);
try {
  process.env.PERSONAL_VISUAL_BASE_URL =
    "http://127.0.0.1:" + server.address().port;
  process.env.PERSONAL_VISUAL_OUTPUT_DIR = output;
  // Full compatibility reports always include all six scenarios.
  delete process.env.PERSONAL_VISUAL_SCENARIOS;
  await import("./personal-visual/capture.mjs");
  if (process.exitCode)
    throw new Error(
      "Review the failed checks in manifest.json before comparing screenshots.",
    );
} finally {
  server.close();
  server.closeAllConnections();
}
const load = async (file) => JSON.parse(await readFile(file, "utf8"));
const { captures } = await load(resolve(output, "manifest.json"));
const snapshots = {};
for (const capture of captures) {
  const name = basename(capture.screenshot);
  assert(!Object.hasOwn(snapshots, name), "Duplicate screenshot");
  assert(!capture.horizontalOverflow, "Horizontal overflow in " + name);
  snapshots[name] = createHash("sha256")
    .update(await readFile(resolve(output, name)))
    .digest("hex");
}
assert(
  Object.keys(snapshots).length === 12,
  "Missing desktop or mobile captures",
);
const previous = baselinePath ? (await load(baselinePath)).snapshots : null;
const changes = previous
  ? [...new Set([...Object.keys(previous), ...Object.keys(snapshots)])].filter(
      (name) => previous[name] !== snapshots[name],
    )
  : [];
const { stdout } = await promisify(execFile)(process.execPath, [
  resolve(soakBundle),
  process.env.SAVIA_SOAK_SECONDS ?? "60",
]);
const report = {
  runner: JSON.parse(stdout),
  snapshots,
  compared: Boolean(previous),
  changes,
};
await writeFile(
  resolve(output, "compatibility.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify({ runner: report.runner, captures: captures.length, changes }),
);
if (changes.length) process.exitCode = 1;
