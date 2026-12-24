import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { publish, releaseTarget } from "../release.mjs";

const config = JSON.parse(
  await readFile(new URL("../amplify.jsonc", import.meta.url), "utf8"),
);
const env = {
  AMPLIFY_APP_ARN: `arn:aws:amplifygen3:us-east-1:123456789012:app/${config.name}`,
  AMPLIFY_DEPLOY_ROLE_ARN: "arn:aws:iam::123456789012:role/ci/SaviaDeploy",
};
const target = releaseTarget(env, config);
const app = {
  App: { AppArn: env.AMPLIFY_APP_ARN, Backend: { Status: "READY" } },
  Environments: [{ name: "production", type: "PRODUCTION" }],
};
const deployment = {
  AppName: config.name,
  EnvironmentName: "production",
  Status: "SUCCEEDED",
  DomainName: "deployment.example.org",
};

test("only accept the reviewed app, backend and matching deploy account", () => {
  assert.deepEqual(target, {
    name: config.name,
    account: "123456789012",
    region: "us-east-1",
    arn: env.AMPLIFY_APP_ARN,
  });
  for (const change of [
    { AMPLIFY_APP_ARN: undefined },
    { AMPLIFY_APP_ARN: env.AMPLIFY_APP_ARN + "-other" },
    { AMPLIFY_APP_ARN: env.AMPLIFY_APP_ARN + "\naccount=other" },
    { AMPLIFY_DEPLOY_ROLE_ARN: "arn:aws:iam::999999999999:role/Other" },
    { AMPLIFY_DEPLOY_ROLE_ARN: "arn:aws:iam::123456789012:user/Other" },
  ])
    assert.throws(() => releaseTarget({ ...env, ...change }, config));
  assert.throws(() => releaseTarget(env, { ...config, backend: undefined }));
});

test("a missing app or environment never falls through to implicit app creation", async () => {
  for (const result of [
    {},
    { ...app, App: { ...app.App, AppArn: "another app" } },
    { ...app, App: { ...app.App, Backend: undefined } },
    { ...app, App: { ...app.App, Backend: { Status: "PAUSED" } } },
    { ...app, Environments: [{ name: "production", type: "PREVIEW" }] },
    { ...app, Environments: [] },
  ]) {
    const calls = [];
    await assert.rejects(
      publish(target, (args) => {
        calls.push(args);
        return result;
      }),
      /missing or mismatched/,
    );
    assert.deepEqual(calls, [["app", "get", "--app", config.name]]);
  }
});

test("only deploy the tested ZIP to production and wait for a healthy database", async () => {
  const calls = [];
  let probes = 0;
  await publish(
    target,
    (args) => {
      calls.push(args);
      return calls.length === 1 ? app : deployment;
    },
    async (url, options) => {
      assert.equal(url, "https://deployment.example.org/health");
      assert.equal(options.redirect, "error");
      probes++;
      if (probes === 1) throw new Error("warming up");
      if (probes === 2) return new Response("Sign in", { status: 403 });
      return Response.json({ database: probes === 3 ? "down" : "ok" });
    },
    async () => {},
  );
  assert.equal(probes, 4);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].slice(0, 7), [
    "deploy",
    "--app",
    config.name,
    "--env",
    "production",
    "--prebuilt",
    "savia-amplify.zip",
  ]);
  for (const flag of [
    "--yes",
    "--allow-destroy",
    "--no-wait",
    "--follow-symlinks",
  ])
    assert.ok(!calls[1].includes(flag));
});

test("reject unexpected deployment metadata before contacting a host", async () => {
  for (const change of [
    { AppName: "other" },
    { EnvironmentName: "preview" },
    { Status: "IN_PROGRESS" },
    { DomainName: "example.org/path" },
    { DomainName: "bad@other.example.org" },
    { DomainName: undefined },
  ]) {
    let probed = false;
    await assert.rejects(
      publish(
        target,
        ([cmd]) => (cmd === "app" ? app : { ...deployment, ...change }),
        async () => {
          probed = true;
        },
        async () => {},
      ),
      /Unexpected Amplify deployment result/,
    );
    assert.equal(probed, false);
  }
});

test("a failed database check fails the release without redeploying", async () => {
  let deployments = 0;
  await assert.rejects(
    publish(
      target,
      ([cmd]) => {
        if (cmd === "app") return app;
        deployments++;
        return deployment;
      },
      async () => Response.json({ database: "unavailable" }),
      async () => {},
    ),
    /database health was not confirmed/,
  );
  assert.equal(deployments, 1);
});

test("Amplify workflow separates verification from guarded publication", async () => {
  const workflow = await readFile(
    new URL("../../../.github/workflows/deploy-amplify.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(
    workflow,
    /^  (?:push|pull_request|pull_request_target|workflow_run|schedule):/m,
  );
  const [build, publish] = workflow.split("\n  publish:\n");
  assert.match(build, /default: verify/);
  assert.match(
    build,
    /pnpm run amplify:build[\s\S]+pnpm run amplify:smoke[\s\S]+zip -qr/,
  );
  assert.match(build, /GITHUB_REPOSITORY_ID.*1470838962/);
  assert.doesNotMatch(
    build,
    /id-token: write|configure-aws-credentials|environment: amplify-production/,
  );
  assert.match(publish, /needs: build/);
  assert.match(
    publish,
    /inputs.mode == 'deploy'.*github.ref == 'refs\/heads\/main'.*github.repository_id != '1470838962'.*github.repository_owner != 'hefesoftsas'.*vars.AMPLIFY_OPERATIONS_ENABLED == 'true'/,
  );
  assert.match(publish, /environment: amplify-production/);
  assert.match(publish, /id-token: write/);
  assert.match(
    publish,
    /artifact-ids: \$\{\{ needs.build.outputs.artifact \}\}/,
  );
  assert.match(
    publish,
    /sha256sum --check --strict[\s\S]+self-service-ci.mjs[\s\S]+release.mjs target[\s\S]+configure-aws-credentials@[a-f0-9]{40}[\s\S]+release.mjs deploy/,
  );
  assert.doesNotMatch(publish, /pnpm install|pnpm run|secrets\.|amplify push/);
});
