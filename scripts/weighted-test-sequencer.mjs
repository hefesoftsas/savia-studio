import { isAbsolute, relative, resolve } from "node:path";

import { BaseSequencer } from "vitest/node";

const DEFAULT_DURATION_MS = 1000;

function relativeTestPath(moduleId, root) {
  const absolutePath = isAbsolute(moduleId)
    ? resolve(moduleId)
    : resolve(root, moduleId);
  const path = relative(root, absolutePath).split("\\").join("/");
  if (!path || path === ".." || path.startsWith("../") || isAbsolute(path)) {
    throw new Error(`Test module is outside the test root: ${moduleId}`);
  }
  return path;
}

/**
 * Assign every input test specification to one deterministic, weighted shard.
 * Weights are advisory: tests without an entry keep the default estimate.
 */
export function assignWeightedShards(
  specifications,
  { shardIndex = 1, shardCount, weights = {}, root },
) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new RangeError("shardCount must be a positive integer");
  }
  if (
    !Number.isInteger(shardIndex) ||
    shardIndex < 1 ||
    shardIndex > shardCount
  ) {
    throw new RangeError("shardIndex must be between 1 and shardCount");
  }

  const paths = new Map();
  for (const specification of specifications) {
    const path = relativeTestPath(specification.moduleId, root);
    if (paths.has(path)) {
      throw new Error(`Duplicate test module: ${path}`);
    }
    const weight = weights[path] ?? DEFAULT_DURATION_MS;
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError(`Invalid duration estimate for ${path}`);
    }
    paths.set(path, { specification, weight });
  }

  const shards = Array.from({ length: shardCount }, () => []);
  const shardWeights = Array.from({ length: shardCount }, () => 0);
  const ordered = [...paths.entries()].sort(
    ([pathA, entryA], [pathB, entryB]) =>
      entryB.weight - entryA.weight ||
      (pathA < pathB ? -1 : pathA > pathB ? 1 : 0),
  );

  for (const [, { specification, weight }] of ordered) {
    let targetIndex = 0;
    for (let index = 1; index < shardCount; index++) {
      if (shardWeights[index] < shardWeights[targetIndex]) {
        targetIndex = index;
      }
    }
    shards[targetIndex].push(specification);
    shardWeights[targetIndex] += weight;
  }

  return { shards, shardWeights };
}

export function weightedTestSequencer(weights) {
  return class WeightedTestSequencer extends BaseSequencer {
    async shard(specifications) {
      const { root, shard } = this.ctx.config;
      const { shards } = assignWeightedShards(specifications, {
        root,
        shardIndex: shard.index,
        shardCount: shard.count,
        weights,
      });
      return shards[shard.index - 1];
    }

    async sort(specifications) {
      // Sharding already put the most expensive files first. Starting those
      // early keeps the last worker from running a long file on its own.
      return this.ctx.config.shard
        ? specifications
        : super.sort(specifications);
    }
  };
}
