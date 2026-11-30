import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PLUGIN_ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const AUTH_CI_HELPER_PATHS = new Set([
  "scripts/auth-deployment/worker.mjs",
  "scripts/auth-deployment/worker.test.mjs",
  "scripts/initialize-auth-deployment.mjs",
  "scripts/initialize-auth-deployment.test.mjs",
  "scripts/check-auth-bridge.mjs",
  "scripts/check-auth-bridge.test.mjs",
  ".github/workflows/check-preview-auth.yml",
]);
const CI_CONFIG_PATHS = new Set([
  ".github/workflows/build-vscode-extension.yml",
  ".github/workflows/ci.yml",
  ".github/workflows/codeql.yml",
  ".github/workflows/coverage.yml",
  ".github/workflows/deploy-preview.yml",
  ".github/workflows/inspect-preview-migration-failure.yml",
  ".github/workflows/preview-frontend-warmup.yml",
  ".github/workflows/pulumi.yml",
  "infra/pulumi/environment-workflow.test.mjs",
  "infra/pulumi/preview-command-diagnostics.mjs",
  "infra/pulumi/preview-command-diagnostics.test.mjs",
  "scripts/codeql-plan.mjs",
  "scripts/codeql-plan.test.mjs",
  "scripts/github-workflows.test.mjs",
  "scripts/preview-ci-reuse.mjs",
  "scripts/preview-ci-reuse.test.mjs",
  "scripts/preview-code-release.test.mjs",
  "scripts/preview-release-plan.mjs",
  "scripts/preview-release-plan.test.mjs",
  "scripts/preview-component-evidence.mjs",
  "scripts/preview-component-evidence.test.mjs",
  "scripts/warm-preview-frontend.mjs",
]);

// These helpers execute only in release tooling and are covered by contracts.
const PREVIEW_INFRA_HELPERS = new Set([
  "scripts/preview-code-release.mjs",
  "scripts/preview-code-release.test.mjs",
  "scripts/preview-release-plan.mjs",
  "scripts/preview-release-plan.test.mjs",
  "scripts/preview-change-plan.mjs",
  "scripts/preview-change-plan.test.mjs",
]);

const FRONTEND_TEST_PATH = /^apps\/admin\/src\/.+\.(?:test|spec)\.tsx?$/;
const FRONTEND_TEST_DIRECTORY = /(?:^|\/)(?:test|tests|__tests__|spec|specs)\//;
const FRONTEND_FEATURE_TYPESCRIPT =
  /^apps\/admin\/src\/features\/(?:bookings|pages|tenants)\/[^/.]+\.ts$/;
const REGISTRATION_MESSAGE_TYPESCRIPT =
  /^apps\/admin\/src\/features\/tenant-registration\/(?:tenant-)?registration-messages\.ts$/;
const MY_DAY_WIDGET_TYPESCRIPT =
  /^apps\/admin\/src\/features\/my-day-widgets\/(?:agenda-messages|data|types|widget-messages|use-calendar-sources|use-my-day-bookings|use-my-day-mail|use-my-day-widgets)\.ts$/;
const ADMIN_API_TYPESCRIPT = new Set([
  "apps/admin/src/api/access-control-client.ts",
  "apps/admin/src/api/api-client.ts",
  "apps/admin/src/api/identity-client.ts",
  "apps/admin/src/api/identity-user-data-provider.ts",
  "apps/admin/src/api/personal-integrations-client.ts",
  "apps/admin/src/api/tenant-data-provider.ts",
  "apps/admin/src/api/user-preferences-client.ts",
  "apps/admin/src/features/notifications/client.ts",
  "apps/admin/src/features/studio-engine/api.ts",
  "apps/admin/src/features/companion/client.ts",
]);
const ADMIN_QUERY_TYPESCRIPT = new Set([
  "apps/admin/src/features/notifications/queries.ts",
  "apps/admin/src/queries/query-policy.ts",
  "apps/admin/src/queries/read-state.ts",
]);
const OFFICE_FRONTEND_TYPESCRIPT = new Set([
  "apps/admin/src/features/office-suite/messages.ts",
  "apps/admin/src/features/office/office-engine.ts",
]);
const ADMIN_BROWSER_TYPESCRIPT = new Set([
  "apps/admin/src/components/admin/sidebar-navigation-layout.ts",
  "apps/admin/src/features/studio-engine/plugin-project-session.ts",
]);
const COMPANION_WAV_ENCODER =
  "apps/admin/src/features/companion/wav-encoder.ts";

/** True only for admin UI source that can use the focused frontend CI lane. */
export function isFrontendSourcePath(path) {
  if (
    typeof path !== "string" ||
    !path.startsWith("apps/admin/src/") ||
    FRONTEND_TEST_DIRECTORY.test(path) ||
    /\.(?:test|spec)\.[^/]+$/.test(path)
  ) {
    return false;
  }
  if (/^apps\/admin\/src\/i18n\/.+\.ts$/.test(path)) return true;
  return (
    /^apps\/admin\/src\/.+\.(?:tsx|css)$/.test(path) ||
    FRONTEND_FEATURE_TYPESCRIPT.test(path) ||
    REGISTRATION_MESSAGE_TYPESCRIPT.test(path) ||
    MY_DAY_WIDGET_TYPESCRIPT.test(path) ||
    ADMIN_API_TYPESCRIPT.has(path) ||
    ADMIN_QUERY_TYPESCRIPT.has(path) ||
    OFFICE_FRONTEND_TYPESCRIPT.has(path) ||
    ADMIN_BROWSER_TYPESCRIPT.has(path) ||
    path === COMPANION_WAV_ENCODER
  );
}

function isFrontendCiPath(path) {
  return isFrontendSourcePath(path) || FRONTEND_TEST_PATH.test(path);
}

export function isSelfHostedTypeScriptPath(path) {
  return /^apps\/self-hosted\/(?:src|test)\/.+\.(?:ts|tsx|mts|cts)$/.test(path);
}

function isAssistantApiCiPath(path) {
  return (
    path.startsWith("apps/api/src/assistant/") ||
    /^apps\/api\/test\/[^/]*(?:assistant|mcp)[^/]*\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(
      path,
    ) ||
    path.startsWith("apps/mcp/src/") ||
    path.startsWith("apps/mcp/test/") ||
    path === "packages/release-catalog/src/assistant-api-client.ts" ||
    path === "apps/admin/src/features/assistant/assistant-api.ts" ||
    path === "apps/admin/src/features/assistant/assistant-api.test.ts"
  );
}

function git(args, repo) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "buffer",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function jsonAt(repo, revision, path) {
  const source = git(["show", `${revision}:${path}`], repo).toString("utf8");
  return JSON.parse(source);
}

function compareVersions(left, right) {
  const a = left.match(SEMVER);
  const b = right.match(SEMVER);
  if (!a || !b) return null;
  for (let index = 1; index <= 3; index += 1) {
    const leftPart = BigInt(a[index]);
    const rightPart = BigInt(b[index]);
    if (leftPart < rightPart) return -1;
    if (leftPart > rightPart) return 1;
  }
  return 0;
}

function manifestWithoutVersion(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return null;
  }
  const copy = { ...manifest };
  delete copy.version;
  return JSON.stringify(copy);
}

function pluginDirectory(path) {
  const match = path.match(
    /^(packages\/plugin-[a-z0-9-]+|store-ports\/[a-z0-9-]+)\//,
  );
  return match?.[1] ?? null;
}

function allowedPluginPath(directory, path) {
  const relative = path.slice(directory.length + 1);
  if (relative.startsWith(".")) return false;
  if (relative === "savia-extension.json") return true;
  if (/^(?:src|test|tests|styles|assets|docs)\/(?!\.\.\/).+/.test(relative)) {
    return true;
  }
  if (
    /^[^/]+\.(?:[cm]?[jt]sx?|css)$/.test(relative) &&
    !/(?:^|[.-])(?:config|permissions|schema|manifest|provider|backend|workflow|lock)(?:[.-]|$)/i.test(
      relative,
    )
  ) {
    return true;
  }
  if (/^(?:README|PRODUCT)(?:\.[a-z0-9_-]+)*\.md$/i.test(relative)) return true;
  return false;
}

function flowAffected(path) {
  if (
    path.startsWith("docs/") ||
    path.startsWith("documentation/") ||
    path.startsWith("apps/admin/")
  ) {
    return false;
  }
  const directory = pluginDirectory(path);
  if (directory && allowedPluginPath(directory, path)) return false;
  return true;
}

function documentationOnly(paths) {
  return paths.every(documentationPath);
}

// Repository guidance can accompany a plugin release without making the
// release depend on unrelated core state. Keep this deliberately narrow:
// workflow, config, and infrastructure paths are not ancillary documentation.
function documentationPath(path) {
  return path.startsWith("docs/") || path.startsWith("documentation/");
}

function testsOnly(paths) {
  return paths.every(
    (path) =>
      /(?:^|\/)(?:test|tests|__tests__)\//.test(path) ||
      /\.(?:test|spec)\.[^/]+$/.test(path),
  );
}

function result(kind, flows, plugins, reasons) {
  return {
    kind,
    flows,
    plugins,
    plugin_only: kind === "plugin",
    reasons,
  };
}

/**
 * Classify a git revision range without loading code from either revision.
 * `repo` may be a repository path or an options object with a `repo` property.
 */
export function classifyChanges({ base, head, repo = process.cwd() } = {}) {
  if (repo && typeof repo === "object") repo = repo.repo ?? process.cwd();
  const reasons = [];
  const platform = (reason, paths = []) => {
    const flows = paths.some(flowAffected);
    return result("platform", flows, [], [...reasons, reason]);
  };

  if (typeof base !== "string" || !base || typeof head !== "string" || !head) {
    return platform(
      "A base or head revision was not supplied; running full CI.",
    );
  }

  let paths;
  try {
    const output = git(
      ["diff", "--name-only", "-z", "--no-renames", base, head, "--"],
      repo,
    );
    paths = output.toString("utf8").split("\0").filter(Boolean);
  } catch (error) {
    return platform(
      `Could not read the git diff (${error instanceof Error ? error.message : String(error)}); running full CI.`,
    );
  }

  if (paths.some((path) => path.includes("\ufffd"))) {
    return platform(
      "A changed path is not valid UTF-8; running full CI.",
      paths,
    );
  }
  if (paths.length === 0)
    return result("none", false, [], ["No files changed."]);
  if (documentationOnly(paths)) {
    return result(
      "none",
      paths.some(flowAffected),
      [],
      ["Only documentation files changed."],
    );
  }
  if (testsOnly(paths)) {
    return platform(
      "Only test files changed; running full relevant CI checks.",
      paths,
    );
  }

  const directories = new Set(paths.map(pluginDirectory).filter(Boolean));
  const nonPluginPaths = paths.filter(
    (path) => !pluginDirectory(path) && !documentationPath(path),
  );
  if (nonPluginPaths.length > 0) {
    return platform(
      `Changed files outside eligible plugin directories: ${nonPluginPaths.slice(0, 5).join(", ")}.`,
      paths,
    );
  }

  const plugins = [];
  for (const directory of [...directories].sort()) {
    const manifestPath = `${directory}/savia-extension.json`;
    const storePath = `${directory}/store.json`;
    const packagePath = `${directory}/package.json`;
    let before;
    let after;
    try {
      before = jsonAt(repo, base, manifestPath);
      after = jsonAt(repo, head, manifestPath);
      // Both files are required for both supported directory namespaces. The
      // reads also reject a plugin directory added or removed in this range.
      jsonAt(repo, base, storePath);
      jsonAt(repo, head, storePath);
      if (directory.startsWith("packages/")) {
        jsonAt(repo, base, packagePath);
        jsonAt(repo, head, packagePath);
      }
    } catch (error) {
      return platform(
        `Plugin metadata is missing or malformed in ${directory} (${error instanceof Error ? error.message : String(error)}); running full CI.`,
        paths,
      );
    }

    if (
      !before ||
      !after ||
      typeof before.id !== "string" ||
      !PLUGIN_ID.test(before.id) ||
      before.id !== after.id ||
      typeof before.version !== "string" ||
      typeof after.version !== "string" ||
      !SEMVER.test(before.version) ||
      !SEMVER.test(after.version)
    ) {
      return platform(
        `Invalid extension identity or strict semver in ${directory}.`,
        paths,
      );
    }
    const versionOrder = compareVersions(after.version, before.version);
    if (versionOrder !== 1) {
      return platform(
        `Changed plugin ${directory} must increase its strict semver version (${before.version} -> ${after.version}).`,
        paths,
      );
    }
    if (manifestWithoutVersion(before) !== manifestWithoutVersion(after)) {
      return platform(
        `Manifest fields other than version changed in ${directory}.`,
        paths,
      );
    }

    const unsupported = paths.filter(
      (path) =>
        path.startsWith(`${directory}/`) && !allowedPluginPath(directory, path),
    );
    if (unsupported.length > 0) {
      return platform(
        `Plugin configuration or unsupported files changed in ${directory}: ${unsupported.slice(0, 5).join(", ")}.`,
        paths,
      );
    }
    plugins.push({
      directory,
      id: after.id,
      version: after.version,
      previousVersion: before.version,
    });
  }

  return result("plugin", false, plugins, [
    "All changed files are eligible plugin source or metadata.",
  ]);
}

/** Classify focused CI changes without changing release-facing classification. */
export function classifyCiChanges({ base, head, repo = process.cwd() } = {}) {
  if (repo && typeof repo === "object") repo = repo.repo ?? process.cwd();
  const full = (reason) => ({
    kind: "full",
    flows: true,
    plugins: [],
    plugin_only: false,
    reasons: [reason],
  });
  if (typeof base !== "string" || !base || typeof head !== "string" || !head) {
    return full("A base or head revision was not supplied; running full CI.");
  }

  let paths;
  try {
    paths = git(
      ["diff", "--name-only", "-z", "--no-renames", base, head, "--"],
      repo,
    )
      .toString("utf8")
      .split("\0")
      .filter(Boolean);
  } catch (error) {
    return full(
      `Could not read the git diff (${error instanceof Error ? error.message : String(error)}); running full CI.`,
    );
  }
  if (paths.some((path) => path.includes("\ufffd"))) {
    return full("A changed path is not valid UTF-8; running full CI.");
  }
  if (paths.length === 0) {
    return {
      kind: "none",
      flows: false,
      plugins: [],
      plugin_only: false,
      reasons: ["No files changed."],
    };
  }

  const runtimePaths = paths.filter((path) => !documentationPath(path));
  const isolatedRuntimeProfile = (profile) => ({
    kind: profile,
    flows: false,
    plugins: [],
    plugin_only: false,
    reasons: [`Only ${profile} runtime files changed.`],
  });
  if (runtimePaths.length > 0 && runtimePaths.every(isAssistantApiCiPath)) {
    return isolatedRuntimeProfile("assistant-api");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every(
      (path) =>
        path.startsWith("packages/backup-gate/") ||
        path === "apps/api/test/backup-gate.native.ts",
    )
  ) {
    return isolatedRuntimeProfile("backup-gate");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every(
      (path) =>
        path.startsWith("apps/auth/src/") ||
        path.startsWith("apps/auth/test/") ||
        AUTH_CI_HELPER_PATHS.has(path),
    )
  ) {
    return isolatedRuntimeProfile("auth");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every(
      (path) =>
        path.startsWith("apps/api/src/") || path.startsWith("apps/api/test/"),
    )
  ) {
    return isolatedRuntimeProfile("api");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every(isSelfHostedTypeScriptPath)
  ) {
    return isolatedRuntimeProfile("self-hosted");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every((path) => CI_CONFIG_PATHS.has(path))
  ) {
    return isolatedRuntimeProfile("ci-config");
  }
  if (runtimePaths.length > 0 && runtimePaths.every(isFrontendCiPath)) {
    return isolatedRuntimeProfile("frontend");
  }
  if (
    runtimePaths.length > 0 &&
    runtimePaths.every(
      (path) => isAssistantApiCiPath(path) || isFrontendCiPath(path),
    ) &&
    runtimePaths.some((path) => !isAssistantApiCiPath(path)) &&
    runtimePaths.some((path) => !isFrontendCiPath(path))
  ) {
    return isolatedRuntimeProfile("frontend-assistant-api");
  }

  const infraPaths = paths.filter((path) => path.startsWith("infra/pulumi/"));
  const allowedInfrastructureChange =
    infraPaths.length > 0 &&
    paths.every(
      (path) =>
        path.startsWith("infra/pulumi/") ||
        documentationPath(path) ||
        PREVIEW_INFRA_HELPERS.has(path),
    );
  if (allowedInfrastructureChange) {
    return {
      kind: "infrastructure",
      flows: false,
      plugins: [],
      plugin_only: false,
      reasons: ["Only Pulumi infrastructure and documentation files changed."],
    };
  }

  const releasePlan = classifyChanges({ base, head, repo });
  if (releasePlan.kind === "none") {
    return { ...releasePlan, kind: "none" };
  }
  if (releasePlan.kind === "plugin") {
    return { ...releasePlan, kind: "plugin" };
  }
  return full(
    "Changes include application, shared, workflow, or unknown files; running full CI.",
  );
}

function parseArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--ci") {
      parsed.ci = true;
      continue;
    }
    if (!["--base", "--head", "--output", "--repo"].includes(flag)) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--"))
      throw new Error(`Missing value for ${flag}`);
    parsed[flag.slice(2)] = value;
    index += 1;
  }
  return parsed;
}

function writeOutput(outputPath, plan, ci = false) {
  const lines = [
    `${ci ? "ci_kind" : "kind"}=${plan.kind}`,
    `${ci ? "ci_flows" : "flows"}=${plan.flows}`,
    `plugins=${JSON.stringify(plan.plugins)}`,
    `plugin_only=${plan.plugin_only}`,
    `reasons=${JSON.stringify(plan.reasons)}`,
  ];
  const contents = `${lines.join("\n")}\n`;
  if (outputPath) writeFileSync(outputPath, contents, { flag: "a" });
  else process.stdout.write(contents);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArguments(process.argv.slice(2));
    const plan = args.ci ? classifyCiChanges(args) : classifyChanges(args);
    writeOutput(args.output, plan, args.ci);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
