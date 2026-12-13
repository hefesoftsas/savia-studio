import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, Link } from "react-router-dom";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { canonicalJson } from "@savia/studio-shared/canonical-json";
import { ticketSummaryConfigSchema } from "@savia/studio-shared/ticket-summary";
import {
  MoreHorizontal,
  History,
  Trash2,
  FolderPlus,
  FilePlus2,
  Plus,
  LockKeyhole,
  Users,
  ChevronRight,
  Download,
} from "lucide-react";
import { pagesMessages } from "./messages";
import { PagesClient, type PageDocument, type PageSummary } from "./client";
import { isRetryablePageSaveError, PageSaveQueue } from "./save-queue";
import { preloadablePage } from "@/preloadable-page";
import { SharePanel } from "./share-panel";
import { RecordProperties } from "./record-properties";
import type { Value } from "platejs";
import { pagesReadCache } from "@/api/pages-read-cache";
import { exportPageMarkdown } from "./markdown-export";
import { useIssueProviders } from "./use-issue-providers";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageEditor, PageListing } from "./page-listing";

const HistoryWorkspace = preloadablePage(async () => ({
  default: (await import("./history-workspace")).HistoryWorkspace,
}));

async function fingerprintPageDraft({
  title,
  content,
}: Pick<PageDocument, "title" | "content">) {
  // Compare the wire value after the same normalization the page save accepts.
  const normalizedContent = JSON.parse(
    JSON.stringify(content, (_key, node) => {
      if (node?.type !== "ticket_summary") return node;
      const config = ticketSummaryConfigSchema.safeParse(
        node.ticketSummaryConfig ?? {},
      );
      if (!config.success) return node;
      return {
        ...node,
        children: [{ text: "" }],
        ...(node.ticketSummaryConfig !== undefined && {
          ticketSummaryConfig: config.data,
        }),
      };
    }),
  );
  const canonical = canonicalJson({
    title: title.trim(),
    content: normalizedContent,
  });
  if (!globalThis.crypto?.subtle) return canonical;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export function DocumentPane({
  document,
  client,
  documentAccessEpoch,
  onSaved,
  onCreateChild,
  onCreateFolder,
  creating,
  ancestors,
  childrenPages,
  onReload,
  onDeleted,
  canLeave,
}: {
  document: PageDocument;
  client: PagesClient;
  documentAccessEpoch: React.MutableRefObject<number>;
  onSaved(page: PageDocument): void;
  onCreateChild(): void;
  onCreateFolder(): void;
  creating: boolean;
  ancestors: PageSummary[];
  childrenPages: PageSummary[];
  onReload(): void;
  onDeleted(): void;
  canLeave: React.MutableRefObject<() => boolean>;
}) {
  const issueProviders = useIssueProviders(client.api);
  const t = useMessages(pagesMessages),
    editable = document.role !== "reader";
  const [draft, setDraft] = useState({
      title: document.title,
      content: document.content,
    }),
    [version, setVersion] = useState(document.version);
  const [status, setStatus] = useState<"saved" | "saving" | "dirty" | "failed">(
      "saved",
    ),
    [panel, setPanel] = useState<"share" | "history" | "delete" | null>(null),
    [leaveWarning, setLeaveWarning] = useState(false);
  const [canRetrySave, setCanRetrySave] = useState(false);
  const accessEpochAtMount = useRef(documentAccessEpoch.current);
  const [sessionSignal] = useState(() => pagesReadCache(client.api).signal);
  const accessStillCurrent = useCallback(
    () =>
      !sessionSignal.aborted &&
      documentAccessEpoch.current === accessEpochAtMount.current,
    [documentAccessEpoch, sessionSignal],
  );
  const [uploading, setUploading] = useState(false);
  const pendingUpload = useRef(false);
  const current = useRef(draft);
  current.current = draft;
  const snapshotCache = useRef<{
    draft: typeof draft;
    value: string;
  } | null>(null);
  if (snapshotCache.current === null)
    snapshotCache.current = { draft, value: JSON.stringify(draft) };
  const acknowledged = useRef(snapshotCache.current.value),
    latestSent = useRef(acknowledged.current),
    alive = useRef(true);
  const getSnapshot = useCallback((value: typeof draft) => {
    const cached = snapshotCache.current!;
    if (cached.draft !== value) {
      cached.draft = value;
      cached.value = JSON.stringify(value);
    }
    return cached.value;
  }, []);
  const hasUnsavedChanges = useCallback(
    () =>
      getSnapshot(current.current) !== acknowledged.current ||
      latestSent.current !== acknowledged.current,
    [getSnapshot],
  );
  const savedCallback = useRef(onSaved);
  savedCallback.current = onSaved;
  const queue = useRef(
    new PageSaveQueue(
      document.version,
      (next: typeof draft, expected) => {
        if (!accessStillCurrent())
          return Promise.reject(new Error("Page access scope changed"));
        return client.save(document.id, { ...next, version: expected });
      },
      {
        fingerprint: fingerprintPageDraft,
        readCurrent: async () => {
          if (!accessStillCurrent())
            throw new Error("Page access scope changed");
          const confirmation = await client.readForSaveRecovery(document.id);
          if (!accessStillCurrent())
            throw new Error("Page access scope changed");
          if (confirmation.page.role === "reader")
            throw new ApiClientError(
              403,
              "PAGE_READ_ONLY",
              "Page cannot be edited.",
            );
          return confirmation;
        },
      },
    ),
  );
  const submit = useCallback(
    (retry = false) => {
      const next = current.current,
        snapshot = getSnapshot(next);
      if (!editable || !next.title.trim() || !accessStillCurrent()) return;
      if (snapshot === latestSent.current && !retry) {
        if (snapshot === acknowledged.current)
          setStatus((currentStatus) =>
            currentStatus === "failed" ? currentStatus : "saved",
          );
        return;
      }
      latestSent.current = snapshot;
      if (alive.current) setStatus("saving");
      const save = retry ? queue.current.retry(next) : queue.current.save(next);
      void save
        .then((saved) => {
          acknowledged.current = snapshot;
          if (alive.current && accessStillCurrent()) {
            setVersion(saved.version);
            const currentSnapshot = getSnapshot(current.current);
            const synchronized =
              currentSnapshot === snapshot && latestSent.current === snapshot;
            setStatus(synchronized ? "saved" : "dirty");
            if (synchronized && !pendingUpload.current) setLeaveWarning(false);
            savedCallback.current(saved);
            if (currentSnapshot !== latestSent.current) submit();
          }
        })
        .catch((error: unknown) => {
          if (alive.current && accessStillCurrent()) {
            setCanRetrySave(isRetryablePageSaveError(error));
            setStatus("failed");
          }
        });
    },
    [editable, getSnapshot, accessStillCurrent],
  );
  const blocker = useBlocker(
    () => pendingUpload.current || hasUnsavedChanges(),
  );
  useEffect(() => {
    if (blocker.state === "blocked") {
      setLeaveWarning(true);
      submit();
      blocker.reset();
    }
  }, [blocker, submit]);
  useEffect(() => {
    setStatus((currentStatus) =>
      currentStatus === "failed" ? currentStatus : "dirty",
    );
    const timer = setTimeout(submit, 600);
    return () => clearTimeout(timer);
  }, [draft, submit]);
  useEffect(() => {
    alive.current = true;
    const before = (event: BeforeUnloadEvent) => {
      if (pendingUpload.current || hasUnsavedChanges()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    canLeave.current = () => {
      if (!pendingUpload.current && !hasUnsavedChanges()) return true;
      setLeaveWarning(true);
      submit();
      return false;
    };
    const capture = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement)?.closest?.("a");
      if (
        anchor?.getAttribute("href")?.startsWith("#/") &&
        anchor.target !== "_blank" &&
        !canLeave.current()
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.document.addEventListener("click", capture, true);
    return () => {
      if (accessStillCurrent()) submit();
      alive.current = false;
      canLeave.current = () => true;
      window.removeEventListener("beforeunload", before);
      window.document.removeEventListener("click", capture, true);
    };
  }, [submit, canLeave, hasUnsavedChanges, accessStillCurrent]);
  const onPendingUpload = useCallback((pending: boolean) => {
    pendingUpload.current = pending;
    setUploading(pending);
  }, []);
  const onEditorChange = useCallback(
    (content: Value) => {
      if (editable) setDraft((value) => ({ ...value, content }));
    },
    [editable],
  );
  const initialEditorValue = useRef(document.content).current;
  function download() {
    const blob = new Blob(
      [JSON.stringify({ title: draft.title, content: draft.content }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement("a");
    a.href = url;
    a.download = "page-draft.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportMarkdown() {
    const blob = new Blob([exportPageMarkdown(draft.title, draft.content)], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement("a");
    a.href = url;
    a.download = `${draft.title.trim() || "page"}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <article className="page-document">
      <header className="page-document-header">
        <nav className="page-breadcrumbs" aria-label={t("Page path")}>
          <Link to="/pages">{t("Pages")}</Link>
          {ancestors.map((ancestor) => (
            <span key={ancestor.id}>
              <ChevronRight size={12} aria-hidden />
              <Link to={`/pages/${ancestor.id}`}>{ancestor.title}</Link>
            </span>
          ))}
          <span>
            <ChevronRight size={12} aria-hidden />
            <span aria-current="page">{draft.title}</span>
          </span>
        </nav>
        <div className="page-document-actions">
          <span className="page-save-status" role="status">
            {t(
              !editable
                ? "Read only"
                : uploading || status === "saving"
                  ? "Saving"
                  : status === "saved"
                    ? "Saved"
                    : "Unsaved",
            )}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="page-privacy-indicator"
                tabIndex={0}
                role="img"
                aria-label={t(
                  document.isShared ? "Team shared" : "Team private",
                )}
              >
                {document.isShared ? (
                  <Users size={14} aria-hidden />
                ) : (
                  <LockKeyhole size={14} aria-hidden />
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t(document.isShared ? "Team shared" : "Team private")}
            </TooltipContent>
          </Tooltip>
          {document.role === "owner" && (
            <Button
              size="sm"
              variant="ghost"
              disabled={uploading || status !== "saved"}
              onClick={() => setPanel("share")}
              aria-label={t("Share")}
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            >
              <Users size={14} aria-hidden />
              <span className="sr-only sm:not-sr-only">{t("Share")}</span>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="max-sm:size-11"
                aria-label={t("Page actions")}
                disabled={uploading || status !== "saved"}
              >
                <MoreHorizontal size={18} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {editable && (
                <>
                  <DropdownMenuItem
                    disabled={creating}
                    onSelect={onCreateChild}
                  >
                    <FilePlus2 size={15} />
                    {t("Subpage")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={creating}
                    onSelect={onCreateFolder}
                  >
                    <FolderPlus size={15} />
                    {t("New folder")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem onSelect={() => setPanel("history")}>
                <History size={15} />
                {t("History")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={exportMarkdown}>
                <Download size={15} />
                {t("Export as Markdown")}
              </DropdownMenuItem>
              {document.role === "owner" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setPanel("delete")}
                  >
                    <Trash2 size={15} />
                    {t("Delete")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {panel === "history" && (
        <Suspense
          fallback={
            <p className="p-8" role="status">
              {t("Loading")}
            </p>
          }
        >
          <HistoryWorkspace
            client={client}
            document={{ ...document, version }}
            issueProviders={issueProviders}
            onClose={() => setPanel(null)}
            onRestored={() => {
              setPanel(null);
              onReload();
            }}
          />
        </Suspense>
      )}
      <div className="page-document-body" hidden={panel === "history"}>
        {(status === "failed" || leaveWarning) && (
          <div role="alert" className="my-4 border rounded-md p-4">
            <p>
              {t(
                uploading
                  ? "Upload pending"
                  : status === "failed"
                    ? canRetrySave
                      ? "Temporary save failure"
                      : "Save failed"
                    : "Unsaved leave",
              )}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {status === "failed" && canRetrySave && (
                <Button
                  type="button"
                  size="sm"
                  disabled={uploading || !draft.title.trim()}
                  onClick={() => submit(true)}
                >
                  {t("Retry save")}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={download}
              >
                {t("Download draft")}
              </Button>
              {status === "failed" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={uploading}
                  onClick={() => {
                    if (window.confirm(t("Unsaved leave"))) onReload();
                  }}
                >
                  {t("Reload")}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLeaveWarning(false)}
              >
                {t("Close")}
              </Button>
            </div>
          </div>
        )}
        <textarea
          rows={1}
          ref={(node) => {
            if (node) {
              node.style.height = "auto";
              node.style.height = `${node.scrollHeight}px`;
            }
          }}
          className="page-title"
          aria-label={t("Heading")}
          value={draft.title}
          maxLength={200}
          readOnly={!editable}
          onChange={(event) =>
            setDraft((value) => ({ ...value, title: event.target.value }))
          }
        />
        {document.binding && (
          <RecordProperties binding={document.binding} api={client.api} />
        )}
        {document.kind === "folder" ? (
          <section
            className="page-folder-content"
            aria-label={t("Inside folder")}
          >
            <div className="page-folder-heading">
              <p>{t("Folder hint")}</p>
              {editable && (
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={creating || uploading || status !== "saved"}
                    onClick={onCreateFolder}
                  >
                    <FolderPlus size={15} />
                    {t("New folder")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={creating || uploading || status !== "saved"}
                    onClick={onCreateChild}
                  >
                    <Plus size={15} />
                    {t("New page")}
                  </Button>
                </div>
              )}
            </div>
            <PageListing pages={childrenPages} empty={t("Folder empty")} />
          </section>
        ) : (
          <>
            <Suspense
              fallback={
                <p className="p-8" role="status">
                  {t("Loading")}
                </p>
              }
            >
              <PageEditor
                issueProviders={issueProviders}
                pageId={document.id}
                onPendingUpload={onPendingUpload}
                initialValue={initialEditorValue}
                readOnly={!editable}
                api={client.api}
                pages={client}
                onChange={onEditorChange}
              />
            </Suspense>

            {childrenPages.length > 0 && (
              <section
                className="page-subpages"
                aria-label={t("Inside folder")}
              >
                <PageListing pages={childrenPages} empty="" />
              </section>
            )}
          </>
        )}
      </div>
      <Dialog
        open={panel !== null && panel !== "history"}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t(
                panel === "share"
                  ? "Share"
                  : panel === "delete"
                    ? "Delete"
                    : "History",
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                panel === "share"
                  ? "Inherited"
                  : panel === "delete"
                    ? "Delete hint"
                    : "Restore hint",
              )}
            </DialogDescription>
          </DialogHeader>
          {panel === "share" && (
            <SharePanel
              client={client}
              pageId={document.id}
              pageTitle={document.title}
              pageKind={document.kind === "folder" ? "folder" : "page"}
              onDone={() => {
                setPanel(null);
                onReload();
              }}
            />
          )}
          {panel === "delete" && (
            <DeletePanel
              client={client}
              pageId={document.id}
              version={version}
              onDone={onDeleted}
            />
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}
function DeletePanel({
  client,
  pageId,
  version,
  onDone,
}: {
  client: PagesClient;
  pageId: string;
  version: number;
  onDone(): void;
}) {
  const t = useMessages(pagesMessages),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  return (
    <div>
      {error && <p role="alert">{t("Unavailable")}</p>}
      <Button
        variant="destructive"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await client.remove(pageId, version);
            onDone();
          } catch {
            setError(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("Delete")}
      </Button>
    </div>
  );
}
