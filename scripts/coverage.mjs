import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import {
  lcovFiles,
  lineSummary,
  mergeCoverage,
  parseLcov,
  sourceInventory,
  writeIndex,
  writeReports,
} from "./bun-tests/coverage-lines.mjs";

export { mergeCoverage };

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(root, "coverage");
const shardCounts = { admin: 6, api: 3, studio: 2 };
const groups = new Set(["admin", "api", "core", "service", "studio"]);
const digest = (data) => createHash("sha256").update(data).digest("hex");

export function discoverProjects() {
  return ["apps", "packages"]
    .flatMap((base) =>
      readdirSync(join(root, base), { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            existsSync(join(root, base, entry.name, "package.json")) &&
            existsSync(join(root, base, entry.name, "src")),
        )
        .map((entry) => {
          const path = `${base}/${entry.name}`;
          const pkg = JSON.parse(
            readFileSync(join(root, path, "package.json"), "utf8"),
          );
          const group =
            entry.name === "admin"
              ? "admin"
              : entry.name === "api"
                ? "api"
                : entry.name === "studio-server"
                  ? "studio"
                  : entry.name.startsWith("service-")
                    ? "service"
                    : "core";
          return {
            path,
            group,
            hasTests: Boolean(pkg.scripts?.test),
            workers: Boolean(
              pkg.scripts?.test?.includes("scripts/bun-tests/workers/run.ts"),
            ),
          };
        }),
    )
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function sourceFingerprint() {
  const result = spawnSync(
    "git",
    [
      "ls-files",
      "-co",
      "--exclude-standard",
      "-z",
      "--",
      "apps",
      "packages",
      "scripts",
      "patches",
      "assets",
      "infra",
      "store-ports",
      "package.json",
      "bun.lock",
      "bunfig.toml",
      "tsconfig.json",
      ".github/workflows/coverage.yml",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0)
    throw new Error("Cannot fingerprint coverage sources: git ls-files failed");
  const hash = createHash("sha256");
  for (const file of [
    ...new Set(result.stdout.split("\0").filter(Boolean)),
  ].sort()) {
    hash
      .update(file)
      .update("\0")
      .update(
        existsSync(join(root, file))
          ? readFileSync(join(root, file))
          : "<deleted>",
      )
      .update("\0");
  }
  return hash.digest("hex");
}

export function coverageIssues(projects, statuses, fingerprint) {
  const issues = [];
  const known = new Set(projects.map((p) => p.path));
  for (const s of statuses)
    if (!known.has(s.project)) issues.push(`Unexpected project: ${s.project}`);
  for (const project of projects) {
    const { path, group } = project;
    const runs = statuses.filter((s) => s.project === path);
    if (!runs.length) {
      issues.push(`${path}: missing report`);
      continue;
    }
    if (fingerprint && runs.some((s) => s.fingerprint !== fingerprint))
      issues.push(
        `${path}: stale or incompatible source snapshot; rerun coverage`,
      );
    if (
      runs.some(
        (s) =>
          s.exitCode !== 0 ||
          !s.hasReport ||
          (project.hasTests === false
            ? !s.noTests
            : !s.hasCoverage || s.noTests),
      )
    )
      issues.push(`${path}: failed tests or missing coverage`);
    if (runs.length === 1 && runs[0].shard === "full") continue;
    const parts = runs.map((s) => /^(\d+)\/(\d+)$/.exec(s.shard));
    const total = Number(parts[0]?.[2]);
    if (
      !total ||
      (shardCounts[group] && total !== shardCounts[group]) ||
      parts.some(
        (p) =>
          !p ||
          Number(p[2]) !== total ||
          Number(p[1]) < 1 ||
          Number(p[1]) > total,
      ) ||
      runs.length !== total ||
      new Set(parts.map((p) => Number(p?.[1]))).size !== total
    )
      issues.push(`${path}: missing, duplicate, or incompatible shards`);
  }
  return issues;
}

function loadStatus(directory) {
  const status = JSON.parse(
    readFileSync(join(directory, "status.json"), "utf8"),
  );
  const file = join(directory, "coverage-final.json");
  let report;
  try {
    if (existsSync(file)) {
      const contents = readFileSync(file, "utf8");
      if (digest(contents) !== status.reportSha256)
        throw new Error("coverage digest mismatch");
      report = mergeCoverage([JSON.parse(contents)]);
      const prefix = status.project + "/src/";
      if (
        Object.keys(report.files).some(
          (p) => !p.startsWith(prefix) || !existsSync(join(root, p)),
        )
      )
        throw new Error("coverage contains an unknown source file");
    }
  } catch (error) {
    console.error(`${directory}: ${error.message}`);
    report = undefined;
  }
  return {
    status: {
      ...status,
      hasReport: Boolean(report),
      hasCoverage: Boolean(report && lineSummary(report).total),
    },
    report,
  };
}

function report() {
  const raw = join(output, "raw");
  const statuses = [],
    reports = [],
    issues = [];
  const fingerprint = sourceFingerprint();
  for (const name of existsSync(raw) ? readdirSync(raw) : []) {
    const directory = join(raw, name);
    if (!existsSync(join(directory, "status.json"))) {
      issues.push(`${name}: missing status`);
      continue;
    }
    try {
      const loaded = loadStatus(directory);
      statuses.push(loaded.status);
      if (loaded.report && loaded.status.fingerprint === fingerprint)
        reports.push(loaded.report);
    } catch (error) {
      issues.push(`${name}: invalid status (${error.message})`);
    }
  }
  const projects = discoverProjects();
  issues.push(...coverageIssues(projects, statuses, fingerprint));
  const merged = mergeCoverage(reports);
  rmSync(join(output, "files"), { recursive: true, force: true });
  const inventory = sourceInventory(root, projects);
  const result = writeReports(output, root, merged, inventory);
  writeIndex(output, result, issues);
  const { lines } = result.summary.total;
  const linesText = [
    "# Test coverage",
    "",
    issues.length
      ? "**INCOMPLETE / FAILED — these percentages are diagnostic.**"
      : "All expected workspace coverage runs completed successfully.",
    "",
    "Scope: Bun instrumented lines in each owning workspace's loaded `src/` files. Unloaded files have no line map and are reported as unmeasured. Cross-workspace imports are credited only in their owning workspace.",
    "",
    "| Metric | Covered | Total | Coverage |",
    "| --- | ---: | ---: | ---: |",
    `| lines | ${lines.covered} | ${lines.total} | ${lines.pct === null ? "unmeasured" : lines.pct + "%"} |`,
    "",
    `${result.unmeasured.length} source files are unmeasured. Function, statement and branch coverage are unavailable in Bun LCOV and are not estimated.`,
    "",
    "Test files, declarations, generated code, contract scripts, Rust, SQL, and store-ports are outside this scope.",
    "",
    "Open `index.html` for line detail and the unmeasured file list.",
  ];
  if (issues.length)
    linesText.push(
      "",
      "## Incomplete runs",
      "",
      ...issues.map((i) => `- ${i}`),
    );
  writeFileSync(join(output, "summary.md"), linesText.join("\n") + "\n");
  console.log(linesText.join("\n"));
  return issues.length ? 1 : 0;
}

export function selectProjects(projects, group) {
  if (group !== undefined && !groups.has(group))
    throw new Error(`Unknown coverage group: ${group}`);
  const selected = projects.filter(
    (p) => group === undefined || p.group === group,
  );
  if (!selected.length && group !== "service")
    throw new Error(`No projects found for coverage group: ${group ?? "all"}`);
  return selected;
}

function run(values) {
  const projects = selectProjects(discoverProjects(), values.group);
  if (
    values.shard &&
    (!values.group ||
      !/^[1-9]\d*\/[1-9]\d*$/.test(values.shard) ||
      Number(values.shard.split("/")[0]) > Number(values.shard.split("/")[1]))
  )
    throw new Error("Use --group with a valid --shard index/count");
  if (!projects.length) {
    if (values.shard) throw new Error("Cannot shard an empty coverage group");
    console.log(
      "No service workspaces in this checkout; no coverage runs required.",
    );
    return 0;
  }
  if (!values.group) rmSync(output, { recursive: true, force: true });
  const fingerprint = sourceFingerprint();
  const bun = process.versions.bun ? process.execPath : "bun";
  let failed = false;
  for (const project of projects) {
    const shard = values.shard ?? "full";
    const directory = join(
      output,
      "raw",
      `${project.path.replaceAll("/", "-")}-${shard.replace("/", "-of-")}`,
    );
    rmSync(directory, { recursive: true, force: true });
    mkdirSync(directory, { recursive: true });
    const native = join(directory, "native");
    const env = { ...process.env, SAVIA_COVERAGE: "1" };
    const commands = [];
    if (project.hasTests) {
      if (project.workers) {
        env.SAVIA_BUN_COVERAGE_DIR = native;
        commands.push([
          "run",
          "--cwd",
          project.path,
          "test",
          ...(values.shard ? [`--shard=${shard}`] : []),
        ]);
        // The backup gate has one dedicated test file outside the API runner.
        if (
          project.path === "apps/api" &&
          (!values.shard || shard.startsWith("1/"))
        )
          commands.push([
            join(root, "scripts/bun-tests/workers/run.ts"),
            "api-backup",
          ]);
      } else {
        commands.push([
          "run",
          "--cwd",
          project.path,
          "test",
          "--coverage",
          "--coverage-reporter=lcov",
          `--coverage-dir=${native}`,
          "--timeout=60000",
          ...(values.shard ? [`--shard=${shard}`] : []),
        ]);
      }
    }
    console.log(`\nCoverage: ${project.path} (${shard})`);
    let exitCode = 0;
    for (const args of commands) {
      const result = spawnSync(bun, args, {
        cwd: root,
        env,
        stdio: "inherit",
        timeout: 20 * 60 * 1000,
      });
      if (result.error) console.error(result.error.message);
      if (result.status !== 0) exitCode = result.status || 1;
    }
    let reportSha256;
    try {
      const files = lcovFiles(native);
      if (project.hasTests && !files.length)
        throw new Error("Bun produced no LCOV reports");
      const merged = mergeCoverage(
        files.map((file) =>
          parseLcov(readFileSync(file, "utf8"), {
            root,
            project: project.path,
          }),
        ),
      );
      if (project.hasTests && !lineSummary(merged).total)
        throw new Error("Bun produced no owned source line coverage");
      const contents = JSON.stringify(merged);
      writeFileSync(join(directory, "coverage-final.json"), contents);
      reportSha256 = digest(contents);
      rmSync(native, { recursive: true, force: true });
    } catch (error) {
      console.error(`${project.path}: ${error.message}`);
      exitCode ||= 1;
    }
    writeFileSync(
      join(directory, "status.json"),
      JSON.stringify(
        {
          project: project.path,
          shard,
          exitCode,
          fingerprint,
          noTests: !project.hasTests,
          reportSha256,
        },
        null,
        2,
      ),
    );
    failed ||= exitCode !== 0;
  }
  if (!values.group) return report() || Number(failed);
  return Number(failed);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { group: { type: "string" }, shard: { type: "string" } },
    });
    if (positionals.length !== 1 || !["run", "report"].includes(positionals[0]))
      throw new Error(
        "Usage: bun scripts/coverage.mjs run [--group admin|api|core|service|studio] [--shard 1/6] | report",
      );
    process.exitCode = positionals[0] === "report" ? report() : run(values);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
