import { mergeConfig } from "vitest/config";
import studioConfig from "../packages/studio-server/vitest.config.ts";
import durations from "./studio-server-test-durations.json" with { type: "json" };
import { weightedTestSequencer } from "./weighted-test-sequencer.mjs";

export default mergeConfig(studioConfig, {
  test: {
    maxWorkers: 2,
    sequence: { sequencer: weightedTestSequencer(durations) },
  },
});
