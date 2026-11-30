import { createContext, useContext, type ReactNode } from "react";
import type { TemporaryR2Attachment } from "./r2-attachment-upload";

export type AttachmentUploadFailure = {
  field: string;
  file: File;
  message: string;
};

type AttachmentQueue = {
  files: Record<string, File[]>;
  setFiles(field: string, files: File[]): void;
  uploading: Record<string, File[]>;
  uploaded: Record<string, File[]>;
  failures: AttachmentUploadFailure[];
  retry(field: string, file: File): void;
  version: number;
  saving: boolean;
};

export type TemporaryUploadIdempotencyKeys = Map<
  File,
  { scope: string; key: string }
>;

export function temporaryUploadIdempotencyKey(
  keys: TemporaryUploadIdempotencyKeys,
  object: string,
  field: string,
  file: File,
  recordId?: string,
  createRequestKey?: string,
) {
  const scope = JSON.stringify([
    object,
    field,
    recordId ? ["record", recordId] : ["create", createRequestKey ?? ""],
  ]);
  const current = keys.get(file);
  if (current?.scope === scope) return current.key;
  const key = crypto.randomUUID();
  keys.set(file, { scope, key });
  return key;
}

const AttachmentQueueContext = createContext<AttachmentQueue | null>(null);

export function attachmentSaveMayHaveCommitted(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  // An interrupted response can follow a committed write.
  return (
    typeof status !== "number" ||
    status < 400 ||
    status >= 500 ||
    status === 408
  );
}

export function updateUploadingFiles(
  files: AttachmentQueue["uploading"],
  field: string,
  file: File,
  uploading: boolean,
): AttachmentQueue["uploading"] {
  const active = files[field] ?? [];
  return {
    ...files,
    [field]: uploading
      ? [...active, file]
      : active.filter((item) => item !== file),
  };
}

export function releaseUnavailableAttachmentUploads(
  uploads: { field: string; file: File; attachment: TemporaryR2Attachment }[],
  ids: string[],
  handled: Set<File>,
  idempotencyKeys?: TemporaryUploadIdempotencyKeys,
) {
  if (!ids.length) return uploads;
  const unavailable = new Set(ids);
  const retained = uploads.filter(({ file, attachment }) => {
    if (!unavailable.has(attachment.id)) return true;
    handled.delete(file);
    idempotencyKeys?.delete(file);
    return false;
  });
  return retained.length === uploads.length ? uploads : retained;
}

export function temporaryAttachmentsToDiscardOnClose(
  uploads: { attachment: TemporaryR2Attachment }[],
  retainedIds: ReadonlySet<string>,
  submitting?: TemporaryR2Attachment[],
) {
  return uploads
    .map(({ attachment }) => attachment)
    .filter(
      (attachment) =>
        !retainedIds.has(attachment.id) && !submitting?.includes(attachment),
    );
}

export function AttachmentQueueProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: AttachmentQueue;
}) {
  return (
    <AttachmentQueueContext.Provider value={value}>
      {children}
    </AttachmentQueueContext.Provider>
  );
}

export function useAttachmentQueue(field: string, fallback: File[]) {
  const queue = useContext(AttachmentQueueContext);
  return {
    files: queue?.files[field] ?? fallback,
    setFiles: (files: File[]) => queue?.setFiles(field, files),
    uploadingFiles: queue?.uploading[field] ?? [],
    uploadedFiles: queue?.uploaded?.[field] ?? [],
    failures:
      queue?.failures.filter((failure) => failure.field === field) ?? [],
    retry: (file: File) => queue?.retry(field, file),
    version: queue?.version ?? 0,
    saving: queue?.saving ?? false,
  };
}
