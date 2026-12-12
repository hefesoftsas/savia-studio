import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { certifyScreens } from "./certification.mjs";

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
    (items) => items[0].audit.unnamed.push({ role: "button" }),
    (items) => (items[0].audit.action = undefined),
    (items) => (items[0].audit.focus[0].visible = false),
    (items) => items[2].networkViolations.push("external"),
  ]) {
    const copy = structuredClone(views);
    change(copy);
    assert.equal((await certifyScreens(root, copy)).pages.passed, false);
  }
  await writeFile(join(path, "screen.js"), "changed");
  assert(
    (await certifyScreens(root, views)).pages.issues.includes(
      "Asset integrity failure",
    ),
  );
});
