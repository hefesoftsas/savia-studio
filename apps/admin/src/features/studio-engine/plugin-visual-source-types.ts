import type { IdeFiles } from "./plugin-ide-project";

export type VisualStyle = {
  color?: string;
  backgroundColor?: string;
  fontSize?: number;
  margin?: number;
  padding?: number;
  borderRadius?: number;
  width?: number;
  height?: number;
};

export type VisualStructureEdit =
  | { kind: "duplicate" | "delete"; id: string }
  | { kind: "move"; id: string; to: string; position: "before" | "after" };

export type VisualTarget = {
  id: string;
  file: string;
  line: number;
  tag: string;
  text: string;
  property?: string;
  renderFile: string;
  renderLine: number;
  textEditable?: boolean;
  parentId?: string;
  style?: VisualStyle;
  group?: string;
  canDuplicate?: boolean;
  canDelete?: boolean;
};

export type VisualRange = {
  start: number;
  end: number;
  kind: "jsx" | "string";
};

// Offsets refer to the uninstrumented source and never come from public targets.
export type VisualLocation = {
  file: string;
  renderFile: string;
  text?: VisualRange;
  style?: {
    start: number;
    end: number;
    kind: "insert" | "object";
    properties?: Record<string, { start: number; end: number }>;
    wrap?: boolean;
    appendAt?: number;
  };
  structure?: {
    file: string;
    start: number;
    end: number;
    group?: string;
    binding?: { start: number; end: number };
    cloneAt?: number;
  };
};

export type VisualAnalysis = {
  targets: VisualTarget[];
  ranges: Record<string, VisualLocation>;
  files: IdeFiles;
};
