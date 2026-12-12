import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildPersonalModule, modules } from "./personal-modules.mjs";

for (const id of Object.keys(modules))
  test("isolated workspace module: " + id, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "savia-screen-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { files, manifest, inputs } = await buildPersonalModule(id);
    const ownership = {
      bookings: "bookings",
      pages: "pages",
      companion: "companion-recordings",
      "my-day-widgets": "my-day",
      "personal-integrations": "my-day",
    };
    for (const input of inputs) {
      const owner = ownership[input.match(/^src\/features\/([^/]+)\//)?.[1]];
      if (owner)
        assert.equal(
          owner,
          id,
          id + " bundles another screen through " + input,
        );
    }
    assert(manifest.imports.includes("react"));
    assert(
      !manifest.imports.some((path) =>
        /^@\/features\/(pages|bookings|my-day-widgets|companion)\//.test(path),
      ),
    );
    for (const file of files)
      await writeFile(join(dir, file.name), file.contents);
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ type: "module" }),
    );
    const { createModule } = await import(
      pathToFileURL(join(dir, "screen.js"))
    );
    const host = new Map();
    for (const name of manifest.imports) {
      if (name.startsWith("@/")) host.set(name, {});
      else host.set(name, await import(name));
    }
    const components = createModule((name) => {
      assert(host.has(name), "undeclared import " + name);
      return host.get(name);
    });
    for (const name of [
      ...Object.values(manifest.routes),
      manifest.sidebar,
    ].filter(Boolean))
      assert.equal(typeof components[name], "function");
  });
