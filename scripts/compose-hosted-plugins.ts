import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { prepareHostedTools } from "./prepare-hosted-tools";

// This runs only after checkout and verification of the approved plugin commit.
// Never resolve or download packages while constructing the hosted release.
const source = resolve(process.argv[2]);
const catalogPath = "packages/release-catalog/package.json";
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const save = (file: string, value: unknown) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const lock = Bun.JSONC.parse(readFileSync("bun.lock", "utf8"));
const libraries = read("deployment/hosted-libraries.lock");
const catalog = read(catalogPath);
const hosted = read(join(source, "hosted", catalogPath));
const root = read("package.json");
const fields = [
  "name",
  "version",
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

function recordWorkspace(dir: string, pkg: Record<string, unknown>) {
  lock.workspaces[dir] = Object.fromEntries(
    fields
      .filter((key) => pkg[key] !== undefined)
      .map((key) => [key, pkg[key]]),
  );
}

for (const [name, pin] of Object.entries(libraries) as [string, string[]][]) {
  if (
    !pin[0].startsWith(name + "@") ||
    pin[1] !== "" ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(pin.at(-1) ?? "")
  ) {
    throw new Error("Expected a pinned public registry artifact");
  }
  // Keep the public dependency graph intact. Scoped overrides for private
  // workspace ranges are selected below.
  lock.packages[name] ??= pin;
}
for (const file of readdirSync("patches")) {
  if (!file.endsWith(".patch")) continue;
  const dependency = file.slice(0, -6).replace("__", "/");
  if (dependency in root.patchedDependencies) continue;
  if (
    !Object.values(libraries).some(
      (pin) => Array.isArray(pin) && pin[0] === dependency,
    )
  )
    throw new Error("Unpinned hosted library patch");
  root.patchedDependencies[dependency] = "patches/" + file;
}
lock.patchedDependencies = root.patchedDependencies;

let count = 0;
for (const name of readdirSync(join(source, "packages"))) {
  const dir = "packages/" + name;
  const manifest = dir + "/package.json";
  if (!existsSync(join(source, manifest))) continue;
  const pkg = read(manifest);
  if (dir in lock.workspaces || pkg.name in lock.packages)
    throw new Error("The hosted release would replace a public workspace");
  // Keep the temporary checkout on the same test runner as the public workspaces.
  if (pkg.devDependencies) delete pkg.devDependencies.vitest;
  if (pkg.scripts?.test)
    pkg.scripts.test = "bun test --isolate --no-env-file --no-install";
  save(manifest, pkg);
  recordWorkspace(dir, pkg);
  lock.packages[pkg.name] = [pkg.name + "@workspace:" + dir];
  for (const [dep, range] of Object.entries({
    ...pkg.dependencies,
    ...pkg.devDependencies,
  }) as [string, string][]) {
    if (range.startsWith("workspace:")) continue;
    const matches = (entry?: string[]) =>
      entry && Bun.semver.satisfies(entry[0].slice(dep.length + 1), range);
    if (matches(lock.packages[dep])) continue;
    if (!matches(libraries[dep]))
      throw new Error("Unpinned hosted library range");
    lock.packages[pkg.name + "/" + dep] = libraries[dep];
  }
  if (Object.hasOwn(hosted.dependencies, pkg.name)) {
    catalog.dependencies[pkg.name] = hosted.dependencies[pkg.name];
    count++;
  }
}
if (!count) throw new Error("First-party release catalog has no dependencies");
prepareHostedTools(source);
save(catalogPath, catalog);
save("package.json", root);
for (const dir of Object.keys(lock.workspaces)) {
  if (dir) recordWorkspace(dir, read(dir + "/package.json"));
}
save("bun.lock", lock);
