import type { StudioRuntime } from "./runtime";

export function pendingRecordAttachmentsKey(
  runtime: StudioRuntime,
  object: string,
  recordId?: string,
) {
  return [
    "pending-record-attachments",
    runtime.apiBasePath ?? null,
    runtime.tenantId ?? null,
    runtime.localWorkspace?.scope ?? null,
    runtime.sessionGeneration ?? null,
    object,
    recordId ?? null,
  ];
}
