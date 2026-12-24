import { execFile } from "node:child_process";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { requireSelfServiceRepository } from "./self-service-ci.mjs";

const execute = promisify(execFile);
export const root = fileURLToPath(new URL("../", import.meta.url));

export function dockerTarget(env, { verifying = false } = {}) {
  const {
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY_ID: id,
    DOCKER_PLATFORM: arch,
    DOCKER_TARGET: target,
  } = env;
  const repository = env.GITHUB_REPOSITORY?.toLowerCase();
  if (
    !/^[a-f0-9]{40}$/.test(sha ?? "") ||
    !/^[1-9][0-9]{0,17}$/.test(id ?? "") ||
    !/^[a-z0-9]+(?:[._-]+[a-z0-9]+)*\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*$/.test(
      repository ?? "",
    ) ||
    !["amd64", "arm64"].includes(arch) ||
    !["compose", "registry", "render"].includes(target) ||
    (target === "render" && arch !== "amd64")
  )
    throw new Error(
      "Invalid Docker target, revision or architecture. Render requires amd64.",
    );
  if (!(verifying && env.SELF_SERVICE_MODE === "verify")) {
    requireSelfServiceRepository(env);
    if (
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_REF !== "refs/heads/main" ||
      env.SELF_SERVICE_MODE !== "deploy" ||
      env.SELF_SERVICE_DOCKER_ENABLED !== "true"
    )
      throw new Error(
        "Use an enabled Docker installation on the fork's main branch.",
      );
  }
  const project = "savia-" + id;
  const packageName = "ghcr.io/" + repository + "-savia-" + id;
  const tag = sha + "-" + arch;
  return {
    id,
    sha,
    arch,
    target,
    project,
    packageName,
    image: project + ":" + tag,
    registryImage: packageName + ":" + tag,
  };
}

// Resolve the public Compose definition without loading an application env file.
// Only the host's private runtime.env is read when this model is started there.
export async function composeModel(target, run = execute) {
  const { stdout } = await run(
    "docker",
    [
      "compose",
      "--env-file",
      "/dev/null",
      "--project-name",
      target.project,
      "-f",
      join(root, "docker-compose.self-hosted.yml"),
      "config",
      "--no-env-resolution",
      "--no-path-resolution",
      "--format",
      "json",
    ],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        // Compose 2.38 still checks service files with --no-env-resolution.
        // Never let it look for a real runtime.env in the GitHub checkout.
        SAVIA_ENV_FILE: "/dev/null",
      },
    },
  );
  const { name, networks, services, volumes } = JSON.parse(stdout);
  if (
    name !== target.project ||
    !services?.savia?.build ||
    Object.keys(services).sort().join(",") !==
      "savia,storage,storage-config,storage-init" ||
    !/^chrislusf\/seaweedfs:4\.47@sha256:[a-f0-9]{64}$/.test(
      services.storage.image,
    )
  )
    throw new Error("Review the self-hosted Docker Compose definition.");
  delete services.savia.build;
  for (const [role, service] of Object.entries(services)) {
    if (role !== "storage") {
      const file = service.env_file;
      // Compose 2.38 omits the empty file. Compose 5 keeps its path.
      if (
        service.image !== "savia-self-hosted:local" ||
        (file !== undefined &&
          (file?.length !== 1 || (file[0]?.path ?? file[0]) !== "/dev/null"))
      )
        throw new Error("Unexpected Compose image or runtime configuration.");
      service.image = target.image;
      service.env_file = ["./runtime.env"];
    }
    if (
      (role === "storage" && service.env_file !== undefined) ||
      service.build ||
      service.privileged ||
      service.network_mode ||
      service.ports?.some((p) => p.host_ip !== "127.0.0.1") ||
      service.volumes?.some(
        (v) => v.type !== "volume" || !Object.hasOwn(volumes, v.source),
      ) ||
      Object.keys(service.environment ?? {}).some(
        (k) =>
          !["S3_ENDPOINT", "SAVIA_DATA_DIR", "SAVIA_ADMIN_DIR"].includes(k),
      )
    )
      throw new Error("Unexpected Docker provider service settings.");
  }
  for (const group of [networks, volumes])
    for (const [key, resource] of Object.entries(group))
      if (resource.external || resource.name !== name + "_" + key)
        throw new Error(
          "Only installation-specific Docker resources are allowed.",
        );
  return { name, services, networks, volumes };
}

export async function checkImage(target, run = execute) {
  const { stdout } = await run("docker", ["image", "inspect", target.image], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  const [manifest] = JSON.parse(stdout);
  if (
    manifest?.Os !== "linux" ||
    manifest.Architecture !== target.arch ||
    manifest.Config?.User !== "node" ||
    manifest.Config?.Labels?.["org.opencontainers.image.revision"] !==
      target.sha
  )
    throw new Error("Docker image identity differs from the verified target.");
  return manifest.Id;
}

// Invoke Docker directly so the token never occurs in process arguments.
export async function publishImage(env, { run = execute, login } = {}) {
  const target = dockerTarget(env);
  if (
    !["registry", "render"].includes(target.target) ||
    !env.GHCR_TOKEN?.trim() ||
    !/^[\w-]+(?:\[bot\])?$/.test(env.GITHUB_ACTOR ?? "")
  )
    throw new Error("A GitHub Packages release token and actor are required.");
  await checkImage(target, run);
  const config = await mkdtemp(join(tmpdir(), "savia-registry-"));
  try {
    const options = {
      env: { PATH: env.PATH, HOME: config, DOCKER_CONFIG: config },
      maxBuffer: 16 * 1024 * 1024,
    };
    const args = [
      "login",
      "ghcr.io",
      "--username",
      env.GITHUB_ACTOR,
      "--password-stdin",
    ];
    if (login) await login(args, options, env.GHCR_TOKEN);
    else
      await new Promise((resolve, reject) => {
        const cli = execFile("docker", args, options, (error) =>
          error ? reject(error) : resolve(),
        );
        cli.stdin.on("error", reject);
        cli.stdin.end(env.GHCR_TOKEN + "\n");
      });
    await run("docker", ["tag", target.image, target.registryImage], options);
    const result = await run("docker", ["push", target.registryImage], options);
    const digests = [
      ...new Set(
        [
          ...(result.stdout + "\n" + result.stderr).matchAll(
            /\bdigest: (sha256:[a-f0-9]{64})\b/g,
          ),
        ].map((m) => m[1]),
      ),
    ];
    if (digests.length !== 1) throw new Error("Unconfirmed registry digest");
    return {
      digest: digests[0],
      reference: target.packageName + "@" + digests[0],
    };
  } catch {
    throw new Error(
      "Unable to publish the verified image. Check the fork's package access.",
    );
  } finally {
    await rm(config, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  try {
    const action = process.argv[2];
    const target = dockerTarget(env, {
      verifying: action === "prepare" || action === "check",
    });
    if (action === "prepare") {
      await appendFile(env.GITHUB_OUTPUT, "image=" + target.image + "\n");
      if (target.target === "compose") await composeModel(target);
      console.log("Docker target validated.");
    } else if (action === "check") {
      await checkImage(target);
      console.log("Verified image revision, architecture and non-root user.");
    } else if (action === "publish") {
      const { digest, reference } = await publishImage(env);
      await appendFile(env.GITHUB_OUTPUT, "digest=" + digest + "\n");
      await appendFile(
        env.GITHUB_STEP_SUMMARY,
        "Verified image published as \x60" + reference + "\x60.\n",
      );
      console.log("Verified image pushed to the fork's registry.");
    } else throw new Error();
  } catch {
    console.error(
      "Docker target check or publication failed. Check the selected architecture, package access and fork setup.",
    );
    process.exitCode = 1;
  }
}
