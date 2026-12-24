import type { WorkflowTemplate } from "@savia/flows-types";
import Wand from "lucide-react/icons/wand";
import ChevronDown from "lucide-react/icons/chevron-down";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import ArrowRight from "lucide-react/icons/arrow-right";
import {
  type ComponentType,
  lazy,
  Suspense,
  memo,
  useDeferredValue,
  useRef,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Link } from "react-router";

import { InsetError } from "@/components/inset-error";
import { Spinner } from "@/components/ui/spinner";
import { InsetLayout } from "@/components/layouts/inset-layout";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TagFilterButtons } from "@/components/ui/tag-filter-buttons";
import { useOrgUrl } from "@/hooks/use-org-url";
import { useCompactLists } from "@/hooks/use-compact-navigation";
import { usePageBreadcrumbs } from "@/hooks/use-page";
import { useTagCounts } from "@/hooks/use-tag-counts";
import { useTemplates } from "@/services/template-service";
import { useFlowsMessages } from "@/savia/messages";

const PAGE_SIZE = 12;
const iconClass = "h-5 w-5 text-blue-500 shrink-0 mt-0.5";
const DynamicIcon = lazy<ComponentType<{ name: string; className: string }>>(
  async () => {
    try {
      // @ts-ignore - https://github.com/lucide-icons/lucide/issues/2867#issuecomment-2847105863
      const icons = await import("lucide-react/dynamic.mjs");
      return { default: icons.DynamicIcon };
    } catch {
      return { default: Wand };
    }
  },
);

function highlightMatch(text: string, searchTerm: string) {
  if (!searchTerm.trim()) return text;

  const words = searchTerm
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter((word) => word.length > 0);

  if (words.length === 0) return text;

  const regex = new RegExp(`(${words.join("|")})`, "gi");
  const parts = text.split(regex);

  return parts.map((part, index) => {
    if (words.some((word) => new RegExp(`^${word}$`, "i").test(part))) {
      return (
        <mark
          key={index}
          className="bg-yellow-200 dark:bg-yellow-900 font-semibold"
        >
          {part}
        </mark>
      );
    }
    return part;
  });
}

export function TemplatesPage() {
  const t = useFlowsMessages();
  const mobile = useCompactLists();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const { setBreadcrumbs } = usePageBreadcrumbs([]);
  const { getOrgUrl } = useOrgUrl();
  const { templates, isTemplatesLoading, templatesError } = useTemplates();

  useEffect(() => {
    setBreadcrumbs([{ label: t("Templates") }]);
  }, [setBreadcrumbs, t]);

  const [requestedPage, setRequestedPage] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const goToPage = (page: number, revealResults = false) => {
    setRequestedPage(page);
    if (results.current) results.current.scrollTop = 0;
    if (mobile && revealResults) {
      results.current?.scrollIntoView({ block: "start" });
    }
  };
  const query = useDeferredValue(searchQuery);
  const ordered = useMemo(
    () => [...templates].sort((a, b) => a.name.localeCompare(b.name)),
    [templates],
  );
  // Filter by search term
  const searchFilteredTemplates = useMemo(() => {
    const rawSearchTerm = query.toLowerCase().trim();
    if (!rawSearchTerm) return ordered;
    return ordered.filter(
      (template) =>
        template.name.toLowerCase().includes(rawSearchTerm) ||
        template.description.toLowerCase().includes(rawSearchTerm) ||
        template.tags.some((tag) => tag.toLowerCase().includes(rawSearchTerm)),
    );
  }, [ordered, query]);

  // Filter by selected tags (all must match)
  const filteredTemplates = useMemo(() => {
    if (selectedTags.length === 0) return searchFilteredTemplates;
    return searchFilteredTemplates.filter((t) =>
      selectedTags.every((tag) => t.tags.includes(tag)),
    );
  }, [searchFilteredTemplates, selectedTags]);

  const pages = Math.ceil(filteredTemplates.length / PAGE_SIZE);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * PAGE_SIZE;
  const visible = filteredTemplates.slice(start, start + PAGE_SIZE);

  // Tag counts for the filter buttons
  const overallTagCounts = useTagCounts(searchFilteredTemplates);
  const filteredTagCounts = useTagCounts(filteredTemplates);
  const tagCounts = filteredTagCounts.slice(0, 20).map(({ tag }) => {
    const overallCount =
      overallTagCounts.find((tc) => tc.tag === tag)?.count ?? 0;
    return { tag, count: overallCount };
  });
  const selectedTagCounts = overallTagCounts
    .filter((tc) => selectedTags.includes(tc.tag))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.tag.localeCompare(b.tag);
    });

  const handleTagChange = (tag: string | null) => {
    goToPage(0);
    if (tag === null) {
      setSelectedTags([]);
    } else if (selectedTags.includes(tag)) {
      setSelectedTags(selectedTags.filter((t) => t !== tag));
    } else {
      setSelectedTags([...selectedTags, tag]);
    }
  };

  if (templatesError) {
    return (
      <InsetError
        title={t("Templates")}
        errorMessage={t("Could not load templates. Please try again.")}
      />
    );
  }

  return (
    <InsetLayout
      title={t("Templates")}
      childrenClassName="flex flex-col h-full"
    >
      <div className="flex flex-col gap-4 min-h-0 flex-1">
        {/* Search */}
        <div className="relative shrink-0">
          <label className="flows-filter-label" htmlFor="template-search">
            {t("Search templates")}
          </label>
          <Input
            id="template-search"
            aria-label={t("Search templates...")}
            placeholder={t("Search templates...")}
            aria-busy={isTemplatesLoading}
            className="pl-4 text-base h-12"
            value={searchQuery}
            onChange={(e) => {
              goToPage(0);
              setSearchQuery(e.target.value);
            }}
          />
        </div>

        {isTemplatesLoading ? (
          <div
            role="status"
            className="flex flex-1 items-center justify-center gap-2"
          >
            <Spinner className="size-4 text-primary" />
            <p className="text-sm text-muted-foreground">{t("Loading...")}</p>
          </div>
        ) : (
          <div className="flows-template-results flex flex-col-reverse md:flex-row gap-4 flex-1 min-h-0">
            {(tagCounts.length > 0 || selectedTags.length > 0) && mobile && (
              <details
                className="flows-execution-filter-panel"
                open={filtersOpen}
                onToggle={(event) => setFiltersOpen(event.currentTarget.open)}
              >
                <summary>
                  <SlidersHorizontal aria-hidden="true" className="size-4" />
                  {t(selectedTags.length ? "Filters · Active" : "Filters")}
                  <ChevronDown
                    aria-hidden="true"
                    className="flows-filter-chevron size-4"
                  />
                </summary>
                <div className="flows-template-tags">
                  <TagFilterButtons
                    categories={tagCounts}
                    selectedTags={selectedTags}
                    selectedTagCounts={selectedTagCounts}
                    onTagChange={handleTagChange}
                    totalCount={searchFilteredTemplates.length}
                    allLabel={t("All")}
                  />
                </div>
              </details>
            )}
            {/* Card grid */}
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
              <div ref={results} className="flex-1 min-h-0 overflow-y-auto">
                {filteredTemplates.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <Wand className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p className="text-sm">
                      {t("No templates found matching your search")}
                    </p>
                  </div>
                ) : (
                  <div className="flows-template-grid space-y-2 pr-4">
                    {visible.map((template) => (
                      <TemplateCard
                        key={template.id}
                        template={template}
                        searchQuery={query}
                        href={getOrgUrl(`templates/${template.id}`)}
                      />
                    ))}
                  </div>
                )}
              </div>
              {pages > 1 && (
                <nav
                  aria-label={t("Template pages")}
                  className="flex flex-wrap shrink-0 items-center justify-center gap-2 pt-2"
                >
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("Previous template page")}
                    disabled={page === 0}
                    onClick={() => goToPage(page - 1, true)}
                  >
                    {t("Previous")}
                  </Button>
                  <span
                    className="text-xs text-muted-foreground"
                    aria-live="polite"
                  >
                    {t("%{start}–%{end} of %{total}", {
                      start: start + 1,
                      end: start + visible.length,
                      total: filteredTemplates.length,
                    })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("Next template page")}
                    disabled={page + 1 === pages}
                    onClick={() => goToPage(page + 1, true)}
                  >
                    {t("Next")}
                  </Button>
                </nav>
              )}
            </div>

            {/* Tag filter sidebar */}
            {tagCounts.length > 0 && !mobile && (
              <div className="flows-template-filters md:w-72 max-h-[25%] md:max-h-full overflow-y-auto shrink-0">
                <TagFilterButtons
                  categories={tagCounts}
                  selectedTags={selectedTags}
                  selectedTagCounts={selectedTagCounts}
                  onTagChange={handleTagChange}
                  totalCount={searchFilteredTemplates.length}
                  allLabel={t("All")}
                />
                <div className="text-xs text-muted-foreground/60 pt-3 text-right">
                  {t("%{count} of %{total} templates", {
                    count: filteredTemplates.length,
                    total: templates.length,
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </InsetLayout>
  );
}

const TemplateCard = memo(function TemplateCard({
  template,
  searchQuery,
  href,
}: {
  template: WorkflowTemplate;
  searchQuery: string;
  href: string;
}) {
  const t = useFlowsMessages();
  return (
    <Link
      to={href}
      className="block border rounded-lg bg-card border-border hover:border-primary/50 transition-colors"
    >
      <div className="flex items-start gap-4 p-4 min-w-0">
        <Suspense fallback={<Wand aria-hidden="true" className={iconClass} />}>
          <DynamicIcon
            name={template.icon}
            className={iconClass}
            aria-hidden="true"
          />
        </Suspense>
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-sm leading-tight mb-1">
            {highlightMatch(template.name, searchQuery)}
          </h3>
          {template.description && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              {highlightMatch(template.description, searchQuery)}
            </p>
          )}
          {template.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {template.tags.slice(0, 3).map((tag) => (
                <Badge key={tag} variant="secondary" className="text-xs">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          <span className="flows-template-open">
            {t("View template")}{" "}
            <ArrowRight aria-hidden="true" className="size-4" />
          </span>
        </div>
      </div>
    </Link>
  );
});
