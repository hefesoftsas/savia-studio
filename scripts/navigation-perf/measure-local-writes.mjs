// Measure local store contention in a fresh, network-isolated Chromium context.
// Supply two esbuild IIFEs exposing oldStore and newStore respectively.
import { loadPlaywright } from "./measure-navigation.mjs";

const wide = process.argv.includes("--wide");
const manifest = process.argv.includes("--manifest");
const sync = process.argv.includes("--sync");
if ([manifest, wide, sync].filter(Boolean).length > 1)
  throw new Error("Choose one of --sync, --manifest or --wide");
const paths = process.argv
  .slice(2)
  .filter(
    (arg) => arg !== "--wide" && arg !== "--manifest" && arg !== "--sync",
  );
if (paths.length !== 2)
  throw new Error("Expected oldStore and newStore bundle paths");
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const url = "http://127.0.0.1:15186/idb-test";
  await page.route("**/*", (r) =>
    r.request().url() !== url
      ? r.abort()
      : r.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>IndexedDB test</title>",
        }),
  );
  await page.goto(url);
  for (const path of paths) await page.addScriptTag({ path });
  const results = await page.evaluate(
    async ({ wide, manifest, sync }) => {
      const stores = await Promise.all(
        [oldStore, newStore].map((s) => s.openLocalStore(crypto.randomUUID())),
      );
      if (manifest || sync) {
        const results = Array.from({ length: 20 }, () => ({
          before: {},
          after: {},
        }));
        const fields = Object.fromEntries(
          Array.from({ length: 20 }, (_, i) => [
            "field" + i,
            { type: "Textbox", label: "Field " + i },
          ]),
        );
        try {
          for (const size of [1, 100, 500]) {
            const definitions = Array.from({ length: size }, (_, i) => ({
              name: "items_" + i,
              capability: "read-write",
              schemaVersion: 1,
              object: {
                name: "items_" + i,
                label: "Items " + i,
                config: { fields },
              },
            }));
            const body = JSON.stringify({
              collections: definitions.map((definition) => ({
                ...definition,
                latestSequence: 42,
              })),
            });
            const transport = async (path) => {
              if (path !== "/api/local-sync/manifest")
                throw Error("Unexpected request: " + path);
              return new Response(body);
            };
            if (sync) {
              const cursor = btoa(JSON.stringify({ sequence: 42 }));
              for (const store of stores) {
                await store.refreshManifest(definitions);
                await store.db.syncState.bulkPut(
                  definitions.map(({ name }) => ({
                    collection: name,
                    cursor,
                    hydrated: true,
                  })),
                );
              }
            }
            // Warm both databases before timing unchanged snapshots.
            for (let i = -5; i < results.length; i++) {
              for (const k of i % 2 ? [1, 0] : [0, 1]) {
                const start = performance.now();
                if (sync)
                  await [oldStore, newStore][k].syncOnce(stores[k], transport);
                else await stores[k].refreshManifest(definitions);
                const elapsed = performance.now() - start;
                if (i >= 0)
                  results[i][k ? "after" : "before"][`collections${size}Ms`] =
                    elapsed;
              }
            }
            for (const store of stores) {
              if (
                (await store.db.collections.count()) !== size ||
                (await store.db.collections.get("items_" + (size - 1)))?.object
                  .label !==
                  "Items " + (size - 1)
              )
                throw Error("Unexpected local collection manifest");
            }
          }
          return results;
        } finally {
          for (const store of stores) await store.destroy();
        }
      }
      const documents = Array.from({ length: 250 }, (_, i) => ({
        id: String(i),
        name: "Contact " + i,
        _version: 1,
        created_at: wide ? "2026-01-01T12:00:00.000Z" : "",
        updated_at: wide ? "2026-01-02T12:00:00.000Z" : "",
        ...(wide
          ? {
              email: `contact-${i}@example.test`,
              phone: `555-${String(i).padStart(4, "0")}`,
              city: "Bogotá",
              country: "Colombia",
              organization: "Synthetic contacts",
              notes: "Follow up with contact " + i,
              status: "active",
              deleted_at: null,
            }
          : {}),
      }));
      const results = [];
      try {
        for (const s of stores) {
          await s.refreshManifest(
            ["people", "notes"].map((name) => ({
              name,
              object: {
                name,
                config: { fields: { name: { type: "Textbox" } } },
              },
              capability: "read-write",
              schemaVersion: 1,
            })),
          );
          await s.mutate("notes", "create", "pending", { name: "Draft" });
        }
        for (let i = 0; i < 14; i++) {
          const times = [];
          for (const k of i % 2 ? [1, 0] : [0, 1]) {
            const s = stores[k];
            const t = performance.now();
            let last = t;
            let maxGapMs = 0;
            const sample = () => {
              const now = performance.now();
              maxGapMs = Math.max(maxGapMs, now - last);
              last = now;
            };
            const timer = setInterval(sample, 5);
            const pull = s.applyPull("people", {
              documents,
              cursor: String(i),
              hasMore: true,
            });
            await new Promise((r) => setTimeout(r, 1));
            const start = performance.now();
            const save = s.mutate("notes", "create", "n" + i, {
              name: "Saved " + i,
            });
            const [finish, saved] = await Promise.all(
              [pull, save].map((op) => op.then(() => performance.now())),
            );
            clearInterval(timer);
            sample();
            times[k] = {
              maxGapMs,
              pullMs: finish - t,
              saveStartedMs: start - t,
              saveMs: saved - start,
              elapsedMs: saved - t,
            };
            if (
              (await s.get("people", "249"))?.name !== "Contact 249" ||
              (await s.get("notes", "pending"))?.name !== "Draft" ||
              (await s.get("notes", "n" + i))?.name !== "Saved " + i ||
              (await s.db.outbox.count()) !== i + 2
            )
              throw Error("Unexpected state");
          }
          if (i >= 2) results.push({ before: times[0], after: times[1] });
        }
      } finally {
        for (const s of stores) await s.destroy();
      }
      return results;
    },
    { wide, manifest, sync },
  );
  const summary = {};
  for (const build of ["before", "after"]) {
    summary[build] = {};
    for (const key of Object.keys(results[0][build])) {
      const values = results
        .map((pair) => pair[build][key])
        .sort((a, b) => a - b);
      const mid = values.length / 2;
      summary[build][key] = {
        median: (values[mid - 1] + values[mid]) / 2,
        max: values.at(-1),
      };
    }
  }
  console.log(
    JSON.stringify(
      {
        wide,
        ...(sync ? { sync } : {}),
        ...(manifest ? { manifest } : {}),
        summary,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
