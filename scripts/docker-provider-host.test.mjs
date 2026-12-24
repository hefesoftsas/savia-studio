import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hostCommand } from "./docker-provider-ssh.mjs";

test(
  "the remote installer checks prerequisites, transfer and health before recording a release",
  { skip: process.platform === "win32" },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "savia-host-test-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const bin = join(home, "bin");
    const sha = "d".repeat(40);
    const archive = Buffer.from("disposable image fixture");
    const target = {
      project: "savia-123456789",
      image: "savia-123456789:" + sha + "-amd64",
      arch: "amd64",
      sha,
      digest: createHash("sha256").update(archive).digest("hex"),
    };
    const model = {
      name: target.project,
      services: {
        storage: { image: "chrislusf/seaweedfs:4.47@sha256:" + "b".repeat(64) },
        savia: { image: target.image, env_file: ["./runtime.env"] },
      },
    };
    const command = await hostCommand(target, model);
    const root = join(home, ".config/savia", target.project);
    const runtime = join(root, "runtime.env");
    const output = join(root, "compose.json");
    const trace = join(home, "trace");
    await mkdir(root, { recursive: true, mode: 0o700 });
    await mkdir(bin);
    await writeFile(
      runtime,
      "SAVIA_PUBLIC_ORIGIN=https://app.example.org\nS3_PUBLIC_ENDPOINT=https://s3.example.org\nSAVIA_DATABASE_DRIVER=sqlite\n" +
        'UNTRUSTED=$(touch "$HOME/sourced")\n',
      { mode: 0o600 },
    );
    const install = async (name, source) =>
      writeFile(join(bin, name), "#!/bin/sh\nset -eu\n" + source + "\n", {
        mode: 0o700,
      });
    if (process.platform === "darwin") {
      await install(
        "stat",
        'case "$2" in %a) /usr/bin/stat -f %Lp "$3" ;; %u) /usr/bin/stat -f %u "$3" ;; *) exit 1 ;; esac',
      );
    }
    await install("flock", 'test "$*" = "-n 9"\ntest "$BLOCK" != lock');
    await install(
      "docker",
      [
        'echo "$*" >> "$HOME/trace"',
        'case "$*" in',
        '  "context show") echo local ;;',
        '  "context inspect "*) if [ "$BLOCK" = remote ]; then echo tcp://remote; else echo unix:///fixture; fi ;;',
        '  "info --format "*) if [ "$BLOCK" = arch ]; then echo linux/aarch64; else echo linux/x86_64; fi ;;',
        '  "compose version"|"compose "*" config --quiet") ;;',
        '  "image load --quiet --input "*) test -f "$5" ;;',
        '  "image inspect --format "*) echo "linux/amd64 node $REVISION" ;;',
        '  "image inspect chrislusf/"*) ;;',
        '  "compose "*" up --detach --no-build --pull never --wait --wait-timeout 240 savia") ;;',
        '  "compose "*" exec -T savia cat "*) if [ "$BLOCK" = stale ]; then echo old; else echo "$REVISION"; fi ;;',
        '  "compose "*" exec -T savia node -e "*) test "$BLOCK" != health ;;',
        "  *) exit 5 ;;",
        "esac",
      ].join("\n"),
    );
    for (const block of [
      "mode",
      "remote",
      "arch",
      "lock",
      "checksum",
      "stale",
      "health",
      "none",
    ]) {
      await chmod(runtime, block === "mode" ? 0o644 : 0o600);
      await writeFile(trace, "");
      const result = spawnSync("sh", ["-c", command], {
        cwd: home,
        env: {
          HOME: home,
          PATH: bin + ":" + process.env.PATH,
          BLOCK: block,
          REVISION: sha,
          DOCKER_HOST: "tcp://ignored",
        },
        input: block === "checksum" ? "wrong archive" : archive,
        encoding: "utf8",
        timeout: 10000,
      });
      const calls = await readFile(trace, "utf8");
      assert(!existsSync(join(home, "sourced")));
      assert(
        !(await readdir(root)).some((path) => path.startsWith(".release-")),
      );
      assert.doesNotMatch(
        calls,
        /compose .* down|volume rm|image rm|--build |--remove-orphans/,
      );
      if (block === "none") {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout.trim(), "SAVIA_DOCKER_OK " + sha);
        assert.deepEqual(JSON.parse(await readFile(output, "utf8")), model);
        assert.match(
          calls,
          /config --quiet[\s\S]+image load[\s\S]+up --detach[\s\S]+savia cat[\s\S]+savia node/,
        );
      } else {
        assert.notEqual(result.status, 0, block);
        assert.doesNotMatch(result.stdout, /SAVIA_DOCKER_OK/);
        assert(!existsSync(output));
        if (!["stale", "health"].includes(block))
          assert.doesNotMatch(calls, /image load|up --detach/);
      }
    }
  },
);
