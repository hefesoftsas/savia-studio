import { execFile } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { stagePreviewFrontendArtifact } from "../infra/pulumi/preview-frontend-artifacts.mjs";
import { validateDeploymentUrl } from "./configure-plugin-editor-preview.mjs";
import { needsPreviewFrontendBuild } from "./preview-code-release.mjs";

const run = promisify(execFile);
const env = process.env;
const root = process.cwd();
const directory = process.argv[2];
let phase = "verify the exact main checkout";

function buildFailureReason(error) {
  if (Number.isSafeInteger(error?.code)) return `exit ${error.code}`;
  if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return "output limit exceeded";
  if (error?.code === "ENOENT") return "unable to start pnpm";
  return "process did not report an exit code";
}

async function warmup() {
  const git = async (args) =>
    (await run("git", args, { cwd: root })).stdout.trim();
  const revision = await git(["rev-parse", "HEAD"]);
  if (
    env.GITHUB_EVENT_NAME !== "push" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    env.GITHUB_SHA !== revision ||
    !directory ||
    !env.GITHUB_OUTPUT
  )
    throw new Error("Exact main push required");

  phase = "plan the build";
  const hostedRevision = env.SAVIA_PREVIEW_HOSTED_FRONTEND_REVISION;
  let hostedFrontend = false;
  if (/^[a-f0-9]{40}$/.test(hostedRevision ?? "")) {
    const pin = await readFile(
      join(root, "deployment/hosted-plugins.json"),
      "utf8",
    )
      .then(JSON.parse)
      .catch(() => null);
    hostedFrontend = pin?.revision === hostedRevision;
  }
  if (hostedFrontend)
    console.log(
      "Skipping standalone frontend warmup for the verified hosted plugin revision.",
    );
  const needed =
    !hostedFrontend &&
    (await needsPreviewFrontendBuild({
      base: env.PREVIEW_PUSH_BASE,
      head: revision,
      cwd: root,
      run,
    }));
  if (directory === "--plan") {
    await appendFile(env.GITHUB_OUTPUT, `needed=${needed}\n`);
  } else if (!needed) {
    await appendFile(env.GITHUB_OUTPUT, "ready=false\n");
  } else {
    phase = "validate the plugin editor origin";
    const origin = validateDeploymentUrl(
      env.PREVIEW_PLUGIN_EDITOR_ORIGIN,
    ).origin;
    const buildEnv = {
      ...env,
      SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
      SAVIA_PLUGIN_EDITOR_DEPLOYMENT_URL: origin,
      VITE_PLUGIN_EDITOR_RUNTIME_URL: `${origin}/plugin-editor`,
    };
    phase = "build the frontend";
    const scripts = ["build:assets", "build:plugin-editor"];
    const builds = await Promise.allSettled(
      scripts.map((script) =>
        run("pnpm", ["--filter", "@savia/admin", "run", script], {
          cwd: root,
          env: buildEnv,
          maxBuffer: 32 * 1024 * 1024,
        }),
      ),
    );
    if (builds.some(({ status }) => status === "rejected")) {
      for (const [index, result] of builds.entries()) {
        if (result.status === "rejected")
          console.error(
            `Preview frontend ${scripts[index]} failed (${buildFailureReason(result.reason)}).`,
          );
      }
      process.exitCode = 1;
      return;
    }
    phase = "stage the frontend artifact";
    await stagePreviewFrontendArtifact({
      root,
      directory,
      repository: env.GITHUB_REPOSITORY,
      revision,
      tree: await git(["rev-parse", "HEAD^{tree}"]),
      pnpmVersion: (
        await run("pnpm", ["--version"], { cwd: root })
      ).stdout.trim(),
      env: buildEnv,
    });
    phase = "record the completed build";
    await appendFile(env.GITHUB_OUTPUT, "ready=true\n");
  }
}

try {
  await warmup();
} catch {
  console.error(`Unable to ${phase} for Preview frontend warmup.`);
  process.exitCode = 1;
}
