import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coverageIssues, mergeCoverage, selectProjects } from "./coverage.mjs";
import {
  lineSummary,
  parseLcov,
  sourceInventory,
  writeIndex,
  writeReports,
} from "./bun-tests/coverage-lines.mjs";

const projects = [{ path: "apps/example", hasTests: true }];
const status = (shard, exitCode = 0) => ({
  project: "apps/example",
  shard,
  exitCode,
  hasReport: true,
  hasCoverage: true,
});
const record = (path, hits) =>
  [
    "TN:",
    `SF:${path}`,
    ...hits.map((hit, index) => `DA:${index + 1},${hit}`),
    `LF:${hits.length}`,
    `LH:${hits.filter((hit) => hit > 0).length}`,
    "end_of_record",
    "",
  ].join("\n");
const parse = (text) =>
  parseLcov(text, { root: "/repo", project: "apps/example" });

test("accepts an empty service lane and rejects unknown or missing required groups", () => {
  assert.deepEqual(selectProjects(projects, "service"), []);
  assert.throws(
    () => selectProjects(projects, "servce"),
    /Unknown coverage group/,
  );
  assert.throws(() => selectProjects(projects, ""), /Unknown coverage group/);
  assert.throws(() => selectProjects(projects, "admin"), /No projects found/);
  assert.throws(() => selectProjects([], undefined), /No projects found/);
  assert.deepEqual(
    selectProjects(
      [{ path: "packages/service-example", group: "service" }],
      "service",
    ),
    [{ path: "packages/service-example", group: "service" }],
  );
});

test("a total requires every project and every shard to finish successfully", () => {
  assert.deepEqual(
    coverageIssues(projects, [status("1/2"), status("2/2")]),
    [],
  );
  assert.ok(coverageIssues(projects, [status("1/2")]).length);
  assert.ok(coverageIssues(projects, [status("full", 1)]).length);
  assert.ok(coverageIssues(projects, []).length);
  assert.ok(
    coverageIssues(projects, [{ ...status("full"), hasReport: false }]).length,
  );
  assert.ok(
    coverageIssues(projects, [{ ...status("full"), hasCoverage: false }])
      .length,
  );
  assert.ok(
    coverageIssues(projects, [status("full"), status("1/2"), status("2/2")])
      .length,
  );
  assert.ok(coverageIssues(projects, [status("1/2"), status("1/2")]).length);
  assert.ok(
    coverageIssues([{ ...projects[0], group: "admin" }], [status("1/1")])
      .length,
  );
  assert.deepEqual(
    coverageIssues(
      [{ path: "apps/example", hasTests: false }],
      [{ ...status("full"), hasCoverage: false, noTests: true }],
    ),
    [],
  );
  assert.ok(
    coverageIssues(projects, [
      { ...status("full"), hasCoverage: false, noTests: true },
    ]).length,
  );
});

test("reports from a different source snapshot are rejected", () => {
  const current = { ...status("full"), fingerprint: "current" };
  assert.deepEqual(coverageIssues(projects, [current], "current"), []);
  assert.ok(coverageIssues(projects, [current], "changed-source").length);
  assert.ok(coverageIssues(projects, [status("full")], "current").length);
  assert.ok(
    coverageIssues(projects, [{ ...current, project: "apps/other" }], "current")
      .length,
  );
});

test("merging shards combines line hits and excludes other workspaces and tests", () => {
  const first = parse(
    record("src/example.ts", [1, 0]) +
      record("../other/src/other.ts", [1]) +
      record("src/example.test.ts", [1]),
  );
  const second = parse(record("src/example.ts", [0, 2]));
  const merged = mergeCoverage([first, second]);
  assert.deepEqual(Object.keys(merged.files), ["apps/example/src/example.ts"]);
  assert.deepEqual(merged.files["apps/example/src/example.ts"].lines, {
    1: 1,
    2: 2,
  });
  assert.deepEqual(lineSummary(merged), { total: 2, covered: 2, pct: 100 });
  assert.equal(lineSummary(mergeCoverage([])).pct, null);
});

test("rejects truncated, inconsistent and invalid coverage", () => {
  assert.throws(() => parse(""));
  assert.throws(() => parse("SF:src/example.ts\nDA:1,1\n"));
  assert.throws(() =>
    parse("SF:src/example.ts\nDA:1,1\nLF:1\nLH:0\nend_of_record\n"),
  );
  assert.throws(() =>
    parse("SF:src/example.ts\nDA:1,1\nDA:1,0\nLF:1\nLH:1\nend_of_record\n"),
  );
  assert.throws(() =>
    parse("SF:src/example.ts\nDA:1,1\nLF:1\nLF:1\nLH:1\nend_of_record\n"),
  );
  assert.throws(() =>
    mergeCoverage([
      { version: 1, files: { "../escape.ts": { lines: { 1: 1 } } } },
    ]),
  );
  assert.throws(() =>
    mergeCoverage([
      { version: 1, files: { "apps/example/src/a.ts": { lines: { 1: -1 } } } },
    ]),
  );
});

test("writes line reports and lists unmeasured files without inventing a denominator", () => {
  const root = mkdtempSync(join(tmpdir(), "savia-coverage-test-"));
  try {
    const src = join(root, "apps/example/src");
    mkdirSync(join(src, "generated"), { recursive: true });
    writeFileSync(
      join(src, "example.ts"),
      "const x = '<tag>';\nconst y = 2;\n",
    );
    writeFileSync(join(src, "unmeasured.ts"), "export const y = 1;\n");
    writeFileSync(join(src, "example.test.ts"), "test");
    writeFileSync(join(src, "types.d.mts"), "declare const x: number;");
    writeFileSync(join(src, "generated/code.ts"), "generated");
    const inventory = sourceInventory(root, projects);
    assert.deepEqual(inventory, [
      "apps/example/src/example.ts",
      "apps/example/src/unmeasured.ts",
    ]);
    const report = parseLcov(record("src/example.ts", [1, 0]), {
      root,
      project: "apps/example",
    });
    const output = join(root, "coverage");
    const result = writeReports(output, root, report, inventory);
    writeIndex(output, result, []);
    assert.deepEqual(result.unmeasured, ["apps/example/src/unmeasured.ts"]);
    assert.match(readFileSync(join(output, "lcov.info"), "utf8"), /DA:2,0/);
    assert.match(
      readFileSync(
        join(output, "files/apps/example/src/example.ts.html"),
        "utf8",
      ),
      /&lt;tag&gt;/,
    );
    assert.match(
      readFileSync(join(output, "index.html"), "utf8"),
      /unmeasured.ts/,
    );
    assert.deepEqual(
      JSON.parse(readFileSync(join(output, "coverage-summary.json"), "utf8"))
        .total.lines,
      { total: 2, covered: 1, pct: 50 },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
