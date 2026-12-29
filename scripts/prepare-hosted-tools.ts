import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The approved release contains a standalone packaging project. Convert only
// its disposable checkout, preserving the pinned graph and offline second build.
// Remove this adapter when the approved revision includes its own Bun lockfile.
export function prepareHostedTools(source: string) {
  const entry = join(source, "scripts/assemble-hosted-mcp.mjs");
  if (!existsSync(entry)) return;
  const oldLock = "pnpm-lock.yaml";
  const scripts = [entry];
  const descriptor = readFileSync(entry, "utf8");
  for (const [, script] of descriptor.matchAll(
    /\bnode\("(scripts\/[\w.-]+\.mjs)"/g,
  )) {
    scripts.push(join(source, script));
  }
  const consumers = new Map<string, string>();
  for (const file of new Set(scripts)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes(oldLock) && !text.includes('"pnpm"')) continue;
    if (
      !text.includes(oldLock) ||
      !/execFileSync\(\s*"pnpm",\s*\[\s*"install",\s*"--frozen-lockfile"/.test(
        text,
      )
    ) {
      throw new Error("Unexpected hosted tool installation command");
    }
    consumers.set(
      file,
      text
        .replaceAll(oldLock, "bun.lock")
        .replace(/(execFileSync\(\s*)"pnpm"/, '$1"bun"')
        // The packager links selected host packages alongside its direct
        // dependencies. Hoisting transitives would collide with those links.
        .replace(
          '"--frozen-lockfile"',
          '"--frozen-lockfile", "--linker=isolated"',
        )
        .replace(/\s*"--ignore-workspace",/, ""),
    );
  }
  if (!consumers.size) return;

  const locks = Array.from(
    new Bun.Glob("**/packaging/" + oldLock).scanSync({
      cwd: source,
      onlyFiles: true,
    }),
  );
  if (locks.length !== 1)
    throw new Error("Expected one approved packaging lockfile");
  const project = dirname(join(source, locks[0]));
  const temporary = mkdtempSync(join(tmpdir(), "savia-tool-dependencies-"));
  try {
    for (const name of ["package.json", oldLock])
      copyFileSync(join(project, name), join(temporary, name));
    const result = Bun.spawnSync([process.execPath, "pm", "migrate"], {
      cwd: temporary,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (result.exitCode !== 0)
      throw new Error("Bun could not convert the approved packaging lockfile");
    const previous = Bun.YAML.parse(
      readFileSync(join(temporary, oldLock), "utf8"),
    ) as { packages: Record<string, { resolution: { integrity: string } }> };
    const migrated = Bun.JSONC.parse(
      readFileSync(join(temporary, "bun.lock"), "utf8"),
    );
    const remaining = new Set(Object.keys(previous.packages));
    for (const pin of Object.values(migrated.packages) as string[][]) {
      const integrity = previous.packages[pin[0]]?.resolution?.integrity;
      if (
        !remaining.delete(pin[0]) ||
        !integrity?.startsWith("sha512-") ||
        integrity !== pin.at(-1)
      )
        throw new Error("Hosted package integrity changed during conversion");
    }
    if (remaining.size)
      throw new Error("Hosted package graph changed during conversion");
    copyFileSync(join(temporary, "bun.lock"), join(project, "bun.lock"));
    for (const [file, text] of consumers) writeFileSync(file, text);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
