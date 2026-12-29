import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkResponsiveUtilities,
  measureSpaBuild,
} from "./measure-spa-build.mjs";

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
      "assets/savia-request-page-12345678.js": 'import "./shared.js";',
      "assets/savia-request-workspace-12345678.js":
        'import "./shared.js"; import("./optional.js");',
      "assets/office-suite-page-12345678.js":
        'import "./shared.js"; export const load = () => import("./optional.js");',
      "assets/pages-page-12345678.js":
        'import "./shared.js"; export const load = () => import("./editor-12345678.js");',
      "assets/editor-12345678.js": "export const editor = true;",
      "assets/studio-page-12345678.js": 'import "./shared.js";',
      "assets/app-ZYXWVUTS.js": 'import "./studio-workspace-12345678.js";',
      "assets/studio-workspace-12345678.js": "export const messages = {};",
      "assets/records-12345678.js": 'import("./automation-12345678.js");',
      "assets/workspace-runtime-12345678.js": 'import "./shared.js";',
      "assets/automation-12345678.js": "export const full = {};",
      "assets/app-store-12345678.js": "export const icon = {};",
      "assets/public-form-page-12345678.js":
        'import "./shared.js"; import("./optional.js");',
      "assets/registration-page-12345678.js": 'import "./shared.js";',
      "assets/public-form-submission-12345678.js": 'import "./optional.js";',
      "assets/main.js.gz": "sidecar",
    };
    for (const [name, content] of Object.entries(files))
      await writeFile(join(root, name), content);
    const result = await measureSpaBuild(root);
    assert.deepEqual(result.publicEntries, [
      "assets/public-form-page-12345678.js",
      "assets/registration-page-12345678.js",
    ]);
    assert.deepEqual(
      result.publicRoutes.assets.map(({ name }) => name),
      [
        "assets/public-form-page-12345678.js",
        "assets/registration-page-12345678.js",
        "assets/shared.js",
      ],
    );
    assert.equal(result.sidecars.bytes, 7);
    assert.equal(result.originals.files, 24);
    assert.equal(result.published.files, 25);
    assert.equal(result.boot.requests, 3);
    assert.equal(result.studioPage.requests, 6);
    assert.ok(
      !result.studioPage.assets.some(({ name }) =>
        name.includes("workspace-runtime"),
      ),
    );
    assert.equal(result.requestHome.requests, 7);
    assert.ok(
      !result.requestHome.assets.some(({ name }) => name.includes("optional")),
    );
    const studio = result.studioRecords.assets.map(({ name }) => name);
    assert.equal(studio.length, 10);
    assert.ok(studio.includes("assets/studio-workspace-12345678.js"));
    assert.ok(!studio.includes("assets/automation-12345678.js"));
    assert.ok(!studio.includes("assets/app-store-12345678.js"));
    const office = result.officeHome.assets.map(({ name }) => name);
    assert.ok(office.includes("assets/office-suite-page-12345678.js"));
    assert.ok(!office.includes("assets/optional.js"));
    assert.equal(result.officeHome.requests, 6);
    const pages = result.pagesHome.assets.map(({ name }) => name);
    assert.ok(pages.includes("assets/pages-page-12345678.js"));
    assert.ok(!pages.includes("assets/editor-12345678.js"));
    assert.equal(result.pagesHome.requests, 6);
    assert.equal(result.privateShell.requests, 5);
    assert.ok(
      result.privateShell.assets.some(
        (asset) => asset.name === "assets/app-styles.css",
      ),
    );
    assert.ok(
      !result.privateShell.assets.some((asset) =>
        asset.name.includes("my-day-page"),
      ),
    );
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
    assert.equal(result.flowsDashboard, undefined);
    await mkdir(join(root, "flows-ui/assets"), { recursive: true });
    for (const [file, contents] of Object.entries({
      "index.html":
        '<script type="module" src="/flows-ui/assets/index.js"></script><link rel="stylesheet" href="./assets/index.css">',
      "assets/index.css": "body { color: blue; }",
      "assets/index.js":
        'import "./shared.js"; const editor = () => import("./editor-page.js");',
      "assets/shared.js": "export const shared = true;",
      "assets/editor-page.js": "export const editor = true;",
    }))
      await writeFile(join(root, "flows-ui", file), contents);
    await writeFile(
      join(root, "assets/savia-flows-page-ABCDEFGH.js"),
      'import "./flows-messages.js";',
    );
    await writeFile(
      join(root, "assets/flows-messages.js"),
      'export const message = "Flows";',
    );
    const withFlows = await measureSpaBuild(root);
    assert.equal(result.flowsHost, undefined);
    assert.equal(
      withFlows.flowsHost.requests,
      result.privateShell.requests + 2,
    );
    assert.ok(
      withFlows.flowsHost.assets.some(
        ({ name }) => name === "assets/flows-messages.js",
      ),
    );
    assert.ok(
      !withFlows.flowsHost.assets.some(({ name }) =>
        name.startsWith("flows-ui/"),
      ),
    );
    assert.deepEqual(
      withFlows.flowsDashboard.assets.map(({ name }) => name),
      [
        "flows-ui/assets/index.css",
        "flows-ui/assets/index.js",
        "flows-ui/assets/shared.js",
      ],
    );
    assert.deepEqual(withFlows.privateShell, result.privateShell);
    await writeFile(
      join(root, "assets/initial-refresh-abcd1234.js"),
      'import "./shared.js";',
    );
    const early = await measureSpaBuild(root);
    assert.equal(early.earlyRefresh.requests, 2);
    assert.deepEqual(early.boot, result.boot);
    for (const key of ["privateShell", "authenticatedMyDay", "studioRecords"])
      assert.equal(early[key].requests, result[key].requests + 1);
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
    ["office-suite", { access: "workspace" }],
  ]) {
    const directory = "workspace-modules/custom.personal-" + key + "/2.0.0/";
    files[directory + "manifest.json"] = JSON.stringify({
      ...meta,
      assets: [{ name: "screen.js" }],
      imports: ["react"],
    });
    files[directory + "screen.js"] = "export function createModule(){}";
    const older = directory.replace("/2.0.0/", "/1.10.0/");
    files[older + "manifest.json"] = files[directory + "manifest.json"];
    files[older + "screen.js"] = "export function createLegacyModule(){}";
  }
  for (const [path, data] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), data);
  }
  const report = await measureSpaBuild(root);
  const assets = report.authenticatedMyDay.assets.map((x) => x.name);
  assert.equal(assets.length, 7);
  assert(!assets.some((name) => name.includes("/1.10.0/")));
  assert.equal(report.privateShell.requests, 2);
  assert.equal(report.officeHome.requests, 5);
  assert(
    report.officeHome.assets.some(({ name }) =>
      name.includes("custom.personal-office-suite/"),
    ),
  );
  assert(!assets.some((name) => name.includes("office-suite")));
  assert.equal(report.pagesHome.requests, 5);
  assert(!report.pagesHome.assets.some(({ name }) => name.includes("my-day")));
  assert(assets.includes("assets/react.js"));
  assert(!assets.some((x) => x.includes("bookings")));
});

test("uses the grid preload and still counts any statically imported records catalog", async () => {
  const root = await mkdtemp(join(tmpdir(), "savia-grid-"));
  try {
    await mkdir(join(root, "assets"));
    const files = {
      "index.html": '<script src="/assets/main.js"></script>',
      "assets/main.js": "export {};",
      "assets/my-day-page-12345678.js": "export {};",
      "assets/app-12345678.js":
        'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/records-12345678.js","assets/grid.css"])))=>i.map(i=>d[i]); const records=()=>preload(()=>import("./records-12345678.js"),__vite__mapDeps([0,1]));',
      "assets/records-12345678.js": 'import "./record-list-12345678.js";',
      "assets/grid.css": "table { color: black }",
      "assets/record-list-12345678.js": "export {};",
      "assets/records-87654321.js": 'import "./record-list-12345678.js";',
    };
    for (const [name, content] of Object.entries(files))
      await writeFile(join(root, name), content);
    const list = async () =>
      (await measureSpaBuild(root)).studioRecords.assets.map((x) => x.name);
    const names = await list();
    assert.ok(names.includes("assets/records-12345678.js"));
    assert.ok(names.includes("assets/grid.css"));
    assert.ok(names.includes("assets/record-list-12345678.js"));
    assert.ok(!names.includes("assets/records-87654321.js"));
    await writeFile(
      join(root, "assets/records-12345678.js"),
      'import "./records-87654321.js";',
    );
    assert.ok((await list()).includes("assets/records-87654321.js"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("charges the exact compiled route, stylesheet and sidebar, or the complete standalone release", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "savia-compiled-metrics-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = "workspace-modules/custom.personal-pages/2.0.0/";
  const release = {
    id: "custom.personal-pages",
    version: "2.0.0",
    apiVersion: 1,
    routes: { "/pages/:pageId?": "PagesPage", "/save-link": "SaveLinkPage" },
    sidebar: "PagesSidebar",
    assets: [{ name: "screen.js", sha256: "a".repeat(64) }],
    imports: ["react"],
  };
  const manifest = directory + "manifest.json";
  const key = (slot) => JSON.stringify(JSON.stringify([release, slot]));
  const files = {
    "index.html": '<script src="/assets/main.js"></script>',
    "assets/main.js": "export {};",
    "assets/my-day-page-12345678.js": "export {};",
    "assets/app-abcdefgh.js": 'import "./workspace-registry-12345678.js";',
    "assets/workspace-registry-12345678.js": [
      'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/entry.js","assets/page.css"])))=>i.map(i=>d[i]);',
      'export const host={"react":()=>import("./legacy.js")};',
      "export const compiled={",
      key("PagesPage") +
        ':()=>preload(()=>import("./entry.js"),__vite__mapDeps([0,1])),',
      key("PagesSidebar") + ':()=>import("./sidebar.js"),',
      key("SaveLinkPage") + ':()=>import("./other.js")};',
    ].join("\n"),
    "assets/entry.js": 'import "./shared.js";',
    "assets/sidebar.js": 'import "./shared.js";',
    "assets/shared.js": "export {};",
    "assets/page.css": ".page{color:inherit}",
    "assets/legacy.js": "export {};",
    "assets/other.js": "export {};",
    [manifest]: JSON.stringify(release),
    [directory + "screen.js"]: "export function createModule(){}",
  };
  for (const [path, data] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), data);
  }
  const report = await measureSpaBuild(root);
  const names = (metric) => metric.assets.map(({ name }) => name);
  const shell = names(report.privateShell);
  assert.equal(shell.length, 3);
  assert.deepEqual(
    names(report.pagesHome),
    [
      ...shell,
      manifest,
      "assets/entry.js",
      "assets/shared.js",
      "assets/page.css",
      "assets/sidebar.js",
    ].sort(),
  );
  assert(names(report.authenticatedMyDay).includes("assets/sidebar.js"));
  assert(!names(report.authenticatedMyDay).includes("assets/entry.js"));
  release.assets[0].sha256 = "b".repeat(64);
  await writeFile(join(root, manifest), JSON.stringify(release));
  assert.deepEqual(
    names((await measureSpaBuild(root)).pagesHome),
    [...shell, manifest, directory + "screen.js", "assets/legacy.js"].sort(),
  );
});

test("a lazy utility sheet must not override the desktop sidebar", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "savia-responsive-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "assets");
  await mkdir(directory);
  const hidden = ".hidden{display:none}";
  const desktop =
    "@media (width>=48rem){.md\\:block{display:block}.md\\:flex{display:flex}}";
  const sheet = (body) => "@layer utilities{" + body + "}";
  for (const file of ["main-1.css", "feature-utilities-2.css"])
    await writeFile(join(directory, file), sheet(hidden + desktop));
  await writeFile(
    join(directory, "editor.css"),
    ".editor .hidden{display:none}",
  );
  const lazy = join(directory, "office-utilities-3.css");
  for (const body of [hidden, desktop + hidden, hidden + desktop + hidden]) {
    await writeFile(lazy, sheet(body));
    await assert.rejects(
      checkResponsiveUtilities(root),
      /sidebar.*office-utilities-3/,
    );
  }
  await writeFile(lazy, sheet(hidden + desktop));
  await checkResponsiveUtilities(root);
});
