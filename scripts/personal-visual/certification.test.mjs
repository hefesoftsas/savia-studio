import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { certifyScreens } from "./certification.mjs";
import { officeRequiredContent } from "./audit.mjs";

test("a screen must load its own intact release, with named controls and a working keyboard action", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "savia-cert-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = "custom.personal-pages",
    version = "2.0.0",
    base = "workspace-modules/" + id + "/" + version;
  const path = join(root, base);
  await mkdir(path, { recursive: true });
  const content = "export const fake = true";
  await writeFile(join(path, "screen.js"), content);
  await writeFile(
    join(path, "manifest.json"),
    JSON.stringify({
      routes: { "/pages/:pageId?": "PagesPage" },
      id,
      version,
      apiVersion: 1,
      assets: [
        {
          name: "screen.js",
          sha256: createHash("sha256").update(content).digest("hex"),
        },
      ],
    }),
  );
  const views = [390, 820, 1440].map((width) => ({
    viewport: { width },
    screen: "pages",
    scenario: "my-pages",
    readyMs: 320,
    assets: ["/" + base + "/manifest.json", "/" + base + "/screen.js"],
    audit: {
      dark: width === 820,
      sidebarVisible: width === 1440,
      controls: 1,
      unnamed: [],
      focus: [{ inside: true, visible: true }],
      action: "Pages options",
    },
    consoleErrors: [],
    failedResponses: [],
    failedRequests: [],
    networkViolations: [],
    unexpectedApiRequests: [],
  }));
  const initial = await certifyScreens(root, views);
  assert(initial.pages.passed);
  assert(!initial.bookings.passed);
  for (const change of [
    (items) => items.pop(),
    (items) =>
      items[0].assets.push(
        "/workspace-modules/custom.personal-bookings/2.0.0/screen.js",
      ),
    (items) => (items[1].audit.dark = false),
    (items) => (items[2].audit.sidebarVisible = false),
    (items) => items[0].audit.unnamed.push({ role: "button" }),
    (items) => (items[0].audit.action = undefined),
    (items) => (items[0].audit.focus[0].visible = false),
    (items) => items[2].networkViolations.push("external"),
  ]) {
    const copy = structuredClone(views);
    change(copy);
    assert.equal((await certifyScreens(root, copy)).pages.passed, false);
  }
  const manifest = JSON.parse(
    await readFile(join(path, "manifest.json"), "utf8"),
  );
  const key = JSON.stringify(JSON.stringify([manifest, "PagesPage"]));
  await mkdir(join(root, "assets"));
  await writeFile(
    join(root, "assets/workspace-registry-01234567.js"),
    "export const bundled = {" + key + ':()=>import("./pages-native.js")};',
  );
  await writeFile(
    join(root, "assets/pages-native.js"),
    "export const PagesPage = true;",
  );
  const nativeViews = views.map((view) => ({
    ...view,
    assets: [view.assets[0]],
    scripts: ["/assets/pages-native.js"],
  }));
  assert.equal((await certifyScreens(root, nativeViews)).pages.passed, true);
  for (const change of [
    (items) => items[0].scripts.pop(),
    (items) => (items[0].scripts[0] = "/assets/wrong.js"),
    (items) => items[1].assets.pop(),
    (items) => items[2].assets.push("/" + base + "/screen.js"),
  ]) {
    const copy = structuredClone(nativeViews);
    change(copy);
    assert.equal((await certifyScreens(root, copy)).pages.passed, false);
  }
  await writeFile(join(path, "screen.js"), "changed");
  assert(
    (await certifyScreens(root, nativeViews)).pages.issues.includes(
      "Asset integrity failure",
    ),
  );
  assert(
    (await certifyScreens(root, views)).pages.issues.includes(
      "Asset integrity failure",
    ),
  );
});

test("Office certifies a release or an independent legacy entry without loading the editor", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "savia-office-cert-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "assets"));
  const legacy = "/assets/office-suite-page-12345678.js";
  await writeFile(join(root, legacy), "export const OfficeSuitePage = true;");
  const views = [390, 820, 1440].map((width) => ({
    viewport: { width },
    screen: "office-suite",
    scenario: "office-suite",
    readyMs: 320,
    assets: [],
    scripts: [legacy],
    editorRequests: [],
    audit: {
      dark: width === 820,
      sidebarVisible: width === 1440,
      controls: 1,
      unnamed: [],
      focus: [{ inside: true, visible: true }],
      content: [...officeRequiredContent],
      officeSearch: true,
      action: { mode: "inline", selected: true, restored: true },
    },
    consoleErrors: [],
    failedResponses: [],
    failedRequests: [],
    networkViolations: [],
    unexpectedApiRequests: [],
  }));
  assert.equal(
    (await certifyScreens(root, views))["office-suite"].passed,
    true,
  );
  for (const change of [
    (v) => v[0].audit.content.pop(),
    (v) => (v[0].audit.officeSearch = false),
    (v) => (v[0].audit.action.restored = false),
    (v) => v[0].scripts.push("/assets/office-12345678.js"),
    (v) => v[0].editorRequests.push("/office/"),
    (v) =>
      v[0].assets.push(
        "/workspace-modules/custom.personal-pages/2.0.0/manifest.json",
      ),
    (v) => v[0].scripts.pop(),
  ]) {
    const copy = structuredClone(views);
    change(copy);
    assert.equal(
      (await certifyScreens(root, copy))["office-suite"].passed,
      false,
    );
  }
  const id = "custom.personal-office-suite",
    version = "2.0.0";
  const base = "/workspace-modules/" + id + "/" + version + "/";
  const dir = join(root, "workspace-modules", id, version);
  await mkdir(dir, { recursive: true });
  const content = "export const fake = true";
  await writeFile(join(dir, "screen.js"), content);
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({
      id,
      version,
      apiVersion: 1,
      routes: { "/office-suite": "OfficeSuitePage" },
      assets: [
        {
          name: "screen.js",
          sha256: createHash("sha256").update(content).digest("hex"),
        },
      ],
    }),
  );
  const modular = views.map((view) => ({
    ...view,
    scripts: [],
    assets: [base + "manifest.json", base + "screen.js"],
  }));
  assert.equal(
    (await certifyScreens(root, modular))["office-suite"].passed,
    true,
  );
  modular[0].assets.push(
    "/workspace-modules/custom.personal-pages/2.0.0/screen.js",
  );
  assert.equal(
    (await certifyScreens(root, modular))["office-suite"].passed,
    false,
  );
});
