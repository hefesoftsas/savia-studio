import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { requireSelfServiceRepository } from "../../scripts/self-service-ci.mjs";

// Official AWS CLI 2.44.8 multi-architecture image. Runner images can lag Gen 3.
const image =
  "public.ecr.aws/aws-cli/aws-cli@sha256:907b541299a1205cec6fb80ac7c4aec3c7bff7159b1cf5e2241a03fe253e60a1";

export function releaseTarget(env, config) {
  const arn = env.AMPLIFY_APP_ARN;
  const match =
    /^arn:aws:amplifygen3:([a-z]+(?:-[a-z]+)+-\d+):(\d{12}):app\/([a-zA-Z0-9-]+)$/.exec(
      arn,
    );
  if (
    !match ||
    match[3] !== config.name ||
    config.deploy?.output_directory !== "dist" ||
    config.backend?.auth?.emailAndPassword?.enabled !== false
  ) {
    throw new Error("Check AMPLIFY_APP_ARN and the reviewed amplify.jsonc.");
  }
  const [, region, account, name] = match;
  const role = /^arn:aws:iam::(\d{12}):role\/[\w+=,.@/-]+$/.exec(
    env.AMPLIFY_DEPLOY_ROLE_ARN,
  );
  if (!role || role[1] !== account)
    throw new Error(
      "The Amplify app and deploy role must belong to the same AWS account.",
    );
  return { arn, region, account, name };
}

function aws(directory, region, args) {
  // Forward only the short-lived session, never a host credentials directory.
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--mount",
      `type=bind,source=${directory},target=/aws,readonly`,
      "--workdir",
      "/aws",
      "--env",
      "AWS_ACCESS_KEY_ID",
      "--env",
      "AWS_SECRET_ACCESS_KEY",
      "--env",
      "AWS_SESSION_TOKEN",
      "--env",
      "AWS_EC2_METADATA_DISABLED=true",
      "--env",
      "AWS_AMPLIFY_TELEMETRY=0",
      "--env",
      "CI=true",
      image,
      "amplifygen3",
      ...args,
      "--region",
      region,
      "--output",
      "json",
      "--no-cli-pager",
      "--no-cli-auto-prompt",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  if (result.status !== 0)
    throw new Error(
      `Amplify ${args[0]} failed. Check the app, permissions and release logs.`,
    );
  // The raw response can contain environment settings. Never print it.
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("The AWS CLI returned an unreadable response.");
  }
}

export async function publish(target, run, request = fetch, pause = delay) {
  // Without this check, deploy can implicitly create an app and its IAM roles.
  const app = run(["app", "get", "--app", target.name]);
  if (
    app.App?.AppArn !== target.arn ||
    app.App.Backend?.Status !== "READY" ||
    !app.Environments?.some(
      (entry) => entry.name === "production" && entry.type === "PRODUCTION",
    )
  )
    throw new Error(
      "The configured Amplify app or production environment is missing or mismatched, or its backend is not ready.",
    );

  const deployment = run([
    "deploy",
    "--app",
    target.name,
    "--env",
    "production",
    "--prebuilt",
    "savia-amplify.zip",
    "--query",
    "{AppName:AppName,EnvironmentName:EnvironmentName,Status:Status,DomainName:DomainName}",
  ]);
  const { AppName, EnvironmentName, Status, DomainName } = deployment;
  if (
    AppName !== target.name ||
    EnvironmentName !== "production" ||
    Status !== "SUCCEEDED" ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(DomainName)
  )
    throw new Error(
      "Unexpected Amplify deployment result. Inspect production before retrying.",
    );

  // CLI readiness also accepts an HTTP 401/403. Savia requires working storage.
  const url = `https://${DomainName}/health`;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await pause(5000);
    try {
      const response = await request(url, {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok && (await response.json()).database === "ok") return;
    } catch {
      // The new deployment can take a few seconds to become reachable.
    }
  }
  throw new Error(
    "Amplify deployed but Savia database health was not confirmed. Inspect production before retrying.",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  requireSelfServiceRepository(env);
  const directory = join(env.RUNNER_TEMP, "release");
  const config = JSON.parse(
    readFileSync(join(directory, "amplify.jsonc"), "utf8"),
  );
  const target = releaseTarget(env, config);
  if (process.argv[2] === "target") {
    appendFileSync(
      env.GITHUB_OUTPUT,
      `region=${target.region}\naccount=${target.account}\n`,
    );
  } else if (process.argv[2] === "deploy") {
    if (
      env.GITHUB_REF !== "refs/heads/main" ||
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      !env.AWS_SESSION_TOKEN ||
      env.AWS_REGION !== target.region
    )
      throw new Error(
        "Expected a manual main release with a temporary session for the configured region.",
      );
    await publish(target, (args) => aws(directory, target.region, args));
    console.log(
      "Amplify production deployment and Savia database health verified.",
    );
  } else throw new Error("Expected target or deploy.");
}
