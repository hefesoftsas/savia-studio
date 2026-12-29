import { runPulumiProbe } from "./run-pulumi-probe.mjs";
import test from "node:test";

test("compiled runtime resource preserves Pulumi's registered output properties", async () => {
  await runPulumiProbe("registerResource");
});
