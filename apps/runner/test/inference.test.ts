import { expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runNativeInference } from "../src/inference";

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "savia-runner-inference-"));
  const helper = join(dir, "helper");
  await writeFile(
    helper,
    `#!${process.execPath}
import { spawn } from "node:child_process";
let input = "";
for await (const part of process.stdin) input += part;
const { operation, args } = JSON.parse(input);
if (operation === "invalid") process.stdout.write("{");
else if (operation === "large") process.stdout.write(Buffer.alloc(4 * 1024 * 1024));
else if (operation === "ok") process.stdout.write(JSON.stringify(args));
else {
  spawn(process.execPath, ["-e", 'const fs = require("node:fs"); setInterval(() => fs.appendFileSync(process.argv[1], "."), 25);', args.marker], { stdio: "ignore" });
  setInterval(() => {}, 1000);
}
`,
    { mode: 0o700 },
  );
  return { dir, helper, marker: join(dir, "marker") };
}

async function waitForMarker(marker: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const content = await readFile(marker, "utf8");
      if (content.length) return;
    } catch {}
    await delay(50);
  }
  throw new Error("Helper descendant did not start");
}

it("bounds and validates helper responses and handles spawn errors", async () => {
  const { dir, helper } = await fixture();
  try {
    expect(await runNativeInference(helper, "ok", { test: 1 })).toEqual({
      test: 1,
    });
    for (const operation of ["invalid", "large"]) {
      await expect(runNativeInference(helper, operation, {})).rejects.toThrow(
        "Native Runner inference failed.",
      );
    }
    await expect(
      runNativeInference(join(dir, "missing"), "ok", {}),
    ).rejects.toThrow("Native Runner inference failed.");
    const invalid: Record<string, unknown> = {};
    invalid.nested = invalid;
    await expect(runNativeInference(helper, "ok", invalid)).rejects.toThrow(
      "Native Runner inference failed.",
    );
    await expect(runNativeInference("invalid\0path", "ok", {})).rejects.toThrow(
      "Native Runner inference failed.",
    );
    const aborted = AbortSignal.abort();
    await expect(runNativeInference(helper, "ok", {}, aborted)).rejects.toThrow(
      "Native Runner inference failed.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

for (const mode of ["timeout", "lease cancellation"] as const) {
  it(`stops the helper and its descendants on ${mode}`, async () => {
    const { dir, helper, marker } = await fixture();
    const controller = new AbortController();
    try {
      // Attach the rejection handler immediately while waiting for the child.
      const outcome = runNativeInference(
        helper,
        "wait",
        { marker },
        controller.signal,
        mode === "timeout" ? 2000 : 10_000,
      ).then(
        () => "unexpected success",
        (error: Error) => error.message,
      );
      await waitForMarker(marker);
      if (mode === "lease cancellation") controller.abort();
      expect(await outcome).toBe("Native Runner inference failed.");
      await delay(100);
      const stopped = await readFile(marker, "utf8");
      await delay(200);
      expect(await readFile(marker, "utf8")).toBe(stopped);
    } finally {
      controller.abort();
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
}
