import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createVitest } from "vitest/node";

import {
  assignWeightedShards,
  weightedTestSequencer,
} from "./weighted-test-sequencer.mjs";

const root = resolve("/repo/apps/admin");
const spec = (path) => ({ moduleId: resolve(root, path) });
const pathOf = (item) => item.moduleId.slice(root.length + 1);
const shardPaths = (shards) => shards.map((shard) => shard.map(pathOf));

test("assigns the same weighted shards regardless of input order", () => {
  const files = [
    spec("src/b.test.ts"),
    spec("src/a.test.ts"),
    spec("src/c.test.ts"),
  ];
  const options = {
    shardCount: 2,
    weights: {
      "src/a.test.ts": 9000,
      "src/b.test.ts": 6000,
      "src/c.test.ts": 1000,
    },
    root,
  };

  const first = assignWeightedShards(files, options);
  const shuffled = assignWeightedShards([...files].reverse(), options);

  assert.deepEqual(shardPaths(first.shards), shardPaths(shuffled.shards));
  assert.deepEqual(shardPaths(first.shards), [
    ["src/a.test.ts"],
    ["src/b.test.ts", "src/c.test.ts"],
  ]);
});

test("breaks equal-weight ties by relative path and distributes to the lightest shard", () => {
  const files = [
    spec("src/c.test.ts"),
    spec("src/a.test.ts"),
    spec("src/b.test.ts"),
  ];
  const shards = assignWeightedShards(files, {
    shardCount: 2,
    weights: {},
    root,
  }).shards;

  assert.deepEqual(shardPaths(shards), [
    ["src/a.test.ts", "src/c.test.ts"],
    ["src/b.test.ts"],
  ]);
});

test("uses the default estimate for new files and ignores stale duration keys", () => {
  const files = [spec("src/new.test.ts")];
  const { shards, shardWeights } = assignWeightedShards(files, {
    shardCount: 2,
    weights: { "src/removed.test.ts": 999_999 },
    root,
  });

  assert.deepEqual(shardPaths(shards), [["src/new.test.ts"], []]);
  assert.deepEqual(shardWeights, [1000, 0]);
});

test("assigns each original specification exactly once without mutating the input", () => {
  const files = [
    spec("src/a.test.ts"),
    spec("src/b.test.ts"),
    spec("src/c.test.ts"),
  ];
  const original = [...files];
  const shards = assignWeightedShards(files, {
    shardCount: 3,
    weights: {},
    root,
  }).shards;

  assert.deepEqual(files, original);
  assert.deepEqual(shards.flat(), files);
  assert.equal(new Set(shards.flat()).size, files.length);
});

test("validates shard configuration and requires paths inside the package", () => {
  assert.throws(
    () =>
      assignWeightedShards([spec("src/a.test.ts")], {
        shardCount: 0,
        root,
      }),
    /shardCount/,
  );
  assert.throws(
    () =>
      assignWeightedShards([spec("src/a.test.ts")], {
        shardCount: 2,
        shardIndex: 3,
        root,
      }),
    /shardIndex/,
  );
  assert.throws(
    () =>
      assignWeightedShards([{ moduleId: "/repo/apps/api/test.test.ts" }], {
        shardCount: 2,
        root,
      }),
    /outside the test root/,
  );
  assert.throws(
    () =>
      assignWeightedShards([spec("src/a.test.ts"), spec("src/a.test.ts")], {
        shardCount: 2,
        root,
      }),
    /Duplicate test module/,
  );
});

test("rejects invalid estimates and aliases of a discovered file", () => {
  const file = spec("test/file.test.ts");
  for (const value of [0, -1, Infinity, NaN, "200"]) {
    assert.throws(
      () =>
        assignWeightedShards([file], {
          root,
          shardCount: 2,
          weights: { "test/file.test.ts": value },
        }),
      /Invalid duration estimate/,
    );
  }
  assert.throws(
    () =>
      assignWeightedShards([file, { moduleId: "test/./file.test.ts" }], {
        root,
        shardCount: 2,
      }),
    /Duplicate test module/,
  );
});

test("runs the most expensive files first after splitting the package", async () => {
  const Sequencer = weightedTestSequencer({
    "test/short.test.ts": 500,
    "test/slow.test.ts": 6000,
    "test/medium.test.ts": 2200,
    "test/quick.test.ts": 700,
  });
  const studioRoot = resolve("/repo/packages/studio-server");
  const files = ["quick", "medium", "slow", "short"].map((name) => ({
    moduleId: resolve(studioRoot, "test", name + ".test.ts"),
  }));
  const runner = new Sequencer({
    config: { root: studioRoot, shard: { index: 2, count: 2 } },
  });
  const shard = await runner.shard(files);
  assert.deepEqual(await runner.sort(shard), [files[1], files[0], files[3]]);
});

async function discoverTests(root, config) {
  const vitest = await createVitest("test", { root, config, watch: false });
  try {
    const specs = await vitest.globTestSpecifications();
    return { config: vitest.config, specs };
  } finally {
    await vitest.close();
  }
}

for (const [suite, directory, count] of [
  ["admin", "apps/admin", 6],
  ["studio-server", "packages/studio-server", 2],
]) {
  test(`${suite} CI runs each discovered file once with the regular test environment`, async () => {
    const root = fileURLToPath(new URL(`../${directory}`, import.meta.url));
    const regular = await discoverTests(root);
    const { config, specs } = await discoverTests(
      root,
      fileURLToPath(new URL(`./${suite}-vitest.config.mts`, import.meta.url)),
    );
    assert.equal(config.maxWorkers, 2);
    assert.equal(config.isolate, true);
    for (const option of [
      "pool",
      "environment",
      "setupFiles",
      "testTimeout",
      "hookTimeout",
    ]) {
      assert.deepEqual(config[option], regular.config[option], option);
    }

    const weights = JSON.parse(
      readFileSync(
        new URL(`./${suite}-test-durations.json`, import.meta.url),
        "utf8",
      ),
    );
    const { shards } = assignWeightedShards(specs, {
      root,
      shardCount: count,
      weights,
    });
    const scheduled = [];
    for (let index = 1; index <= count; index++) {
      const sequencer = new config.sequence.sequencer({
        config: { root: config.root, shard: { index, count } },
      });
      const selected = await sequencer.shard([...specs].reverse());
      const files = await sequencer.sort(selected);
      assert.ok(files.length > 0);
      assert.deepEqual(
        files.map((file) => file.moduleId),
        shards[index - 1].map((file) => file.moduleId),
      );
      scheduled.push(...files.map((file) => file.moduleId));
    }
    assert.equal(new Set(scheduled).size, scheduled.length);
    assert.deepEqual(
      scheduled.sort(),
      regular.specs.map((file) => file.moduleId).sort(),
    );
  });
}

test("only the Core workspace job runs Studio Shared with two workers", async (t) => {
  const original = process.env.SAVIA_CI_WORKSPACE_TESTS;
  t.after(() => {
    if (original === undefined) delete process.env.SAVIA_CI_WORKSPACE_TESTS;
    else process.env.SAVIA_CI_WORKSPACE_TESTS = original;
  });
  const root = fileURLToPath(
    new URL("../packages/studio-shared", import.meta.url),
  );
  delete process.env.SAVIA_CI_WORKSPACE_TESTS;
  const local = await discoverTests(root);
  process.env.SAVIA_CI_WORKSPACE_TESTS = "true";
  const core = await discoverTests(root);
  assert.equal(local.config.maxWorkers, 1);
  assert.equal(core.config.maxWorkers, 2);
  assert.equal(core.config.isolate, true);
  assert.equal(core.config.environment, "jsdom");
  assert.equal(core.config.pool, local.config.pool);
  assert.deepEqual(
    core.specs.map((s) => s.moduleId).sort(),
    local.specs.map((s) => s.moduleId).sort(),
  );
});
