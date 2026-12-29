import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { releaseRuntimeChanged } from "./preview-release-plan.mjs";
import { isFrontendSourcePath } from "./preview-change-plan.mjs";
const execute = promisify(execFile);
const roles = ["auth", "mcp", "api", "request", "connectors"];
const roots = {
  auth: "apps/auth/src/",
  mcp: "apps/mcp/src/",
  api: "apps/api/src/",
  request: "apps/savia-request/src/",
  connectors: "apps/connector-gateway/src/",
};
// This lane deliberately excludes schema/configuration changes, including schema
// statements embedded in application source. Unreadable source/history means full.
const schema =
  /\b(?:CREATE\s+(?:(?:UNIQUE|TEMP|TEMPORARY|VIRTUAL)\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW)|getMigrations|betterAuth|createBetterAuth|oauthProvider)\b/i;
const rawChangeHeader = /^:(\d{6}) (\d{6}) [a-f\d]{40} [a-f\d]{40} ([A-Z])$/;
const regularFileMode = /^100(?:644|755)$/;
const unreadableSource = /[\0\ufffd]/;

const nonEntrySource =
  /(?:^|\/)(?:index|env|config|schema|migration[^/]*)\.[jt]sx?$/;

function isSafeWorkerSourcePath(path) {
  const role = roles.find((candidate) => path.startsWith(roots[candidate]));
  return Boolean(role && /\.[jt]sx?$/.test(path) && !nonEntrySource.test(path));
}

function isGeneratedOpenApiPaths(path, before, after) {
  return (
    path === "apps/admin/src/api/generated/openapi.ts" &&
    before.startsWith("export interface paths {\n") &&
    after.startsWith("export interface paths {\n")
  );
}

export function classifyPreviewCodeChanges(files) {
  const targets = new Set();
  let frontend = false;
  for (const { path, before, after } of files) {
    if (!releaseRuntimeChanged([path])) continue;
    if (
      before === null ||
      after === null ||
      schema.test(before) ||
      schema.test(after)
    )
      return null;
    // This package also owns the coordinator Durable Object implementation.
    // Updating only its four consumers would leave a mixed coordinator protocol.
    if (path === "packages/backup-gate/index.mjs") return null;
    // This leaf module is imported by both Workers; changes must publish both.
    if (path === "packages/release-catalog/src/assistant-api-client.ts") {
      targets.add("mcp");
      targets.add("api");
      continue;
    }
    if (
      isFrontendSourcePath(path) ||
      isGeneratedOpenApiPaths(path, before, after)
    ) {
      frontend = true;
      continue;
    }
    const role = roles.find((role) => path.startsWith(roots[role]));
    if (!role || !isSafeWorkerSourcePath(path)) return null;
    targets.add(role);
  }
  const selected = roles.filter((role) => targets.has(role));
  if (frontend) {
    if (selected.some((role) => role !== "api" && role !== "mcp")) return null;
    selected.push("pluginEditor", "gateway");
  }
  return selected.length ? selected : null;
}
async function inspectPreviewCodeScope({ base, head, cwd, run = execute }) {
  if (
    ![base, head].every((value) => /^[a-f\d]{40}$/.test(value ?? "")) ||
    base === head
  )
    return null;
  try {
    await run("git", ["merge-base", "--is-ancestor", base, head], { cwd });
    const { stdout } = await run(
      "git",
      ["diff", "--raw", "--no-abbrev", "--no-renames", "-z", base, head, "--"],
      { cwd },
    );
    const entries = stdout.split("\0");
    if (entries.pop() !== "" || entries.length % 2 || stdout.includes("\ufffd"))
      return null;
    const files = [];
    for (let index = 0; index < entries.length; index += 2) {
      const change = rawChangeHeader.exec(entries[index]);
      const path = entries[index + 1];
      if (!change || !path || path.includes(":") || path.startsWith("/"))
        return null;
      if (!releaseRuntimeChanged([path])) continue;
      const [, beforeMode, afterMode, status] = change;
      const safeAddOrDeletePath =
        isFrontendSourcePath(path) || isSafeWorkerSourcePath(path);
      const addedSource =
        status === "A" &&
        beforeMode === "000000" &&
        afterMode === "100644" &&
        safeAddOrDeletePath;
      const deletedSource =
        status === "D" &&
        beforeMode === "100644" &&
        afterMode === "000000" &&
        safeAddOrDeletePath;
      if (
        !addedSource &&
        !deletedSource &&
        (status !== "M" ||
          !regularFileMode.test(beforeMode) ||
          !regularFileMode.test(afterMode))
      )
        return null;
      // Only Git's verified addition/deletion uses an empty counterpart.
      // A failed read for a live side still falls back to full publication.
      const before = addedSource
        ? ""
        : (await run("git", ["show", `${base}:${path}`], { cwd })).stdout;
      const after = deletedSource
        ? ""
        : (await run("git", ["show", `${head}:${path}`], { cwd })).stdout;
      if (unreadableSource.test(before) || unreadableSource.test(after))
        return null;
      files.push({ path, before, after });
    }
    if (!files.length) return { base, head, targets: [] };
    const targets = classifyPreviewCodeChanges(files);
    return targets ? { base, head, targets } : null;
  } catch {
    return null;
  }
}

export async function derivePreviewCodeScope(options) {
  const scope = await inspectPreviewCodeScope(options);
  return scope?.targets.length ? scope : null;
}

export async function needsPreviewFrontendBuild(options) {
  const scope = await inspectPreviewCodeScope(options);
  return !scope || scope.targets.includes("gateway");
}
