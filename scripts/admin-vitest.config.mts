import { mergeConfig } from "vitest/config";
import adminConfig from "../apps/admin/vite.config.ts";
import durations from "./admin-test-durations.json" with { type: "json" };
import { weightedTestSequencer } from "./weighted-test-sequencer.mjs";

export default mergeConfig(adminConfig, {
  test: {
    maxWorkers: 2,
    sequence: { sequencer: weightedTestSequencer(durations) },
  },
});
