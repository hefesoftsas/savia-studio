import { Link } from "react-router-dom";
import { useMessages } from "@/i18n/core";
import { Folder, FileText, ChevronRight } from "lucide-react";
import { pagesHomeMessages } from "./home-messages";
import { type PageSummary } from "./client";
import { preloadablePage } from "@/preloadable-page";

export const PageEditor = preloadablePage(async () => ({
  default: (await import("./editor")).PageEditor,
}));
export function preparePageEditor() {
  void PageEditor.preload().catch(() => undefined);
}

export function PageListing({
  pages,
  empty,
  onPrepare,
}: {
  pages: PageSummary[];
  empty: string;
  onPrepare?: () => void;
}) {
  const t = useMessages(pagesHomeMessages);
  function prepare(page: PageSummary) {
    onPrepare?.();
    if (page.kind !== "folder") preparePageEditor();
  }
  const sorted = [...pages].sort(
    (a, b) =>
      Number(b.kind === "folder") - Number(a.kind === "folder") ||
      a.title.localeCompare(b.title),
  );
  if (!sorted.length)
    return (
      <div className="pages-empty">
        <Folder size={28} strokeWidth={1.4} aria-hidden />
        <p>{empty}</p>
      </div>
    );
  return (
    <ul className="pages-list">
      {sorted.map((page) => (
        <li key={page.id}>
          <Link
            to={`/pages/${page.id}`}
            onPointerDown={() => prepare(page)}
            onKeyDown={(event) => {
              if (event.key === "Enter") prepare(page);
            }}
          >
            {page.kind === "folder" ? (
              <Folder size={20} strokeWidth={1.5} aria-hidden />
            ) : (
              <FileText size={20} strokeWidth={1.5} aria-hidden />
            )}
            <span className="pages-list-title">{page.title}</span>
            <span className="pages-list-access">
              {t(page.isShared ? "Team shared" : "Team private")}
            </span>
            <ChevronRight size={14} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
