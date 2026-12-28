import { native } from "./client";
import * as handlers from "./hosted-runner-tasks";
import type { ActivityEvent, ToolAction } from "./runner-activity";
import type { RunnerModels } from "./runner-models";
import {
  notifyRunnerObserver,
  type RunnerResult,
  type RunnerTaskHandler,
  type RunnerTaskRegistry,
} from "./runner-api";

const basicTasks = {
  ...handlers.hostedRunnerTasks,
  diagnostic: {
    capability: "diagnostic",
    run: () => native<RunnerResult>("runner_metadata"),
  },
};

// Only fixed action labels may reach the UI. Savia separately authorizes
// and executes tools. A model request is not evidence of execution.
const toolActions = {
  savia_list_studio_collections: "Runner requested records",
  savia_list_studio_records: "Runner requested records",
  savia_get_studio_record: "Runner requested records",
  savia_get_studio_record_links: "Runner requested records",
  savia_aggregate_studio_records: "Runner requested records",
  savia_create_studio_record: "Runner requested change",
  savia_update_studio_record: "Runner requested change",
  savia_delete_studio_record: "Runner requested change",
  savia_search_personal_files: "Runner requested files",
  savia_get_document: "Runner requested files",
  savia_list_documents: "Runner requested files",
  savia_search_personal_messages: "Runner requested messages",
  savia_list_personal_events: "Runner requested calendar",
  savia_present_visualization: "Runner requested visualization",
  savia_prepare_command: "Runner requested preparation",
  savia_update_task_draft: "Runner requested draft",
} as const satisfies Record<string, ToolAction>;

function requestedTools(value: unknown) {
  const requests = (
    value as { choices?: { message?: { tool_calls?: unknown } }[] }
  )?.choices?.[0]?.message?.tool_calls;
  const counts = new Map<ToolAction | undefined, number>();
  if (!Array.isArray(requests) || requests.length > 128) return counts;
  for (const request of requests) {
    const name = request?.function?.name;
    const action =
      typeof name === "string" && Object.hasOwn(toolActions, name)
        ? toolActions[name as keyof typeof toolActions]
        : undefined;
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  return counts;
}

export function desktopTasks(
  ready: boolean,
  mac: boolean,
  getModels: () => RunnerModels,
  report: (event: ActivityEvent) => void,
): RunnerTaskRegistry {
  if (!ready) return basicTasks;
  const observe = (event: ActivityEvent) => notifyRunnerObserver(report, event);

  const task = (
    name: keyof ReturnType<typeof handlers.createRunnerAiTasks>,
  ): RunnerTaskHandler => {
    // Only the metadata is needed before the claim. Each run binds its own
    // model and activity reporter before any file download or conversion.
    const { capability, renewWhileRunning } = handlers[name];
    return {
      capability,
      renewWhileRunning,
      async run(input, context) {
        const { id, kind, acceptsModel } = context.job;
        const models = getModels();
        const infer: handlers.RunnerInference = async <T>(
          operation: Parameters<handlers.RunnerInference>[0],
          args: Record<string, unknown>,
        ) => {
          const model =
            operation === "runner_ai_transcribe_audio"
              ? models.transcription
              : models.agent;
          observe({ id, kind, phase: "inference", model });
          try {
            const result = await native<T>(operation, { ...args, model });
            if (operation === "runner_ai_generate") {
              for (const [action, count] of requestedTools(result))
                observe({ id, kind, phase: "tools", count, action });
            }
            return result;
          } catch (error) {
            observe({
              id,
              kind,
              phase: "modelError",
              reason:
                error === "RUNNER_AI_NOT_CONFIGURED"
                  ? "Runner missing credentials"
                  : error === "RUNNER_AI_UPSTREAM_FAILED"
                    ? "Runner model rejected"
                    : "Runner inference failed",
            });
            throw error;
          }
        };
        const result = await handlers
          .createRunnerAiTasks(infer)
          [name].run(input, context);
        // Older servers strictly validate the shape of file task receipts.
        if (
          acceptsModel === true &&
          result &&
          typeof result === "object" &&
          !Array.isArray(result)
        ) {
          if (
            name === "transcriptionTask" ||
            name === "convertedTranscriptionTask"
          )
            return { ...result, model: models.transcription };
          if (
            name === "documentAnalysisTask" ||
            name === "officeDocumentAnalysisTask"
          )
            return { ...result, model: models.agent };
        }
        return result;
      },
    };
  };
  return {
    ...basicTasks,
    "savia.ai.chat": task("chatTask"),
    "savia.ai.vision": task("visionTask"),
    "savia.ai.document": task("documentAnalysisTask"),
    "savia.ai.whatsapp-pdf": task("whatsappPdfAnalysisTask"),
    "savia.ai.office-document": task("officeDocumentAnalysisTask"),
    "savia.ai.transcription": task("transcriptionTask"),
    ...(mac
      ? {
          "savia.ai.transcription-converted": task(
            "convertedTranscriptionTask",
          ),
        }
      : {}),
  };
}
