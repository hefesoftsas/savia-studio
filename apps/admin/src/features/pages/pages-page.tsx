import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useNavigate,
  useLocation,
  useParams,
  useSearchParams,
  Link,
} from "react-router-dom";
import type { AppServices } from "@/app-services";
import { ApiClientError, type ApiClient } from "@/api/api-client";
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
import { canonicalJson } from "@savia/studio-shared/canonical-json";
import { ticketSummaryConfigSchema } from "@savia/studio-shared/ticket-summary";
import {
  Folder,
  MoreHorizontal,
  History,
  Trash2,
  FolderPlus,
  FilePlus2,
  FileText,
  Plus,
  LockKeyhole,
  Users,
  ChevronRight,
  Download,
  Upload,
  Bookmark,
} from "lucide-react";
import { pagesMessages } from "./messages";
import {
  PagesClient,
  type PageDocument,
  type PageSummary,
  type PagesArchive,
} from "./client";
import { preloadablePage } from "@/preloadable-page";
import { publishPageChange } from "./page-events";
import {
  pagesReadCache,
  subscribePageIndexDenials,
} from "@/api/pages-read-cache";
import { usePagesIndex } from "./use-pages-index";
import { PagesCloudflareSearch } from "@/features/tenant-pages-search/pages-cloudflare-search";
import { retireLocalPageSearchCaches } from "@/features/tenant-pages-search/retire-local-search-cache";
import { PagesOptions } from "./pages-options";
import { PageListing, preparePageEditor } from "./page-listing";
import "./pages.css";

const DocumentModule = preloadablePage(async () => ({
  default: (await import("./document-pane")).DocumentPane,
}));
function prepareDocument() {
  void DocumentModule.preload().catch(() => undefined);
}
function DocumentLoading() {
  const t = useMessages(pagesMessages);
  return (
    <p className="p-8" role="status">
      {t("Loading")}
    </p>
  );
}
const DocumentPane = DocumentModule.withLoading(DocumentLoading);

const MAX_PAGES_ARCHIVE_BYTES = 50 * 1024 * 1024;

function isPagesArchive(value: unknown): value is PagesArchive {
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

type RouteCreationRequests = {
  pendingByTarget: Map<string, Promise<string>>;
  byEntry: Map<string, Promise<string>>;
};

let routeCreations = new WeakMap<ApiClient, RouteCreationRequests>();

if (typeof window !== "undefined") {
  const clear = () => {
    routeCreations = new WeakMap();
  };
  window.addEventListener("savia:session-cleared", clear);
  window.addEventListener("savia:principal-changed", clear);
}

function routeCreationRequests(api: ApiClient): RouteCreationRequests {
  let requests = routeCreations.get(api);
  if (!requests) {
    requests = { pendingByTarget: new Map(), byEntry: new Map() };
    routeCreations.set(api, requests);
  }
  return requests;
}

export function PagesPage({
  services,
}: {
  services: Pick<AppServices, "apiClient">;
}) {
  const t = useMessages(pagesMessages),
    navigate = useNavigate(),
    { pageId } = useParams();
  const [searchParams] = useSearchParams();
  const { key: routeKey } = useLocation();
  const {
    client,
    pages,
    setPages,
    loading,
    error: indexError,
    refresh,
  } = usePagesIndex(services.apiClient);
  const [document, setDocument] = useState<PageDocument | null>(() =>
    pageId ? (client.cachedDocument(pageId) ?? null) : null,
  );
  const [error, setError] = useState(false),
    [generation, setGeneration] = useState(0);
  const documentAccessEpoch = useRef(0);
  const activeRoute = useRef<
    { key: string; pageId?: string; client: PagesClient } | undefined
  >(undefined);
  const manualRequests = useRef(new Set<string>());
  const [manualCreationRoutes, setManualCreationRoutes] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const creating = manualCreationRoutes.has(routeKey);
  const [bindingRouteKey, setBindingRouteKey] = useState<string>();
  const [creationRouteKey, setCreationRouteKey] = useState<string>();
  const [creationErrorRouteKey, setCreationErrorRouteKey] = useState<string>();
  const busy =
    creating || bindingRouteKey === routeKey || creationRouteKey === routeKey;
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false),
    [archiveFile, setArchiveFile] = useState<File | null>(null),
    [archiveBusy, setArchiveBusy] = useState(false),
    [exportingArchive, setExportingArchive] = useState(false),
    [archiveError, setArchiveError] = useState<string | null>(null),
    [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const archiveInput = useRef<HTMLInputElement>(null);
  const archiveDialogScope = useRef<AbortSignal | null>(null);
  const archiveOperation = useRef(0);
  useEffect(() => {
    const clearArchive = () => {
      archiveOperation.current++;
      archiveDialogScope.current = null;
      setArchiveFile(null);
      setArchiveBusy(false);
      setExportingArchive(false);
      setArchiveError(null);
      setArchiveNotice(null);
      setArchiveDialogOpen(false);
      if (archiveInput.current) archiveInput.current.value = "";
    };
    window.addEventListener("savia:session-cleared", clearArchive);
    window.addEventListener("savia:principal-changed", clearArchive);
    const unsubscribe = subscribePageIndexDenials((deniedClient) => {
      if (deniedClient === services.apiClient) clearArchive();
    });
    return () => {
      window.removeEventListener("savia:session-cleared", clearArchive);
      window.removeEventListener("savia:principal-changed", clearArchive);
      unsubscribe();
    };
  }, [services.apiClient]);
  const canLeave = useRef<() => boolean>(() => true);
  const bindingRequests = useMemo(
    () => new Map<string, Promise<PageSummary>>(),
    [client],
  );
  useLayoutEffect(() => {
    activeRoute.current = { key: routeKey, pageId, client };
    return () => {
      activeRoute.current = undefined;
    };
  }, [client, pageId, routeKey]);
  useEffect(
    () =>
      subscribePageIndexDenials((deniedClient) => {
        if (deniedClient !== services.apiClient) return;
        documentAccessEpoch.current++;
        if (pageId) {
          setDocument(null);
          setError(true);
        }
      }),
    [pageId, services.apiClient],
  );
  useEffect(() => {
    void retireLocalPageSearchCaches();
  }, []);
  const documentReload = useRef(generation);
  useEffect(() => {
    let active = true;
    const accessEpoch = documentAccessEpoch.current;
    const force = documentReload.current !== generation;
    documentReload.current = generation;
    setError(false);
    setDocument(
      !force && pageId ? (client.cachedDocument(pageId) ?? null) : null,
    );
    if (pageId) {
      prepareDocument();
      void client
        .get(pageId, force)
        .then((value) => {
          if (active && accessEpoch === documentAccessEpoch.current)
            setDocument(value);
        })
        .catch(() => {
          if (active && accessEpoch === documentAccessEpoch.current) {
            setDocument(null);
            setError(true);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [client, pageId, generation]);
  useEffect(() => {
    const domain = searchParams.get("domain"),
      collection = searchParams.get("collection"),
      recordId = searchParams.get("record");
    if (
      pageId ||
      !domain ||
      !collection ||
      !recordId ||
      !/^\/v1\/studio\/\d+$/.test(domain)
    )
      return;
    const key = JSON.stringify({ domain, collection, recordId });
    let active = true;
    setError(false);
    setBindingRouteKey(routeKey);
    let request = bindingRequests.get(key);
    if (!request) {
      request = client.resolveBinding({
        title: `${collection} · ${recordId}`.slice(0, 200),
        binding: { domain, collection, recordId },
      });
      bindingRequests.set(key, request);
    }
    void request
      .then((page) => {
        if (active) {
          navigate(`/pages/${page.id}`, { replace: true });
          setPages((current) =>
            current.some((item) => item.id === page.id)
              ? current
              : [page, ...current],
          );
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (bindingRequests.get(key) === request) bindingRequests.delete(key);
        if (active) setBindingRouteKey(undefined);
      });
    return () => {
      active = false;
    };
  }, [
    searchParams,
    client,
    navigate,
    pageId,
    bindingRequests,
    generation,
    routeKey,
  ]);
  async function create(parentId?: string, kind: "page" | "folder" = "page") {
    const origin = activeRoute.current;
    if (
      !origin ||
      manualRequests.current.has(origin.key) ||
      !canLeave.current()
    )
      return;
    manualRequests.current.add(origin.key);
    setManualCreationRoutes(new Set(manualRequests.current));
    try {
      prepareDocument();
      if (kind === "page") preparePageEditor();
      const page = await client.create({
        title: t(kind === "folder" ? "Untitled folder" : "Untitled"),
        kind,
        ...(parentId ? { parentId } : {}),
      });
      if (activeRoute.current === origin) navigate(`/pages/${page.id}`);
    } catch {
      if (activeRoute.current === origin) setError(true);
    } finally {
      manualRequests.current.delete(origin.key);
      if (activeRoute.current)
        setManualCreationRoutes(new Set(manualRequests.current));
    }
  }
  const requestKind = searchParams.get("create"),
    requestParent = searchParams.get("parent");
  useEffect(() => {
    if (pageId || (requestKind !== "page" && requestKind !== "folder")) return;
    let active = true;
    const origin = activeRoute.current;
    const requests = routeCreationRequests(client.api);
    const target = JSON.stringify([requestKind, requestParent]);
    const entry = JSON.stringify([routeKey, target]);
    let request = requests.byEntry.get(entry);
    if (!request) {
      let pending = requests.pendingByTarget.get(target);
      if (!pending) {
        pending = client
          .create({
            title: t(requestKind === "folder" ? "Untitled folder" : "Untitled"),
            kind: requestKind,
            ...(requestParent ? { parentId: requestParent } : {}),
          })
          .then((page) => page.id)
          .finally(() => requests.pendingByTarget.delete(target));
        requests.pendingByTarget.set(target, pending);
      }
      // A successful creation remains associated with this history entry
      // until it is replaced by the new page, even if Pages unmounts.
      request = pending.catch((failure: unknown) => {
        requests.byEntry.delete(entry);
        throw failure;
      });
      requests.byEntry.set(entry, request);
    }
    const isActiveRoute = () => active && origin === activeRoute.current;
    const isCurrent = () =>
      isActiveRoute() && routeCreations.get(client.api) === requests;
    setCreationErrorRouteKey(undefined);
    setCreationRouteKey(routeKey);
    void request
      .then((pageId) => {
        if (!isCurrent()) return;
        requests.byEntry.delete(entry);
        navigate(`/pages/${pageId}`, { replace: true });
      })
      .catch(() => {
        if (isCurrent()) setCreationErrorRouteKey(routeKey);
      })
      .finally(() => {
        if (isActiveRoute()) setCreationRouteKey(undefined);
      });
    return () => {
      active = false;
    };
  }, [
    pageId,
    requestKind,
    requestParent,
    client,
    navigate,
    t,
    routeKey,
    generation,
  ]);
  const byId = new Map(pages.map((page) => [page.id, page]));
  async function exportAllPages() {
    const operation = ++archiveOperation.current;
    const signal = pagesReadCache(services.apiClient).signal;
    const isCurrent = () =>
      operation === archiveOperation.current && !signal.aborted;
    setArchiveBusy(true);
    setExportingArchive(true);
    setArchiveNotice(null);
    setArchiveError(null);
    try {
      const archive = await client.exportAll();
      if (!isCurrent()) return;
      const blob = new Blob([JSON.stringify(archive)], {
        type: "application/json;charset=utf-8",
      });
      if (blob.size > MAX_PAGES_ARCHIVE_BYTES) {
        setArchiveError(t("Archive too large"));
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = "my-pages.savia-pages.json";
      anchor.click();
      URL.revokeObjectURL(url);
      setArchiveNotice(t("Pages exported"));
    } catch (failure) {
      if (!isCurrent()) return;
      setArchiveError(
        failure instanceof ApiClientError &&
          (failure.status === 413 || failure.code === "ARCHIVE_TOO_LARGE")
          ? t("Archive too large")
          : t("Could not export pages"),
      );
    } finally {
      if (isCurrent()) {
        setExportingArchive(false);
        setArchiveBusy(false);
      }
    }
  }
  async function importPages() {
    const signal = archiveDialogScope.current;
    if (!signal || signal.aborted) return;
    const file = archiveFile;
    if (!file) {
      setArchiveError(t("Select archive first"));
      return;
    }
    if (file.size > MAX_PAGES_ARCHIVE_BYTES) {
      setArchiveError(t("Archive too large"));
      if (archiveInput.current) archiveInput.current.value = "";
      return;
    }
    const operation = ++archiveOperation.current;
    const isCurrent = () =>
      operation === archiveOperation.current && !signal.aborted;
    setArchiveBusy(true);
    setArchiveError(null);
    try {
      let parsed: unknown;
      try {
        const contents = await file.text();
        if (!isCurrent()) return;
        parsed = JSON.parse(contents);
      } catch {
        if (!isCurrent()) return;
        setArchiveError(t("Invalid archive JSON"));
        if (archiveInput.current) archiveInput.current.value = "";
        return;
      }
      if (!isPagesArchive(parsed)) {
        setArchiveError(t("Invalid archive format"));
        if (archiveInput.current) archiveInput.current.value = "";
        return;
      }
      const result = await client.importArchive(parsed);
      if (!isCurrent()) return;
      setArchiveNotice(
        t("Pages imported", {
          pages: result.pages,
          folders: result.folders,
          files: result.files,
        }),
      );
      setArchiveDialogOpen(false);
      archiveDialogScope.current = null;
      setArchiveFile(null);
      if (archiveInput.current) archiveInput.current.value = "";
      publishPageChange({ api: services.apiClient });
    } catch (failure) {
      if (!isCurrent()) return;
      if (
        failure instanceof ApiClientError &&
        failure.code === "PAGE_IMPORT_UNCONFIRMED"
      ) {
        setArchiveError(t("Pages import unconfirmed"));
        publishPageChange({ api: services.apiClient });
      } else {
        setArchiveError(
          failure instanceof ApiClientError &&
            (failure.status === 413 || failure.code === "ARCHIVE_TOO_LARGE")
            ? t("Archive too large")
            : failure instanceof ApiClientError &&
                failure.code === "INVALID_ARCHIVE"
              ? t("Invalid archive format")
              : t("Could not import pages"),
        );
      }
      if (archiveInput.current) archiveInput.current.value = "";
    } finally {
      if (isCurrent()) setArchiveBusy(false);
    }
  }
  function closeArchiveDialog() {
    archiveOperation.current++;
    archiveDialogScope.current = null;
    setArchiveDialogOpen(false);
    setArchiveError(null);
    setArchiveFile(null);
    if (archiveInput.current) archiveInput.current.value = "";
  }
  function openArchiveDialog() {
    archiveDialogScope.current = pagesReadCache(services.apiClient).signal;
    setArchiveDialogOpen(true);
  }
  const ancestors: PageSummary[] = [];
  let parent = document?.parentId;
  const seen = new Set<string>();
  while (parent && byId.has(parent) && !seen.has(parent)) {
    seen.add(parent);
    const ancestor = byId.get(parent)!;
    ancestors.unshift(ancestor);
    parent = ancestor.parentId;
  }
  return (
    <main className="pages-workspace">
      <section className="pages-canvas">
        {indexError && !loading && (
          <div
            role="alert"
            className="m-6 flex flex-wrap items-center gap-3 text-destructive"
          >
            {t("Page list unavailable")}
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => void refresh()}
            >
              {t("Retry page list")}
            </Button>
          </div>
        )}
        {(error || creationErrorRouteKey === routeKey) && (
          <div
            role="alert"
            className="m-6 flex flex-wrap items-center gap-3 text-destructive"
          >
            {t("Unavailable")}
            <Button
              variant="outline"
              onClick={() => {
                if (canLeave.current()) {
                  setError(false);
                  setGeneration((n) => n + 1);
                  void refresh();
                }
              }}
            >
              {t("Reload")}
            </Button>
          </div>
        )}
        {pageId ? (
          document?.id === pageId ? (
            <DocumentPane
              key={`${document.id}:${generation}`}
              document={document}
              client={client}
              documentAccessEpoch={documentAccessEpoch}
              onSaved={(saved) =>
                setPages((current) =>
                  current.map((page) => (page.id === saved.id ? saved : page)),
                )
              }
              onCreateChild={() => void create(document.id)}
              onCreateFolder={() => void create(document.id, "folder")}
              creating={creating}
              ancestors={ancestors}
              childrenPages={pages.filter(
                (page) => page.parentId === document.id,
              )}
              onReload={() => {
                setGeneration((n) => n + 1);
                void refresh();
              }}
              onDeleted={() => {
                const route = activeRoute.current;
                if (route?.pageId === document.id && route.client === client)
                  navigate("/pages");
              }}
              canLeave={canLeave}
            />
          ) : (
            !error && <DocumentLoading />
          )
        ) : (
          <div className="pages-home">
            <div className="pages-home-heading">
              <div>
                <h1>{t("Your pages")}</h1>
                <p>{t("Pages hint")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" asChild>
                  <Link to="/save-link">
                    <Bookmark size={16} />
                    {t("Save link")}
                  </Link>
                </Button>
                <Button
                  variant="outline"
                  className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                  disabled={busy}
                  onClick={() => void create(undefined, "folder")}
                  aria-label={t("New folder")}
                >
                  <FolderPlus size={16} />
                  <span className="sr-only sm:not-sr-only">
                    {t("New folder")}
                  </span>
                </Button>
                <Button
                  className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                  disabled={busy}
                  onClick={() => void create()}
                  aria-label={t("New page")}
                >
                  <Plus size={16} />
                  <span className="sr-only sm:not-sr-only">
                    {t("New page")}
                  </span>
                </Button>
                <PagesOptions
                  disabled={busy || archiveBusy}
                  onExport={() => void exportAllPages()}
                  onImport={() => {
                    setArchiveError(null);
                    setArchiveNotice(null);
                    openArchiveDialog();
                  }}
                />
              </div>
            </div>
            {archiveNotice && (
              <p className="mb-3 text-sm text-muted-foreground" role="status">
                {archiveNotice}
              </p>
            )}
            {exportingArchive && (
              <p
                className="mb-3 text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                {t("Exporting pages")}
              </p>
            )}
            {archiveError && !archiveDialogOpen && (
              <div
                className="mb-3 flex flex-wrap items-center gap-3 text-sm text-destructive"
                role="alert"
              >
                {archiveError}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void exportAllPages()}
                  disabled={archiveBusy}
                >
                  {t("Retry")}
                </Button>
              </div>
            )}
            <PagesCloudflareSearch client={client} />
            {loading || busy ? (
              <div className="pages-loading" role="status">
                {t("Loading")}
              </div>
            ) : indexError && pages.length === 0 ? null : (
              <PageListing
                onPrepare={prepareDocument}
                pages={pages.filter(
                  (page) => !page.parentId || !byId.has(page.parentId),
                )}
                empty={t("Empty")}
              />
            )}
            <Dialog
              open={archiveDialogOpen}
              onOpenChange={(open) => {
                if (archiveBusy) return;
                if (open) openArchiveDialog();
                else closeArchiveDialog();
              }}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("Import pages")}</DialogTitle>
                  <DialogDescription>
                    {t("Import pages description")}
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="pages-archive-file"
                  >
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
                      const signal = archiveDialogScope.current;
                      if (!signal || signal.aborted) {
                        event.currentTarget.value = "";
                        return;
                      }
                      setArchiveFile(event.currentTarget.files?.[0] ?? null);
                      setArchiveError(null);
                      setArchiveNotice(null);
                    }}
                  />
                  <p
                    id="pages-archive-hint"
                    className="text-sm text-muted-foreground"
                  >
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
          </div>
        )}
      </section>
    </main>
  );
}
