import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { composeModel, dockerTarget } from "./docker-provider.mjs";

export function sshTarget(env) {
  const target = dockerTarget(env);
  const host = env.SELF_HOST_DOCKER_HOST;
  const user = env.SELF_HOST_DOCKER_USER;
  const port = env.SELF_HOST_DOCKER_PORT || "22";
  const key = env.SELF_HOST_DOCKER_HOST_KEY?.trim();
  const digest = env.EXPECTED_SHA256;
  if (
    target.target !== "compose" ||
    !host ||
    host.length > 253 ||
    (!isIP(host) &&
      (!host.includes(".") ||
        host
          .split(".")
          .some(
            (part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part),
          ))) ||
    /(?:^|\.)(?:hefesoft\.com|localhost|local|internal)$/i.test(host) ||
    !/^[a-z_][a-z0-9_-]{0,30}$/.test(user ?? "") ||
    user === "root" ||
    !/^[1-9][0-9]{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    !/^[a-f0-9]{64}$/.test(digest ?? "") ||
    !/^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(key ?? "") ||
    !env.SELF_HOST_DOCKER_SSH_KEY?.trim()
  )
    throw new Error(
      "Check the independent Docker host, verified host key, login and archive digest.",
    );
  return { ...target, host, user, port, key, digest };
}

// Quote for the remote user's shell. Only validated public metadata, an
// audited script and the credential-free Compose model enter the command.
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
export async function hostCommand(target, model) {
  const script = await readFile(
    new URL("./docker-provider-host.sh", import.meta.url),
    "utf8",
  );
  return [
    "sh",
    "-c",
    script,
    "savia-release",
    target.project,
    target.image,
    target.arch,
    target.sha,
    target.digest,
    model.services.storage.image,
    Buffer.from(JSON.stringify(model)).toString("base64"),
  ]
    .map(quote)
    .join(" ");
}

async function transfer(file, args) {
  const child = spawn("ssh", args, {
    stdio: ["pipe", "pipe", "ignore"],
    env: { PATH: process.env.PATH },
    signal: AbortSignal.timeout(20 * 60_000),
  });
  let tail = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    tail = (tail + chunk).slice(-200);
  });
  const result = new Promise((ok, fail) => {
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0 ? ok() : fail(new Error("Remote command failed")),
    );
  });
  try {
    await Promise.all([pipeline(createReadStream(file), child.stdin), result]);
    return tail.trimEnd().split("\n").at(-1);
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

export async function deployCompose(
  file,
  { env = process.env, render = composeModel, send = transfer } = {},
) {
  const target = sshTarget(env);
  const model = await render(target);
  const work = await mkdtemp(join(tmpdir(), "savia-docker-access-"));
  try {
    const identity = join(work, "key");
    const hosts = join(work, "known_hosts");
    await writeFile(
      identity,
      env.SELF_HOST_DOCKER_SSH_KEY.trim().replaceAll("\r\n", "\n") + "\n",
      { mode: 0o600 },
    );
    await writeFile(hosts, "savia-target " + target.key + "\n", {
      mode: 0o600,
    });
    const result = await send(file, [
      "-T",
      "-F",
      "/dev/null",
      "-i",
      identity,
      "-p",
      target.port,
      "-l",
      target.user,
      "-o",
      "BatchMode=yes",
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "IdentityAgent=none",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "GlobalKnownHostsFile=/dev/null",
      "-o",
      "HostKeyAlias=savia-target",
      "-o",
      "HostKeyAlgorithms=ssh-ed25519",
      "-o",
      "UserKnownHostsFile=" + hosts,
      "-o",
      "UpdateHostKeys=no",
      "-o",
      "ClearAllForwardings=yes",
      "-o",
      "ForwardAgent=no",
      "-o",
      "ConnectTimeout=30",
      "-o",
      "ServerAliveInterval=20",
      "-o",
      "ServerAliveCountMax=6",
      "--",
      target.host,
      await hostCommand(target, model),
    ]);
    if (result !== "SAVIA_DOCKER_OK " + target.sha) throw new Error();
  } catch {
    throw new Error(
      "Docker host did not confirm the release. Inspect the configured host and its Compose project before retrying.",
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error();
    await deployCompose(resolve(process.argv[2]));
    console.log("Verified the running Docker revision and database health.");
  } catch {
    console.error(
      "Unable to confirm the Docker installation. Check the SSH pin, access, runtime.env and available space on your server.",
    );
    process.exitCode = 1;
  }
}
