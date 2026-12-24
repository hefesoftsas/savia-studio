import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { build } from "esbuild";
import { contributeServer } from "@aws-amplifygen3/adapter-nodejs";
import { hostingManifest } from "./hosting.mjs";
import { output, verify } from "./verify.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const serverDir = "apps/self-hosted/src";
const office = JSON.parse(
  await readFile(join(root, "apps/admin/office-runtime.json"), "utf8"),
);

function run(program, args, overrides = {}) {
  // Pass only the shell and package-manager settings needed for local builds.
  // In particular, never inherit cloud credentials or client build variables.
  const allowed = [
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "SYSTEMROOT",
    "CI",
    "PNPM_CONFIG_STRICT_DEP_BUILDS",
  ];
  const env = Object.fromEntries(
    allowed
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  execFileSync(program, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...env, ...overrides },
  });
}

async function buildAdmin(work) {
  const publicDir = join(work, "public");
  const admin = join(work, "admin");
  // Include only versioned public assets. This excludes local downloads,
  // credentials and files staged by other deployment tools.
  const publicRoot = join(root, "apps/admin/public");
  const publicFiles = execFileSync("git", ["ls-files", "-z", "--", "."], {
    cwd: publicRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
  for (const file of publicFiles) {
    if (file.startsWith("downloads/") || file.startsWith(".")) continue;
    await cp(join(publicRoot, file), join(publicDir, file));
  }
  run("pnpm", ["--filter", "@savia/admin", "run", "build:assets"], {
    SAVIA_ADMIN_IGNORE_ENV_FILES: "true",
    SAVIA_ADMIN_PUBLIC_DIR: publicDir,
    SAVIA_ADMIN_OUT_DIR: admin,
    SAVIA_CI_FLOWS_ENABLED: "false",
    VITE_SAVIA_REALTIME_DISABLED: "true",
  });
  return admin;
}

async function installOffice(directory) {
  run(process.execPath, ["scripts/prepare-office-runtime.mjs"]);
  const dest = join(directory, "office/runtime", office.build);
  await mkdir(dest, { recursive: true });
  for (const name of Object.keys(office.files)) {
    const from = join(root, ".cache/office-runtime", office.build, name);
    const to = join(dest, name);
    if (name === "soffice.data" || name === "soffice.wasm")
      await pipeline(
        createReadStream(from),
        createGzip({ level: 6 }),
        createWriteStream(to),
      );
    else await copyFile(from, to);
  }
}

async function buildCompute(stage, directory) {
  // Stage just the runtime closure. Never pass the checkout to the adapter's
  // whole-project copier. Preserve the relative paths of the SQL and worker.
  const source = join(stage, serverDir);
  await mkdir(join(source, "shell"), { recursive: true });
  await writeFile(join(stage, "package.json"), '{"type":"module"}\n');
  await copyFile(
    join(directory, "static/index.html"),
    join(source, "shell/index.html"),
  );
  const settings = {
    absWorkingDir: root,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    jsx: "automatic",
    banner: {
      js: 'import {createRequire as localRequire} from "node:module";const require=localRequire(import.meta.url);',
    },
    // The native server supplies its own SMTP transport.
    external: ["cloudflare:sockets"],
    logOverride: { "empty-glob": "silent" },
  };
  const server = await build({
    ...settings,
    entryPoints: ["apps/amplify/src/server.ts"],
    outfile: join(source, "server.mjs"),
    metafile: true,
  });
  if (
    Object.keys(server.metafile.inputs).some((file) =>
      file.includes("/solutions/mcp/"),
    )
  )
    throw new Error(
      "Private solution handlers are not part of the Amplify Basic build.",
    );
  await build({
    ...settings,
    entryPoints: [serverDir + "/hook-worker.ts"],
    outfile: join(source, "hook-worker.ts"),
  });
  const fromServer = createRequire(join(root, serverDir, "hooks.ts"));
  const fromQuickJs = createRequire(fromServer.resolve("quickjs-emscripten"));
  await copyFile(
    fromQuickJs.resolve("@jitl/quickjs-wasmfile-release-sync/wasm"),
    join(source, "emscripten-module.wasm"),
  );
  for (const folder of [
    "packages/db/postgres",
    "apps/savia-request/postgres",
  ]) {
    await mkdir(join(stage, folder), { recursive: true });
    for (const file of await readdir(join(root, folder))) {
      if (file.endsWith(".sql"))
        await copyFile(join(root, folder, file), join(stage, folder, file));
    }
  }
  const { compute } = await contributeServer({
    projectRoot: stage,
    outputDir: directory,
    trace: false,
    servers: { savia: { entrypoint: serverDir + "/server.mjs" } },
  });
  await writeFile(
    join(directory, "deployment-manifest.json"),
    JSON.stringify(hostingManifest(compute), null, 2) + "\n",
  );
}

export async function packageApp(work, admin) {
  const directory = join(work, "artifact");
  await mkdir(directory);
  await cp(admin, join(directory, "static"), { recursive: true });
  await installOffice(join(directory, "static"));
  await buildCompute(join(work, "compute-input"), directory);
  const totals = await verify(directory);
  await rm(output, { recursive: true, force: true });
  await rename(directory, output);
  console.log("Verified Savia Amplify Gen 3 build", totals);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const work = await mkdtemp(join(root, "apps/amplify/.amplify-build-"));
  try {
    await packageApp(work, await buildAdmin(work));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
