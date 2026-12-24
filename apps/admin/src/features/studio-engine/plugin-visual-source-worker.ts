import { analyzeVisualSource } from "./plugin-visual-source-analysis";
import type { IdeFiles } from "./plugin-ide-project";
import type { VisualAnalysis } from "./plugin-visual-source-types";

type Request = { id: number; kind: "inspectVisual"; files: IdeFiles };
type Response =
  { id: number; analysis: VisualAnalysis } | { id: number; error: string };

const scope = self as unknown as {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<Request>) => void,
  ): void;
  postMessage(response: Response): void;
};

scope.addEventListener("message", ({ data }) => {
  let response: Response;
  try {
    response = { id: data.id, analysis: analyzeVisualSource(data.files) };
  } catch (error) {
    response = {
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  scope.postMessage(response);
});
