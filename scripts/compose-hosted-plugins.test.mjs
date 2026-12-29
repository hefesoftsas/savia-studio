import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const component = resolve("scripts/compose-hosted-plugins.ts");
const catalog = "packages/release-catalog/package.json";
const plugin = "packages/demo/package.json";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "savia-hosted-lock-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = (file) => JSON.parse(readFileSync(join(cwd, file), "utf8"));
  const write = (file, value) => {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), JSON.stringify(value));
  };
  const library = [
    "example@2.0.0",
    "",
    {},
    "sha512-" + Buffer.alloc(64).toString("base64"),
  ];
  write("package.json", { patchedDependencies: {} });
  write("bun.lock", {
    workspaces: { "": { name: "savia" }, "packages/release-catalog": {} },
    packages: { example: ["example@1.0.0"] },
  });
  write("deployment/hosted-libraries.lock", { example: library });
  write(catalog, {
    name: "release-catalog",
    dependencies: { existing: "workspace:*" },
  });
  write("approved/hosted/" + catalog, {
    dependencies: { demo: "workspace:*" },
  });
  write("approved/" + plugin, {});
  write(plugin, {
    name: "demo",
    dependencies: { example: "^2.0.0" },
    devDependencies: { vitest: "4.0.0" },
    scripts: { test: "vitest run" },
  });
  mkdirSync(join(cwd, "patches"));
  const run = () =>
    spawnSync("bun", ["--no-install", component, "approved"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, BUN_INSTALL_AUTO: "disable" },
    });
  return { cwd, library, read, write, run };
}

test("adds a pinned workspace without replacing the public dependency graph", (t) => {
  const { read, write, library, run } = fixture(t);
  write("patches/example@2.0.0.patch", "");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const lock = read("bun.lock");
  assert.deepEqual(lock.packages.example, ["example@1.0.0"]);
  assert.deepEqual(lock.packages["demo/example"], library);
  assert.deepEqual(lock.packages.demo, ["demo@workspace:packages/demo"]);
  assert.deepEqual(lock.workspaces["packages/release-catalog"].dependencies, {
    existing: "workspace:*",
    demo: "workspace:*",
  });
  assert.deepEqual(lock.patchedDependencies, {
    "example@2.0.0": "patches/example@2.0.0.patch",
  });
  assert.deepEqual(
    lock.patchedDependencies,
    read("package.json").patchedDependencies,
  );
  assert.equal(
    "vitest" in lock.workspaces["packages/demo"].devDependencies,
    false,
  );
  assert.match(read(plugin).scripts.test, /^bun test /);
});

for (const [scenario, prepare, error] of [
  [
    "a workspace collision",
    ({ write }) => write(plugin, { name: "example" }),
    /replace a public workspace/,
  ],
  [
    "an unknown dependency",
    ({ write }) =>
      write(plugin, { name: "demo", dependencies: { other: "^1.0.0" } }),
    /Unpinned hosted library range/,
  ],
  [
    "an incompatible pin",
    ({ write }) =>
      write(plugin, { name: "demo", dependencies: { example: "^3" } }),
    /Unpinned hosted library range/,
  ],
  [
    "a missing registry integrity",
    ({ write }) =>
      write("deployment/hosted-libraries.lock", { example: ["example@1.0.0"] }),
    /pinned public registry artifact/,
  ],
  [
    "an unexpected patch",
    ({ write }) => write("patches/unknown@1.0.0.patch", ""),
    /Unpinned hosted library patch/,
  ],
  [
    "an empty catalog",
    ({ write }) => write("approved/hosted/" + catalog, { dependencies: {} }),
    /no dependencies/,
  ],
]) {
  test("rejects " + scenario + " before publishing a lockfile", (t) => {
    const state = fixture(t);
    prepare(state);
    const before = state.read("bun.lock");
    const result = state.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, error);
    assert.deepEqual(state.read("bun.lock"), before);
  });
}

test("converts the approved standalone packaging project without executing the installer", (t) => {
  const { cwd, write, run, library } = fixture(t);
  const tools = join(cwd, "approved/scripts");
  mkdirSync(tools);
  const install =
    'execFileSync("pnpm", ["install", "--frozen-lockfile", "--ignore-workspace", "--offline", "--ignore-scripts"]);';
  const consumer = 'const lock = "pnpm-lock.yaml";\n' + install;
  writeFileSync(
    join(tools, "assemble-hosted-mcp.mjs"),
    'node("scripts/local.mjs");\n' + consumer,
  );
  writeFileSync(join(tools, "local.mjs"), consumer);
  writeFileSync(join(tools, "other.mjs"), consumer);
  const project = "approved/material/packaging";
  write(project + "/package.json", {
    name: "fixture",
    dependencies: { example: "2.0.0" },
  });
  writeFileSync(
    join(cwd, project, "pnpm-lock.yaml"),
    [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .:",
      "    dependencies:",
      "      example: {specifier: 2.0.0, version: 2.0.0}",
      "packages:",
      "  example@2.0.0:",
      "    resolution: {integrity: " + library.at(-1) + "}",
      "snapshots:",
      "  example@2.0.0: {}",
      "",
    ].join("\n"),
  );
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const lock = Bun.JSONC.parse(
    readFileSync(join(cwd, project, "bun.lock"), "utf8"),
  );
  assert.deepEqual(lock.packages.example, library);
  for (const file of ["assemble-hosted-mcp.mjs", "local.mjs"]) {
    const text = readFileSync(join(tools, file), "utf8");
    assert.match(text, /execFileSync\("bun"/);
    assert.match(text, /--linker=isolated/);
    assert.match(text, /--offline/);
    assert.match(text, /--frozen-lockfile/);
    assert.match(text, /--ignore-scripts/);
    assert.doesNotMatch(text, /pnpm|--ignore-workspace/);
  }
  assert.equal(readFileSync(join(tools, "other.mjs"), "utf8"), consumer);
});

test("refuses an unrecognized tool invocation from a different release", (t) => {
  const { cwd, run } = fixture(t);
  const tools = join(cwd, "approved/scripts");
  mkdirSync(tools);
  writeFileSync(
    join(tools, "assemble-hosted-mcp.mjs"),
    'execFileSync("pnpm", ["update"]);',
  );
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unexpected hosted tool installation/);
});
