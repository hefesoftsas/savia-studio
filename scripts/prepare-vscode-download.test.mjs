import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { prepareVscodeDownload } from "./lib/prepare-vscode-download.mjs";

test("all admin distribution builds prepare the VSIX through the common asset build", async () => {
  const admin = JSON.parse(
    await fs.readFile(
      new URL("../apps/admin/package.json", import.meta.url),
      "utf8",
    ),
  );
  for (const command of [admin.scripts.build, admin.scripts["build:assets"]]) {
    assert.ok(command.indexOf("build:downloads") >= 0);
    assert.ok(
      command.indexOf("build:downloads") < command.indexOf("vite build"),
    );
  }
  assert.match(
    admin.scripts["build:downloads"],
    /prepare-vscode-download\.mjs/,
  );
  const docker = await fs.readFile(
    new URL("../apps/self-hosted/Dockerfile", import.meta.url),
    "utf8",
  );
  assert.ok(docker.includes("cp --parents apps/*/package.json"));
  assert.ok(docker.includes("apps/flows/packages/*/package.json"));
  assert.ok(
    docker.includes("COPY --from=workspace-manifests /manifests/apps/ apps/"),
  );
  assert.ok(
    docker.includes(
      "USER node\nRUN test -r apps/self-hosted/node_modules/tsx/dist/loader.mjs",
    ),
  );
  assert.match(
    docker,
    /cp --parents packages\/\*\/package\.json \/manifests\//,
  );
  const manifests = docker.indexOf(
    "COPY --from=workspace-manifests /manifests/packages/ packages/",
  );
  assert.ok(
    manifests >= 0 &&
      manifests < docker.indexOf("pnpm install --frozen-lockfile"),
  );
  assert.match(docker, /solutions\/\*\/manifest\.json/);
  assert.ok(
    docker.includes("COPY --from=build /runtime/solutions ./solutions"),
  );
  assert.ok(!docker.includes("COPY --from=build /srv/solutions"));
  assert.match(docker, /RUN pnpm --filter @savia\/admin run build:assets/);
  assert.doesNotMatch(
    docker,
    /RUN pnpm --filter @savia\/admin exec vite build/,
  );
});

test("concurrent admin builds package and stage independent VSIX downloads", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "savia-vsix-build-test-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(
    new URL("./prepare-vscode-download.mjs", import.meta.url),
  );
  const run = promisify(execFile);
  const outputs = ["first", "second"].map((name) => path.join(root, name));
  const results = await Promise.allSettled(
    outputs.map((publicDirectory) =>
      run(process.execPath, [script], {
        env: {
          ...process.env,
          TMPDIR: root,
          TEMP: root,
          TMP: root,
          SAVIA_ADMIN_PUBLIC_DIR: publicDirectory,
        },
      }),
    ),
  );
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
  for (const publicDirectory of outputs) {
    const downloads = path.join(publicDirectory, "downloads");
    const files = await fs.readdir(downloads);
    const vsix = files.find((entry) => entry.endsWith(".vsix"));
    assert.match(vsix, /^savia-plugin-authoring-/);
    assert.deepEqual(files.sort(), [vsix, `${vsix}.sha256`]);
    const checksum = createHash("sha256")
      .update(await fs.readFile(path.join(downloads, vsix)))
      .digest("hex");
    assert.equal(
      await fs.readFile(path.join(downloads, `${vsix}.sha256`), "utf8"),
      `${checksum} *${vsix}\n`,
    );
  }
  assert.deepEqual((await fs.readdir(root)).sort(), ["first", "second"]);
});

async function fixture(t, { validChecksum = true, separator = " *" } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "savia-vsix-stage-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const artifactsDir = path.join(root, "artifacts");
  const downloadsDir = path.join(root, "downloads");
  await fs.mkdir(artifactsDir, { recursive: true });
  await fs.mkdir(downloadsDir, { recursive: true });
  const version = "1.2.3";
  const filename = `savia-plugin-authoring-${version}.vsix`;
  const bytes = Buffer.from("fake vsix payload");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const manifestPath = path.join(root, "package.json");
  await fs.writeFile(manifestPath, JSON.stringify({ version }));
  await fs.writeFile(path.join(artifactsDir, filename), bytes);
  await fs.writeFile(
    path.join(artifactsDir, `${filename}.sha256`),
    `${validChecksum ? checksum : "0".repeat(64)}${separator}${filename}\n`,
  );
  return {
    artifactsDir,
    bytes,
    checksum,
    downloadsDir,
    filename,
    manifestPath,
  };
}

test("stages the manifest-versioned VSIX and checksum while preserving unrelated files", async (t) => {
  const setup = await fixture(t);
  const previous = "savia-plugin-authoring-0.9.0.vsix";
  await fs.writeFile(path.join(setup.downloadsDir, previous), "old version");
  await fs.writeFile(path.join(setup.downloadsDir, "readme.txt"), "keep me");

  const result = await prepareVscodeDownload(setup);

  assert.equal(result.filename, setup.filename);
  assert.equal(result.checksum, setup.checksum);
  assert.deepEqual(
    await fs.readFile(path.join(setup.downloadsDir, setup.filename)),
    setup.bytes,
  );
  assert.equal(
    await fs.readFile(
      path.join(setup.downloadsDir, `${setup.filename}.sha256`),
      "utf8",
    ),
    `${setup.checksum} *${setup.filename}\n`,
  );
  await assert.rejects(fs.stat(path.join(setup.downloadsDir, previous)), {
    code: "ENOENT",
  });
  assert.equal(
    await fs.readFile(path.join(setup.downloadsDir, "readme.txt"), "utf8"),
    "keep me",
  );
});

test("publishes legacy input checksums in the standard verification format", async (t) => {
  const setup = await fixture(t, { separator: " " });

  await prepareVscodeDownload(setup);

  const published = path.join(setup.downloadsDir, `${setup.filename}.sha256`);
  assert.equal(
    await fs.readFile(published, "utf8"),
    `${setup.checksum} *${setup.filename}\n`,
  );
});

test("rejects a checksum mismatch without changing staged files", async (t) => {
  const setup = await fixture(t, { validChecksum: false });
  const existing = path.join(setup.downloadsDir, setup.filename);
  await fs.writeFile(existing, "previously staged");
  await fs.writeFile(path.join(setup.downloadsDir, "readme.txt"), "keep me");

  await assert.rejects(
    prepareVscodeDownload(setup),
    /checksum is missing or invalid/,
  );

  assert.equal(await fs.readFile(existing, "utf8"), "previously staged");
  assert.equal(
    await fs.readFile(path.join(setup.downloadsDir, "readme.txt"), "utf8"),
    "keep me",
  );
});

test("keeps the previous download when publishing the replacement checksum fails", async (t) => {
  const setup = await fixture(t);
  const previous = "savia-plugin-authoring-0.9.0.vsix";
  const previousBytes = Buffer.from("previous package");
  const previousChecksum = createHash("sha256")
    .update(previousBytes)
    .digest("hex");
  const previousChecksumFile = `${previousChecksum} ${previous}\n`;
  await fs.writeFile(path.join(setup.downloadsDir, previous), previousBytes);
  await fs.writeFile(
    path.join(setup.downloadsDir, `${previous}.sha256`),
    previousChecksumFile,
  );
  await fs.mkdir(path.join(setup.downloadsDir, `${setup.filename}.sha256`));

  await assert.rejects(prepareVscodeDownload(setup));

  assert.deepEqual(
    await fs.readFile(path.join(setup.downloadsDir, previous)),
    previousBytes,
  );
  assert.equal(
    await fs.readFile(
      path.join(setup.downloadsDir, `${previous}.sha256`),
      "utf8",
    ),
    previousChecksumFile,
  );
  await assert.rejects(fs.stat(path.join(setup.downloadsDir, setup.filename)), {
    code: "ENOENT",
  });

  const sameVersion = path.join(setup.downloadsDir, setup.filename);
  await fs.writeFile(sameVersion, previousBytes);
  await assert.rejects(prepareVscodeDownload(setup));
  assert.deepEqual(await fs.readFile(sameVersion), previousBytes);
  assert.ok(
    (await fs.readdir(setup.downloadsDir)).every(
      (entry) => !entry.startsWith(".savia-vsix-"),
    ),
  );
});
