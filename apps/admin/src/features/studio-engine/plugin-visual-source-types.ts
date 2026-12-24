import type { IdeFiles } from "./plugin-ide-project";

export type VisualTarget = {
  id: string;
  file: string;
  line: number;
  tag: string;
  text: string;
  property?: string;
  renderFile: string;
  renderLine: number;
};

export type VisualRange = {
  start: number;
  end: number;
  kind: "jsx" | "string";
};

export type VisualAnalysis = {
  targets: VisualTarget[];
  ranges: Record<string, VisualRange>;
  files: IdeFiles;
};
