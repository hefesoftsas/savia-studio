import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyPreviewCodeChanges,
  derivePreviewCodeScope,
} from "./preview-code-release.mjs";

function releaseRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "savia-frontend-warmup-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  git("init", "-b", "main");
  git("config", "user.email", "test@example.test");
  git("config", "user.name", "Release test");
  git("config", "commit.gpgsign", "false");
  const commit = (path, text) => {
    const filepath = join(cwd, path);
    mkdirSync(dirname(filepath), { recursive: true });
    writeFileSync(filepath, text);
    git("add", path);
    git("commit", "-m", "Fixture update");
    return git("rev-parse", "HEAD");
  };
  return { cwd, git, commit };
}

test("the frontend warmup plans exact main pushes before requiring build inputs", (t) => {
  const { cwd, git, commit } = releaseRepo(t);
  const plan = (base, hostedFrontendRevision = "") => {
    const output = join(cwd, "workflow-output");
    writeFileSync(output, "");
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("./warm-preview-frontend.mjs", import.meta.url)),
        "--plan",
      ],
      {
        cwd,
        env: {
          ...process.env,
          GITHUB_EVENT_NAME: "push",
          GITHUB_REF: "refs/heads/main",
          GITHUB_SHA: git("rev-parse", "HEAD"),
          GITHUB_OUTPUT: output,
          PREVIEW_PUSH_BASE: base,
          SAVIA_PREVIEW_HOSTED_FRONTEND_REVISION: hostedFrontendRevision,
          PREVIEW_PLUGIN_EDITOR_ORIGIN: "",
        },
      },
    );
    return readFileSync(output, "utf8");
  };
  commit("apps/admin/src/view.tsx", "export const value = 1;\n");
  const initial = commit(
    "apps/api/src/service.ts",
    "export const value = 1;\n",
  );
  const tooling = commit(
    "infra/pulumi/prepare-release.mjs",
    "export const value = 1;\n",
  );
  assert.equal(plan(initial), "needed=false\n");
  const backend = commit(
    "apps/api/src/service.ts",
    "export const value = 2;\n",
  );
  assert.equal(plan(tooling), "needed=false\n");
  commit("apps/admin/src/view.tsx", "export const value = 2;\n");
  assert.equal(plan(backend), "needed=true\n");
  assert.equal(plan("0".repeat(40)), "needed=true\n");
  const hostedRevision = "b".repeat(40);
  assert.equal(plan(backend, hostedRevision), "needed=true\n");
  const pinned = commit(
    "deployment/hosted-plugins.json",
    JSON.stringify({ revision: hostedRevision }),
  );
  assert.equal(plan(backend, hostedRevision), "needed=false\n");
  assert.equal(plan(backend, "false"), "needed=true\n");
  commit("apps/admin/src/view.tsx", "export const value = 3;\n");
  assert.equal(plan(pinned), "needed=true\n");
  assert.equal(plan(pinned, hostedRevision), "needed=false\n");
  commit(
    "deployment/hosted-plugins.json",
    JSON.stringify({ revision: "c".repeat(40) }),
  );
  assert.equal(plan(backend, hostedRevision), "needed=true\n");
});

test("new regular Admin TSX and CSS files select the frontend pair", async (t) => {
  const { cwd, commit } = releaseRepo(t);
  commit("apps/admin/src/app.tsx", "export const view = null;\n");
  const base = commit("apps/api/src/service.ts", "export const value = 1;\n");
  const component = commit(
    "apps/admin/src/features/studio-engine/form-scope.tsx",
    "export const scope = 'current';\n",
  );
  const style = commit("apps/admin/src/components/Form.css", ".form {}\n");
  const combined = commit(
    "apps/api/src/service.ts",
    "export const value = 2;\n",
  );
  for (const head of [component, style]) {
    assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
      base,
      head,
      targets: ["pluginEditor", "gateway"],
    });
  }
  assert.deepEqual(
    await derivePreviewCodeScope({ base, head: combined, cwd }),
    { base, head: combined, targets: ["api", "pluginEditor", "gateway"] },
  );
});

test("modified plugin project session selects only the frontend release pair", async (t) => {
  const { cwd, commit } = releaseRepo(t);
  commit(
    "apps/admin/src/features/studio-engine/plugin-project-session.ts",
    "export const session = 'base';\n",
  );
  const base = commit("apps/api/src/service.ts", "export const value = 1;\n");
  const head = commit(
    "apps/admin/src/features/studio-engine/plugin-project-session.ts",
    "export const session = 'updated';\n",
  );

  assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
    base,
    head,
    targets: ["pluginEditor", "gateway"],
  });
});

test("member lookup changes select the frontend pair and the affected API", async (t) => {
  const { cwd, commit } = releaseRepo(t);
  const client = "apps/admin/src/api/access-control-client.ts";
  const api = "apps/api/src/routes/access-control.ts";
  commit(client, "export const client = 'base';\n");
  const base = commit(api, "export const endpoint = 'base';\n");
  const frontend = commit(client, "export const client = 'search';\n");
  const combined = commit(api, "export const endpoint = 'search';\n");
  assert.deepEqual(
    await derivePreviewCodeScope({ base, head: frontend, cwd }),
    {
      base,
      head: frontend,
      targets: ["pluginEditor", "gateway"],
    },
  );
  assert.deepEqual(
    await derivePreviewCodeScope({ base, head: combined, cwd }),
    {
      base,
      head: combined,
      targets: ["api", "pluginEditor", "gateway"],
    },
  );
});

test("safe additions and removals stay scoped while symlinks, binary content, entrypoints and schema keep the full release", async (t) => {
  const { cwd, git, commit } = releaseRepo(t);
  let base = commit("apps/admin/src/app.tsx", "export const view = null;\n");
  for (const [path, content, expected] of [
    [
      "apps/admin/src/features/studio-engine/plugin-project-session.ts",
      "export const session = 'new';\n",
      ["pluginEditor", "gateway"],
    ],
    [
      "apps/admin/src/features/pages/known.ts",
      "export const x = 1;\n",
      ["pluginEditor", "gateway"],
    ],
    ["apps/api/src/new-worker-source.ts", "export const x = 1;\n", ["api"]],
  ]) {
    const head = commit(path, content);
    assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
      base,
      head,
      targets: expected,
    });
    base = head;
  }
  for (const [path, content] of [
    [
      "apps/admin/src/features/studio-engine/unknown.ts",
      "export const x = 1;\n",
    ],
    [
      "apps/admin/src/features/studio-engine/unknown.js",
      "export const x = 1;\n",
    ],
    [
      "apps/admin/src/components/Schema.tsx",
      "const sql = 'CREATE TABLE sample';\n",
    ],
    ["apps/admin/src/components/Bundle.tsx", Buffer.from([0])],
    ["apps/api/src/index.ts", "export const x = 1;\n"],
    ["apps/api/src/new-schema.ts", "CREATE TABLE users (id TEXT);\n"],
    ["apps/api/src/migration-helper.ts", "export const x = 1;\n"],
    ["apps/admin/wrangler.preview.jsonc", "{}\n"],
  ]) {
    const head = commit(path, content);
    assert.equal(await derivePreviewCodeScope({ base, head, cwd }), null, path);
    base = head;
  }
  const link = "apps/admin/src/Alias.tsx";
  symlinkSync("app.tsx", join(cwd, link));
  git("add", link);
  git("commit", "-m", "Add fixture symlink");
  let head = git("rev-parse", "HEAD");
  assert.equal(await derivePreviewCodeScope({ base, head, cwd }), null);
  base = head;
  git("rm", "apps/admin/src/app.tsx");
  git("commit", "-m", "Remove fixture component");
  head = git("rev-parse", "HEAD");
  assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
    base,
    head,
    targets: ["pluginEditor", "gateway"],
  });
  base = head;
  git("rm", "apps/admin/src/features/studio-engine/plugin-project-session.ts");
  git("commit", "-m", "Remove plugin project session module");
  head = git("rev-parse", "HEAD");
  assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
    base,
    head,
    targets: ["pluginEditor", "gateway"],
  });
  base = head;
  git("rm", "apps/api/src/new-worker-source.ts");
  git("commit", "-m", "Remove safe API source module");
  head = git("rev-parse", "HEAD");
  assert.deepEqual(await derivePreviewCodeScope({ base, head, cwd }), {
    base,
    head,
    targets: ["api"],
  });
  base = head;
  git("rm", "apps/api/src/new-schema.ts");
  git("commit", "-m", "Remove schema-containing API module");
  head = git("rev-parse", "HEAD");
  assert.equal(await derivePreviewCodeScope({ base, head, cwd }), null);
});

test("unreadable modified source keeps the full release", async (t) => {
  const { cwd, commit } = releaseRepo(t);
  const path = "apps/admin/src/View.tsx";
  const valid = commit(path, "export const view = null;\n");
  const invalid = commit(path, Buffer.from([0xff]));
  const restored = commit(path, "export const view = true;\n");
  for (const [base, head] of [
    [valid, invalid],
    [invalid, restored],
  ])
    assert.equal(await derivePreviewCodeScope({ base, head, cwd }), null);
});

const file = (
  path,
  before = "export const x = 1",
  after = "export const x = 2",
) => ({ path, before, after });
const rawModified = (path) =>
  `:100644 100644 ${"a".repeat(40)} ${"b".repeat(40)} M\0${path}\0`;
test("isolated source targets and conservative shared coordinator fallback", () => {
  assert.deepEqual(
    classifyPreviewCodeChanges([file("apps/api/src/auth/admin-oauth.ts")]),
    ["api"],
  );
  assert.equal(
    classifyPreviewCodeChanges([file("packages/backup-gate/index.mjs")]),
    null,
  );
});

test("the assistant API and audited shared client select MCP before API", () => {
  assert.deepEqual(
    classifyPreviewCodeChanges([
      file("apps/api/src/assistant/service.ts"),
      file("apps/mcp/src/server.ts"),
      file("packages/release-catalog/src/assistant-api-client.ts"),
    ]),
    ["mcp", "api"],
  );
  assert.deepEqual(
    classifyPreviewCodeChanges([
      file("packages/release-catalog/src/assistant-api-client.ts"),
    ]),
    ["mcp", "api"],
  );
  assert.equal(
    classifyPreviewCodeChanges([
      file("packages/release-catalog/src/assistant-contracts.ts"),
    ]),
    null,
  );
  assert.equal(
    classifyPreviewCodeChanges([file("apps/mcp/src/new-tool.ts", null)]),
    null,
  );
});
test("unknown, configuration, schema and entrypoint changes require full publication", () => {
  for (const path of [
    "pnpm-lock.yaml",
    "infra/pulumi/index.ts",
    "apps/auth/src/index.ts",
    "apps/api/src/env.ts",
    "apps/mcp/src/index.ts",
    "apps/mcp/src/config.ts",
    "packages/db/migrations/01.sql",
    "apps/admin/vite.config.ts",
    "apps/admin/src/plugin-vscode-runtime.ts",
  ])
    assert.equal(classifyPreviewCodeChanges([file(path)]), null, path);
  for (const source of [
    "CREATE TABLE users",
    "CREATE UNIQUE INDEX users_email",
    "CREATE TEMP TABLE users",
    "ALTER TABLE users",
    "getMigrations(auth)",
    "betterAuth({})",
    "oauthProvider({})",
  ])
    assert.equal(
      classifyPreviewCodeChanges([file("apps/auth/src/session.ts", source)]),
      null,
      source,
    );
  assert.equal(
    classifyPreviewCodeChanges([file("apps/api/src/new.ts", null)]),
    null,
  );
  assert.equal(classifyPreviewCodeChanges([file("docs/guide.md")]), null);
});

test("generated OpenAPI path updates keep an eligible frontend and API release scoped", () => {
  const path = "apps/admin/src/api/generated/openapi.ts";
  const before = [
    "export interface paths {",
    "  /** @description Connection belongs to a different user */",
    "  calendar: string;",
    "}",
    "",
  ].join("\n");
  const after = before.replace(
    "Connection belongs to a different user",
    "Connection or calendar access was denied",
  );
  const runtime = [
    file("apps/admin/src/features/my-day-widgets/agenda-widget.tsx"),
    file("apps/api/src/personal-integrations/operations.ts"),
  ];

  assert.deepEqual(
    classifyPreviewCodeChanges([...runtime, { path, before, after }]),
    ["api", "pluginEditor", "gateway"],
  );
  assert.deepEqual(
    classifyPreviewCodeChanges([
      ...runtime,
      {
        path,
        before,
        after: after.replace("calendar: string", "calendar: number"),
      },
    ]),
    ["api", "pluginEditor", "gateway"],
  );
  for (const unclassified of [
    { path, before, after: "export const version = 2;\n" },
    { path, before, after: after + "\nCREATE TABLE leaked (id TEXT);\n" },
    { path, before, after: null },
  ])
    assert.equal(classifyPreviewCodeChanges([...runtime, unclassified]), null);
  assert.equal(
    classifyPreviewCodeChanges([
      ...runtime,
      { path, before, after },
      file(
        "apps/api/src/personal-integrations/store.ts",
        "CREATE TABLE sample",
      ),
    ]),
    null,
  );
});

test("frontend source freezes both frontend targets and includes compatible API and MCP changes", () => {
  for (const path of [
    "apps/admin/src/components/Button.tsx",
    "apps/admin/src/app.css",
    "apps/admin/src/i18n/locales/savia.ts",
    "apps/admin/src/features/tenant-registration/registration-messages.ts",
    "apps/admin/src/features/tenant-registration/tenant-registration-messages.ts",
    "apps/admin/src/features/bookings/booking-organization-link.ts",
    "apps/admin/src/features/pages/read-cache.ts",
    "apps/admin/src/features/tenants/use-current-tenant.ts",
    "apps/admin/src/features/my-day-widgets/data.ts",
    "apps/admin/src/features/my-day-widgets/types.ts",
    "apps/admin/src/features/my-day-widgets/widget-messages.ts",
    "apps/admin/src/features/my-day-widgets/agenda-messages.ts",
    "apps/admin/src/api/api-client.ts",
    "apps/admin/src/api/identity-client.ts",
    "apps/admin/src/api/identity-user-data-provider.ts",
    "apps/admin/src/api/personal-integrations-client.ts",
    "apps/admin/src/api/tenant-data-provider.ts",
    "apps/admin/src/api/user-preferences-client.ts",
    "apps/admin/src/features/my-day-widgets/use-calendar-sources.ts",
    "apps/admin/src/features/my-day-widgets/use-my-day-bookings.ts",
    "apps/admin/src/features/my-day-widgets/use-my-day-mail.ts",
    "apps/admin/src/features/my-day-widgets/use-my-day-widgets.ts",
    "apps/admin/src/features/studio-engine/api.ts",
    "apps/admin/src/components/admin/sidebar-navigation-layout.ts",
    "apps/admin/src/queries/query-policy.ts",
    "apps/admin/src/queries/read-state.ts",
    "apps/admin/src/features/notifications/client.ts",
    "apps/admin/src/features/notifications/queries.ts",
    "apps/admin/src/features/office-suite/messages.ts",
    "apps/admin/src/features/office/office-engine.ts",
    "apps/admin/src/features/companion/wav-encoder.ts",
    "apps/admin/src/features/companion/client.ts",
  ]) {
    assert.deepEqual(classifyPreviewCodeChanges([file(path)]), [
      "pluginEditor",
      "gateway",
    ]);
    assert.equal(classifyPreviewCodeChanges([file(path, null)]), null);
    assert.deepEqual(
      classifyPreviewCodeChanges([
        file(path),
        file("apps/api/src/assistant/capabilities.ts"),
        file("apps/mcp/src/server.ts"),
      ]),
      ["mcp", "api", "pluginEditor", "gateway"],
    );
    assert.equal(
      classifyPreviewCodeChanges([
        file(path),
        file("apps/auth/src/session.ts"),
      ]),
      null,
    );
  }
  for (const path of [
    "apps/api/src/index.ts",
    "packages/db/migrations/0099-example.sql",
    "apps/admin/src/edge-gateway.ts",
    "apps/admin/src/office-gateway.ts",
    "apps/admin/public/office/office-worker.js",
    "apps/admin/src/features/bookings/server/runtime.ts",
    "apps/admin/src/features/pages/worker.config.ts",
    "apps/admin/src/features/other/browser.ts",
    "apps/admin/src/features/my-day-widgets/other.ts",
    "apps/admin/src/features/my-day-widgets/worker.ts",
    "apps/admin/src/features/studio-engine/cache.ts",
    "apps/admin/src/queries/query-keys.ts",
    "apps/admin/src/queries/config.ts",
    "apps/admin/src/features/office-suite/helpers.ts",
    "apps/admin/src/features/office-suite/config.ts",
    "apps/admin/src/features/companion/unclassified-helper.ts",
    "apps/admin/package.json",
    "apps/admin/wrangler.preview.jsonc",
    "apps/admin/build/manual-chunks.ts",
    "apps/admin/vite.config.ts",
  ]) {
    assert.equal(
      classifyPreviewCodeChanges([file("apps/admin/src/app.tsx"), file(path)]),
      null,
    );
  }
  for (const path of [
    "apps/admin/src/features/my-day-widgets/data.ts",
    "apps/admin/src/features/my-day-widgets/types.ts",
    "apps/admin/src/features/my-day-widgets/widget-messages.ts",
    "apps/admin/src/features/my-day-widgets/agenda-messages.ts",
    "apps/admin/src/api/personal-integrations-client.ts",
    "apps/admin/src/features/my-day-widgets/use-my-day-widgets.ts",
    "apps/admin/src/features/studio-engine/api.ts",
    "apps/admin/src/queries/query-policy.ts",
    "apps/admin/src/queries/read-state.ts",
    "apps/admin/src/features/office-suite/messages.ts",
  ]) {
    assert.equal(classifyPreviewCodeChanges([file(path, null)]), null);
    assert.equal(
      classifyPreviewCodeChanges([file(path, "before", null)]),
      null,
    );
    assert.equal(
      classifyPreviewCodeChanges([
        file(path),
        file("apps/admin/src/features/my-day-widgets/worker.ts"),
      ]),
      null,
    );
  }
});
test("scope requires a verified ancestor and exact source reads; errors fail closed", async () => {
  const base = "a".repeat(40),
    head = "b".repeat(40);
  const calls = [];
  const run = async (_, args) => {
    calls.push(args);
    return {
      stdout:
        args[0] === "diff"
          ? rawModified("apps/api/src/auth/admin-oauth.ts")
          : args[0] === "show"
            ? "export const x = 1"
            : "",
    };
  };
  assert.deepEqual(await derivePreviewCodeScope({ base, head, run }), {
    base,
    head,
    targets: ["api"],
  });
  assert.equal(calls[0][0], "merge-base");
  assert.equal(
    await derivePreviewCodeScope({
      base,
      head,
      run: async () => {
        throw new Error("missing history");
      },
    }),
    null,
  );
  assert.equal(await derivePreviewCodeScope({ head, run }), null);
  assert.equal(
    await derivePreviewCodeScope({
      base,
      head,
      run: async (_, args) => {
        if (args[0] === "show") throw new Error("missing source");
        return {
          stdout:
            args[0] === "diff" ? rawModified("apps/admin/src/View.tsx") : "",
        };
      },
    }),
    null,
  );
});

test("pending compatible code stays scoped across unrelated deployment tooling changes", () => {
  assert.deepEqual(
    classifyPreviewCodeChanges([
      file("apps/auth/src/lib/utils.ts"),
      file("infra/pulumi/runtime-artifact-custody.mjs"),
      file("scripts/preview-code-release.mjs"),
      file("scripts/preview-release-plan.mjs"),
      file(".github/workflows/deploy-preview.yml"),
    ]),
    ["auth"],
  );
  assert.equal(
    classifyPreviewCodeChanges([
      file("apps/auth/src/lib/utils.ts"),
      file("infra/pulumi/worker-config.mjs"),
    ]),
    null,
  );
  assert.equal(
    classifyPreviewCodeChanges([
      file("infra/pulumi/runtime-artifact-custody.mjs"),
    ]),
    null,
  );
});

test("derivation skips non-runtime paths before reading files absent from the baseline", async () => {
  const base = "a".repeat(40),
    head = "b".repeat(40);
  const scope = await derivePreviewCodeScope({
    base,
    head,
    run: async (_, args) => {
      if (args[0] === "diff")
        return {
          stdout:
            rawModified("apps/auth/src/lib/utils.ts") +
            `:000000 100644 ${"0".repeat(40)} ${"b".repeat(40)} A\0docs/new-release-guide.md\0`,
        };
      if (args[0] === "show" && args[1].includes("docs/"))
        throw Error("new guide missing from baseline");
      return { stdout: "export const x = 1" };
    },
  });
  assert.deepEqual(scope, { base, head, targets: ["auth"] });
});
