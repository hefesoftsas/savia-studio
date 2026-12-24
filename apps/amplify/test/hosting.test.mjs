import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostingManifest } from "../hosting.mjs";
import { checkQuotas, containsCredential, verify } from "../verify.mjs";

const manifest = hostingManifest({
  savia: {
    runtime: "NodeJs-24.x",
    directory: "compute/savia",
    entrypoint: "index.js",
  },
});
function route(pathname, method = "GET") {
  return manifest.routes.find(
    (entry) =>
      (!entry.methods || entry.methods.includes(method)) &&
      new RegExp(entry.source).test(pathname),
  );
}

test("same-origin services retain every method and never fall through to the shell", () => {
  for (const path of [
    "/api/auth/get-session",
    "/v1/tenants",
    "/mcp",
    "/mcp/tenant",
    "/s/abc",
    "/.well-known/oauth-authorization-server",
    "/webhooks/whatsapp",
    "/health",
    "/docs",
    "/openapi.json",
    "/companion-downloads.json",
  ]) {
    for (const method of ["GET", "POST", "PATCH", "DELETE", "OPTIONS"])
      assert.deepEqual(
        route(path, method)?.target,
        { kind: "compute", computeName: "savia" },
        path,
      );
  }
  for (const path of [
    "/",
    "/my-day",
    "/auth/callback",
    "/apiary",
    "/mcp-settings",
  ])
    assert.equal(route(path).fallback?.targetUri, "/index.html");
  assert.equal(route("/my-day", "POST"), undefined);
});

test("missing chunks do not masquerade as the SPA and public links have no referrer", () => {
  for (const path of [
    "/assets/broken.js",
    "/.env",
    "/api",
    "/v1",
    "/flows-ui",
    "/downloads/old",
    "/office/missing.js",
    "/workspace-modules/old",
  ])
    assert.equal(route(path).fallback, undefined, path);
  for (const path of [
    "/register",
    "/public/forms/key",
    "/public/pages/demo",
    "/public/quotes/shared",
    "/public/bookings",
  ])
    assert.deepEqual(route(path).headers, {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    });
  assert.equal(route("/sw.js").target.cacheControl, "no-store");
  assert.equal(
    route("/site.webmanifest").headers["Content-Type"],
    "application/manifest+json",
  );
  assert.equal(
    route("/downloads/savia.vsix").headers["Content-Disposition"],
    "attachment",
  );
  assert.match(
    route("/assets/app-Abcd1234.js").target.cacheControl,
    /immutable/,
  );
});

test("Office documents are isolated and only precompressed assets carry gzip headers", () => {
  assert.equal(route("/office/edit").fallback.targetUri, "/office/index.html");
  assert.equal(
    route("/office/index.html").headers["Cross-Origin-Embedder-Policy"],
    "require-corp",
  );
  for (const ext of ["wasm", "data"])
    assert.equal(
      route("/office/runtime/build/soffice." + ext).headers["Content-Encoding"],
      "gzip",
    );
  const pdf = route("/office/runtime/pdfium/pdfium.wasm");
  assert.equal(pdf.headers["Content-Type"], "application/wasm");
  assert.equal(pdf.headers["Content-Encoding"], undefined);
});

test("fails a release when any Amplify deployment budget is exceeded", () => {
  const max = {
    files: 10_000,
    bytes: 1_000_000_000,
    largest: 100_000_000,
    computeBytes: 512_000_000,
  };
  checkQuotas(max);
  for (const [key, value] of Object.entries(max))
    assert.throws(
      () => checkQuotas({ ...max, [key]: value + 1 }),
      /quota exceeded/,
    );
});

test("verification rejects local secrets, symlinks, public SQL, missing files and changed routing", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "savia-amplify-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const document = join(dir, "deployment-manifest.json");
  await writeFile(document, JSON.stringify(manifest));
  await mkdir(join(dir, "static"));
  for (const name of [
    ".env",
    "key.pem",
    "dump.sql",
    "credentials",
    "files.map",
    "link",
  ]) {
    const file = join(dir, "static", name);
    if (name === "link") await symlink(document, file);
    else await writeFile(file, "");
    await assert.rejects(
      verify(dir),
      /Unexpected deployment entry|Server material/,
    );
    await rm(file);
  }
  await assert.rejects(verify(dir), /Missing deployment files/);
  await writeFile(
    document,
    JSON.stringify({ ...manifest, routes: manifest.routes.slice(1) }),
  );
  await assert.rejects(verify(dir), /deep-equal|deeply equal/);
});

test("detect credential material without flagging parser markers", () => {
  const pem = [
    "-----BEGIN ",
    "PRIVATE KEY-----",
    "\n",
    "A".repeat(80),
    "\n",
    "-----END ",
    "PRIVATE KEY-----",
  ].join("");
  assert.equal(containsCredential(pem), true);
  assert.equal(containsCredential("AK" + "IA" + "A".repeat(16)), true);
  assert.equal(
    containsCredential("https://" + "user:password@" + "example.org"),
    true,
  );
  assert.equal(containsCredential("-----BEGIN " + "PRIVATE KEY-----"), false);
});
