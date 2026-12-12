import type { catalog } from "virtual:savia-workspace-modules";
export const modules: typeof catalog;
export const shared: string[];
export function buildPersonalModule(id: keyof typeof catalog): Promise<{
  files: Array<{ name: string; contents: Uint8Array; sha256: string }>;
  manifest: {
    imports: string[];
    assets: Array<{ name: string; sha256: string }>;
    id: string;
    version: string;
    apiVersion: number;
  };
  inputs: string[];
}>;
