import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import baseline from "../../../packages/db/migrations/0001_initial.sql?raw";
import jobs from "../../../packages/db/migrations/0081_companion_runner_jobs.sql?raw";
import presence from "../../../packages/db/migrations/0120_companion_runner_presence.sql?raw";
import { createApp } from "../src/app";
import { agencyMemberAuthenticator } from "./auth-fixtures";
import {
  companionInferenceAvailable,
  companionInferenceModel,
} from "../src/companion-runner/inference";
import {
  pluginAuthoringRequestSchema,
  type PluginRunnerEdit,
} from "@savia/studio-shared/plugin-authoring";
import { createCompanionRunnerModel } from "../src/companion-runner/model";
import {
  createPluginAuthoringService,
  type AuthoringStreamEvent,
} from "../src/assistant/plugin-authoring";
import {
  applyRunnerChecks,
  applyRunnerEdits,
} from "../src/assistant/plugin-runner-edits";

const files = {
  "entry.tsx":
    'export function render(element) { element.textContent = "Hello"; }',
  "savia-extension.json": JSON.stringify({
    format: "savia.extension",
    formatVersion: 1,
    id: "custom.demo",
    version: "1.0.0",
    label: "Demo",
    description: "Demo",
    requires: [],
    apiVersion: 1,
  }),
  "store.json": JSON.stringify({
    format: "savia.store",
    formatVersion: 1,
    actions: [],
    connectors: [],
    collections: [],
    bundles: [],
    widgets: [],
    screens: [],
  }),
  "preview.json": JSON.stringify({ collections: {}, settings: {} }),
};

function completion(value: unknown) {
  return {
    id: "runner-test",
    model: "muse-ember-1.1",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: JSON.stringify(value) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

async function runRunner(
  outputs: unknown[],
  input: { runnerEdit?: PluginRunnerEdit; files?: typeof files } = {},
) {
  const execute = vi.fn(async () => {
    if (!outputs.length) throw new Error("Unexpected Runner request");
    return completion(outputs.shift());
  });
  const model = createCompanionRunnerModel(execute);
  const resolveCompanionModel = vi.fn(async () => model);
  const configuration = {
    assertTenantAdministrator: vi.fn(async () => undefined),
    effectiveConfigurationForTenant: vi.fn(async () => ({ model: "unused" })),
    effectiveConfigurationForPlatformTenant: vi.fn(async () => ({
      model: "unused",
    })),
  };
  const service = createPluginAuthoringService(configuration as never, {
    resolveCompanionModel,
  });
  const prepared = await service.prepareStream({
    principalId: "author-1",
    tenantId: 4,
    provider: "companion-runner",
    prompt: "Change the greeting",
    files: input.files ?? files,
    ...(input.runnerEdit ? { runnerEdit: input.runnerEdit } : {}),
  });
  const events: AuthoringStreamEvent[] = [];
  await service.runStream(prepared, (event) => {
    events.push(event);
  });
  return { events, execute, resolveCompanionModel, configuration };
}

describe("Companion Runner plugin authoring", () => {
  it("round-trips creation and focused edits through the local Runner job API", async () => {
    const db = env.DB;
    const principal = "plugin-runner-owner";
    const other = "plugin-runner-other";
    const offline = "plugin-runner-offline";
    const principalTable = baseline.match(
      /CREATE TABLE (?:IF NOT EXISTS )?`identity_principal` \([\s\S]+?\);/i,
    )![0];
    for (const statement of [principalTable, jobs, presence]
      .join("\n")
      .split(";")
      .filter((sql) => sql.trim()))
      await db.prepare(statement).run();
    for (const id of [principal, other, offline])
      await db
        .prepare(
          "INSERT INTO identity_principal (id, issuer, subject, email, display_name, created_at, updated_at) VALUES (?, 'test', ?, ?, ?, '2026-01-01', '2026-01-01')",
        )
        .bind(id, id, `${id}@example.test`, id)
        .run();

    const authenticator = {
      async authenticate(request: Request) {
        const actor = await agencyMemberAuthenticator().authenticate(
          request,
          db,
        );
        return {
          ...actor,
          principal: {
            ...actor.principal,
            id: request.headers.get("x-test-principal") ?? principal,
          },
        };
      },
    };
    const app = createApp(db, undefined, undefined, authenticator);
    const request = (path: string, owner: string, body: unknown) =>
      app.request(`http://127.0.0.1:8787/v1/companion/runner${path}`, {
        method: "POST",
        headers: {
          "x-test-principal": owner,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const claim = (owner: string, capability = "savia-ai") =>
      request("/claim", owner, { capabilities: [capability] });
    expect((await claim(principal)).status).toBe(200);
    const configuration = {
      assertTenantAdministrator: vi.fn(async () => undefined),
      effectiveConfigurationForTenant: async () => ({
        model: "unused",
        apiKey: "unused-test-key",
      }),
      effectiveConfigurationForPlatformTenant: async () => ({
        model: "unused",
        apiKey: "unused-test-key",
      }),
    };
    const resolveCompanionModel = async (id: string) =>
      (await companionInferenceAvailable(db, id))
        ? companionInferenceModel(db, id)
        : undefined;
    const service = createPluginAuthoringService(configuration, {
      resolveCompanionModel,
    });
    const run = async (runnerEdit?: { path: string }) => {
      const prepared = await service.prepareStream({
        principalId: principal,
        tenantId: 4,
        provider: "companion-runner",
        prompt: "Change the greeting",
        files,
        ...(runnerEdit ? { runnerEdit } : {}),
      });
      const events: AuthoringStreamEvent[] = [];
      const finished = service.runStream(prepared, (event) => {
        events.push(event);
      });
      type Job = {
        id: string;
        lease: string;
        kind: string;
        input: { model: string; stream: boolean; messages: unknown[] };
      };
      let queued: { id: string; capability: string } | null = null;
      for (let attempt = 0; attempt < 100 && !queued; attempt++) {
        queued = await db
          .prepare(
            "SELECT id, capability FROM companion_runner_jobs WHERE principal_id = ? AND state = 'queued'",
          )
          .bind(principal)
          .first<{ id: string; capability: string }>();
        if (!queued) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!queued) throw new Error("Synthetic Runner job was not queued.");
      expect(queued.capability).toBe("savia-ai");
      expect(await (await claim(principal, "diagnostic")).json()).toEqual({
        data: null,
      });
      expect(await (await claim(other)).json()).toEqual({ data: null });
      let job: Job | null = null;
      for (let attempt = 0; attempt < 100 && !job; attempt++) {
        const response = await claim(principal);
        job = ((await response.json()) as { data: Job | null }).data;
        if (!job) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!job) throw new Error("Synthetic Runner did not receive a job.");
      expect(job.id).toBe(queued.id);
      expect(job.kind).toBe("savia.ai.chat");
      expect(job.input).toMatchObject({
        model: "muse-ember-1.1",
        stream: false,
      });
      expect(JSON.stringify(job.input.messages)).toContain(
        "Change the greeting",
      );
      expect(await (await claim(other)).json()).toEqual({ data: null });
      expect(
        (
          await request(`/jobs/${job.id}/complete`, other, {
            lease: job.lease,
            result: completion({}),
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(`/jobs/${job.id}/complete`, principal, {
            lease: job.lease,
            result: completion("x".repeat(65 * 1024)),
          })
        ).status,
      ).toBe(400);
      const output = runnerEdit
        ? {
            message: "Updated",
            edits: [
              { file: "entry.tsx", find: '"Hello"', replace: '"Welcome"' },
            ],
          }
        : { message: "Created", files };
      expect(
        (
          await request(`/jobs/${job.id}/complete`, principal, {
            lease: job.lease,
            result: completion(output),
          })
        ).status,
      ).toBe(200);
      await finished;
      expect(
        await db
          .prepare("SELECT id FROM companion_runner_jobs WHERE id = ?")
          .bind(job.id)
          .first(),
      ).toBeNull();
      return events;
    };
    expect((await run()).at(-1)).toEqual({
      type: "result",
      message: "Created",
      files,
    });
    expect((await run({ path: "entry.tsx" })).at(-1)).toEqual({
      type: "result",
      message: "Updated",
      files: {
        ...files,
        "entry.tsx": files["entry.tsx"].replace("Hello", "Welcome"),
      },
    });
    await expect(
      service.prepareStream({
        principalId: offline,
        tenantId: 4,
        provider: "companion-runner",
        prompt: "Edit",
        files,
      }),
    ).rejects.toMatchObject({ code: "PLUGIN_AUTHORING_UNAVAILABLE" });
    expect(
      await db
        .prepare("SELECT id FROM companion_runner_jobs WHERE principal_id = ?")
        .bind(offline)
        .first(),
    ).toBeNull();
  }, 20_000);

  it("uses the real adapter for standard four-file creation", async () => {
    const { events, execute, resolveCompanionModel, configuration } =
      await runRunner([{ message: "Created", files }]);
    expect(events.at(-1)).toEqual({
      type: "result",
      message: "Created",
      files,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      model: "muse-ember-1.1",
      stream: false,
    });
    expect(resolveCompanionModel).toHaveBeenCalledWith("author-1");
    expect(configuration.assertTenantAdministrator).toHaveBeenCalledWith(
      "author-1",
      4,
    );
  });

  it("applies exact edits to a standalone project and returns the four-file contract", async () => {
    const { events } = await runRunner(
      [
        {
          message: "Updated",
          edits: [{ file: "entry.tsx", find: '"Hello"', replace: '"Welcome"' }],
        },
      ],
      { runnerEdit: { path: "entry.tsx" } },
    );
    expect(events.at(-1)).toEqual({
      type: "result",
      message: "Updated",
      files: {
        ...files,
        "entry.tsx": files["entry.tsx"].replace('"Hello"', '"Welcome"'),
      },
    });
  });

  it("preserves imports for the selected retained source module", async () => {
    const source =
      'import { x } from "@savia/plugin-ui"; export const label = "Hello";';
    const { events } = await runRunner(
      [
        {
          message: "Updated",
          edits: [{ file: "entry.tsx", find: '"Hello"', replace: '"Welcome"' }],
        },
      ],
      {
        files: { ...files, "entry.tsx": source },
        runnerEdit: { path: "src/packages/demo/src/screen.tsx" },
      },
    );
    expect(events.at(-1)).toMatchObject({
      type: "result",
      files: { ...files, "entry.tsx": source.replace("Hello", "Welcome") },
    });
  });

  it("repairs ambiguous edits against the original context and rejects unsafe edits", async () => {
    const bad = {
      message: "Bad",
      edits: [{ file: "entry.tsx", find: "element", replace: "other" }],
    };
    const { events, execute } = await runRunner(
      [
        bad,
        {
          message: "Unsafe",
          edits: [{ file: "entry.tsx", find: '"Hello"', replace: 'eval("x")' }],
        },
      ],
      { runnerEdit: { path: "entry.tsx" } },
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      type: "error",
      code: "PLUGIN_AUTHORING_INVALID_OUTPUT",
    });
    expect(events.some((event) => event.type === "result")).toBe(false);
  });

  it("keeps the original fixtures and assertions when Runner repairs a failed check", async () => {
    const fixture = JSON.stringify({
      collections: {},
      settings: {},
      checks: [
        {
          name: "Greeting",
          steps: [
            { action: "expectText", testId: "greeting", text: "Welcome" },
          ],
        },
      ],
    });
    const { events, execute } = await runRunner(
      [
        {
          message: "Remove check",
          edits: [
            {
              file: "preview.json",
              find: fixture,
              replace: files["preview.json"],
            },
          ],
        },
        {
          message: "Fix implementation",
          edits: [{ file: "entry.tsx", find: "Hello", replace: "Welcome" }],
        },
      ],
      {
        files: { ...files, "preview.json": fixture },
        runnerEdit: { path: "entry.tsx", repairPreview: true },
      },
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      type: "result",
      message: "Fix implementation",
      files: {
        "entry.tsx": files["entry.tsx"].replace("Hello", "Welcome"),
        "preview.json": fixture,
      },
    });
  });

  it("rejects malformed values before constructing a preview plan", () => {
    const target = {
      path: "entry.tsx",
      generateChecks: true as const,
      testTargets: [
        { testId: "open", tag: "button" },
        { testId: "list", tag: "table" },
      ],
    };
    for (const value of ["-1", "2.5", "1e2", "1001", " 2", "", "00"]) {
      expect(() =>
        applyRunnerChecks(files, target, {
          message: "Bad",
          checks: [
            {
              name: "Rows",
              steps: [
                { action: "click", testId: "open", value: "" },
                { action: "expectRowCount", testId: "list", value },
              ],
            },
          ],
        }),
      ).toThrow();
    }
  });

  it("generates bounded filter checks through the real Runner adapter", async () => {
    const source =
      'export function Tasks() { return <><button data-testid="open">Open</button><button data-testid="all">All</button><table data-testid="tasks-table" /></>; }';
    const original = {
      ...files,
      "entry.tsx": source,
      "preview.json": JSON.stringify({
        collections: {
          example_tasks: [
            { title: "Oak", status: "Open" },
            { title: "Elm", status: "Done" },
          ],
        },
        settings: {},
        checks: [
          {
            name: "Original",
            steps: [{ action: "expectText", testId: "open", text: "Open" }],
          },
        ],
      }),
    };
    const checks = [
      {
        name: "Open tasks",
        steps: [
          { action: "click", testId: "open" },
          { action: "expectRowCount", testId: "tasks-table", count: 1 },
        ],
      },
      {
        name: "All tasks",
        steps: [
          { action: "click", testId: "all" },
          { action: "expectRowCount", testId: "tasks-table", count: 2 },
        ],
      },
    ];
    const { events, execute } = await runRunner(
      [
        {
          message: "Invalid target",
          checks: [
            {
              name: "Bad",
              steps: [
                { action: "click", testId: "missing", value: "" },
                { action: "expectRowCount", testId: "tasks-table", value: "1" },
              ],
            },
          ],
        },
        {
          message: "Added filter checks",
          checks: checks.map((check) => ({
            ...check,
            steps: check.steps.map(({ action, testId, count }) => ({
              action,
              testId,
              value: String(count ?? ""),
            })),
          })),
        },
      ],
      {
        files: original,
        runnerEdit: {
          path: "src/Tasks.tsx",
          generateChecks: true,
          testTargets: [
            { testId: "open", tag: "button" },
            { testId: "all", tag: "button" },
            { testId: "tasks-table", tag: "table" },
          ],
        },
      },
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(execute.mock.calls[0]?.[0])).toContain("tasks-table");
    const result = events.at(-1);
    expect(result).toMatchObject({
      type: "result",
      message: "Added filter checks",
    });
    if (result?.type !== "result") throw new Error("Expected a result");
    expect(result.files["entry.tsx"]).toBe(original["entry.tsx"]);
    expect(result.files["store.json"]).toBe(original["store.json"]);
    expect(result.files["savia-extension.json"]).toBe(
      original["savia-extension.json"],
    );
    expect(JSON.parse(result.files["preview.json"])).toEqual({
      ...JSON.parse(original["preview.json"]),
      checks: [...JSON.parse(original["preview.json"]).checks, ...checks],
    });
  });

  it("repairs retained Tasks source while locking generated checks and fixtures", async () => {
    const source =
      'import { Button } from "@savia/plugin-ui"; export const Tasks = () => <><button data-testid="open">Open</button><table data-testid="tasks-table">broken</table></>;';
    const preview = JSON.stringify({
      collections: { example_tasks: [{ title: "Oak", status: "Open" }] },
      settings: {},
      checks: [
        {
          name: "Filter open",
          steps: [
            { action: "click", testId: "open" },
            { action: "expectRowCount", testId: "tasks-table", count: 1 },
          ],
        },
      ],
    });
    const { events, execute } = await runRunner(
      [
        {
          message: "Weaken check",
          edits: [
            { file: "preview.json", find: '"count":1', replace: '"count":0' },
          ],
        },
        {
          message: "Fix table",
          edits: [{ file: "entry.tsx", find: "broken", replace: "fixed" }],
        },
      ],
      {
        files: { ...files, "entry.tsx": source, "preview.json": preview },
        runnerEdit: { path: "src/Tasks.tsx", repairPreview: true },
      },
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      type: "result",
      files: {
        ...files,
        "entry.tsx": source.replace("broken", "fixed"),
        "preview.json": preview,
      },
    });
  });

  it("rejects changes outside generated checks and protects repair source IDs", () => {
    const target = {
      path: "entry.tsx",
      generateChecks: true,
      testTargets: [{ testId: "open", tag: "button" }],
    } as PluginRunnerEdit;
    expect(() =>
      applyRunnerChecks(files, target, { message: "Bad", checks: [], files }),
    ).toThrow();
    expect(() =>
      applyRunnerChecks(files, target, {
        message: "Bad",
        checks: [
          {
            name: "No assertion",
            steps: [{ action: "click", testId: "open", value: "" }],
          },
        ],
      }),
    ).toThrow(/assertion/);
    const original = {
      ...files,
      "entry.tsx": 'export const item = <button data-testid="open" />;',
      "preview.json": JSON.stringify({
        collections: {},
        settings: {},
        checks: [
          {
            name: "Open",
            steps: [
              { action: "click", testId: "open" },
              { action: "expectText", testId: "status", text: "Open" },
            ],
          },
        ],
      }),
    };
    for (const file of ["entry.tsx", "src/Tasks.tsx"]) {
      const path = file === "entry.tsx" ? file : "src/Tasks.tsx";
      expect(() =>
        applyRunnerEdits(
          original,
          { path, repairPreview: true },
          {
            message: "Bad",
            edits: [
              { file: "entry.tsx", find: '"open"', replace: '"removed"' },
            ],
          },
        ),
      ).toThrow(/test IDs/);
      expect(() =>
        applyRunnerEdits(
          original,
          { path, repairPreview: true },
          {
            message: "Bad",
            edits: [
              { file: "store.json", find: "savia.store", replace: "other" },
            ],
          },
        ),
      ).toThrow();
    }
    expect(() =>
      applyRunnerEdits(
        original,
        { path: "entry.tsx" },
        {
          message: "Bad",
          edits: [
            {
              file: "preview.json",
              find: '"text":"Open"',
              replace: '"text":"Closed"',
            },
          ],
        },
      ),
    ).toThrow(/weakened/);
  });

  it("repairs a rejected edit without applying the rejected round", async () => {
    const { events, execute } = await runRunner(
      [
        {
          message: "Bad",
          edits: [{ file: "entry.tsx", find: "missing", replace: "x" }],
        },
        {
          message: "Fixed",
          edits: [{ file: "entry.tsx", find: '"Hello"', replace: '"Welcome"' }],
        },
      ],
      { runnerEdit: { path: "entry.tsx" } },
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      type: "result",
      message: "Fixed",
      files: {
        ...files,
        "entry.tsx": files["entry.tsx"].replace("Hello", "Welcome"),
      },
    });
  });

  it("validates selected retained JSON and rejects active SVG and runtime APIs", () => {
    const apply = (
      path: string,
      source: string,
      find: string,
      replace: string,
    ) =>
      applyRunnerEdits(
        { ...files, "entry.tsx": source },
        { path },
        {
          message: "Edit",
          edits: [{ file: "entry.tsx", find, replace }],
        },
      );
    expect(
      apply("src/config.json", '{"name":"old"}', "old", "new").files[
        "entry.tsx"
      ],
    ).toBe('{"name":"new"}');
    expect(() =>
      apply("src/config.json", '{"name":"old"}', "old", '"'),
    ).toThrow(/valid JSON/);
    expect(() =>
      apply(
        "src/icon.svg",
        "<svg></svg>",
        "</svg>",
        "<script>alert(1)</script></svg>",
      ),
    ).toThrow(/active content/);
    expect(() =>
      apply(
        "src/module.ts",
        "export const x = 1;",
        "1",
        'fetch("https://example.test")',
      ),
    ).toThrow(/runtime or network/);
  });

  it("rejects overlapping edits, other retained files and invalid paths", () => {
    const edit = (file: string, find: string, replace: string) => ({
      file,
      find,
      replace,
    });
    expect(() =>
      applyRunnerEdits(
        files,
        { path: "entry.tsx" },
        {
          message: "x",
          edits: [
            edit("entry.tsx", '"Hello"', '"A"'),
            edit("entry.tsx", "Hello", "B"),
          ],
        },
      ),
    ).toThrow(/overlap/);
    expect(() =>
      applyRunnerEdits(
        files,
        { path: "src/ui.tsx" },
        { message: "x", edits: [edit("preview.json", "{}", "[]")] },
      ),
    ).toThrow(/selected module/);
    for (const path of [
      "src/../bad.ts",
      "src/a.png",
      "src/a\\b.ts",
      "src/__proto__.ts",
      "src//a.ts",
      "src/a.ts?x",
    ])
      expect(
        pluginAuthoringRequestSchema.safeParse({
          tenantId: 4,
          prompt: "Edit",
          files,
          provider: "companion-runner",
          runnerEdit: { path },
        }).success,
      ).toBe(false);
    expect(
      pluginAuthoringRequestSchema.safeParse({
        tenantId: 4,
        prompt: "Edit",
        files,
        provider: "openrouter",
        runnerEdit: { path: "entry.tsx" },
      }).success,
    ).toBe(false);
  });

  it("reports an unavailable Runner without falling back", async () => {
    const service = createPluginAuthoringService(
      {
        assertTenantAdministrator: async () => {},
        effectiveConfigurationForTenant: async () => ({ model: "unused" }),
      } as never,
      { resolveCompanionModel: async () => undefined },
    );
    await expect(
      service.prepareStream({
        principalId: "author-1",
        tenantId: 4,
        provider: "companion-runner",
        prompt: "Edit",
        files,
        runnerEdit: { path: "entry.tsx" },
      }),
    ).rejects.toMatchObject({
      code: "PLUGIN_AUTHORING_UNAVAILABLE",
      status: 503,
    });
  });

  it("reports an actionable limit for oversized Runner requests", async () => {
    const service = createPluginAuthoringService(
      {
        assertTenantAdministrator: async () => {},
        effectiveConfigurationForTenant: async () => ({ model: "unused" }),
      } as never,
      { resolveCompanionModel: async () => ({}) as never },
    );
    await expect(
      service.prepareStream({
        principalId: "author-1",
        tenantId: 4,
        provider: "companion-runner",
        prompt: "Edit",
        files: { ...files, "entry.tsx": "x".repeat(60 * 1024) },
      }),
    ).rejects.toMatchObject({ code: "PLUGIN_AUTHORING_RUNNER_LIMIT" });
    await expect(
      service.prepareStream({
        principalId: "author-1",
        tenantId: 4,
        provider: "companion-runner",
        prompt: "Edit",
        runnerEdit: { path: "entry.tsx" },
        files: {
          ...files,
          "entry.tsx": "x".repeat(90 * 1024),
          "store.json": "x".repeat(90 * 1024),
          "preview.json": "x".repeat(90 * 1024),
        },
      }),
    ).rejects.toMatchObject({ code: "PLUGIN_AUTHORING_RUNNER_LIMIT" });
  });
});
