// Operator-only publication. Never invoke this from a tenant upload handler.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  existsSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function installWorkspaceModule(archive, approvedSha256, root) {
  const bytes = readFileSync(archive);
  if (bytes.length > 6 * 1024 * 1024 || digest(bytes) !== approvedSha256)
    throw new Error("Workspace module digest not approved");
  const temp = mkdtempSync(join(tmpdir(), "savia-verified-release-"));
  try {
    const snapshot = join(temp, "package.zip");
    writeFileSync(snapshot, bytes, { mode: 0o600 });
    return extract(snapshot, root);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
function extract(archive, root) {
  const read = (name) =>
    execFileSync("unzip", ["-p", resolve(archive), name], {
      maxBuffer: 2 * 1024 * 1024,
    });
  const extension = JSON.parse(read("savia-extension.json"));
  const descriptor = read("workspace/manifest.json");
  const { id, version, apiVersion, assets } = JSON.parse(descriptor);
  if (
    typeof id !== "string" ||
    typeof version !== "string" ||
    !/^custom\.[a-z][a-z0-9-]*$/.test(id) ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    extension.id !== id ||
    extension.version !== version ||
    apiVersion !== 1
  )
    throw new Error("Invalid workspace module identity");
  const files = new Map([["manifest.json", descriptor]]);
  for (const asset of assets) {
    if (
      !["screen.js", "screen.css"].includes(asset.name) ||
      files.has(asset.name)
    )
      throw new Error("Invalid workspace module asset");
    const content = read("workspace/" + asset.name);
    if (digest(content) !== asset.sha256)
      throw new Error("Invalid workspace module asset digest");
    files.set(asset.name, content);
  }
  if (!files.has("screen.js")) throw new Error("Missing workspace module");
  const directory = join(root, "workspace-modules", id);
  mkdirSync(directory, { recursive: true });
  const target = join(directory, version);
  if (existsSync(target)) {
    for (const [name, data] of files)
      if (!readFileSync(join(target, name)).equals(data))
        throw new Error(
          "Workspace module version already exists with different content",
        );
    return target;
  }
  const stage = mkdtempSync(join(directory, ".release-"));
  try {
    for (const [name, data] of files)
      writeFileSync(join(stage, name), data, { mode: 0o644 });
    chmodSync(stage, 0o755);
    renameSync(stage, target);
    return target;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [file, approved, root] = process.argv.slice(2);
  if (!file || !approved || !root)
    throw new Error("Provide ZIP, approved SHA-256 and web root");
  console.log(installWorkspaceModule(file, approved, root));
}
