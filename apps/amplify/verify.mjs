import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateHostingManifest } from "@aws-amplifygen3/deployment-manifest";
import { hostingManifest } from "./hosting.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";
import office from "../admin/office-runtime.json" with { type: "json" };

export const output = fileURLToPath(new URL("./dist", import.meta.url));

// Only high-confidence patterns are checked. PEM headers alone occur in
// bundled parsers and are not evidence of a private key.
export function containsCredential(text) {
  return (
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\r\n]{64,}-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(
      text,
    ) ||
    /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/.test(text) ||
    /https?:\/\/[^/\s"<>:@]+:[^/\s"<>@]+@/i.test(text)
  );
}

// https://docs.aws.amazon.com/amplify/latest/userguide/quotas-chapter.html
export function checkQuotas({ files, bytes, largest, computeBytes }) {
  if (
    files > 10_000 ||
    bytes > 1_000_000_000 ||
    largest > 100_000_000 ||
    computeBytes > 512_000_000
  )
    throw new Error(
      "Amplify extraction or compute quota exceeded: " +
        JSON.stringify({ files, bytes, largest, computeBytes }),
    );
}

export async function verify(directory = output) {
  // The backend image parses strict JSON inside the .jsonc file. Keep this
  // check separate from the hosting manifest so an invalid kit fails early.
  const config = JSON.parse(
    await readFile(new URL("./amplify.jsonc", import.meta.url), "utf8"),
  );
  if (
    !config.name ||
    config.deploy?.output_directory !== "dist" ||
    config.backend?.auth?.emailAndPassword?.enabled !== false
  )
    throw new Error("Invalid Amplify deployment or authentication settings.");
  const manifest = validateHostingManifest(
    JSON.parse(
      await readFile(join(directory, "deployment-manifest.json"), "utf8"),
    ),
  );
  assert.deepEqual(
    manifest,
    hostingManifest({
      savia: {
        runtime: "NodeJs-24.x",
        directory: "compute/savia",
        entrypoint: "index.js",
      },
    }),
  );
  const required = new Set([
    "deployment-manifest.json",
    "compute/savia/index.js",
    "compute/savia/app/apps/self-hosted/src/server.mjs",
    "compute/savia/app/apps/self-hosted/src/hook-worker.ts",
    "compute/savia/app/apps/self-hosted/src/emscripten-module.wasm",
    "compute/savia/app/apps/self-hosted/src/shell/index.html",
    "compute/savia/app/packages/db/postgres/0001_initial.sql",
    "compute/savia/app/apps/savia-request/postgres/0001_initial.sql",
    "static/index.html",
    "static/sw.js",
    "static/office/index.html",
    "static/site.webmanifest",
    ...Object.keys(office.files).map(
      (file) => "static/office/runtime/" + office.build + "/" + file,
    ),
  ]);
  const totals = { files: 0, bytes: 0, largest: 0, computeBytes: 0 };
  async function visit(prefix) {
    for (const entry of await readdir(join(directory, prefix), {
      withFileTypes: true,
    })) {
      const name = prefix + entry.name;
      if (
        entry.name.startsWith(".") ||
        /^(?:node_modules|secrets?|credentials)(?:\..*)?$/i.test(entry.name) ||
        /\.(?:pem|key|p12|pfx|sqlite3?|env|map|log|bak|db)$/i.test(
          entry.name,
        ) ||
        (!entry.isDirectory() && !entry.isFile())
      )
        throw new Error("Unexpected deployment entry: " + name);
      if (entry.isDirectory()) {
        await visit(name + "/");
        continue;
      }
      if (name.startsWith("static/") && /\.(?:sql|tsx?|zip)$/i.test(name))
        throw new Error("Server material in public assets: " + name);
      if (/\.(?:js|mjs|ts|html|json|css)$/i.test(name)) {
        const text = await readFile(join(directory, name), "utf8");
        if (containsCredential(text))
          throw new Error(
            "Credential-like content in deployment entry: " + name,
          );
      }
      const { size } = await stat(join(directory, name));
      required.delete(name);
      totals.files++;
      totals.bytes += size;
      totals.largest = Math.max(totals.largest, size);
      if (name.startsWith("compute/")) totals.computeBytes += size;
    }
  }
  await visit("");
  if (required.size)
    throw new Error("Missing deployment files: " + [...required].join(", "));
  checkQuotas(totals);
  for (const [name, asset] of Object.entries(office.files)) {
    const input = createReadStream(
      join(directory, "static/office/runtime", office.build, name),
    );
    const decoded = ["soffice.data", "soffice.wasm"].includes(name)
      ? input.pipe(createGunzip())
      : input;
    const hash = createHash("sha256");
    for await (const chunk of decoded) hash.update(chunk);
    assert.equal(
      hash.digest("hex"),
      asset.sha256,
      "Office checksum mismatch: " + name,
    );
  }
  return totals;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(await verify());
