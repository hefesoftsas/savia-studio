import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measureSpaBuild } from "./measure-spa-build.mjs";

test("measures static startup dependencies once and leaves optional routes out", async () => {
  const root = await mkdtemp(join(tmpdir(), "savia-build-metrics-"));
  try {
    await mkdir(join(root, "assets"));
    const files = {
      "index.html":
        '<script type="module" src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css">',
      "assets/main.js":
        'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/app-abcdefgh.js","assets/app-styles.css","assets/optional.css"])))=>i.map(i=>d[i]); import "./shared.js"; const privateApp=()=>preload(()=>import(`./app-abcdefgh.js`),__vite__mapDeps([0,1])); const later=()=>preload(()=>import("./optional.js"),__vite__mapDeps([2]));',
      "assets/app-styles.css": "body { background: white; }",
      "assets/optional.css": "body { background: red; }",
      "assets/app-abcdefgh.js":
        'import "./shared.js"; console.log("private application");',
      "assets/my-day-page-abcdefgh.js": 'export { value } from "./shared.js";',
      "assets/shared.js": 'export const value = "shared";',
      "assets/optional.js": 'console.log("optional large editor");',
      "assets/main.css": "body { color: black; }",
      "assets/main.js.gz": "sidecar",
    };
    for (const [name, content] of Object.entries(files))
      await writeFile(join(root, name), content);
    const result = await measureSpaBuild(root);
    assert.equal(result.sidecars.bytes, 7);
    assert.equal(result.originals.files, 9);
    assert.equal(result.published.files, 10);
    assert.equal(result.boot.requests, 3);
    assert.equal(result.authenticatedMyDay.requests, 6);
    assert.ok(
      !result.authenticatedMyDay.assets.some((x) =>
        x.name.includes("optional"),
      ),
    );
    assert.equal(
      result.authenticatedMyDay.bytes,
      result.authenticatedMyDay.assets.reduce((n, x) => n + x.bytes, 0),
    );
    assert.ok(result.authenticatedMyDay.gzipBytes > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses to report a payload when an emitted static import is missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "savia-build-missing-"));
  try {
    await mkdir(join(root, "assets"));
    await writeFile(
      join(root, "index.html"),
      '<script src="/assets/main.js"></script>',
    );
    await writeFile(join(root, "assets/main.js"), 'import "./missing.js";');
    await writeFile(
      join(root, "assets/app-abcdefgh.js"),
      'console.log("app");',
    );
    await writeFile(
      join(root, "assets/my-day-page-abcdefgh.js"),
      'console.log("day");',
    );
    await assert.rejects(measureSpaBuild(root), /Missing dependency/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("counts the landing module, sidebar and dynamically shared libraries in the authenticated budget", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "savia-module-metrics-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    "index.html": '<script src="/assets/main.js"></script>',
    "assets/main.js": "export {};",
    "assets/app-abcdefgh.js":
      'export const host={"react":()=>import("./react.js"),"optional":()=>import("./optional.js")};',
    "assets/react.js": "export const react=1;",
  };
  for (const [key, meta] of [
    ["my-day", { access: "landing" }],
    ["pages", { sidebar: "PagesSidebar" }],
    ["bookings", {}],
  ]) {
    const directory = "workspace-modules/custom.personal-" + key + "/2.0.0/";
    files[directory + "manifest.json"] = JSON.stringify({
      ...meta,
      assets: [{ name: "screen.js" }],
      imports: ["react"],
    });
    files[directory + "screen.js"] = "export function createModule(){}";
  }
  for (const [path, data] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), data);
  }
  const report = await measureSpaBuild(root);
  const assets = report.authenticatedMyDay.assets.map((x) => x.name);
  assert.equal(assets.length, 7);
  assert(assets.includes("assets/react.js"));
  assert(!assets.some((x) => x.includes("bookings")));
});
