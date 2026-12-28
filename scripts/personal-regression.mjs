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
  process.env.PERSONAL_VISUAL_WEB_ROOT = root;
  // Full compatibility reports always include all seven scenarios.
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
const certification =
  process.env.SAVIA_PERSONAL_CERTIFY === "1"
    ? await (
        await import("./personal-visual/certification.mjs")
      ).certifyScreens(root, captures)
    : undefined;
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
  Object.keys(snapshots).length ===
    (process.env.SAVIA_PERSONAL_CERTIFY === "1" ? 21 : 14),
  "Missing captures for the requested viewports",
);
const previous = baselinePath ? (await load(baselinePath)).snapshots : null;
if (baselinePath)
  assert(
    previous && typeof previous === "object",
    "Missing baseline snapshots",
  );
const hashChanges = previous
  ? [...new Set([...Object.keys(previous), ...Object.keys(snapshots)])].filter(
      (name) => previous[name] !== snapshots[name],
    )
  : [];
// Chromium may round antialiasing differently across CPU runs. Keep original
// hashes and compare only verified reference PNGs in a blank browser context.
const changes = [],
  rounding = {};
if (hashChanges.length) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const name of hashChanges) {
      if (!Object.hasOwn(snapshots, name) || !Object.hasOwn(previous, name)) {
        changes.push(name);
        continue;
      }
      const reference = await readFile(resolve(output, "baseline", name)).catch(
        () => null,
      );
      if (
        !reference ||
        createHash("sha256").update(reference).digest("hex") !== previous[name]
      ) {
        changes.push(name);
        continue;
      }
      const actual = await readFile(resolve(output, name));
      const delta = await page.evaluate(
        async (files) => {
          const decode = async (file) => {
            const image = new Image();
            image.src = "data:image/png;base64," + file;
            await image.decode();
            const canvas = new OffscreenCanvas(image.width, image.height);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0);
            return ctx.getImageData(0, 0, image.width, image.height);
          };
          const [a, b] = await Promise.all(files.map(decode));
          if (a.width !== b.width || a.height !== b.height) return null;
          let pixels = 0,
            edges = 0,
            max = 0;
          for (let i = 0; i < a.data.length; i += 4) {
            let diff = 0;
            for (let j = i; j < i + 4; j++)
              diff = Math.max(diff, Math.abs(a.data[j] - b.data[j]));
            if (diff) pixels++;
            max = Math.max(max, diff);
            // Chromium also varies individual edge pixels on rounded audio controls.
            if (diff > 2) edges++;
            if (max > 8 || edges > 8 || pixels > 1500) return null;
          }
          return { pixels, max, edges };
        },
        [reference.toString("base64"), actual.toString("base64")],
      );
      if (delta) rounding[name] = delta;
      else changes.push(name);
    }
  } finally {
    await browser.close();
  }
}
const { stdout } = await promisify(execFile)(process.execPath, [
  resolve(soakBundle),
  process.env.SAVIA_SOAK_SECONDS ?? "60",
]);
const report = {
  certification,
  runner: JSON.parse(stdout),
  snapshots,
  compared: Boolean(previous),
  rounding,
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
for (const [screen, result] of Object.entries(certification ?? {})) {
  console.log(screen, result.passed ? "passed" : result.issues);
  if (!result.passed) process.exitCode = 1;
}
