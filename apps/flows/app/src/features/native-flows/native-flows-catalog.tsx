import "./native-flows-catalog.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWRInfinite from "swr/infinite";
import type { SWRInfiniteKeyLoader } from "swr/infinite";
import { GitBranch, Plus, Workflow as WorkflowIcon } from "lucide-react";
import { useNavigate, useParams } from "react-router";

import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCompactNavigation } from "@/hooks/use-compact-navigation";
import { useFlowsMessages } from "@/savia/messages";
import {
  fetchNativeWorkflowPage,
  type NativeWorkflow,
  type NativeWorkflowPage,
  nativeWorkflowRequest,
} from "@/services/native-workflow-service";

export function filterNativeWorkflows(
  workflows: NativeWorkflow[],
  searchTerm: string,
): NativeWorkflow[] {
  const term = searchTerm.toLocaleLowerCase().trim();
  if (!term) return workflows;
  return workflows.filter((flow) =>
    `${flow.name} ${flow.definition.trigger.type}`
      .toLocaleLowerCase()
      .includes(term),
  );
}

type NativeFlowsCatalogProps = {
  searchTerm?: string;
  onWorkflowCountChange?: (count: number) => void;
};

const triggerLabels: Record<
  NativeWorkflow["definition"]["trigger"]["type"],
  string
> = {
  manual: "Manual",
  created: "Record created",
  updated: "Record updated",
  created_or_updated: "Record created or updated",
  deleted: "Record deleted",
  schedule: "Scheduled",
  webhook: "Webhook",
};

export function NativeFlowsCatalog(props: NativeFlowsCatalogProps) {
  const { organizationId } = useParams();
  const { organization } = useAuth();
  const orgId = organizationId || organization?.id || "";
  return (
    <NativeFlowsCatalogForOrganization key={orgId} orgId={orgId} {...props} />
  );
}

function NativeFlowsCatalogForOrganization({
  orgId,
  searchTerm = "",
  onWorkflowCountChange,
}: NativeFlowsCatalogProps & { orgId: string }) {
  const t = useFlowsMessages();
  const navigate = useNavigate();
  const mobile = useCompactNavigation();
  type PageKey = readonly ["native-workflows", string, string | null];
  const getPageKey: SWRInfiniteKeyLoader<NativeWorkflowPage, PageKey | null> = (
    index,
    previousPage,
  ) => {
    if (!orgId) return null;
    const cursor = index === 0 ? null : (previousPage?.nextCursor ?? null);
    if (index > 0 && !cursor) return null;
    return ["native-workflows", orgId, cursor];
  };
  const { data, error, isLoading, isValidating, mutate, size, setSize } =
    useSWRInfinite<NativeWorkflowPage, Error, typeof getPageKey>(
      getPageKey,
      ([, pageOrgId, cursor]) =>
        fetchNativeWorkflowPage(pageOrgId, cursor ?? undefined),
      { revalidateFirstPage: false, revalidateOnMount: true },
    );
  const pages = data ?? [];
  const workflows = pages.flatMap((page) => page.data);
  const nextCursor = pages.at(-1)?.nextCursor ?? null;
  const hasMore = nextCursor !== null;
  const nextPageFailed = Boolean(
    error && pages.length > 0 && size > pages.length,
  );
  const isLoadingMore = isValidating && !isLoading && size > pages.length;
  const visibleWorkflows = filterNativeWorkflows(workflows, searchTerm);
  useEffect(() => {
    onWorkflowCountChange?.(workflows.length);
  }, [onWorkflowCountChange, workflows.length]);
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState("");
  const createInFlight = useRef(false);
  useLayoutEffect(
    () => () => {
      createInFlight.current = false;
    },
    [],
  );
  const create = async () => {
    const workflowName = name.trim();
    if (!orgId || !workflowName || createInFlight.current) return;
    createInFlight.current = true;
    setSaving(true);
    setCreateError("");
    try {
      const result = await nativeWorkflowRequest<{ data: NativeWorkflow }>(
        orgId,
        "/workflows",
        "POST",
        {
          name: workflowName,
          definition: {
            trigger: { type: "manual" },
            nodes: [{ id: "step_1", type: "transform", values: {} }],
          },
        },
      );
      if (!createInFlight.current) return;
      await mutate();
      if (createInFlight.current) {
        navigate(`/org/${orgId}/native-flows/${result.data.id}`);
      }
    } catch (cause) {
      if (createInFlight.current) {
        setCreateError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (createInFlight.current) {
        createInFlight.current = false;
        setSaving(false);
      }
    }
  };

  return (
    <section
      tabIndex={0}
      className="native-catalog"
      aria-labelledby="native-flows-title"
    >
      <div className="native-catalog-heading">
        <div className="native-catalog-icon" aria-hidden="true">
          <WorkflowIcon size={18} />
        </div>
        <div className="native-catalog-title">
          <h2 id="native-flows-title">{t("Savia data workflows")}</h2>
          <p>
            {t(
              "Automate collection events, scheduled work, and assigned tasks.",
            )}
          </p>
        </div>
        <Button size="sm" onClick={() => setCreating((value) => !value)}>
          <Plus size={16} /> {t("New data workflow")}
        </Button>
      </div>
      {creating ? (
        <div className="native-create-row">
          <label className="native-create-label" htmlFor="native-workflow-name">
            {t("Workflow name")}
          </label>
          <Input
            id="native-workflow-name"
            aria-label={t("Workflow name")}
            autoFocus
            placeholder={t("Name this workflow")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void create();
            }}
          />
          <Button
            disabled={!name.trim() || saving}
            onClick={() => void create()}
          >
            {t(saving ? "Creating…" : "Create workflow")}
          </Button>
          <Button variant="ghost" onClick={() => setCreating(false)}>
            {t("Cancel")}
          </Button>
        </div>
      ) : null}
      {createError ? (
        <p role="alert" className="native-inline-error">
          {createError}
        </p>
      ) : null}
      {isLoading ? (
        <p className="text-sm text-muted-foreground">
          {t("Loading Savia workflows…")}
        </p>
      ) : null}
      {error && !nextPageFailed ? (
        <p role="alert" className="native-inline-error">
          {error instanceof Error ? error.message : String(error)}
        </p>
      ) : null}
      {!isLoading && !error && !visibleWorkflows.length ? (
        <Card>
          <CardContent className="native-empty">
            <GitBranch size={20} />
            <span>
              {searchTerm.trim()
                ? hasMore
                  ? t(
                      "No loaded Savia data workflows match this search. Load more workflows to search more.",
                    )
                  : t("No Savia data workflows match this search.")
                : t(
                    "No Savia data workflows yet. Create one to automate collection events, scheduled work, and assigned tasks.",
                  )}
            </span>
          </CardContent>
        </Card>
      ) : null}
      <div
        className="native-catalog-list"
        data-expanded={expanded || !!searchTerm.trim()}
      >
        {visibleWorkflows.map((flow) => (
          <button
            type="button"
            key={flow.id}
            className="native-catalog-row"
            onClick={() => navigate(`/org/${orgId}/native-flows/${flow.id}`)}
          >
            <span className="native-catalog-row-icon">
              <GitBranch size={16} />
            </span>
            <span className="native-catalog-row-copy">
              <strong>{flow.name}</strong>
              <small>
                {t(triggerLabels[flow.definition.trigger.type])} ·{" "}
                {t("revision %{revision}", { revision: flow.revision })}
              </small>
            </span>
            <span
              className={
                flow.enabled
                  ? "wf-badge wf-badge-ok"
                  : "wf-badge wf-badge-muted"
              }
            >
              {t(flow.enabled ? "Active" : "Inactive")}
            </span>
          </button>
        ))}
      </div>
      {visibleWorkflows.length > (mobile ? 1 : 3) && !searchTerm.trim() && (
        <Button
          type="button"
          variant="outline"
          className="native-catalog-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {t(expanded ? "Show fewer workflows" : "Show all loaded workflows")}
        </Button>
      )}
      {hasMore ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          {nextPageFailed ? (
            <p role="alert" className="native-inline-error">
              {error instanceof Error ? error.message : String(error)}
            </p>
          ) : null}
          {isLoadingMore ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Loading more workflows…")}
            </p>
          ) : null}
          {nextPageFailed ? (
            <Button
              variant="outline"
              onClick={() => void mutate()}
              disabled={isValidating}
            >
              {t("Retry loading more workflows")}
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                setExpanded(true);
                void setSize(size + 1);
              }}
              disabled={isValidating}
            >
              {t("Load more workflows")}
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
