import { beforeEach, describe, expect, it, vi } from "vitest";
import { native } from "./client";
import { desktopTasks } from "./runner-desktop";
import {
  defaultModels,
  readRunnerModels,
  type RunnerModels,
} from "./runner-models";
import type { RunnerTaskContext } from "./runner-api";

vi.mock("./client", () => ({ native: vi.fn() }));
vi.mock("./office-document-text", () => ({
  extractOfficeDocumentText: () => "private text",
}));

const id = "2f33aa80-82ad-497f-82d5-703a3250c651";
const models: RunnerModels = {
  agent: "gpt-5.6-luna",
  transcription: "gemini-4-argon",
};
function context(kind: string, metadata = false): RunnerTaskContext {
  return {
    job: {
      id,
      kind,
      lease: "private lease",
      ...(metadata && { acceptsModel: true as const }),
    },
    signal: new AbortController().signal,
    fetchAsset: vi.fn(async () => new Uint8Array([2, 5, 4])),
    uploadArtifact: vi.fn(),
    reportProgress: vi.fn(),
    renew: vi.fn(),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("desktop model selection", () => {
  it("retains legacy defaults and rejects malformed or cross-task preferences", () => {
    expect(readRunnerModels(undefined)).toEqual({
      agent: "muse-ember-1.1",
      transcription: "muse-ember-1.1",
    });
    expect(readRunnerModels(models)).toEqual(models);
    for (const value of [
      null,
      {},
      { ...models, agent: models.transcription },
      { ...models, transcription: models.agent },
      { ...models, agent: "custom" },
    ])
      expect(() => readRunnerModels(value)).toThrow();
  });

  it("advertises AI only for a configured profile, with converted audio only on macOS", () => {
    expect(
      Object.keys(desktopTasks(false, true, () => models, vi.fn())),
    ).toEqual(["diagnostic"]);
    const registry = desktopTasks(true, false, () => models, vi.fn());
    expect(registry["savia.ai.transcription"]).toBeDefined();
    expect(registry["savia.ai.transcription-converted"]).toBeUndefined();
  });

  it.each(["savia.ai.chat", "savia.ai.vision"])(
    "passes local choices outside %s input and reports only a tool count",
    async (kind) => {
      const observer = vi.fn();
      const request = {
        model: "muse-ember-1.1",
        messages: [{ role: "user", content: "private question" }],
      };
      const result = {
        choices: [
          {
            message: {
              content: "private output",
              tool_calls: [
                {
                  function: { name: "private tool", arguments: "private args" },
                },
              ],
            },
          },
        ],
      };
      vi.mocked(native).mockResolvedValue(result);
      const tasks = desktopTasks(true, false, () => models, observer);
      await expect(tasks[kind].run(request, context(kind))).resolves.toEqual(
        result,
      );
      expect(native).toHaveBeenCalledWith("runner_ai_generate", {
        request,
        sessionId: id,
        model: models.agent,
      });
      expect(observer.mock.calls.flat()).toEqual([
        { id, kind, phase: "inference", model: models.agent },
        { id, kind, phase: "tools", count: 1 },
      ]);
    },
  );

  it("groups known tool requests by activity without disclosing arguments or unknown names", async () => {
    const observer = vi.fn();
    const kind = "savia.ai.chat";
    const calls = [
      "savia_list_studio_records",
      "savia_get_studio_record",
      "savia_list_personal_events",
      "private extension",
      "toString",
    ].map((name) => ({ function: { name, arguments: "private input" } }));
    vi.mocked(native).mockResolvedValue({
      choices: [{ message: { tool_calls: calls } }],
    });
    await desktopTasks(true, false, () => models, observer)[kind].run(
      {},
      context(kind),
    );
    expect(observer.mock.calls.flat().slice(1)).toEqual([
      {
        id,
        kind,
        phase: "tools",
        count: 2,
        action: "Runner requested records",
      },
      {
        id,
        kind,
        phase: "tools",
        count: 1,
        action: "Runner requested calendar",
      },
      { id, kind, phase: "tools", count: 2 },
    ]);
    expect(JSON.stringify(observer.mock.calls)).not.toContain("private");
  });

  it.each(["savia.ai.document", "savia.ai.office-document"])(
    "binds %s before a download and negotiates model metadata",
    async (kind) => {
      let selection = models;
      const tasks = desktopTasks(true, false, () => selection, vi.fn());
      const office = kind.includes("office");
      const input = {
        assetId: id,
        filename: office ? "brief.docx" : "brief.pdf",
        system: "Analyze.",
        prompt: "Summarize.",
        recordId: "42",
        object: "reports",
        version: 3,
      };
      vi.mocked(native).mockResolvedValue(
        office
          ? { choices: [{ message: { content: "answer" } }] }
          : { analysis: "answer" },
      );
      const job = context(kind, true);
      job.fetchAsset = async () => {
        selection = defaultModels;
        return new Uint8Array([2, 5, 4]);
      };
      await expect(tasks[kind].run(input, job)).resolves.toEqual({
        analysis: "answer",
        model: models.agent,
      });
      expect(native).toHaveBeenCalledWith(
        office ? "runner_ai_generate" : "runner_ai_analyze_pdf",
        expect.objectContaining({ model: models.agent }),
      );
      await expect(tasks[kind].run(input, context(kind))).resolves.toEqual({
        analysis: "answer",
      });
      expect(vi.mocked(native).mock.calls.at(-1)?.[1]).toMatchObject({
        model: defaultModels.agent,
      });
    },
  );

  it.each(["wav", "mp3"])(
    "uses the audio preference for %s and preserves older server receipts",
    async (format) => {
      const kind =
        format === "wav"
          ? "savia.ai.transcription"
          : "savia.ai.transcription-converted";
      const registry = desktopTasks(true, true, () => models, vi.fn());
      const input = { assetId: id, expiresAt: 77000, format, size: 3 };
      vi.mocked(native).mockResolvedValue({ text: "answer" });
      await expect(
        registry[kind].run(input, context(kind, true)),
      ).resolves.toEqual({ text: "answer", model: models.transcription });
      await expect(registry[kind].run(input, context(kind))).resolves.toEqual({
        text: "answer",
      });
      expect(native).toHaveBeenCalledWith(
        "runner_ai_transcribe_audio",
        expect.objectContaining({ model: models.transcription, format }),
      );
    },
  );

  it("keeps provider errors out of the activity log and does not retry with another model", async () => {
    const observer = vi.fn();
    const kind = "savia.ai.chat";
    const registry = desktopTasks(true, true, () => models, observer);
    vi.mocked(native).mockRejectedValue("private error");
    await expect(registry[kind].run({}, context(kind))).rejects.toBe(
      "private error",
    );
    expect(observer).toHaveBeenLastCalledWith({
      id,
      kind,
      phase: "modelError",
      reason: "Runner inference failed",
    });
    expect(JSON.stringify(observer.mock.calls)).not.toContain("private");
    expect(native).toHaveBeenCalledTimes(1);
  });

  it("does not let a failed observer interfere with a successful model request", async () => {
    const registry = desktopTasks(
      true,
      true,
      () => models,
      () => {
        throw new Error("unavailable");
      },
    );
    vi.mocked(native).mockResolvedValue({ choices: [] });
    await expect(
      registry["savia.ai.chat"].run({}, context("savia.ai.chat")),
    ).resolves.toEqual({ choices: [] });
    expect(native).toHaveBeenCalledTimes(1);
  });
});
