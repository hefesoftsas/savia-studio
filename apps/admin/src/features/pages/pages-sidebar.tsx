import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  LoaderCircle,
  Plus,
  Trash2,
} from "lucide-react";
import { useAppServices } from "@/features/assistant/assistant-context";
import { useMessages } from "@/i18n/core";
import { useDeferredMenu } from "@/components/admin/use-deferred-menu";
import { pageActionLoaders } from "./page-actions";
import { pagesSidebarMessages } from "./pages-sidebar-messages";
import { usePagesIndex } from "./use-pages-index";
import type { PageSummary } from "./client";
import "./pages.css";

const actions = pageActionLoaders(
  () =>
    import("./page-create-options").then((module) => module.PageCreateOptions),
  () =>
    import("./pages-delete-dialog").then((module) => module.PagesDeleteDialog),
);

export function PageCreateMenu({
  parentId,
  onNavigate,
}: {
  parentId?: string;
  onNavigate(): void;
}) {
  const t = useMessages(pagesSidebarMessages);
  const { Menu, opening, failed, triggerProps } = useDeferredMenu(
    actions.loadCreateMenu,
  );
  const label = parentId ? t("Add inside") : t("New page");
  const trigger = (
    <button
      {...triggerProps}
      type="button"
      className="pages-tree-action"
      aria-label={label}
      title={label}
    >
      {opening ? (
        <LoaderCircle size={14} aria-hidden className="animate-spin" />
      ) : (
        <Plus size={14} aria-hidden />
      )}
    </button>
  );
  if (Menu)
    return (
      <Menu trigger={trigger} parentId={parentId} onNavigate={onNavigate} />
    );
  return (
    <>
      {trigger}
      {failed && <span role="alert">{t("Unavailable")}</span>}
    </>
  );
}

export function PagesSidebar({ onNavigate }: { onNavigate(): void }) {
  const t = useMessages(pagesSidebarMessages);
  const { apiClient } = useAppServices();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const active = pathname === "/pages" || pathname.startsWith("/pages/");
  const currentId = pathname.startsWith("/pages/")
    ? pathname.slice(7)
    : undefined;
  const activePageId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    activePageId.current = currentId;
    return () => {
      activePageId.current = undefined;
    };
  }, [currentId]);
  const [open, setOpen] = useState(active);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<PageSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [DeleteDialog, setDeleteDialog] =
    useState<typeof import("./pages-delete-dialog").PagesDeleteDialog>();
  const [deleteLoadError, setDeleteLoadError] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const deleteTitle = useRef("");
  const { client, pages, error, loading, refresh } = usePagesIndex(
    apiClient,
    open || active,
  );
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  const activeParents: string[] = [];
  const byId = new Map(pages.map((page) => [page.id, page]));
  const current = currentId ? byId.get(currentId) : undefined;
  const role = current?.role;
  // A deployment can retire a lazy chunk while a document stays open.
  useEffect(() => actions.prepare(role), [role]);
  let activeParent = current?.parentId;
  while (activeParent && !activeParents.includes(activeParent)) {
    activeParents.push(activeParent);
    activeParent = byId.get(activeParent)?.parentId;
  }
  const ancestorKey = JSON.stringify(activeParents);
  useEffect(() => {
    const parents = JSON.parse(ancestorKey) as string[];
    if (parents.length)
      setExpanded((current) => new Set([...current, ...parents]));
  }, [currentId, ancestorKey]);
  const children = (id: string | null) =>
    pages
      .filter(
        (page) =>
          page.parentId === id ||
          (!id && page.parentId && !byId.has(page.parentId)),
      )
      .sort(
        (a, b) =>
          Number(b.kind === "folder") - Number(a.kind === "folder") ||
          a.title.localeCompare(b.title),
      );
  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  async function deletePage() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(false);
    try {
      const currentPage = pages.find((page) => page.id === deleteTarget.id);
      if (currentPage?.role !== "owner")
        throw new Error("Page no longer available");
      await client.remove(currentPage.id, currentPage.version);
      if (activePageId.current === deleteTarget.id) navigate("/pages");
      setDeleteTarget(null);
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  }
  function row(
    page: PageSummary,
    ancestors = new Set<string>(),
  ): React.ReactNode {
    if (ancestors.has(page.id)) return null;
    const nextAncestors = new Set([...ancestors, page.id]);
    const nested = children(page.id);
    const expandable = page.kind === "folder" || nested.length > 0;
    const isOpen = expanded.has(page.id);
    const Icon =
      page.kind === "folder" ? (isOpen ? FolderOpen : Folder) : FileText;
    return (
      <li key={page.id}>
        <div
          className={`pages-tree-row ${page.id === currentId ? "is-current" : ""}`}
        >
          {expandable ? (
            <button
              type="button"
              className="pages-tree-action"
              aria-label={`${t(isOpen ? "Collapse" : "Expand")} ${page.title}`}
              aria-expanded={isOpen}
              onClick={() => toggle(page.id)}
            >
              <ChevronRight
                size={12}
                className={isOpen ? "rotate-90" : ""}
                aria-hidden
              />
            </button>
          ) : (
            <span className="pages-tree-spacer" />
          )}
          <Link
            className="pages-tree-link"
            to={`/pages/${page.id}`}
            onClick={onNavigate}
            aria-current={page.id === currentId ? "page" : undefined}
          >
            <Icon size={15} aria-hidden />
            <span>{page.title}</span>
          </Link>
          {page.role !== "reader" && (
            <PageCreateMenu parentId={page.id} onNavigate={onNavigate} />
          )}
          {page.role === "owner" && (
            <button
              type="button"
              className="pages-tree-action pages-tree-delete"
              aria-label={`${t("Delete item")} ${page.title}`}
              title={`${t("Delete item")} ${page.title}`}
              onPointerEnter={actions.prepareDelete}
              onFocus={actions.prepareDelete}
              onClick={(event) => {
                deleteTrigger.current = event.currentTarget;
                deleteTitle.current = page.title;
                setDeleteLoadError(false);
                setDeleteError(false);
                setDeleteTarget(page);
                if (!DeleteDialog)
                  void actions.loadDeleteDialog().then(
                    (dialog) => setDeleteDialog(() => dialog),
                    () => {
                      setDeleteTarget(null);
                      setDeleteLoadError(true);
                    },
                  );
              }}
            >
              <Trash2 size={14} aria-hidden />
            </button>
          )}
        </div>
        {expandable && isOpen && (
          <ul className="pages-tree-children">
            {nested.length ? (
              nested.map((child) => row(child, nextAncestors))
            ) : (
              <li className="pages-tree-empty">{t("Folder empty")}</li>
            )}
          </ul>
        )}
      </li>
    );
  }
  return (
    <div className="pages-sidebar">
      <div
        className={`pages-tree-row pages-tree-root ${pathname === "/pages" ? "is-current" : ""}`}
      >
        <button
          type="button"
          className="pages-tree-action group-data-[collapsible=icon]:hidden"
          aria-label={`${t(open ? "Collapse" : "Expand")} ${t("Pages")}`}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight
            size={14}
            className={open ? "rotate-90" : ""}
            aria-hidden
          />
        </button>
        <Link
          to="/pages"
          className="pages-tree-link"
          onClick={onNavigate}
          aria-current={pathname === "/pages" ? "page" : undefined}
        >
          <FileText size={16} aria-hidden />
          <span>{t("Pages")}</span>
        </Link>
        <span className="group-data-[collapsible=icon]:hidden">
          <PageCreateMenu onNavigate={onNavigate} />
        </span>
      </div>
      {open && (
        <div className="group-data-[collapsible=icon]:hidden">
          {loading && (
            <p className="pages-tree-empty" role="status">
              {t("Loading")}
            </p>
          )}
          {error && (
            <div className="pages-tree-empty" role="alert">
              <p>{t("Unavailable")}</p>
              <button className="underline" onClick={() => void refresh()}>
                {t("Reload")}
              </button>
            </div>
          )}
          {!loading && (!error || pages.length > 0) && (
            <ul className="pages-tree-children" aria-label={t("Pages")}>
              {children(null).map((page) => row(page))}
              {!pages.length && (
                <li>
                  <Link
                    className="pages-tree-empty block"
                    to="/pages?create=page"
                    onClick={onNavigate}
                  >
                    {t("Add first")}
                  </Link>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      {deleteLoadError && <p role="alert">{t("Unavailable")}</p>}
      {DeleteDialog && (
        <DeleteDialog
          open={deleteTarget !== null}
          title={deleteTarget?.title ?? deleteTitle.current}
          deleting={deleting}
          error={deleteError}
          onClose={() => {
            if (!deleting) setDeleteTarget(null);
          }}
          onDelete={() => void deletePage()}
          onCloseAutoFocus={() => {
            if (deleteTrigger.current?.isConnected)
              deleteTrigger.current.focus();
          }}
        />
      )}
    </div>
  );
}
