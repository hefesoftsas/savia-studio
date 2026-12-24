import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
// The upstream repository and its owner never publish through self-service.
export function requireSelfServiceRepository(env) {
  const repository = env.GITHUB_REPOSITORY;
  const id = env.GITHUB_REPOSITORY_ID;
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
    repository.split("/").some((part) => part === "." || part === "..") ||
    !/^[1-9]\d*$/.test(id ?? "") ||
    id === "1470838962" ||
    repository.split("/")[0].toLowerCase() === "hefesoftsas"
  )
    throw new Error(
      "Self-service publication requires a separately owned repository.",
    );
}

// A newly created fork may have no push run for its initial main commit.
// A manual CI run on that same main commit provides equivalent evidence.
export async function verifySelfServiceCi({
  env = process.env,
  run = promisify(execFile),
} = {}) {
  requireSelfServiceRepository(env);
  const repository = env.GITHUB_REPOSITORY;
  const sha = env.GITHUB_SHA;
  if (
    !/^[a-f\d]{40}$/.test(sha ?? "") ||
    env.GITHUB_REF !== "refs/heads/main" ||
    env.GITHUB_EVENT_NAME !== "workflow_dispatch"
  )
    throw new Error("Self-service CI proof requires a manual main release.");

  try {
    const result = await run(
      "gh",
      [
        "api",
        `repos/${repository}/actions/workflows/ci.yml/runs`,
        "--method",
        "GET",
        "-f",
        `head_sha=${sha}`,
        "-f",
        "per_page=100",
      ],
      { env, maxBuffer: 4 * 1024 * 1024 },
    );
    const latest = JSON.parse(result.stdout)
      .workflow_runs.filter(
        (run) =>
          Number.isSafeInteger(run.id) &&
          run.id > 0 &&
          [
            ".github/workflows/ci.yml",
            ".github/workflows/ci.yml@main",
          ].includes(run.path) &&
          ["push", "workflow_dispatch"].includes(run.event) &&
          run.head_sha === sha &&
          run.head_branch === "main" &&
          run.repository?.full_name === repository &&
          run.head_repository?.full_name === repository,
      )
      .sort((a, b) => b.id - a.id)[0];
    if (
      !latest ||
      latest.status !== "completed" ||
      latest.conclusion !== "success"
    )
      throw new Error();
    const head = await run(
      "gh",
      ["api", `repos/${repository}/commits/main`, "--jq", ".sha"],
      { env, maxBuffer: 1024 * 1024 },
    );
    if (head.stdout.trim() !== sha) throw new Error();
    return { runId: latest.id, sha };
  } catch {
    throw new Error(
      "Current main and its latest successful CI are required. Run Savia CI on main first.",
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  verifySelfServiceCi()
    .then((proof) =>
      console.log(`Verified CI run ${proof.runId} for ${proof.sha}.`),
    )
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
