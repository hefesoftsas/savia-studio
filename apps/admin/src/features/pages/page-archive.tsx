import type { ChangeEvent, RefObject } from "react";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { archiveMessages } from "./page-archive-messages";
export { archiveMessages } from "./page-archive-messages";
import type { PagesArchive } from "./client";

export const MAX_PAGES_ARCHIVE_BYTES = 50 * 1024 * 1024;

export function isPagesArchive(value: unknown): value is PagesArchive {
  if (!value || typeof value !== "object") return false;
  const archive = value as Record<string, unknown>;
  return (
    archive.format === "savia-pages" &&
    archive.version === 1 &&
    typeof archive.exportedAt === "string" &&
    Array.isArray(archive.pages) &&
    archive.pages.every((page) => {
      if (!page || typeof page !== "object") return false;
      const item = page as Record<string, unknown>;
      return (
        typeof item.id === "string" &&
        (typeof item.parentId === "string" || item.parentId === null) &&
        typeof item.title === "string" &&
        (item.kind === "page" || item.kind === "folder") &&
        Array.isArray(item.content)
      );
    }) &&
    Array.isArray(archive.files) &&
    archive.files.every((file) => {
      if (!file || typeof file !== "object") return false;
      const item = file as Record<string, unknown>;
      return (
        typeof item.id === "string" &&
        typeof item.pageId === "string" &&
        typeof item.name === "string" &&
        typeof item.mimeType === "string" &&
        typeof item.size === "number" &&
        typeof item.data === "string"
      );
    })
  );
}

export function archiveFailure(
  failure: unknown,
  operation: "import" | "export" = "export",
) {
  if (!(failure instanceof ApiClientError)) return "other";
  if (operation === "import" && failure.code === "PAGE_IMPORT_UNCONFIRMED")
    return "unconfirmed";
  if (failure.status === 413 || failure.code === "ARCHIVE_TOO_LARGE")
    return "too-large";
  if (failure.code === "PAGE_IMPORT_UNCONFIRMED") return "unconfirmed";
  if (failure.code === "INVALID_ARCHIVE") return "invalid";
  return "other";
}

// Return false without creating a download when the server response exceeds the limit.
export function downloadPagesArchive(archive: PagesArchive) {
  const blob = new Blob([JSON.stringify(archive)], {
    type: "application/json;charset=utf-8",
  });
  if (blob.size > MAX_PAGES_ARCHIVE_BYTES) return false;
  const url = URL.createObjectURL(blob);
  try {
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = "my-pages.savia-pages.json";
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
  return true;
}

export function PageArchiveDialog({
  open: archiveDialogOpen,
  file: archiveFile,
  busy: archiveBusy,
  error: archiveError,
  input: archiveInput,
  onOpen,
  onClose: closeArchiveDialog,
  onFileChange,
  onImport: importPages,
}: {
  open: boolean;
  file: File | null;
  busy: boolean;
  error: string | null;
  input: RefObject<HTMLInputElement | null>;
  onOpen(): void;
  onClose(): void;
  onFileChange(event: ChangeEvent<HTMLInputElement>): void;
  onImport(): void;
}) {
  const t = useMessages(archiveMessages);
  return (
    <Dialog
      open={archiveDialogOpen}
      onOpenChange={(open) => {
        if (archiveBusy) return;
        if (open) onOpen();
        else closeArchiveDialog();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Import pages")}</DialogTitle>
          <DialogDescription>{t("Import pages description")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <label className="text-sm font-medium" htmlFor="pages-archive-file">
            {t("Choose archive")}
          </label>
          <Input
            ref={archiveInput}
            id="pages-archive-file"
            type="file"
            accept=".savia-pages.json,application/json,.json"
            disabled={archiveBusy}
            aria-describedby="pages-archive-hint"
            onChange={(event) => {
              onFileChange(event);
            }}
          />
          <p id="pages-archive-hint" className="text-sm text-muted-foreground">
            {t("Import pages hint")}
          </p>
          {archiveFile && (
            <p className="break-all text-sm text-muted-foreground">
              {t("Selected archive")}: {archiveFile.name}
            </p>
          )}
          {archiveError && (
            <p role="alert" className="text-sm text-destructive">
              {archiveError}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={archiveBusy}
            onClick={closeArchiveDialog}
          >
            {t("Cancel")}
          </Button>
          <Button
            disabled={archiveBusy || !archiveFile}
            onClick={() => void importPages()}
          >
            {archiveBusy ? t("Importing pages") : t("Import archive")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
