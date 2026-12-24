import type { CreateWorkflowRequest } from "@savia/flows-types";
import { ReactFlowProvider } from "@xyflow/react";
import Import from "lucide-react/icons/import";
import ArrowLeft from "lucide-react/icons/arrow-left";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-context";
import { InsetError } from "@/components/inset-error";
import { InsetLoading } from "@/components/inset-loading";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkflowBuilder } from "@/components/workflow/workflow-builder";
import { useOrgUrl } from "@/hooks/use-org-url";
import { usePageBreadcrumbs } from "@/hooks/use-page";
import { useFlowsMessages } from "@/savia/messages";
import { useTemplate } from "@/services/template-service";
import { useNodeTypes } from "@/services/type-service";
import { createWorkflow } from "@/services/workflow-service";
import {
  convertTemplateEdgesToReactFlowEdges,
  convertTemplateNodeToReactFlowNode,
} from "@/utils/template-utils";

export function TemplateDetailPage() {
  const t = useFlowsMessages();
  const { templateId } = useParams<{ templateId: string }>();
  const navigate = useNavigate();
  const { setBreadcrumbs } = usePageBreadcrumbs([]);
  const { getOrgUrl } = useOrgUrl();
  const { organization } = useAuth();
  const orgId = organization?.id || "";

  const { template, templateError, isTemplateLoading } =
    useTemplate(templateId);
  const { nodeTypes, isNodeTypesLoading } = useNodeTypes({
    revalidateOnFocus: false,
  });

  const [isImporting, setIsImporting] = useState(false);

  useEffect(() => {
    setBreadcrumbs([
      { label: t("Templates"), to: getOrgUrl("templates") },
      { label: template?.name || t("Loading...") },
    ]);
  }, [setBreadcrumbs, getOrgUrl, template?.name, t]);

  const { nodes, edges } = useMemo(() => {
    if (!template || nodeTypes.length === 0) {
      return { nodes: [], edges: [] };
    }
    return {
      nodes: template.nodes.map((node) =>
        convertTemplateNodeToReactFlowNode(node, nodeTypes),
      ),
      edges: convertTemplateEdgesToReactFlowEdges(template),
    };
  }, [template, nodeTypes]);

  const handleImport = async () => {
    if (!template || !orgId) return;

    setIsImporting(true);
    try {
      const request: CreateWorkflowRequest = {
        name: template.name,
        description: template.description,
        trigger: template.trigger,
        nodes: template.nodes,
        edges: template.edges,
      };
      const newWorkflow = await createWorkflow(request, orgId);
      navigate(getOrgUrl(`workflows/${newWorkflow.id}`));
    } catch (error) {
      console.error("Failed to import template:", error);
      toast.error(t("Could not create workflow. Please try again."));
    } finally {
      setIsImporting(false);
    }
  };

  if (isTemplateLoading || isNodeTypesLoading) {
    return <InsetLoading title={t("Template")} />;
  }

  if (templateError) {
    return (
      <InsetError
        title={t("Template")}
        errorMessage={t("Could not load template. Please try again.")}
      />
    );
  }

  if (!template) {
    return (
      <InsetError
        title={t("Template")}
        errorMessage={t("Template not found")}
      />
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flows-template-detail-header border-b bg-neutral-50 dark:bg-neutral-800 px-6 py-4 flex items-center justify-between">
        <div>
          <Button variant="ghost" asChild className="flows-template-back">
            <Link to={getOrgUrl("templates")}>
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("Templates")}
            </Link>
          </Button>
          <h1 className="text-xl font-semibold">{template.name}</h1>
          <p className="text-sm text-muted-foreground">
            {template.description}
          </p>
        </div>
        <Button onClick={handleImport} disabled={isImporting}>
          {isImporting ? (
            <Spinner className="h-4 w-4 mr-2" />
          ) : (
            <Import className="h-4 w-4 mr-2" />
          )}
          {t(isImporting ? "Creating..." : "Create Workflow")}
        </Button>
      </div>
      <div className="flex-1 min-h-0">
        <ReactFlowProvider>
          <WorkflowBuilder
            workflowId={`template-${template.id}`}
            workflowTrigger={template.trigger}
            initialNodes={nodes}
            initialEdges={edges}
            nodeTypes={nodeTypes}
            mode="readonly"
            expandedOutputs={false}
            createObjectUrl={() => ""}
            orgId={orgId}
            showSidebar={false}
          />
        </ReactFlowProvider>
      </div>
    </div>
  );
}
