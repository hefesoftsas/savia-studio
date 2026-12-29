import { mkdtemp, rm, readdir, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { resolve, join, relative } from "node:path";
import { buildWorker, buildExecutor } from "./build";
import { projects, projectConfig, root, type Project } from "./projects";

const [name, ...args] = process.argv.slice(2);
if (!name || !(name in projects)) {
  console.error(
    "Usage: bun scripts/bun-tests/workers/run.ts <project> [--shard=X/Y] [test files...]",
  );
  process.exit(2);
}
const project = name as Project;
const { dir } = projectConfig(project);
const requested: string[] = [];
let shard: { index: number; total: number } | undefined;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--shard" || arg.startsWith("--shard=")) {
    const value = arg === "--shard" ? args[++i] : arg.slice("--shard=".length);
    const match = /^(\d+)\/(\d+)$/.exec(value ?? "");
    if (!match) throw new Error("Expected --shard=X/Y");
    const index = Number(match[1]),
      total = Number(match[2]);
    if (!index || index > total)
      throw new Error("Shard must satisfy 1 <= X <= Y");
    shard = { index, total };
  } else if (arg.startsWith("--")) {
    throw new Error(`Unknown option: ${arg}`);
  } else requested.push(resolve(process.cwd(), arg));
}

async function discover(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (
      entry.isDirectory() &&
      [
        "node_modules",
        ".git",
        ".wrangler",
        ".turbo",
        ".cache",
        "dist",
        "build",
        "coverage",
      ].includes(entry.name)
    )
      continue;
    // Flows container tests run once through the separate test:containers
    // script using bun:test's node:test compatibility.
    if (
      project === "flows-api" &&
      directory === dir &&
      entry.isDirectory() &&
      entry.name === "containers"
    )
      continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await discover(path)));
    } else if (
      entry.isFile() &&
      /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(entry.name)
    ) {
      found.push(path);
    }
  }
  return found;
}
const backupFile = resolve(dir, "test/backup-gate.native.ts");
if (project === "api-backup" && requested.some((file) => file !== backupFile))
  throw new Error("The api-backup project only runs backup-gate.native.ts");
let files =
  project === "api-backup"
    ? [backupFile]
    : requested.length
      ? requested
      : (await discover(dir)).sort();
if (!files.length) throw new Error(`No tests found for ${project}`);
if (shard) {
  const { index, total } = shard;
  files = files.filter((_, i) => i % total === index - 1);
}
if (!files.length)
  throw new Error(
    `No tests selected for ${project}${shard ? ` shard ${shard.index}/${shard.total}` : ""}`,
  );
const temporary = await mkdtemp(join(tmpdir(), "savia-bun-workers-"));
const bundle = join(temporary, "worker.mjs");
try {
  await buildWorker(project, bundle);
  if (project === "flows-api")
    await buildExecutor(join(temporary, "executor.mjs"));
  const parallelism = Math.max(
    1,
    Math.min(8, Number(process.env.SAVIA_BUN_WORKERS_PARALLELISM) || 4),
  );
  let cursor = 0;
  let failures = 0;
  await Promise.all(
    Array.from({ length: Math.min(parallelism, files.length) }, async () => {
      while (cursor < files.length) {
        const file = files[cursor++];
        const coverage = process.env.SAVIA_BUN_COVERAGE_DIR;
        const coverageArgs: string[] = [];
        if (coverage) {
          const id = createHash("sha256")
            .update(relative(root, file))
            .digest("hex")
            .slice(0, 20);
          const directory = resolve(coverage, project, id);
          await mkdir(directory, { recursive: true });
          coverageArgs.push(
            "--coverage",
            "--coverage-reporter=lcov",
            `--coverage-dir=${directory}`,
          );
        }
        const proc = Bun.spawn(
          [
            process.execPath,
            "test",
            "--no-env-file",
            "--no-install",
            "--isolate",
            "--preload",
            resolve(root, "scripts/bun-tests/workers/preload.ts"),
            "--timeout",
            "60000",
            ...coverageArgs,
            file,
          ],
          {
            cwd: dir,
            env: {
              ...process.env,
              SAVIA_BUN_WORKERS_PROJECT: project,
              SAVIA_BUN_WORKERS_BUNDLE: bundle,
              SAVIA_BUN_WORKERS_FILE: file,
            },
            stdout: "inherit",
            stderr: "inherit",
          },
        );
        if ((await proc.exited) !== 0) failures++;
      }
    }),
  );
  if (failures)
    throw new Error(`${failures} Workers test files failed in ${project}`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
