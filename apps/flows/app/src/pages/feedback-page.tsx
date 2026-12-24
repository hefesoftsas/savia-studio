import type { ExecutionFeedback } from "@savia/flows-types";
import { ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import CalendarIcon from "lucide-react/icons/calendar";
import DownloadIcon from "lucide-react/icons/download";
import ChevronDown from "lucide-react/icons/chevron-down";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import ThumbsDown from "lucide-react/icons/thumbs-down";
import ThumbsUp from "lucide-react/icons/thumbs-up";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { useAuth } from "@/components/auth-context";
import { InsetError } from "@/components/inset-error";
import { InsetLoading } from "@/components/inset-loading";
import { InsetLayout } from "@/components/layouts/inset-layout";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { DataTable } from "@/components/ui/data-table";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useOrgUrl } from "@/hooks/use-org-url";
import { useCompactLists } from "@/hooks/use-compact-navigation";
import { useFlowsLocale, type FlowsLocale } from "@/savia/locale";
import { useFlowsMessages } from "@/savia/messages";
import { usePageBreadcrumbs } from "@/hooks/use-page";
import {
  exportFeedbackCsv,
  useAllCriteria,
  usePaginatedFeedback,
} from "@/services/feedback-service";
import { useWorkflows } from "@/services/workflow-service";
import { formatDate } from "@/utils/date";
import { cn } from "@/utils/utils";

export const createColumns = (
  getOrgUrl: (path: string) => string,
  t: (key: string) => string = (key) => key,
  locale: FlowsLocale = "en",
): ColumnDef<ExecutionFeedback>[] => [
  {
    accessorKey: "workflowName",
    header: t("Workflow"),
    cell: ({ row }) => {
      const workflowId = row.original.workflowId;
      const workflowName = row.getValue("workflowName") as string | undefined;
      if (!workflowId) return <span className="text-muted-foreground">-</span>;
      return (
        <Link
          to={getOrgUrl(`workflows/${workflowId}`)}
          className="hover:underline"
        >
          {workflowName || workflowId.slice(0, 8) + "..."}
        </Link>
      );
    },
  },
  {
    accessorKey: "criterionQuestion",
    header: t("Criterion"),
    cell: ({ row }) => {
      const question = row.getValue("criterionQuestion") as string | undefined;
      if (!question) return <span className="text-muted-foreground">-</span>;
      return (
        <div className="max-w-xs truncate" title={question}>
          {question}
        </div>
      );
    },
  },
  {
    accessorKey: "executionId",
    header: t("Execution"),
    cell: ({ row }) => {
      const executionId = row.getValue("executionId") as string;
      return (
        <Link
          to={getOrgUrl(`executions/${executionId}`)}
          className="hover:underline font-mono text-xs"
        >
          {executionId}
        </Link>
      );
    },
  },
  {
    accessorKey: "sentiment",
    header: t("Rating"),
    cell: ({ row }) => {
      const sentiment = row.getValue("sentiment") as "positive" | "negative";
      const positive = sentiment === "positive";
      return (
        <span
          role="img"
          aria-label={t(positive ? "Positive" : "Negative")}
          className="flex items-center gap-2"
        >
          {positive ? (
            <ThumbsUp aria-hidden="true" className="h-4 w-4 text-green-600" />
          ) : (
            <ThumbsDown aria-hidden="true" className="h-4 w-4 text-red-600" />
          )}
          <span aria-hidden="true" className="flows-mobile-rating-label">
            {t(positive ? "Positive" : "Negative")}
          </span>
        </span>
      );
    },
  },
  {
    accessorKey: "comment",
    header: t("Comment"),
    cell: ({ row }) => {
      const comment = row.getValue("comment") as string | undefined;
      if (!comment) return <span className="text-muted-foreground">-</span>;
      return (
        <div className="max-w-md truncate" title={comment}>
          {comment}
        </div>
      );
    },
  },
  {
    accessorKey: "createdAt",
    header: t("Created"),
    cell: ({ row }) => {
      const date = row.getValue("createdAt") as Date | string;
      try {
        const formatted = formatDate(date, locale);
        return <div className="font-medium">{formatted}</div>;
      } catch {
        return <div className="font-medium">-</div>;
      }
    },
  },
];

export function FeedbackPage() {
  const t = useFlowsMessages();
  const locale = useFlowsLocale();
  const mobile = useCompactLists();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { setBreadcrumbs } = usePageBreadcrumbs([]);
  const { getOrgUrl } = useOrgUrl();
  const { organization } = useAuth();
  const [isExporting, setIsExporting] = useState(false);

  // Filters
  const [searchParams, setSearchParams] = useSearchParams();
  const workflowId = searchParams.get("workflowId") ?? undefined;
  const setWorkflowId = (id: string | undefined) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("workflowId", id);
      else next.delete("workflowId");
      return next;
    });
  };
  const [criterionId, setCriterionId] = useState<string | undefined>();
  const [startDate, setStartDate] = useState<Date | undefined>();
  const [endDate, setEndDate] = useState<Date | undefined>();

  const filters = useMemo(
    () => ({
      workflowId,
      criterionId,
      startDate: startDate ? format(startDate, "yyyy-MM-dd") : undefined,
      endDate: endDate ? format(endDate, "yyyy-MM-dd") : undefined,
    }),
    [workflowId, criterionId, startDate, endDate],
  );

  const {
    feedbackList,
    feedbackError,
    isFeedbackInitialLoading,
    isFeedbackReachingEnd,
    feedbackObserverTargetRef,
  } = usePaginatedFeedback(filters);

  // Fetch workflows and criteria for filter dropdowns
  const { workflows } = useWorkflows();
  const { criteria } = useAllCriteria();

  // Filter criteria by selected workflow (if any)
  const filteredCriteria = workflowId
    ? criteria.filter((c) => c.workflowId === workflowId)
    : criteria;

  useEffect(() => {
    setBreadcrumbs([{ label: t("Feedback") }]);
  }, [setBreadcrumbs, t]);

  useEffect(() => {
    if (feedbackError) {
      toast.error(t("Could not load feedback. Please try again."));
    }
  }, [feedbackError, t]);

  // Clear criterion filter when workflow changes
  useEffect(() => {
    setCriterionId(undefined);
  }, [workflowId]);

  const handleExport = useCallback(async () => {
    if (!organization?.id) return;
    setIsExporting(true);
    try {
      await exportFeedbackCsv(organization.id, filters);
    } catch {
      toast.error(t("Failed to export feedback"));
    } finally {
      setIsExporting(false);
    }
  }, [organization?.id, filters, t]);

  if (isFeedbackInitialLoading) {
    return <InsetLoading title={t("Feedback")} />;
  } else if (feedbackError) {
    return (
      <InsetError
        title={t("Feedback")}
        errorMessage={t("Could not load feedback. Please try again.")}
      />
    );
  }

  return (
    <TooltipProvider>
      <InsetLayout title={t("Feedback")}>
        <div className="mb-6 min-h-10">
          <div className="text-sm text-muted-foreground max-w-2xl">
            {t(
              "View and analyze user feedback on workflow executions across all evaluation criteria.",
            )}
          </div>
        </div>

        <details
          className="flows-execution-filter-panel"
          open={!mobile || filtersOpen}
          onToggle={(event) => {
            if (mobile) setFiltersOpen(event.currentTarget.open);
          }}
        >
          <summary>
            <SlidersHorizontal aria-hidden="true" className="size-4" />
            {t(
              workflowId || criterionId || startDate || endDate
                ? "Filters · Active"
                : "Filters",
            )}
            <ChevronDown
              aria-hidden="true"
              className="flows-filter-chevron size-4"
            />
          </summary>
          <div className="flows-execution-filters flex items-center gap-3 mb-4">
            <div>
              <span className="flows-filter-label">{t("Workflow")}</span>
              <Select
                value={workflowId ?? "all"}
                onValueChange={(v) =>
                  setWorkflowId(v === "all" ? undefined : v)
                }
              >
                <SelectTrigger className="w-48" aria-label={t("Workflow")}>
                  <SelectValue placeholder={t("All workflows")} />
                </SelectTrigger>
                <SelectContent className="flows-touch-menu">
                  <SelectItem value="all">{t("All workflows")}</SelectItem>
                  {workflows.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <span className="flows-filter-label">{t("Criterion")}</span>
              <Select
                value={criterionId ?? "all"}
                onValueChange={(v) =>
                  setCriterionId(v === "all" ? undefined : v)
                }
                disabled={!workflowId}
              >
                <SelectTrigger className="w-48" aria-label={t("Criterion")}>
                  <SelectValue placeholder={t("All criteria")} />
                </SelectTrigger>
                <SelectContent className="flows-touch-menu">
                  <SelectItem value="all">{t("All criteria")}</SelectItem>
                  {filteredCriteria.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.question}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {(
              [
                ["Start date", startDate, setStartDate, endDate, "start"],
                ["End date", endDate, setEndDate, startDate, "end"],
              ] as const
            ).map(([label, date, setDate, limit, kind]) => (
              <div key={kind}>
                <span className="flows-filter-label">{t(label)}</span>
                {mobile ? (
                  <input
                    type="date"
                    aria-label={t(label)}
                    value={date ? format(date, "yyyy-MM-dd") : ""}
                    min={
                      kind === "end" && limit
                        ? format(limit, "yyyy-MM-dd")
                        : undefined
                    }
                    max={
                      kind === "start" && limit
                        ? format(limit, "yyyy-MM-dd")
                        : undefined
                    }
                    onChange={(event) =>
                      setDate(
                        event.target.value
                          ? new Date(event.target.value + "T00:00:00")
                          : undefined,
                      )
                    }
                  />
                ) : (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className={cn(
                          "w-36 justify-start text-left font-normal",
                          !date && "text-muted-foreground",
                        )}
                      >
                        <CalendarIcon className="h-4 w-4 mr-2" />
                        {date ? formatDate(date, locale) : t(label)}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={date}
                        onSelect={setDate}
                        disabled={(day) =>
                          Boolean(
                            limit &&
                            (kind === "start" ? day > limit : day < limit),
                          )
                        }
                      />
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            ))}
          </div>
        </details>
        <div className="flows-feedback-export mb-4">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={isExporting || feedbackList.length === 0}
          >
            <DownloadIcon className="h-4 w-4 mr-2" />
            {t(isExporting ? "Exporting..." : "Export CSV")}
          </Button>
        </div>

        <DataTable
          columns={createColumns(getOrgUrl, t, locale)}
          data={feedbackList}
          emptyState={{
            title: t("No feedback"),
            description: t(
              workflowId || criterionId || startDate || endDate
                ? "No feedback matches your filters."
                : "No feedback has been submitted yet.",
            ),
          }}
        />
        {!isFeedbackReachingEnd && !isFeedbackInitialLoading && (
          <div ref={feedbackObserverTargetRef} style={{ height: "1px" }} />
        )}
      </InsetLayout>
    </TooltipProvider>
  );
}
