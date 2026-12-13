// Run against the built Admin without credentials or a running API.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { loadPlaywright } from "./measure-navigation.mjs";

const dist = process.argv[2] ?? "apps/admin/dist";
const files = await readdir(join(dist, "assets"));
const encoders = files.filter((file) =>
  /^csv-encoder-[\w-]{8}\.js$/.test(file),
);
assert.equal(encoders.length, 1, "Expected one lazy CSV encoder");
const parsers = files.filter((file) =>
  /^query-filters-[\w-]{8}\.js$/.test(file),
);
assert.equal(parsers.length, 1, "Expected one lazy filter parser");
const validators = files.filter((file) =>
  /^record-validation-[\w-]{8}\.js$/.test(file),
);
assert.equal(validators.length, 1, "Expected one record validator");
const steps = files.filter((file) =>
  /^pwa-install-steps-[\w-]{8}\.js$/.test(file),
);
assert.equal(steps.length, 1, "Expected one install instructions module");
const administration = files.filter((file) =>
  /^administration-[\w-]{8}\.js$/.test(file),
);
assert.equal(administration.length, 1, "Expected one administration catalog");
const providers = files.filter((file) =>
  /^administration-providers-[\w-]{8}\.js$/.test(file),
);
assert.equal(providers.length, 1, "Expected one administration provider entry");
const tenantProviders = files.filter((file) =>
  /^tenant-data-provider-[\w-]{8}\.js$/.test(file),
);
assert.equal(tenantProviders.length, 1, "Expected one shared tenant provider");
const toast = files.filter((file) => /^toast-[\w-]{8}\.js$/.test(file));
assert.equal(toast.length, 1, "Expected one deferred notification renderer");
const navigation = files.filter((file) =>
  /^screen-navigation-icons-[\w-]{8}\.js$/.test(file),
);
assert.equal(navigation.length, 1, "Expected one sidebar icon validator");
const { chromium } = await loadPlaywright();
const browser = await chromium.launch();
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  res.setHeader("Cache-Control", "no-store");
  if (pathname === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end("<!doctype html><title>Offline filters</title>");
  }
  if (!/^\/(?:assets\/)?[\w.-]+$/.test(pathname) || pathname.includes(".."))
    return res.writeHead(404).end();
  try {
    const content = await readFile(join(dist, pathname));
    if (pathname.endsWith(".js"))
      res.setHeader("Content-Type", "text/javascript");
    res.end(content);
  } catch {
    res.writeHead(404).end();
  }
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
  });
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === "activated",
  );
  await context.setOffline(true);
  const csv = await page.evaluate(async (file) => {
    const chunk = await import("/assets/" + file);
    // Rolldown can expose the CommonJS initializer as a single named export.
    const encode = chunk.default ?? Object.values(chunk)[0]();
    return encode([{ id: 1, name: 'López, "Ana"' }]);
  }, encoders[0]);
  assert.equal(csv, 'id,name\n1,"López, ""Ana"""');
  console.log("CSV encoder quoted UTF-8 fields offline on first use.");
  // These imports mount Admin. Verify their cached responses without
  // starting a session in this deliberately empty document.
  for (const file of [
    administration[0],
    providers[0],
    tenantProviders[0],
    toast[0],
  ]) {
    const cached = await page.evaluate(async (file) => {
      const response = await fetch("/assets/" + file);
      return (
        response.ok &&
        response.headers.get("content-type")?.includes("javascript") &&
        (await response.text()).length > 0
      );
    }, file);
    assert.equal(cached, true, "Missing offline asset " + file);
  }
  console.log(
    "Administration translations, providers and notification renderer available offline.",
  );
  const icons = await page.evaluate(async (file) => {
    const chunk = await import("/assets/" + file);
    const { isScreenNavigationIcon } = [chunk, ...Object.values(chunk)].find(
      (entry) => typeof entry?.isScreenNavigationIcon === "function",
    );
    return ["settings-2", "unknown-lucide-name", "../settings"].map((name) =>
      isScreenNavigationIcon(name),
    );
  }, navigation[0]);
  assert.deepEqual(icons, [true, false, false]);
  console.log("Sidebar icon allowlist validated offline on first use.");
  const validation = await page.evaluate(async (file) => {
    // Rolldown may wrap a dynamic entry in a shared chunk namespace.
    const chunk = await import("/assets/" + file);
    const { validateRecord } = [chunk, ...Object.values(chunk)].find(
      (entry) => typeof entry?.validateRecord === "function",
    );
    const object = {
      config: {
        fields: {
          name: { type: "Text", label: "Name", required: true },
        },
      },
    };
    const accepted = validateRecord(object, { name: "Example" });
    const rejected = validateRecord(object, {});
    return {
      name: accepted.data.name,
      errors: accepted.errors,
      rejected: Boolean(rejected.errors.name),
      online: navigator.onLine,
    };
  }, validators[0]);
  assert.deepEqual(validation, {
    name: "Example",
    errors: {},
    rejected: true,
    online: false,
  });
  console.log("First offline record validation accepted and rejected inputs.");
  // The worker must also supply the
  // transitive icon, localization and React dependencies on a cold page.
  assert.equal(
    await page.evaluate(async (file) => {
      const module = await import("/assets/" + file);
      return !navigator.onLine && typeof module.default === "function";
    }, steps[0]),
    true,
  );
  console.log("Install instructions imported offline on first use.");
  const result = await page.evaluate(async (file) => {
    const { parseFilters } = await import("/assets/" + file);
    const accepted = parseFilters(
      JSON.stringify({
        conditions: [{ field: "stage", op: "eq", value: "Won" }],
      }),
    );
    let rejected = false;
    try {
      parseFilters('{"conditions":[{"field":"stage","op":"unknown"}]}');
    } catch {
      rejected = true;
    }
    return { accepted, rejected, online: navigator.onLine };
  }, parsers[0]);
  assert.deepEqual(result, {
    accepted: {
      logic: "and",
      conditions: [{ field: "stage", op: "eq", value: "Won" }],
    },
    rejected: true,
    online: false,
  });
  console.log(
    "Offline first filter accepted valid conditions and rejected an unknown operator.",
  );
} finally {
  server.close();
  server.closeAllConnections();
  await browser.close();
}
