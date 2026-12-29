import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export async function runPulumiProbe(name, input) {
  const script = fileURLToPath(new URL("./pulumi-v8-probes.mjs", import.meta.url));
  await promisify(execFile)("node", [script, name, ...(input ? [JSON.stringify(input)] : [])], {
    timeout: 60000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR },
  });
}
