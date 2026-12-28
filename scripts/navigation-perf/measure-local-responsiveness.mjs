// Compare two browser bundles on identical replicas without an API or credentials.
// See docs/guides/record-read-performance.md for the build commands.
import { loadPlaywright } from "./measure-navigation.mjs";
const args = process.argv.slice(2, 4);
const flags = process.argv.slice(4);
if (
  args.length !== 2 ||
  flags.some(
    (arg) =>
      !["--dense", "--list-only", "--interactive", "--webkit"].includes(arg),
  ) ||
  (flags.includes("--list-only") && flags.includes("--interactive"))
)
  throw new Error(
    "Expected oldStore and newStore bundle paths followed by optional --webkit, --dense and --list-only or --interactive",
  );
const { chromium, webkit } = await loadPlaywright();
const engine = flags.includes("--webkit") ? webkit : chromium;
const listOnly = flags.includes("--list-only");
const config = {
  runs: listOnly ? 1200 : 20,
  population: 10_000,
  queued: listOnly ? 0 : 2_000,
  dense: flags.includes("--dense"),
  interactive: flags.includes("--interactive"),
  listOnly,
};
const browser = await engine.launch({ headless: true });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const url = "http://127.0.0.1:15186/local-replica";
  await page.route("**/*", (route) =>
    route.request().url() === url
      ? route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Local store timings</title>",
        })
      : route.abort(),
  );
  await page.goto(url);
  for (const path of args) await page.addScriptTag({ path });
  const { results: output, initialLoad } = await page.evaluate(
    async ({ runs, population, queued, dense, listOnly, interactive }) => {
      const versions = [oldStore, newStore];
      // Keep the two bundled Dexie runtimes out of each other's transactions.
      const stores = [];
      for (const v of versions)
        stores.push(await v.openLocalStore(crypto.randomUUID()));
      const relation = {
        type: "Relation",
        label: "Parent",
        config: { relation: "parents", multiple: true },
      };
      const definitions = ["parents", "items"].map((name) => ({
        name,
        capability: "read-write",
        schemaVersion: 1,
        object: {
          name,
          label: name,
          config: {
            fields: {
              name: { type: "Textbox" },
              ...(name === "items" ? { parent: relation } : {}),
              ...(name === "items" && interactive
                ? { stage: { type: "Dropdown" }, amount: { type: "Currency" } }
                : {}),
            },
          },
        },
      }));
      const row = (id, fields = {}) => ({
        id,
        name: "Item " + id,
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
        _version: 1,
        ...fields,
      });
      const child = (i) =>
        row("item" + String(i).padStart(5, "0"), {
          ...(interactive
            ? { stage: i % 2 ? "Open" : "Won", amount: i % 100 }
            : {}),
          parent: dense
            ? ["p0", "p1"]
            : i % 100 === 0
              ? i % 200 === 0
                ? "p0"
                : ["p0", "p1"]
              : i % 10
                ? "p1"
                : ["p1", "p2"],
        });
      const input = Array.from({ length: 250 }, (_, i) => child(i));
      // Warm both engines, then alternate the execution order to limit bias.
      function* trials() {
        for (let i = listOnly ? -10 : -2; i < runs; i++) {
          for (const k of i % 2 ? [1, 0] : [0, 1]) yield [i, k];
        }
      }
      const results = stores.map(() => ({}));
      const initialLoad = [];
      const storageBytes = async () => {
        try {
          return (await navigator.storage.estimate()).usageDetails?.indexedDB;
        } catch {
          // Some browsers only support an origin-wide, rounded estimate.
          return undefined;
        }
      };
      const measure = async (k, op, trial, fn) => {
        const start = performance.now();
        const output = await fn();
        if (trial >= 0) (results[k][op] ??= []).push(performance.now() - start);
        return output;
      };
      async function searchAndSummarize(i, k) {
        const { db } = stores[k];
        const object = definitions[1].object;
        for (const [label, params] of [
          ["field", { searchField: "name" }],
          ["all", {}],
        ]) {
          for (const [suffix, q, total] of [
            ["Search", "item item012", 100],
            ["Refine", "Item item0123", 10],
          ]) {
            const result = await measure(k, label + suffix, i, () =>
              versions[k].queryRecords(
                db,
                "items",
                object,
                new URLSearchParams({ q, ...params }),
              ),
            );
            if (
              result.total !== total ||
              result.data.length !== Math.min(25, total) ||
              result.data.some(
                (r) => !r.name.toLowerCase().includes(q.toLowerCase()),
              )
            )
              throw Error("Search mismatch " + label + suffix);
          }
        }
        const summary = (params = {}) =>
          versions[k].querySummary(
            db,
            "items",
            object,
            new URLSearchParams({
              group: "stage",
              amountField: "amount",
              ...params,
            }),
          );
        for (const method of ["summary", "summaryRepeat", "summaryFiltered"]) {
          const filtered = method === "summaryFiltered";
          const { data } = await measure(k, method, i, () =>
            summary(
              filtered ? { searchField: "name", q: "Item item0123" } : {},
            ),
          );
          if (
            data.reduce((n, b) => n + b.count, 0) !==
              (filtered ? 10 : population + 1) ||
            data.reduce((n, b) => n + b.amount, 0) !==
              (filtered ? 345 : population * 49.5) ||
            data.find((b) => b.value === "Open")?.count !==
              (filtered ? 5 : population / 2)
          )
            throw Error("Summary mismatch " + method);
        }
      }
      try {
        for (const s of stores) {
          await s.refreshManifest(definitions);
          const parents = Array.from({ length: 500 }, (_, i) => row("p" + i));
          await s.applyPull("parents", {
            documents: parents,
            cursor: "parents",
            hasMore: false,
          });
          const bytes = await storageBytes();
          const started = performance.now();
          for (let i = 0; i < population; i += 250)
            await s.applyPull("items", {
              documents: Array.from({ length: 250 }, (_, j) => child(i + j)),
              cursor: String(i),
              hasMore: i + 250 < population,
            });
          const loadMs = Math.round(performance.now() - started);
          const after = await storageBytes();
          initialLoad.push({
            loadMs,
            indexedDbBytes: after >= bytes ? after - bytes : undefined,
          });
          await s.applyPull("items", {
            documents: [row("outgoing", { parent: parents.map((x) => x.id) })],
            cursor: "many",
            hasMore: false,
          });
          await s.mutate(
            "items",
            "update",
            "item00001",
            { name: "My draft" },
            1,
          );
        }
        for (const [i, k] of trials()) {
          const s = stores[k],
            v = versions[k];
          const detail = (name, id, page = 2) =>
            s.db.transaction(
              "r",
              [s.db.records, s.db.syncState, s.db.outbox],
              async () => {
                const states = await s.db.syncState.toArray();
                const hydrated = new Set(
                  states.filter((s) => s.hydrated).map((s) => s.collection),
                );
                return v.queryRecordDetail(
                  s.db,
                  name,
                  id,
                  new URLSearchParams({ page: String(page) }),
                  definitions,
                  hydrated,
                );
              },
            );
          const list = await measure(k, "list", i, () =>
            v.queryRecords(
              s.db,
              "items",
              definitions[1].object,
              new URLSearchParams(),
            ),
          );
          if (
            list.total !== population + 1 ||
            list.data.length !== 25 ||
            list.data[0].name !== "My draft" ||
            list.data[1].id !== "item00000"
          )
            throw Error("List mismatch");
          if (listOnly) continue;
          if (interactive) {
            // Check a small first page before a larger query warms the order.
            const single = await measure(k, "incomingSingle", i, () =>
              detail("parents", "p3", 1),
            );
            const related = single.data.relations[0];
            if (
              related.total !== 1 ||
              related.records.length !== 1 ||
              related.records[0].id !== "outgoing"
            )
              throw Error("Small incoming page mismatch");
            await searchAndSummarize(i, k);
          }
          const a = await measure(k, "incoming", i, () =>
            detail("parents", "p0"),
          );
          const incoming = a.data.relations[0];
          if (
            incoming.total !== (dense ? population : population / 100) + 1 ||
            incoming.records[0].id !== (dense ? "item00020" : "item02000") ||
            incoming.records.length !== 20
          )
            throw Error(
              "Incoming mismatch " +
                JSON.stringify([incoming.total, incoming.records[0]?.id]),
            );
          const next = await measure(k, "incomingNextPage", i, () =>
            detail("parents", "p0", 3),
          );
          const nextPage = next.data.relations[0];
          if (
            nextPage.total !== incoming.total ||
            nextPage.records.length !== 20 ||
            nextPage.records[0].id !== (dense ? "item00040" : "item04000")
          )
            throw Error("Next page mismatch");
          const b = await measure(k, "outgoing", i, () =>
            detail("items", "outgoing"),
          );
          const outgoing = b.data.relations[0];
          if (outgoing.total !== 500 || outgoing.records.length !== 20)
            throw Error("Outgoing mismatch");
          if (interactive) {
            const filter = { searchField: "name", q: "Item item01234" };
            const object = definitions[1].object;
            const [summary, list] = await measure(k, "groupedRefine", i, () =>
              Promise.all([
                v.querySummary(
                  s.db,
                  "items",
                  object,
                  new URLSearchParams({
                    ...filter,
                    group: "stage",
                    amountField: "amount",
                  }),
                ),
                v.queryRecords(
                  s.db,
                  "items",
                  object,
                  new URLSearchParams(filter),
                ),
              ]),
            );
            if (
              summary.data.length !== 1 ||
              summary.data[0].value !== "Won" ||
              summary.data[0].amount !== 34 ||
              summary.data[0].count !== 1 ||
              list.total !== 1 ||
              list.data[0]?.id !== "item01234"
            )
              throw Error("Grouped search mismatch");
            // The indexed equality filter selects 100 of the 10,000 items.
            // Exercise this independently of the unfiltered prefix cache.
            for (const [kind, scope] of [
              ["narrowField", { searchField: "name" }],
              ["narrowAll", {}],
            ]) {
              const params = new URLSearchParams({
                ...scope,
                q: filter.q,
                filters: JSON.stringify({
                  logic: "and",
                  conditions: [{ field: "amount", op: "eq", value: 34 }],
                }),
              });
              const result = await measure(k, kind, i, () =>
                v.queryRecords(s.db, "items", object, params),
              );
              if (result.total !== 1 || result.data[0].id !== "item01234")
                throw Error("Constrained search mismatch " + kind);
            }
          }
          await measure(k, "mixedPull", i, () =>
            s.applyPull("items", {
              documents: input,
              cursor: "mixed" + i,
              hasMore: false,
            }),
          );
          if (
            (await s.get("items", "item00001")).name !== "My draft" ||
            (await s.db.syncState.get("items")).cursor !== "mixed" + i
          )
            throw Error("Lost draft or cursor");
        }
        if (listOnly) return { results, initialLoad };
        const catalog = [
          ...definitions,
          ...Array.from({ length: 100 }, (_, i) => ({
            name: "remote_" + i,
            object: { name: "remote_" + i, config: { fields: {} } },
            capability: "remote",
            schemaVersion: 1,
          })),
        ];
        const link = {
          id: "children",
          sourceObject: "parents",
          targetObject: "items",
          sourceLabel: "Parents",
          targetLabel: "Items",
          storage: "local",
          cardinality: "one-to-many",
        };
        for (const s of stores) {
          if (interactive) await s.refreshManifest(catalog);
          await s.db.outbox.bulkAdd(
            Array.from({ length: queued }, (_, i) => ({
              mutationId: crypto.randomUUID(),
              action: "update",
              collection: "items",
              id: "draft" + i,
              state: "pending",
              sequence: i + 2,
              data: { name: "changed", description: "x".repeat(512) },
              before: row("draft" + i),
            })),
          );
        }
        for (const [i, k] of trials()) {
          const s = stores[k],
            id = "note" + i;
          const snapshot = await measure(k, "syncStatus", i, () =>
            s.syncSnapshot(),
          );
          if (snapshot.status.pending !== queued + 3 + i)
            throw Error("Incorrect pending count");
          const write = await measure(k, "localSave", i, () =>
            s.mutateWithReceipt("parents", "create", id, { name: "A note" }),
          );
          if (
            (await s.get("parents", id))?.name !== "A note" ||
            (await s.db.outbox.get(write.mutationId))?.id !== id
          )
            throw Error("Commit mismatch");
          if (!interactive) continue;
          await measure(k, "catalog", i, () => s.refreshManifest(catalog));
          const mutationId = "bundle" + i;
          const input = {
            record: { data: { name: "Parent" } },
            relations: [
              {
                relationId: link.id,
                rows: Array.from({ length: 100 }, (_, j) => ({
                  data: { name: "Child " + j },
                })),
              },
            ],
          };
          const saved = await measure(k, "bundle", i, () =>
            s.enqueueBundle("parents", input, [link], mutationId),
          );
          await measure(k, "catalogWithBundle", i, () =>
            s.refreshManifest(catalog),
          );
          const entry = await s.db.outbox.get(mutationId);
          const links = await s.db.linkSnapshots.get(["parents", saved.id]);
          if (
            entry?.id !== saved.id ||
            entry.sequence !== snapshot.status.pending + 2 ||
            entry.bundle.members.length !== 101 ||
            links?.groups[0].ids.length !== 100 ||
            (await s.db.outbox.count()) !== snapshot.status.pending + 2
          )
            throw Error("Bundle commit mismatch");
          const keys = entry.bundle.members.map(({ collection, id }) => [
            collection,
            id,
          ]);
          const records = await s.db.records.bulkGet(keys);
          if (
            records.some(
              (r, j) =>
                r?.document.name !== entry.bundle.members[j].document.name,
            )
          )
            throw Error("Bundle projection mismatch");
          const confirmed = records.map(({ document }) => ({
            ...document,
            _version: 1,
          }));
          const receipt = {
            data: confirmed[0],
            related: [{ relationId: link.id, records: confirmed.slice(1) }],
          };
          await measure(k, "bundleAcknowledgement", i, () =>
            s.acknowledgeBundle(entry, receipt),
          );
          if (
            (await s.db.outbox.get(mutationId)) ||
            (await s.db.records.bulkGet(keys)).some(
              (r) => r?.document._version !== 1,
            )
          )
            throw Error("Bundle acknowledgement mismatch");
          // Remove only fixture inserts so the next pair has the same backlog.
          await s.db.records.bulkDelete(keys);
          await s.db.linkSnapshots.delete(["parents", saved.id]);
        }
        for (const s of stores)
          if ((await s.db.outbox.count()) !== queued + runs + 3)
            throw Error("Pending count mismatch");
        return { results, initialLoad };
      } finally {
        for (const s of stores) await s.destroy();
      }
    },
    config,
  );
  const summarize = (metrics) =>
    Object.fromEntries(
      Object.entries(metrics).map(([name, values]) => {
        const sorted = values.toSorted((a, b) => a - b),
          i = sorted.length / 2;
        const median = (sorted[Math.floor(i)] + sorted[Math.ceil(i) - 1]) / 2;
        return [
          name,
          {
            medianMs: Number(median.toFixed(2)),
            p95Ms: Number(
              sorted[Math.ceil(0.95 * sorted.length) - 1].toFixed(2),
            ),
          },
        ];
      }),
    );
  console.log(
    JSON.stringify(
      {
        [engine.name()]: browser.version(),
        ...config,
        initialLoad: { before: initialLoad[0], after: initialLoad[1] },
        before: summarize(output[0]),
        after: summarize(output[1]),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
