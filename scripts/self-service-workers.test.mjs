import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  deploymentTarget,
  verifyInstallation,
  provision,
  checkHealth,
  deployStandalone,
} from "./publish-self-service-cloudflare.mjs";
import {
  gatewayOrigin,
  namesFor,
  packageRepositoryId,
  toolEnv,
  workerSet,
} from "./self-service-workers.mjs";

const env = {
  GITHUB_REPOSITORY_ID: "123456789",
  GITHUB_REPOSITORY: "example-owner/savia",
  GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_SHA: "a".repeat(40),
  SELF_SERVICE_MODE: "deploy",
  SELF_SERVICE_CLOUDFLARE_ENABLED: "true",
  PULUMI_ORG: "example-owner",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: randomUUID(),
  PULUMI_ACCESS_TOKEN: randomUUID(),
  BETTER_AUTH_BOOTSTRAP_PASSWORD: randomUUID(),
};
const target = deploymentTarget(env);
const installation = {
  slug: target.slug,
  repositoryId: target.repositoryId,
  accountId: target.accountId,
  authD1Id: randomUUID(),
  domainD1Id: randomUUID(),
  documentsBucketName: target.names.bucket,
  workers: Object.values(target.names.workers).map((name) => ({
    name,
    cloudId: randomUUID().replaceAll("-", ""),
  })),
};

test("verification packages and child process environments are isolated", () => {
  assert.notEqual(
    packageRepositoryId({ ...env, SAVIA_PACKAGE_MODE: "verify" }),
    env.GITHUB_REPOSITORY_ID,
  );
  assert.equal(
    packageRepositoryId({ ...env, SAVIA_PACKAGE_MODE: "deploy" }),
    env.GITHUB_REPOSITORY_ID,
  );
  const child = toolEnv(
    {
      ...env,
      PATH: "/bin",
      NODE_OPTIONS: "--require arbitrary-file",
      AWS_PROFILE: "other",
    },
    "/isolated",
  );
  assert.deepEqual(child, {
    PATH: "/bin",
    HOME: "/isolated",
    CI: "true",
    WRANGLER_SEND_METRICS: "false",
  });
});

test("a disabled, foreign or incomplete publication fails before contacting providers", async () => {
  for (const change of [
    { SELF_SERVICE_CLOUDFLARE_ENABLED: "false" },
    { SELF_SERVICE_MODE: "verify" },
    { GITHUB_REPOSITORY_ID: "1470838962" },
    { GITHUB_REPOSITORY: "HEFESOFTSAS/example" },
    { GITHUB_REF: "refs/heads/other" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_SHA: "latest" },
    { PULUMI_ORG: "../other" },
    { PULUMI_ORG: "hefesoftsas" },
    { PULUMI_ACCESS_TOKEN: "" },
    { CLOUDFLARE_API_TOKEN: " " },
    { CLOUDFLARE_ACCOUNT_ID: "" },
    { BETTER_AUTH_BOOTSTRAP_PASSWORD: "short" },
  ]) {
    let called = false;
    const invalid = { ...env, ...change };
    assert.throws(() => deploymentTarget(invalid));
    await assert.rejects(
      deployStandalone("/absent", {
        env: invalid,
        createClient: () => {
          called = true;
        },
      }),
    );
    assert.equal(called, false);
  }
});

test("only the gateway is public and every binding belongs to the same installation", () => {
  const names = namesFor(env.GITHUB_REPOSITORY_ID);
  const ids = { domain: installation.domainD1Id, auth: installation.authD1Id };
  const configs = workerSet(names, ids, "account-test");
  assert.equal(Object.keys(configs).length, 7);
  for (const [role, config] of Object.entries(configs)) {
    assert.equal(config.workers_dev, role === "gateway");
    assert.equal(config.preview_urls, false);
    for (const field of [
      "env",
      "ai",
      "ai_search",
      "route",
      "routes",
      "account_id",
      "triggers",
      "unsafe",
      "queues",
      "vectorize",
    ])
      assert.equal(config[field], undefined);
    for (const item of config.services ?? [])
      assert(Object.values(names.workers).includes(item.service));
    for (const item of config.d1_databases ?? [])
      assert.equal(item.database_id, role === "auth" ? ids.auth : ids.domain);
    for (const item of config.r2_buckets ?? [])
      assert.equal(item.bucket_name, names.bucket);
  }
  assert.equal(
    configs.auth.vars.BETTER_AUTH_URL,
    gatewayOrigin(names, "account-test"),
  );
  assert.equal(
    configs.api.vars.SAVIA_PUBLIC_ORIGIN,
    configs.auth.vars.BETTER_AUTH_URL,
  );
  for (const host of [
    "https://other",
    "bad.name",
    "example/redirect",
    "a@b",
    "",
    undefined,
  ])
    assert.throws(() => gatewayOrigin(names, host));
});

test("a conflicting Pulumi stack cannot reach preview or apply", async () => {
  for (const change of [
    { slug: "preview" },
    { accountId: "b".repeat(32) },
    { repositoryId: "987" },
    { documentsBucketName: "another-bucket" },
    { authD1Id: installation.domainD1Id },
    { domainD1Id: "incomplete" },
    { workers: installation.workers.slice(1) },
    {
      workers: installation.workers.map((w) => ({
        ...w,
        cloudId: installation.workers[0].cloudId,
      })),
    },
    { workers: installation.workers.map((w) => ({ ...w, name: "other" })) },
  ]) {
    const prior = { installation: { ...installation, ...change } };
    assert.throws(() => verifyInstallation(prior.installation, target));
    const commands = [];
    await assert.rejects(
      provision(target, {}, "/unused", async (command, args, options) => {
        assert.equal(command, "pulumi");
        assert.equal(options.env.USER, "savia-release");
        assert.equal(options.env.LOGNAME, "savia-release");
        commands.push(args[0]);
        return { stdout: JSON.stringify(prior) };
      }),
      /outputs do not match/,
    );
    assert.deepEqual(commands, ["login", "stack", "stack"]);
  }
});

test("health checks require database and anonymous access and reject redirects", async () => {
  const origin = gatewayOrigin(target.names, "isolated");
  let attempts = 0;
  const request = async (url, options) => {
    assert.equal(options.redirect, "error");
    if (url === origin + "/health") {
      attempts++;
      return Response.json({
        status: "ok",
        database: attempts === 1 ? "down" : "ok",
      });
    }
    assert.equal(url, origin + "/api/auth/get-session");
    return Response.json(attempts === 2 ? {} : null);
  };
  await checkHealth(origin, { request, sleep: async () => {} });
  assert.equal(attempts, 3);
  await assert.rejects(
    checkHealth(origin, {
      request: async () => new Response(null, { status: 302 }),
      sleep: async () => {},
    }),
    /did not become healthy/,
  );
});

test("buttons lead to manual, opt-in workflows and never to managed promotion", async () => {
  const read = (path) =>
    readFile(new URL("../" + path, import.meta.url), "utf8");
  const readme = await read("README.md");
  for (const [button, file] of [
    ["amplify", "deploy-amplify"],
    ["cloudflare", "deploy-own-cloudflare"],
  ]) {
    assert(
      readme.includes(
        "(assets/deploy/" +
          button +
          ".svg)](../../actions/workflows/" +
          file +
          ".yml)",
      ),
    );
    assert.doesNotMatch(
      await read("assets/deploy/" + button + ".svg"),
      /<script|href=|<foreignObject|onload=/i,
    );
    const source = await read(".github/workflows/" + file + ".yml");
    const [build, publish] = source.split("\n  publish:\n");
    assert.match(build, /^on:\n  workflow_dispatch:/m);
    assert.doesNotMatch(
      build,
      /^  (?:push|pull_request|pull_request_target|workflow_run|schedule):/m,
    );
    assert.match(build, /default: verify/);
    assert.doesNotMatch(build, /secrets\.|id-token: write|^\s+environment:/m);
    assert.match(
      build,
      /if: inputs.mode == 'deploy'\n\s+uses: actions\/upload-artifact@/,
    );
    assert.match(publish, /needs: build/);
    assert.match(
      publish,
      /inputs.mode == 'deploy'.*github.ref == 'refs\/heads\/main'.*github.repository_id != '1470838962'.*github.repository_owner != 'hefesoftsas'/,
    );
    assert.match(publish, /artifact-ids: .*needs\.build\.outputs\.artifact/);
    assert.match(
      publish,
      /sha256sum --check --strict[\s\S]+node scripts\/self-service-ci\.mjs/,
    );
    assert.doesNotMatch(
      source,
      /prepare-hosted-plugins|deploy-cloudflare\.yml|R2_STATE_|secrets\.CLOUDFLARE_/,
    );
    if (button === "cloudflare") {
      assert.match(publish, /environment: cloudflare-self-service/);
      assert.deepEqual(
        [...publish.matchAll(/secrets\.([\w_]+)/g)].map((m) => m[1]).sort(),
        [
          "SELF_HOST_ADMIN_PASSWORD",
          "SELF_HOST_CF_API_TOKEN",
          "SELF_HOST_PULUMI_ACCESS_TOKEN",
        ],
      );
    }
  }
  const managed = await read(".github/workflows/deploy-preview.yml");
  assert.match(managed, /github\.repository_id == '1470838962'/);
  assert.match(
    managed,
    /!contains\(github.event.workflow_run.head_commit.message, '\[no hosted preview\]'\)/,
  );
});
