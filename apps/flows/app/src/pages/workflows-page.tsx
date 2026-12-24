import type {
  CreateWorkflowRequest,
  WorkflowTrigger,
  WorkflowWithMetadata,
} from "@savia/flows-types";
import type { LucideIcon } from "lucide-react";
import ClipboardList from "lucide-react/icons/clipboard-list";
import Clock from "lucide-react/icons/clock";
import Database from "lucide-react/icons/database";
import FileDown from "lucide-react/icons/file-down";
import FileText from "lucide-react/icons/file-text";
import Globe from "lucide-react/icons/globe";
import Hash from "lucide-react/icons/hash";
import Inbox from "lucide-react/icons/inbox";
import Mail from "lucide-react/icons/mail";
import MessageCircle from "lucide-react/icons/message-circle";
import MessageSquare from "lucide-react/icons/message-square";
import MoreHorizontal from "lucide-react/icons/more-horizontal";
import Play from "lucide-react/icons/play";
import PlusCircle from "lucide-react/icons/plus-circle";
import Send from "lucide-react/icons/send";
import Wand from "lucide-react/icons/wand";
import Webhook from "lucide-react/icons/webhook";
import ChevronDown from "lucide-react/icons/chevron-down";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import {
  memo,
  startTransition,
  useCallback,
  useMemo,
  useState,
  useRef,
} from "react";
import { Link, useNavigate } from "react-router";

import { useAuth } from "@/components/auth-context";
import { InsetError } from "@/components/inset-error";
import { InsetLayout } from "@/components/layouts/inset-layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { TagFilterButtons } from "@/components/ui/tag-filter-buttons";
import { Textarea } from "@/components/ui/textarea";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CreateWorkflowDialog } from "@/components/workflow/create-workflow-dialog";
import { useOrgUrl } from "@/hooks/use-org-url";
import { usePageBreadcrumbs } from "@/hooks/use-page";
import {
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  updateWorkflow,
  useWorkflows,
} from "@/services/workflow-catalog";
import { formatRelativeDate } from "@/utils/date";
import { NativeFlowsCatalog } from "@/features/native-flows/native-flows-catalog";
import { useFlowsMessages } from "@/savia/messages";
import { useFlowsLocale } from "@/savia/locale";
import { useCompactLists } from "@/hooks/use-compact-navigation";

const triggerMeta: Record<
  WorkflowTrigger,
  { label: string; icon: LucideIcon }
> = {
  manual: { label: "Manual", icon: Play },
  scheduled: { label: "Scheduled", icon: Clock },
  http_webhook: { label: "HTTP Webhook", icon: Webhook },
  http_request: { label: "HTTP Request", icon: Globe },
  form_webhook: { label: "Form Webhook", icon: ClipboardList },
  form_request: { label: "Form Request", icon: FileText },
  email_message: { label: "Email Message", icon: Mail },
  queue_message: { label: "Queue Message", icon: Inbox },
  discord_event: { label: "Discord Event", icon: MessageSquare },
  telegram_event: { label: "Telegram Event", icon: Send },
  whatsapp_event: { label: "WhatsApp Event", icon: MessageCircle },
  slack_event: { label: "Slack Event", icon: Hash },
  savia_collection_event: { label: "Savia Collection Event", icon: Database },
};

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

function useWorkflowActions(
  mutateWorkflows: ReturnType<typeof useWorkflows>["mutateWorkflows"],
) {
  const t = useFlowsMessages();
  const { organization } = useAuth();
  const orgId = organization?.id || "";

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [workflowToDelete, setWorkflowToDelete] =
    useState<WorkflowWithMetadata | null>(null);
  const [workflowToRename, setWorkflowToRename] =
    useState<WorkflowWithMetadata | null>(null);
  const [renameWorkflowName, setRenameWorkflowName] = useState("");
  const [renameWorkflowDescription, setRenameWorkflowDescription] =
    useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);

  const handleDeleteWorkflow = async () => {
    if (!workflowToDelete || !orgId) return;
    setIsDeleting(true);
    try {
      await deleteWorkflow(workflowToDelete.id, orgId);
      setDeleteDialogOpen(false);
      setWorkflowToDelete(null);
      mutateWorkflows();
    } finally {
      setIsDeleting(false);
    }
  };

  const handleRenameWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workflowToRename || !orgId) return;
    setIsRenaming(true);
    try {
      const fullWorkflow = await getWorkflow(workflowToRename.id, orgId);

      await updateWorkflow(
        workflowToRename.id,
        {
          name: renameWorkflowName,
          description: renameWorkflowDescription || undefined,
          trigger: fullWorkflow.trigger,
          nodes: fullWorkflow.nodes,
          edges: fullWorkflow.edges,
        },
        orgId,
      );
      setRenameDialogOpen(false);
      setWorkflowToRename(null);
      mutateWorkflows();
    } catch (error) {
      console.error("Error updating workflow metadata:", error);
      throw error;
    } finally {
      setIsRenaming(false);
    }
  };

  const deleteDialog = workflowToDelete && (
    <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Delete Workflow")}</DialogTitle>
          <DialogDescription>
            {t('Delete "%{name}"? This action cannot be undone.', {
              name: workflowToDelete?.name || t("Untitled Workflow"),
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setDeleteDialogOpen(false)}
            disabled={isDeleting}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={handleDeleteWorkflow}
            disabled={isDeleting}
          >
            {isDeleting ? <Spinner className="h-4 w-4 mr-2" /> : null}
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const renameDialog = workflowToRename && (
    <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Edit Metadata")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleRenameWorkflow} className="space-y-4">
          <div>
            <Label htmlFor="rename-name">{t("Workflow Name")}</Label>
            <Input
              id="rename-name"
              value={renameWorkflowName}
              onChange={(e) => setRenameWorkflowName(e.target.value)}
              placeholder={t("Enter workflow name")}
              className="mt-2"
            />
          </div>
          <div>
            <Label htmlFor="rename-description">
              {t("Description (Optional)")}
            </Label>
            <Textarea
              id="rename-description"
              value={renameWorkflowDescription}
              onChange={(e) => setRenameWorkflowDescription(e.target.value)}
              placeholder={t("Describe what you are building")}
              className="mt-2"
              maxLength={256}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              type="button"
              onClick={() => setRenameDialogOpen(false)}
              disabled={isRenaming}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={isRenaming}>
              {isRenaming ? <Spinner className="h-4 w-4 mr-2" /> : null}
              {t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return {
    deleteDialog,
    renameDialog,
    openDeleteDialog: useCallback((workflow: WorkflowWithMetadata) => {
      setWorkflowToDelete(workflow);
      setDeleteDialogOpen(true);
    }, []),
    openRenameDialog: useCallback((workflow: WorkflowWithMetadata) => {
      setWorkflowToRename(workflow);
      setRenameWorkflowName(workflow.name || "");
      setRenameWorkflowDescription(workflow.description || "");
      setRenameDialogOpen(true);
    }, []),
  };
}

const PAGE_SIZE = 12;
const NativeCatalog = memo(NativeFlowsCatalog);

export function WorkflowsPage() {
  const t = useFlowsMessages();
  const locale = useFlowsLocale();
  const mobile = useCompactLists();
  // Mount on first use and preserve the draft across close and reopen.
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState<boolean>();
  const [searchQuery, setSearchQuery] = useState("");
  const [nativeWorkflowCount, setNativeWorkflowCount] = useState(0);
  const [selectedTrigger, setSelectedTrigger] = useState<string | null>(null);
  const navigate = useNavigate();
  usePageBreadcrumbs([{ label: "Workflows" }]);
  const { organization, user } = useAuth();
  const orgId = organization?.id || "";
  const canManage = Boolean(
    user?.platformAdmin ||
    organization?.role === "admin" ||
    organization?.role === "owner",
  );
  const { getOrgUrl } = useOrgUrl();

  const { workflows, workflowsError, isWorkflowsLoading, mutateWorkflows } =
    useWorkflows();

  const { deleteDialog, renameDialog, openDeleteDialog, openRenameDialog } =
    useWorkflowActions(mutateWorkflows);

  const [requestedPage, setRequestedPage] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const goToPage = (next: number) => {
    setRequestedPage(next);
    if (results.current) results.current.scrollTop = 0;
    if (mobile) {
      results.current?.scrollIntoView?.({ block: "start" });
    }
  };

  const [query, setQuery] = useState("");
  const ordered = useMemo(
    () => [...workflows].sort((a, b) => a.name.localeCompare(b.name)),
    [workflows],
  );
  const searchFilteredWorkflows = useMemo(() => {
    const term = query.toLowerCase().trim();
    if (!term) return ordered;
    return ordered.filter(
      (w) =>
        w.name.toLowerCase().includes(term) ||
        (w.description ?? "").toLowerCase().includes(term),
    );
  }, [ordered, query]);

  const filteredWorkflows = useMemo(() => {
    if (!selectedTrigger) return searchFilteredWorkflows;
    return searchFilteredWorkflows.filter((w) => w.trigger === selectedTrigger);
  }, [searchFilteredWorkflows, selectedTrigger]);

  const pages = Math.ceil(filteredWorkflows.length / PAGE_SIZE);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * PAGE_SIZE;
  const visible = filteredWorkflows.slice(start, start + PAGE_SIZE);

  const triggerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const w of searchFilteredWorkflows) {
      counts[w.trigger] = (counts[w.trigger] || 0) + 1;
    }
    return Object.entries(counts)
      .sort(([a, ca], [b, cb]) => {
        if (cb !== ca) return cb - ca;
        return a.localeCompare(b);
      })
      .map(([tag, count]) => ({ tag, count }));
  }, [searchFilteredWorkflows]);

  const handleCreateWorkflow = async (request: CreateWorkflowRequest) => {
    if (!orgId) throw new Error("No active organization");
    const newWorkflow = await createWorkflow(request, orgId);
    void mutateWorkflows();
    navigate(getOrgUrl(`workflows/${newWorkflow.id}`));
  };

  if (workflowsError) {
    return (
      <InsetError
        title={t("Workflows")}
        errorMessage={workflowsError.message}
      />
    );
  }

  return (
    <TooltipProvider>
      <InsetLayout
        title={t("Workflows")}
        childrenClassName="flows-workflows-page flex flex-col h-full overflow-y-auto"
        titleClassName="flows-workflows-title"
      >
        {!mobile && !isWorkflowsLoading && (
          <div className="flows-native-catalog">
            <NativeCatalog
              searchTerm={query}
              onWorkflowCountChange={setNativeWorkflowCount}
            />
          </div>
        )}
        <div className="flows-workflows-intro flex shrink-0 flex-wrap items-center justify-between gap-3 mb-4 min-h-10">
          <div className="text-sm text-muted-foreground max-w-2xl">
            {t("Build and test your workflows.")}
          </div>
          <div className="flows-workflows-desktop-actions flex flex-wrap gap-2">
            {canManage && !isWorkflowsLoading ? (
              <Button variant="outline" asChild>
                <Link to={getOrgUrl("start")}>
                  <Wand className="mr-2 size-4" />
                  {t("Generate with AI")}
                </Link>
              </Button>
            ) : null}
            {canManage && !isWorkflowsLoading ? (
              <Button
                variant="outline"
                onClick={() => setIsCreateDialogOpen(true)}
              >
                <PlusCircle className="mr-2 size-4" />
                {t("Create Workflow")}
              </Button>
            ) : null}
            <Button variant="outline" asChild>
              <Link to={getOrgUrl("templates")}>
                <FileDown className="mr-2 size-4" />
                {t("Browse Templates")}
              </Link>
            </Button>
          </div>
          <div className="flows-workflows-mobile-actions">
            {canManage && !isWorkflowsLoading ? (
              <Button onClick={() => setIsCreateDialogOpen(true)}>
                <PlusCircle className="size-4" /> {t("Create Workflow")}
              </Button>
            ) : null}
            <details>
              <summary>
                {t("More options")}{" "}
                <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
              </summary>
              <div>
                {canManage && !isWorkflowsLoading ? (
                  <Button variant="outline" asChild>
                    <Link to={getOrgUrl("start")}>
                      <Wand className="size-4" /> {t("Generate with AI")}
                    </Link>
                  </Button>
                ) : null}
                <Button variant="outline" asChild>
                  <Link to={getOrgUrl("templates")}>
                    <FileDown className="size-4" /> {t("Browse Templates")}
                  </Link>
                </Button>
              </div>
            </details>
          </div>
        </div>

        <div className="flows-workflows-content flex flex-col gap-4 min-h-80 flex-1">
          <div className="flows-workflows-search relative shrink-0">
            <label
              className="flows-workflows-search-label"
              htmlFor="workflow-search"
            >
              {t("Search workflows")}
            </label>
            <Input
              id="workflow-search"
              placeholder={t("Search workflows...")}
              aria-busy={isWorkflowsLoading}
              className="pl-4 text-base h-12"
              value={searchQuery}
              onChange={(e) => {
                const next = e.target.value;
                setSearchQuery(next);
                // Reset pagination with the filtered results, so typing never
                // renders page one of the previous search. Keep data and
                // permissions current even while the text is pending.
                startTransition(() => {
                  setQuery(next);
                  setRequestedPage(0);
                });
                if (results.current) results.current.scrollTop = 0;
              }}
            />
          </div>

          {mobile && !isWorkflowsLoading && (
            <div className="flows-native-catalog">
              <NativeCatalog
                searchTerm={query}
                onWorkflowCountChange={setNativeWorkflowCount}
              />
            </div>
          )}
          <div className="flows-workflows-results flex flex-col-reverse md:flex-row gap-4 flex-1 min-h-0">
            {(triggerCounts.length > 1 || selectedTrigger) && (
              <div className="flows-workflow-filters max-h-28 overflow-y-auto md:max-h-none md:w-72 shrink-0">
                <div className="flows-filter-heading">
                  <SlidersHorizontal aria-hidden="true" className="size-4" />
                  {t("Filters")}
                </div>
                <label className="flows-workflow-filter-select">
                  {t("Trigger")}
                  <select
                    value={selectedTrigger ?? ""}
                    onChange={(event) => {
                      setSelectedTrigger(event.target.value || null);
                      goToPage(0);
                    }}
                  >
                    <option value="">{t("All triggers")}</option>
                    {triggerCounts.map(({ tag, count }) => (
                      <option key={tag} value={tag}>
                        {t(triggerMeta[tag as WorkflowTrigger]?.label ?? tag)} (
                        {count})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flows-workflow-filter-buttons">
                  <TagFilterButtons
                    allLabel={t("All")}
                    getTagLabel={(tag) =>
                      locale === "en"
                        ? tag
                        : t(triggerMeta[tag as WorkflowTrigger]?.label ?? tag)
                    }
                    categories={triggerCounts.map(({ tag, count }) => ({
                      tag,
                      count,
                    }))}
                    selectedTag={selectedTrigger}
                    onTagChange={(tag) => {
                      setSelectedTrigger(tag);
                      goToPage(0);
                    }}
                    totalCount={searchFilteredWorkflows.length}
                  />
                </div>
                <div className="text-xs text-muted-foreground/60 pt-3 text-right">
                  {t("%{count} of %{total} workflows", {
                    count: filteredWorkflows.length,
                    total: workflows.length,
                  })}
                </div>
              </div>
            )}
            <div className="flex flex-col flex-1 min-h-0">
              <h2 className="flows-workflows-section-title">
                {t("General workflows")}
              </h2>
              <div
                ref={results}
                aria-busy={isWorkflowsLoading || query !== searchQuery}
                className="flex-1 min-h-0 overflow-y-auto"
                role="region"
                aria-label={t("Workflow results")}
                tabIndex={0}
              >
                {isWorkflowsLoading ? (
                  <div
                    role="status"
                    className="flex justify-center items-center gap-2 py-12"
                  >
                    <Spinner className="size-4" />
                    {t("Loading workflows…")}
                  </div>
                ) : filteredWorkflows.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <Wand className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p className="text-sm">
                      {workflows.length === 0 && nativeWorkflowCount > 0
                        ? query.trim()
                          ? t(
                              "No general workflows match your search. Savia data workflows above are searched too.",
                            )
                          : t(
                              "No other workflows yet. Create a general workflow or choose a Savia data workflow above.",
                            )
                        : workflows.length === 0
                          ? t(
                              "No workflows found. Create a new workflow to get started.",
                            )
                          : t("No general workflows match your search.")}
                    </p>
                  </div>
                ) : (
                  <div className="flows-workflow-grid space-y-2 pr-4">
                    {visible.map((workflow) => (
                      <WorkflowCard
                        key={workflow.id}
                        workflow={workflow}
                        searchQuery={query}
                        href={getOrgUrl(`workflows/${workflow.id}`)}
                        executionsHref={getOrgUrl(
                          `executions?workflowId=${workflow.id}`,
                        )}
                        feedbackHref={getOrgUrl(
                          `feedback?workflowId=${workflow.id}`,
                        )}
                        onRename={canManage ? openRenameDialog : undefined}
                        onDelete={canManage ? openDeleteDialog : undefined}
                      />
                    ))}
                  </div>
                )}
              </div>
              {!isWorkflowsLoading && pages > 1 && (
                <nav
                  aria-label={t("Workflow pages")}
                  className="flex flex-wrap shrink-0 items-center justify-center gap-2 pt-2"
                >
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("Previous workflow page")}
                    disabled={page === 0}
                    onClick={() => goToPage(page - 1)}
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
                      total: filteredWorkflows.length,
                    })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("Next workflow page")}
                    disabled={page + 1 === pages}
                    onClick={() => goToPage(page + 1)}
                  >
                    {t("Next")}
                  </Button>
                </nav>
              )}
            </div>
          </div>
        </div>

        {canManage && isCreateDialogOpen !== undefined ? (
          <CreateWorkflowDialog
            key={orgId}
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
            onCreateWorkflow={handleCreateWorkflow}
          />
        ) : null}
        {canManage ? deleteDialog : null}
        {canManage ? renameDialog : null}
      </InsetLayout>
    </TooltipProvider>
  );
}

const WorkflowCard = memo(function WorkflowCard({
  workflow,
  searchQuery,
  href,
  executionsHref,
  feedbackHref,
  onRename,
  onDelete,
}: {
  workflow: WorkflowWithMetadata;
  searchQuery: string;
  href: string;
  executionsHref: string;
  feedbackHref: string;
  onRename?: (workflow: WorkflowWithMetadata) => void;
  onDelete?: (workflow: WorkflowWithMetadata) => void;
}) {
  const t = useFlowsMessages();
  const locale = useFlowsLocale();
  const meta = triggerMeta[workflow.trigger];
  const Icon = meta.icon;
  const workflowName = workflow.name || t("Untitled Workflow");

  return (
    <Card className="flows-workflow-card relative group hover:border-primary/50 transition-colors">
      <Link
        to={href}
        aria-label={t("Open %{name}", { name: workflowName })}
        className="flows-card-open absolute inset-0 rounded-lg"
      >
        <span className="flows-card-open-label">{t("Open workflow")}</span>
      </Link>
      <CardContent className="relative flex items-start gap-4 p-4 min-w-0 pointer-events-none">
        <Icon className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0 pr-10">
          <h3 className="font-semibold text-sm leading-tight mb-1">
            {highlightMatch(workflowName, searchQuery)}
          </h3>
          {workflow.description && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              {highlightMatch(workflow.description, searchQuery)}
            </p>
          )}
        </div>
      </CardContent>
      <CardFooter className="flows-workflow-footer relative justify-between gap-3 px-4 py-2 border-t bg-muted/50 rounded-b-lg text-xs text-muted-foreground pointer-events-none">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate">{t(meta.label)}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            {t("Updated %{date}", {
              date: formatRelativeDate(workflow.updatedAt, locale),
            })}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Link
            to={executionsHref}
            className="hover:text-foreground hover:underline pointer-events-auto"
          >
            {t("Executions")}
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            to={feedbackHref}
            className="hover:text-foreground hover:underline pointer-events-auto"
          >
            {t("Feedback")}
          </Link>
        </div>
      </CardFooter>
      <div className="absolute top-3 right-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="h-8 w-8 p-0"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <span className="sr-only">{t("Open menu")}</span>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="flows-touch-menu"
            align="end"
            onClick={(e) => e.stopPropagation()}
          >
            <DropdownMenuItem asChild>
              <Link to={href}>
                {t(onRename ? "Edit Workflow" : "Open Workflow")}
              </Link>
            </DropdownMenuItem>
            {onRename ? (
              <DropdownMenuItem onClick={() => onRename(workflow)}>
                {t("Edit Metadata")}
              </DropdownMenuItem>
            ) : null}
            {onDelete ? (
              <DropdownMenuItem onClick={() => onDelete(workflow)}>
                {t("Delete Workflow")}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Card>
  );
});
