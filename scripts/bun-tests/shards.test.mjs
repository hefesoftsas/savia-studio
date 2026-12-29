import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

const repo = resolve(import.meta.dir, "../..");

for (const [project, count] of [
  ["apps/admin", 6],
  ["packages/studio-server", 2],
]) {
  test(`${project} runs every discovered file exactly once across its native Bun shards`, () => {
    const directory = resolve(repo, project);
    const { scripts } = JSON.parse(
      readFileSync(join(directory, "package.json")),
    );
    expect(scripts.test).toStartWith("bun test ");
    expect(scripts.test).toContain("--isolate");
    const durations = scripts.test.match(/--timings=(\S+)/)?.[1];
    expect(durations).toBeDefined();
    const timings = resolve(directory, durations);
    const weights = JSON.parse(readFileSync(timings, "utf8"));
    expect(weights.version).toBe(1);
    expect(
      Object.values(weights.files).every((ms) => Number.isFinite(ms) && ms > 0),
    ).toBe(true);

    // Mirror the paths without loading UI or Workers a second time. Include
    // one new file to catch regressions that use a duration file as a list.
    const files = execFileSync("git", ["ls-files", "-z", "--", "."], {
      cwd: directory,
      encoding: "utf8",
    })
      .split("\0")
      .filter((file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file));
    expect(files.length).toBeGreaterThan(count);
    files.push("test/unmeasured-bun-shard-probe.test.ts");
    const fixture = mkdtempSync(join(tmpdir(), "savia-bun-shards-"));
    try {
      for (const file of files) {
        const target = join(fixture, file);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(
          target,
          'import { test } from "bun:test"; test("probe", () => {});\n',
        );
      }
      const scheduled = [];
      for (let index = 1; index <= count; index++) {
        const report = join(fixture, "report.xml");
        execFileSync(
          process.execPath,
          [
            "test",
            "--no-install",
            "--no-env-file",
            "--isolate",
            "--only-failures",
            "--reporter=junit",
            "--reporter-outfile=" + report,
            "--timings=" + timings,
            `--shard=${index}/${count}`,
          ],
          { cwd: fixture, stdio: "pipe" },
        );
        const shard = [
          ...readFileSync(report, "utf8").matchAll(
            /<testsuite\b[^>]* file="([^"]+)"/g,
          ),
        ].map((m) => m[1]);
        expect(shard.length).toBeGreaterThan(0);
        scheduled.push(...shard);
      }
      expect(scheduled.sort()).toEqual(files.sort());
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 60000);
}
