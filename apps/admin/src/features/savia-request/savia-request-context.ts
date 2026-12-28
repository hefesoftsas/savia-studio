import { createContext } from "react";
import type { WorkspaceValue } from "./savia-request-provider";

// The sidebar only needs to know whether the workspace is active.
export const SaviaRequestWorkspaceContext =
  createContext<WorkspaceValue | null>(null);
