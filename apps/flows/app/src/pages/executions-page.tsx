import type { ExecutionStatusType } from "@savia/flows-types";
import {
  type ListExecutionsResponse,
  WorkflowExecution,
} from "@savia/flows-types";
import { ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";
import CalendarIcon from "lucide-react/icons/calendar";
import MoreHorizontal from "lucide-react/icons/more-horizontal";
import ChevronDown from "lucide-react/icons/chevron-down";
import SlidersHorizontal from "lucide-react/icons/sliders-horizontal";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ExecutionStatusBadge } from "@/components/executions/execution-status-badge";
import { InsetError } from "@/components/inset-error";
import { InsetLoading } from "@/components/inset-loading";
import { InsetLayout } from "@/components/layouts/inset-layout";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { DataTable } from "@/components/ui/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { usePageBreadcrumbs } from "@/hooks/use-page";
import {
  type ExecutionFilters,
  usePaginatedExecutions,
} from "@/services/execution-service";
import { useWorkflows } from "@/services/workflow-service";
import { formatDate } from "@/utils/date";
import { cn } from "@/utils/utils";
import { useFlowsMessages } from "@/savia/messages";
import { useFlowsLocale, type FlowsLocale } from "@/savia/locale";

const STATUS_OPTIONS: { value: ExecutionStatusType; label: string }[] = [
  { value: "started", label: "Started" },
  { value: "executing", label: "Executing" },
  { value: "completed", label: "Completed" },
  { value: "error", label: "Error" },
  { value: "cancelled", label: "Cancelled" },
];

export const createColumns = (
  getOrgUrl: (path: string) => string,
  t: (key: string) => string = (key) => key,
  mobile = false,
  locale: FlowsLocale = "en",
): ColumnDef<ListExecutionsResponse["executions"][0]>[] => [
  {
    accessorKey: "workflowName",
    header: t("Workflow"),
    cell: ({ row }) => {
      const workflowName = row.getValue("workflowName") as string;
      const execution = row.original as WorkflowExecution;
      return (
        <Link
          to={getOrgUrl(`executions/${execution.id}`)}
          className="hover:underline"
        >
          {workflowName}
        </Link>
      );
    },
  },
  {
    accessorKey: "status",
    header: t("Status"),
    cell: ({ row }) => {
      const status = row.getValue("status") as WorkflowExecution["status"];
      return <ExecutionStatusBadge status={status} />;
    },
  },
  {
    accessorKey: "startedAt",
    header: t("Started"),
    cell: ({ row }) => {
      const date = row.getValue("startedAt") as Date | string | undefined;
      if (!date) return <div className="font-medium">-</div>;
      try {
        const formatted = formatDate(date, locale);
        return <div className="font-medium">{formatted}</div>;
      } catch {
        return <div className="font-medium">-</div>;
      }
    },
  },
  {
    accessorKey: "endedAt",
    header: t("Ended"),
    cell: ({ row }) => {
      const date = row.getValue("endedAt") as Date | string | undefined | null;
      if (!date) return <div className="font-medium">-</div>;
      try {
        const formatted = formatDate(date, locale);
        return <div className="font-medium">{formatted}</div>;
      } catch {
        return <div className="font-medium">-</div>;
      }
    },
  },
  {
    accessorKey: "duration",
    header: t("Duration"),
    cell: ({ row }) => {
      const execution = row.original as WorkflowExecution;
      const { startedAt, endedAt } = execution;

      if (startedAt && endedAt) {
        const durationMs =
          new Date(endedAt).getTime() - new Date(startedAt).getTime();
        const seconds = Math.floor((durationMs / 1000) % 60);
        const minutes = Math.floor((durationMs / (1000 * 60)) % 60);
        // const hours = Math.floor((durationMs / (1000 * 60 * 60)) % 24); // Uncomment if hours are needed

        let formattedDuration = "";
        // if (hours > 0) {
        //   formattedDuration += `${hours}h `;
        // }
        if (minutes > 0) {
          formattedDuration += `${minutes}m `;
        }
        formattedDuration += `${seconds}s`;

        return <div>{formattedDuration.trim()}</div>;
      }
      return <div>-</div>;
    },
  },
  {
    accessorKey: "usage",
    header: t("Usage"),
    cell: ({ row }) => {
      const usage = row.getValue("usage") as number | undefined;
      return <span>{(usage ?? 0).toLocaleString()}</span>;
    },
  },
  {
    id: "actions",
    enableHiding: false,
    cell: ({ row }) => {
      const execution = row.original;
      if (mobile) {
        return (
          <Link
            className="flows-execution-view"
            to={getOrgUrl(`executions/${execution.id}`)}
          >
            {t("View execution")}
          </Link>
        );
      }
      return (
        <div className="text-right">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-8 w-8 p-0">
                <span className="sr-only">{t("Open menu")}</span>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="flows-touch-menu" align="end">
              <DropdownMenuItem asChild>
                <Link to={getOrgUrl(`executions/${execution.id}`)}>
                  {t("View")}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    },
  },
];

export function ExecutionsPage() {
  const t = useFlowsMessages();
  const locale = useFlowsLocale();
  const mobile = useCompactLists();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { setBreadcrumbs } = usePageBreadcrumbs([]);
  const { getOrgUrl } = useOrgUrl();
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
  const [status, setStatus] = useState<ExecutionStatusType | undefined>();
  const [startDate, setStartDate] = useState<Date | undefined>();
  const [endDate, setEndDate] = useState<Date | undefined>();

  const { workflows } = useWorkflows();

  const filters = useMemo<ExecutionFilters>(
    () => ({
      workflowId,
      status,
      startDate: startDate ? format(startDate, "yyyy-MM-dd") : undefined,
      endDate: endDate ? format(endDate, "yyyy-MM-dd") : undefined,
    }),
    [workflowId, status, startDate, endDate],
  );

  const {
    paginatedExecutions,
    executionsError,
    isExecutionsInitialLoading,
    isExecutionsReachingEnd,
    executionsObserverTargetRef,
  } = usePaginatedExecutions(filters);

  // Get error message in a type-safe way
  const errorMessage = executionsError
    ? executionsError instanceof Error
      ? executionsError.message
      : "Unknown error"
    : "";

  useEffect(() => {
    setBreadcrumbs([{ label: "Executions" }]);
  }, [setBreadcrumbs]);

  useEffect(() => {
    if (executionsError) {
      toast.error(
        `Failed to fetch executions: ${errorMessage}. Please try again.`,
      );
    }
  }, [executionsError, errorMessage]);

  if (isExecutionsInitialLoading) {
    return <InsetLoading title={t("Executions")} />;
  } else if (executionsError) {
    return <InsetError title={t("Executions")} errorMessage={errorMessage} />;
  }

  return (
    <TooltipProvider>
      <InsetLayout title={t("Executions")}>
        <div className="mb-6 min-h-10">
          <div className="text-sm text-muted-foreground max-w-2xl">
            {t("Monitor the executions of your workflows.")}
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
              workflowId || status || startDate || endDate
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
              <span className="flows-filter-label">{t("Status")}</span>
              <Select
                value={status ?? "all"}
                onValueChange={(v) =>
                  setStatus(
                    v === "all" ? undefined : (v as ExecutionStatusType),
                  )
                }
              >
                <SelectTrigger className="w-40" aria-label={t("Status")}>
                  <SelectValue placeholder={t("All statuses")} />
                </SelectTrigger>
                <SelectContent className="flows-touch-menu">
                  <SelectItem value="all">{t("All statuses")}</SelectItem>
                  {STATUS_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {t(opt.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <span className="flows-filter-label">{t("Start date")}</span>
              {mobile ? (
                <input
                  type="date"
                  aria-label={t("Start date")}
                  max={endDate ? format(endDate, "yyyy-MM-dd") : undefined}
                  value={startDate ? format(startDate, "yyyy-MM-dd") : ""}
                  onChange={(event) =>
                    setStartDate(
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
                      aria-label={t("Start date")}
                      variant="outline"
                      size="sm"
                      className={cn(
                        "w-36 justify-start text-left font-normal",
                        !startDate && "text-muted-foreground",
                      )}
                    >
                      <CalendarIcon className="h-4 w-4 mr-2" />
                      {startDate
                        ? formatDate(startDate, locale)
                        : t("Start date")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={startDate}
                      onSelect={setStartDate}
                      disabled={(date) => (endDate ? date > endDate : false)}
                    />
                  </PopoverContent>
                </Popover>
              )}
            </div>

            <div>
              <span className="flows-filter-label">{t("End date")}</span>
              {mobile ? (
                <input
                  type="date"
                  aria-label={t("End date")}
                  min={startDate ? format(startDate, "yyyy-MM-dd") : undefined}
                  value={endDate ? format(endDate, "yyyy-MM-dd") : ""}
                  onChange={(event) =>
                    setEndDate(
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
                      aria-label={t("End date")}
                      variant="outline"
                      size="sm"
                      className={cn(
                        "w-36 justify-start text-left font-normal",
                        !endDate && "text-muted-foreground",
                      )}
                    >
                      <CalendarIcon className="h-4 w-4 mr-2" />
                      {endDate ? formatDate(endDate, locale) : t("End date")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={endDate}
                      onSelect={setEndDate}
                      disabled={(date) =>
                        startDate ? date < startDate : false
                      }
                    />
                  </PopoverContent>
                </Popover>
              )}
            </div>
            {(workflowId || status || startDate || endDate) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setWorkflowId(undefined);
                  setStatus(undefined);
                  setStartDate(undefined);
                  setEndDate(undefined);
                }}
              >
                {t("Clear filters")}
              </Button>
            )}
          </div>
        </details>

        <DataTable
          mobileCards
          columns={createColumns(getOrgUrl, t, mobile, locale)}
          data={paginatedExecutions}
          emptyState={{
            title: executionsError
              ? t("Error")
              : paginatedExecutions.length === 0
                ? t("No executions")
                : t("No results"),
            description: executionsError
              ? errorMessage
              : paginatedExecutions.length === 0
                ? t("No executions found.")
                : t("No executions match your criteria."),
          }}
        />
        {!isExecutionsReachingEnd && !isExecutionsInitialLoading && (
          <div ref={executionsObserverTargetRef} style={{ height: "1px" }} />
        )}
      </InsetLayout>
    </TooltipProvider>
  );
}
