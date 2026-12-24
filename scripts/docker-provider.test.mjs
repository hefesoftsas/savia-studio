import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";
import {
  checkImage,
  composeModel,
  dockerTarget,
  publishImage,
} from "./docker-provider.mjs";
import { deployCompose, sshTarget } from "./docker-provider-ssh.mjs";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const base = {
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REPOSITORY: "Example/Savia-Studio",
  GITHUB_REPOSITORY_ID: "123456789",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha,
  DOCKER_TARGET: "compose",
  DOCKER_PLATFORM: "arm64",
  SELF_SERVICE_MODE: "deploy",
  SELF_SERVICE_DOCKER_ENABLED: "true",
};
const target = dockerTarget(base);
const registry = {
  ...base,
  DOCKER_TARGET: "registry",
  GITHUB_ACTOR: "example",
  GHCR_TOKEN: "temporary-fixture",
};
const host = {
  ...base,
  SELF_HOST_DOCKER_HOST: "host.example.org",
  SELF_HOST_DOCKER_USER: "deployer",
  SELF_HOST_DOCKER_HOST_KEY: "ssh-ed25519 " + "A".repeat(68),
  SELF_HOST_DOCKER_SSH_KEY: "temporary-identity-fixture",
  EXPECTED_SHA256: "c".repeat(64),
};
const manifest = {
  Id: "sha256:" + "a".repeat(64),
  Architecture: "arm64",
  Os: "linux",
  Config: {
    User: "node",
    Labels: { "org.opencontainers.image.revision": sha },
  },
};
const inspect = async () => ({ stdout: JSON.stringify([manifest]) });

test("verification is available upstream but all publication paths require independent main", async () => {
  assert.equal(target.image, "savia-123456789:" + sha + "-arm64");
  assert.equal(
    target.registryImage,
    "ghcr.io/example/savia-studio-savia-123456789:" + sha + "-arm64",
  );
  const upstream = {
    ...base,
    GITHUB_REPOSITORY_ID: "1470838962",
    SELF_SERVICE_MODE: "verify",
    SELF_SERVICE_DOCKER_ENABLED: undefined,
  };
  assert.equal(
    dockerTarget(upstream, { verifying: true }).project,
    "savia-1470838962",
  );
  for (const changes of [
    { GITHUB_REPOSITORY_ID: "1470838962" },
    { GITHUB_REPOSITORY: "HefeSoftSAS/renamed" },
    { GITHUB_REPOSITORY: "owner/../other" },
    { GITHUB_REPOSITORY_ID: "01234" },
    { GITHUB_REF: "refs/heads/dev" },
    { GITHUB_SHA: "untrusted" },
    { GITHUB_EVENT_NAME: "push" },
    { SELF_SERVICE_MODE: "verify" },
    { SELF_SERVICE_DOCKER_ENABLED: "false" },
    { DOCKER_PLATFORM: "other" },
  ]) {
    assert.throws(() => dockerTarget({ ...base, ...changes }));
    let touched = false;
    const trap = () => {
      touched = true;
      throw new Error();
    };
    await assert.rejects(
      publishImage({ ...registry, ...changes }, { run: trap }),
    );
    await assert.rejects(
      deployCompose("unused", {
        env: { ...host, ...changes },
        render: trap,
        send: trap,
      }),
    );
    assert.equal(touched, false);
  }
  assert.throws(() => dockerTarget({ ...base, DOCKER_TARGET: "render" }));
  assert.throws(() => dockerTarget({ ...base, DOCKER_TARGET: "other" }));
  assert.throws(() =>
    dockerTarget(
      { ...base, DOCKER_PLATFORM: "amd64", SELF_SERVICE_MODE: "other" },
      { verifying: true },
    ),
  );
});

function composeFixture() {
  const app = () => ({
    image: "savia-self-hosted:local",
    env_file: [{ path: "/dev/null", required: true }],
  });
  return {
    name: target.project,
    services: {
      "storage-config": app(),
      storage: { image: "chrislusf/seaweedfs:4.47@sha256:" + "b".repeat(64) },
      "storage-init": app(),
      savia: {
        ...app(),
        build: { context: "." },
        ports: [{ host_ip: "127.0.0.1", published: "8080" }],
        volumes: [{ type: "volume", source: "database", target: "/data" }],
      },
    },
    networks: { default: { name: target.project + "_default" } },
    volumes: { database: { name: target.project + "_database" } },
  };
}

test("generated Compose file uses the tested image, local volumes and server-only runtime settings", async () => {
  const model = await composeModel(target, async (cmd, args, { env }) => {
    assert.equal(cmd, "docker");
    assert(
      args.includes("--no-env-resolution") &&
        args.includes("--no-path-resolution"),
    );
    assert.equal(args[args.indexOf("--env-file") + 1], "/dev/null");
    assert.equal(env.SAVIA_ENV_FILE, "/dev/null");
    assert.deepEqual(Object.keys(env).sort(), [
      "HOME",
      "PATH",
      "SAVIA_ENV_FILE",
    ]);
    return { stdout: JSON.stringify(composeFixture()) };
  });
  for (const role of ["savia", "storage-config", "storage-init"]) {
    assert.equal(model.services[role].image, target.image);
    assert.deepEqual(model.services[role].env_file, ["./runtime.env"]);
    assert.equal(model.services[role].build, undefined);
  }
  for (const unsafe of [
    (m) => (m.services.savia.ports[0].host_ip = "0.0.0.0"),
    (m) => (m.services.savia.volumes[0].type = "bind"),
    (m) => (m.services.savia.env_file[0].path = "/host/.env"),
    (m) => (m.services.storage.env_file = ["./runtime.env"]),
    (m) => (m.services.savia.environment = { SAVIA_AUTH_SECRET: "fixture" }),
    (m) => (m.services.savia.privileged = true),
    (m) => (m.services.storage.image = "registry.example/other:latest"),
    (m) => (m.services.extra = {}),
    (m) => (m.volumes.database.name = "another-project"),
    (m) => (m.networks.default.external = true),
  ]) {
    const bad = composeFixture();
    unsafe(bad);
    await assert.rejects(
      composeModel(target, async () => ({ stdout: JSON.stringify(bad) })),
    );
  }
});

test("Compose 2.38 and 5 generate the same server-only runtime file references", async () => {
  const modern = composeFixture();
  const legacy = composeFixture();
  for (const service of Object.values(legacy.services)) delete service.env_file;
  const generate = (definition) =>
    composeModel(target, async () => ({ stdout: JSON.stringify(definition) }));
  const model = await generate(legacy);
  assert.deepEqual(model, await generate(modern));
  for (const role of ["savia", "storage-init", "storage-config"])
    assert.deepEqual(model.services[role].env_file, ["./runtime.env"]);
  assert.equal(model.services.storage.env_file, undefined);
  assert(!JSON.stringify(model).includes("/dev/null"));
});

test("reject unexpected architecture, root image or stale revision", async () => {
  assert.equal(await checkImage(target, inspect), manifest.Id);
  for (const overrides of [
    { Architecture: "amd64" },
    { Os: "windows" },
    { Config: { ...manifest.Config, User: "root" } },
    { Config: { ...manifest.Config, Labels: {} } },
  ])
    await assert.rejects(
      checkImage(target, async () => ({
        stdout: JSON.stringify([{ ...manifest, ...overrides }]),
      })),
    );
});

test("only the inspected tag is pushed and the temporary registry login is removed", async () => {
  const actions = [];
  let folder;
  const result = await publishImage(registry, {
    login: async (args, { env }, token) => {
      folder = env.DOCKER_CONFIG;
      assert.equal((await stat(folder)).mode & 0o777, 0o700);
      assert.equal(token, registry.GHCR_TOKEN);
      assert.equal(args.at(-1), "--password-stdin");
      assert.equal(args[1], "ghcr.io");
      assert(!JSON.stringify([env, args]).includes(token));
      actions.push("login");
    },
    run: async (cmd, args, { env }) => {
      assert.equal(cmd, "docker");
      assert(!JSON.stringify([env, args]).includes(registry.GHCR_TOKEN));
      actions.push(args[0]);
      if (args[0] === "image") return inspect();
      assert.equal(env.DOCKER_CONFIG, folder);
      assert.equal(args.at(-1), target.registryImage);
      if (args[0] === "tag") assert.equal(args[1], target.image);
      return {
        stdout: "image: digest: " + digest + " size: 123\n",
        stderr: "",
      };
    },
  });
  assert.deepEqual(actions, ["image", "login", "tag", "push"]);
  assert.equal(result.reference, target.packageName + "@" + digest);
  assert(!existsSync(folder));
  for (const output of [
    "",
    "digest: " + digest + "\ndigest: sha256:" + "1".repeat(64),
  ]) {
    await assert.rejects(
      publishImage(registry, {
        login: async (_, options) => {
          folder = options.env.DOCKER_CONFIG;
        },
        run: async (_, args) =>
          args[0] === "image"
            ? inspect()
            : { stdout: output, stderr: registry.GHCR_TOKEN },
      }),
      (err) => !err.message.includes(registry.GHCR_TOKEN),
    );
    assert(!existsSync(folder));
  }
});

test("SSH requires a pinned independent host and an unprivileged account", () => {
  assert.equal(sshTarget(host).port, "22");
  for (const change of [
    { SELF_HOST_DOCKER_HOST: "-oProxyCommand=unsafe" },
    { SELF_HOST_DOCKER_HOST: "app.hefesoft.com" },
    { SELF_HOST_DOCKER_HOST: "other.localhost" },
    { SELF_HOST_DOCKER_USER: "root" },
    { SELF_HOST_DOCKER_PORT: "65536" },
    { SELF_HOST_DOCKER_PORT: "22 -A" },
    { SELF_HOST_DOCKER_HOST_KEY: host.SELF_HOST_DOCKER_HOST_KEY + "\nother" },
    { SELF_HOST_DOCKER_SSH_KEY: "" },
    { EXPECTED_SHA256: "invalid" },
    { DOCKER_TARGET: "registry" },
  ])
    assert.throws(() => sshTarget({ ...host, ...change }));
});

test("SSH sends the image over stdin, pins the host and requires a matching release acknowledgement", async () => {
  for (const reply of [
    "SAVIA_DOCKER_OK " + sha,
    "",
    "SAVIA_DOCKER_OK " + "b".repeat(40),
    null,
  ]) {
    let identity, known;
    const request = deployCompose("/archive.tar.gz", {
      env: host,
      render: async () => composeFixture(),
      send: async (file, args) => {
        assert.equal(file, "/archive.tar.gz");
        assert(!args.join(" ").includes(host.SELF_HOST_DOCKER_SSH_KEY));
        assert.equal(args.at(-2), host.SELF_HOST_DOCKER_HOST);
        for (const option of [
          "StrictHostKeyChecking=yes",
          "ForwardAgent=no",
          "IdentitiesOnly=yes",
          "IdentityAgent=none",
          "ClearAllForwardings=yes",
          "HostKeyAlias=savia-target",
        ])
          assert(args.includes(option));
        identity = args[args.indexOf("-i") + 1];
        known = args
          .find((arg) => arg.startsWith("UserKnownHostsFile="))
          .split("=")[1];
        for (const p of [identity, known])
          assert.equal((await stat(p)).mode & 0o777, 0o600);
        assert.equal(
          await readFile(identity, "utf8"),
          host.SELF_HOST_DOCKER_SSH_KEY + "\n",
        );
        assert.equal(
          await readFile(known, "utf8"),
          "savia-target " + host.SELF_HOST_DOCKER_HOST_KEY + "\n",
        );
        if (reply === null) throw new Error(host.SELF_HOST_DOCKER_SSH_KEY);
        return reply;
      },
    });
    if (reply?.endsWith(sha)) await request;
    else
      await assert.rejects(
        request,
        (err) => !err.message.includes(host.SELF_HOST_DOCKER_SSH_KEY),
      );
    assert(identity && known);
    assert(!existsSync(identity) && !existsSync(known));
  }
});

test("the README button is fork-relative, manual and read-only until an opted-in release", async () => {
  assert(
    (await read("README.md")).includes(
      "(assets/deploy/docker.svg)](../../actions/workflows/deploy-docker.yml)",
    ),
  );
  assert.doesNotMatch(
    await read("assets/deploy/docker.svg"),
    /<script|href=|<foreignObject|onload=/i,
  );
  const workflow = await read(".github/workflows/deploy-docker.yml");
  const [build, compose, registryJob] = workflow.split(
    /^  (?:compose|registry):$/m,
  );
  assert.match(build, /^on:\n  workflow_dispatch:/m);
  assert.match(build, /default: verify/);
  assert.doesNotMatch(
    build,
    /secrets\.|packages: write|environment:|^  (?:push|pull_request|pull_request_target|workflow_run|schedule):/m,
  );
  assert.match(
    build,
    /git archive --format=tar "\$GITHUB_SHA" \| docker build/,
  );
  assert.match(
    build,
    /docker-provider-smoke\.mjs[\s\S]+if: inputs.mode == 'deploy'\n\s+uses: actions\/upload-artifact@/,
  );
  assert.match(build, /retention-days: 1/);
  assert.match(build, /ubuntu-24\.04-arm/);
  for (const job of [compose, registryJob]) {
    assert.match(job, /needs: build/);
    assert.match(
      job,
      /inputs.mode == 'deploy'.*github.ref == 'refs\/heads\/main'.*github.repository_id != '1470838962'.*github.repository_owner != 'hefesoftsas'.*vars.SELF_SERVICE_DOCKER_ENABLED == 'true'/,
    );
    assert.match(job, /environment: docker-/);
    assert.match(job, /artifact-ids: .*needs\.build\.outputs\.artifact/);
    assert.match(
      job,
      /sha256sum --check --strict[\s\S]+node scripts\/self-service-ci\.mjs/,
    );
    assert.doesNotMatch(job, /docker build|pnpm install|id-token: write/);
  }
  assert.doesNotMatch(compose, /packages: write|GHCR_TOKEN|RENDER_DEPLOY_HOOK/);
  assert.match(compose, /secrets\.SELF_HOST_DOCKER_SSH_KEY/);
  assert.doesNotMatch(registryJob, /SSH_KEY/);
  assert.match(registryJob, /packages: write/);
  assert.match(
    registryJob,
    /if: inputs.target == 'render'\s+run: node scripts\/docker-provider-render.mjs deploy/,
  );
  assert.doesNotMatch(
    workflow,
    /CLOUDFLARE_|AWS_|PULUMI_|SAVIA_AUTH_SECRET|S3_SECRET_ACCESS_KEY|deploy-preview/,
  );
  for (const line of workflow.split("\n").filter((x) => x.includes("uses:")))
    assert.match(line, /@[a-f0-9]{40} /);
  const composeYaml = await read("docker-compose.self-hosted.yml");
  const storage = composeYaml.match(
    /image: (chrislusf\/seaweedfs:[\w.]+@sha256:[a-f0-9]{64})/,
  )?.[1];
  assert(
    storage &&
      (await read("scripts/docker-provider-smoke.mjs")).includes(storage),
  );
  assert.equal(
    (await read("apps/self-hosted/Dockerfile")).match(
      /^FROM node:.*@sha256:[a-f0-9]{64}/gm,
    )?.length,
    3,
  );
});
