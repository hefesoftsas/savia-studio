import { describe, expect, it, vi } from "vitest";
import { createPluginAuthoringService } from "../src/assistant/plugin-authoring";

describe("preview checks in Runner authoring", () => {
  it("includes bounded visual selection and instructions to preserve checks", async () => {
    const configuration = {
      assertTenantAdministrator: vi.fn(async () => undefined),
      effectiveConfigurationForTenant: vi.fn(async () => ({ model: "unused" })),
    };
    const service = createPluginAuthoringService(configuration as never, {
      resolveCompanionModel: async () =>
        ({ modelId: "selected-runner" }) as never,
    });
    const context = await service.prepareStream({
      principalId: "author",
      tenantId: 1,
      provider: "companion-runner",
      prompt: "Change the button label",
      runnerEdit: {
        path: "src/Counter.tsx",
        selection: { tag: "button", line: 12, property: "children" },
      },
      files: {
        "entry.tsx": "export const Counter = () => <button>Start</button>;",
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
        "preview.json": '{"collections":{},"settings":{}}',
      },
    });
    expect(context.request.runnerEdit?.selection).toEqual({
      tag: "button",
      line: 12,
      property: "children",
    });
    // The server includes the selection in its model prompt. Capture the
    // generated stream options without making a provider request.
    const stream = vi.fn((options: { prompt: string }) => {
      expect(options.prompt).toContain(
        '"tag":"button","line":12,"property":"children"',
      );
      expect(options.prompt).toContain("Preserve existing checks");
      return {
        partialObjectStream: (async function* () {})(),
        object: Promise.resolve({
          message: "Updated",
          edits: [{ file: "entry.tsx", find: "Start", replace: "Continue" }],
        }),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      };
    });
    const capturedService = createPluginAuthoringService(
      configuration as never,
      {
        resolveCompanionModel: async () =>
          ({ modelId: "selected-runner" }) as never,
        streamObject: stream as never,
      },
    );
    const events: unknown[] = [];
    await capturedService.runStream(context, (event) => {
      events.push(event);
    });
    expect(stream).toHaveBeenCalledOnce();
    expect(events.at(-1)).toMatchObject({ type: "result", message: "Updated" });
  });
});
