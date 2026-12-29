import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bundleRuntimeWorker,
  previewWorkerStartupOptions,
} from "./runtime-artifact.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const execFileAsync = promisify(execFile);

test("Wrangler freezes minified Worker exports, modules and public HTML", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "savia-minified-worker-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "bundle");
  const configPath = join(directory, "wrangler.json");
  const config = {
    name: "savia-minify-test",
    main: "worker.ts",
    compatibility_date: "2026-09-04",
    durable_objects: {
      bindings: [{ name: "OBJECT", class_name: "ExampleObject" }],
    },
    workflows: [
      {
        name: "example-workflow",
        binding: "WORKFLOW",
        class_name: "ExampleWorkflow",
      },
    ],
    rules: [{ type: "CompiledWasm", globs: ["**/*.wasm"], fallthrough: true }],
  };
  await mkdir(output);
  await writeFile(configPath, JSON.stringify(config));
  await writeFile(
    join(directory, "public.html"),
    "<main>__PLUGIN_CONTENT__</main>",
  );
  await writeFile(
    join(directory, "module.wasm"),
    Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0),
  );
  await writeFile(
    join(directory, "worker.ts"),
    `import { DurableObject, WorkflowEntrypoint } from "cloudflare:workers";
import template from "./public.html";
import wasm from "./module.wasm";
export class ExampleObject extends DurableObject {}
export class ExampleWorkflow extends WorkflowEntrypoint {}
export default {
  fetch(request: Request) {
    const publicPluginContent = new URL(request.url).pathname === "/public/plugin" ? "installed" : "missing";
    return new Response(template.replace("__PLUGIN_CONTENT__", publicPluginContent) + String(wasm instanceof WebAssembly.Module));
  }
};`,
  );
  const runWrangler = (args) =>
    execFileAsync(join(root, "apps/api/node_modules/.bin/wrangler"), args, {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        CI: "true",
        WRANGLER_SEND_METRICS: "false",
      },
    });
  const bundle = await bundleRuntimeWorker(
    {
      path: configPath,
      config,
      directory: output,
      metafile: join(directory, "meta.json"),
    },
    runWrangler,
  );
  const code = await readFile(join(output, bundle.main), "utf8");
  assert.doesNotMatch(code, /publicPluginContent/);
  assert.match(code, /ExampleObject/);
  assert.match(code, /ExampleWorkflow/);
  assert.ok(
    (await readFile(join(output, bundle.main + ".map"), "utf8")).length,
  );
  const requireApi = createRequire(join(root, "apps/api/package.json"));
  const { Miniflare, convertV4MiniflareOptions } = requireApi("miniflare");
  const options = await previewWorkerStartupOptions(output, {
    ...config,
    ...bundle,
  });
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      workers: [options],
    }),
  );
  try {
    const response = await runtime.dispatchFetch(
      "http://localhost/public/plugin",
    );
    assert.equal(await response.text(), "<main>installed</main>true");
  } finally {
    await runtime.dispose();
  }
});
