import TypeScriptWorker from "./plugin-visual-source-worker?worker";
import type { IdeFiles } from "./plugin-ide-project";
import { bindVisualAnalysis } from "./plugin-visual-source-edits";
import type {
  VisualAnalysis,
  VisualTarget,
} from "./plugin-visual-source-types";

export { applyVisualEdits } from "./plugin-visual-source-edits";
export type {
  VisualTarget,
  VisualStyle,
  VisualStructureEdit,
} from "./plugin-visual-source-types";

type Response =
  { id: number; analysis: VisualAnalysis } | { id: number; error: string };

function abortError() {
  return new DOMException("Visual inspection was canceled.", "AbortError");
}

/** Inspect in a disposable TypeScript worker; cancellation stops its work. */
export function inspectVisualSource(
  files: IdeFiles,
  signal?: AbortSignal,
): Promise<{ targets: VisualTarget[]; files: IdeFiles }> {
  if (signal?.aborted) return Promise.reject(abortError());
  const original = { ...files };
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new TypeScriptWorker();
    } catch (error) {
      reject(error);
      return;
    }
    let done = false;
    const finish = (
      result: { analysis: VisualAnalysis } | { error: Error },
    ) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      worker.terminate();
      if ("error" in result) reject(result.error);
      else {
        try {
          resolve(bindVisualAnalysis(original, result.analysis));
        } catch (error) {
          reject(error);
        }
      }
    };
    const cancel = () => finish({ error: abortError() });
    const timeout = setTimeout(
      () => finish({ error: new Error("Visual inspection timed out.") }),
      30_000,
    );
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<Response>) => {
      if (event.data.id !== 1) return;
      if ("error" in event.data) finish({ error: new Error(event.data.error) });
      else finish({ analysis: event.data.analysis });
    };
    worker.onerror = () =>
      finish({ error: new Error("Visual inspection failed.") });
    try {
      worker.postMessage({ id: 1, kind: "inspectVisual", files: original });
    } catch (error) {
      finish({
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  });
}
