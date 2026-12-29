import type { CreateWorkflowRequest } from "@savia/flows-types";
import FileDown from "lucide-react/icons/file-down";
import Logs from "lucide-react/icons/logs";
import MapIcon from "lucide-react/icons/map";
import PlusCircle from "lucide-react/icons/plus-circle";
import Workflow from "lucide-react/icons/workflow";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "@/components/auth-context";
import { InsetError } from "@/components/inset-error";
import { InsetLoading } from "@/components/inset-loading";
import { InsetLayout } from "@/components/layouts/inset-layout";
import { useTour } from "@/components/tour";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useOrgUrl } from "@/hooks/use-org-url";
import { usePageBreadcrumbs } from "@/hooks/use-page";
import { useDashboard } from "@/services/dashboard-service";
import { createWorkflow, useWorkflows } from "@/services/workflow-catalog";
import { useFlowsMessages } from "@/savia/core-messages";

import {
  getLoadedWorkflowsPage,
  loadWorkflowsPage,
  loadTemplatesPage,
} from "./workflows-loader";

const CreateWorkflowDialog = lazy(async () => ({
  default: (await import("@/components/workflow/create-workflow-dialog"))
    .CreateWorkflowDialog,
}));
const FlowCostUsageCard = lazy(async () => ({
  default: (await import("@/components/flow-cost-usage")).FlowCostUsageCard,
}));

export function DashboardPage() {
  const t = useFlowsMessages();
  // Mount on first use and preserve the draft across close and reopen.
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState<boolean>();
  const navigate = useNavigate();
  usePageBreadcrumbs([{ label: "Dashboard" }]);
  const { dashboardStats, dashboardStatsError, isDashboardStatsLoading } =
    useDashboard();
  const { getOrgUrl } = useOrgUrl();
  const workflowsUrl = getOrgUrl("workflows");
  const { organization, user } = useAuth();
  const canManage = Boolean(
    user?.platformAdmin ||
    organization?.role === "admin" ||
    organization?.role === "owner",
  );
  const orgId = organization?.id || "";
  const { mutateWorkflows } = useWorkflows();
  const { start: startTour } = useTour();

  const dashboardReady = Boolean(
    dashboardStats && !dashboardStatsError && !isDashboardStatsLoading,
  );
  useEffect(() => {
    if (!dashboardReady) return;
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (connection?.saveData || connection?.effectiveType?.endsWith("2g"))
      return;

    // Only warm the list modules. Its queries still run inside the protected route.
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") {
        void Promise.all([loadWorkflowsPage(), loadTemplatesPage()]).catch(
          () => {
            // Leave error handling to the route if the user opens it.
          },
        );
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [dashboardReady]);

  const handleCreateWorkflow = async (request: CreateWorkflowRequest) => {
    if (!orgId) throw new Error("No active organization");
    const newWorkflow = await createWorkflow(request, orgId);
    void mutateWorkflows();
    navigate(getOrgUrl(`workflows/${newWorkflow.id}`));
  };

  if (isDashboardStatsLoading) {
    return <InsetLoading title={t("Dashboard")} />;
  } else if (dashboardStatsError) {
    return (
      <InsetError
        title={t("Dashboard")}
        errorMessage={dashboardStatsError?.message || "An error occurred"}
      />
    );
  }

  if (!dashboardStats) {
    return (
      <InsetLayout title={t("Dashboard")}>
        <div className="flex flex-1 items-center justify-center">
          {t("No dashboard data available.")}
        </div>
      </InsetLayout>
    );
  }

  return (
    <InsetLayout title={t("Dashboard")}>
      {/* Getting Started */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle>{t("Getting Started")}</CardTitle>
          <CardDescription>
            {t("Create your first workflow or explore templates")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flows-dashboard-actions flex flex-wrap gap-2">
          {canManage ? (
            <Button
              variant="default"
              onClick={() => setIsCreateDialogOpen(true)}
            >
              <PlusCircle className="mr-2 size-4" />
              {t("Create Workflow")}
            </Button>
          ) : null}
          <Button variant="outline" onClick={startTour}>
            <MapIcon className="mr-2 size-4" />
            {t("Take a Tour")}
          </Button>
          <Button variant="outline" asChild>
            <Link to={getOrgUrl("templates")}>
              <FileDown className="mr-2 size-4" />
              {t("Browse Templates")}
            </Link>
          </Button>
        </CardContent>
      </Card>

      {canManage ? (
        <Suspense fallback={<p role="status">{t("Loading...")}</p>}>
          <FlowCostUsageCard />
        </Suspense>
      ) : null}

      {/* Stats Grid */}
      <div className="grid gap-4 md:grid-cols-2 mb-6">
        <Card data-tour="workflows-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xl">{t("Workflows")}</CardTitle>
            <Workflow className="size-8 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold">{dashboardStats.workflows}</div>
            <p className="text-xs text-muted-foreground pt-1">
              {t("Number of workflows")}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="flows-dashboard-view mt-4 text-xs h-8"
              asChild
            >
              <Link
                to={workflowsUrl}
                onClick={(event) => {
                  // Commit the already-loaded catalog in the click frame. Leave
                  // cold navigation and browser shortcuts to the normal link.
                  if (
                    event.defaultPrevented ||
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    !getLoadedWorkflowsPage()
                  )
                    return;
                  event.preventDefault();
                  void navigate(workflowsUrl, { flushSync: true });
                }}
              >
                {t("View Workflows")}
              </Link>
            </Button>
          </CardContent>
        </Card>
        <Card data-tour="executions-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1">
            <CardTitle className="text-xl">{t("Executions")}</CardTitle>
            <Logs className="size-8 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-4xl font-bold">
              {dashboardStats.executions.total}
            </div>
            <p className="text-xs text-muted-foreground pt-1">
              {t("Number of executions")}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="flows-dashboard-view mt-4 text-xs h-8"
              asChild
            >
              <Link to={getOrgUrl("executions")}>{t("View Executions")}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {canManage && isCreateDialogOpen !== undefined ? (
        <Suspense fallback={<span role="status">{t("Loading...")}</span>}>
          <CreateWorkflowDialog
            key={orgId}
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
            onCreateWorkflow={handleCreateWorkflow}
          />
        </Suspense>
      ) : null}
    </InsetLayout>
  );
}
