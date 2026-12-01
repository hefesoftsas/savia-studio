import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
  type OnReconnect,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  GitBranch,
  History,
  Inbox,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Link, useBlocker, useParams } from "react-router";
import { fieldEntries, type StudioObject } from "@savia/studio-shared/metadata";
import {
  workflowDraftSchema,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowValue,
} from "@savia/studio-shared/workflows";

import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  nativeWorkflowRequest,
  publishNativeWorkflow,
  type NativeRun,
  type NativeWorkflow,
} from "@/services/native-workflow-service";
import {
  NativeDefinition,
  canConnectNativeNodes,
  connectNativeNodes,
  disconnectNativeEdge,
  graphEdges,
  removeNativeNode,
  setNativePositions,
} from "./native-graph";
import {
  newStep,
  stepLabels,
  StepEditor,
  TriggerEditor,
  ValueInput,
} from "./workflow-editor";
import { WorkflowWebhookSettings } from "./workflow-webhooks";
import { NativeRunDetails } from "./native-run-details";
import { useNativeMessages } from "./use-native-messages";
import "./workflows.css";
import "./native-flows.css";

type GraphData = { step: WorkflowNode; selected: boolean };
type DraftEditor = {
  workflow: NativeWorkflow;
  dirty: boolean;
  notice?: string;
};

function currentWorkflow(editor: DraftEditor | null, saved?: NativeWorkflow) {
  if (!editor) return saved ?? null;
  return !editor.dirty && saved && saved.revision > editor.workflow.revision
    ? saved
    : editor.workflow;
}

type RunListItem = Pick<NativeRun, "id" | "status" | "created_at">;
type Bundle = {
  id: string;
  label: string;
  description: string;
  missing: string[];
  workflows: string[];
};

const titleFor = (node: WorkflowNode, translate: (key: string) => string) =>
  node.label || translate(stepLabels[node.type]);

function FlowNode({ data, selected }: NodeProps<Node<GraphData>>) {
  const t = useNativeMessages();
  const node = data.step;
  return (
    <div className={`native-flow-node ${selected ? "is-selected" : ""}`}>
      <Handle type="target" position={Position.Top} />
      <div className="native-flow-node-kind">
        {node.type === "condition" ? <GitBranch size={13} /> : null}
        {node.type}
      </div>
      <strong>{titleFor(node, t)}</strong>
      <small>{node.id}</small>
      {node.type === "condition" ? (
        <div className="native-flow-branch-labels">
          <span>True</span>
          <span>False</span>
        </div>
      ) : null}
      {node.type === "condition" ? (
        <>
          <Handle
            id="true"
            type="source"
            position={Position.Bottom}
            style={{ left: "30%" }}
          />
          <Handle
            id="false"
            type="source"
            position={Position.Bottom}
            style={{ left: "70%" }}
          />
        </>
      ) : (
        <Handle id="next" type="source" position={Position.Bottom} />
      )}
    </div>
  );
}

const nodeTypes = { nativeStep: FlowNode };
const requestError = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function requestStatus(error: unknown): number | null {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : null;
}

function blockingReadError(error: unknown, hasEditableSnapshot: boolean) {
  if (!error) return null;
  const status = requestStatus(error);
  const temporary =
    status === null || status === 408 || status === 429 || status >= 500;
  return hasEditableSnapshot && temporary ? null : error;
}

export function NativeWorkflowEditorPage() {
  const { organizationId = "", id = "" } = useParams();
  const { organization } = useAuth();
  const orgId = organizationId || organization?.id || "";
  return (
    <NativeWorkflowEditor
      key={JSON.stringify([orgId, id])}
      orgId={orgId}
      id={id}
    />
  );
}

function NativeWorkflowEditor({ orgId, id }: { orgId: string; id: string }) {
  const t = useNativeMessages();
  const { mutate: globalMutate } = useSWRConfig();
  const workflowKey = `/savia/native/${orgId}/workflows/${id}`;
  const workflowQuery = useSWR(workflowKey, () =>
    nativeWorkflowRequest<{ data: NativeWorkflow }>(orgId, `/workflows/${id}`),
  );
  const objectsQuery = useSWR(
    orgId ? `/savia/native/${orgId}/objects` : null,
    () => nativeWorkflowRequest<{ data: StudioObject[] }>(orgId, "/objects"),
  );
  const historyKey = id
    ? `/savia/native/${orgId}/workflows/${id}/executions`
    : null;
  const historyQuery = useSWR(historyKey, () =>
    nativeWorkflowRequest<{ data: RunListItem[] }>(
      orgId,
      `/workflows/${id}/executions`,
    ),
  );
  const inboxKey = `/savia/native/${orgId}/workflow-inbox`;
  const inboxQuery = useSWR(inboxKey, () =>
    nativeWorkflowRequest<{
      data: { id: string; title: string; kind: string; status: string }[];
    }>(orgId, "/workflow-inbox"),
  );
  const bundlesQuery = useSWR(`/savia/native/${orgId}/workflow-bundles`, () =>
    nativeWorkflowRequest<{ data: Bundle[] }>(orgId, "/workflow-bundles"),
  );

  const [editor, setEditor] = useState<DraftEditor | null>(null);
  const [selectedNode, setSelectedNode] = useState("");
  const [inspector, setInspector] = useState<"trigger" | "step">("step");
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [manualInputValues, setManualInputValues] = useState<{
    version: NativeWorkflow["published_version"];
    values: Record<string, WorkflowValue>;
  } | null>(null);
  const [selectedRun, setSelectedRun] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newType, setNewType] = useState<WorkflowNode["type"]>("transform");
  const manualAttempt = useRef<{ fingerprint: string; key: string } | null>(
    null,
  );
  const dirty = editor?.dirty ?? false;
  const notice = editor?.notice;
  const blocker = useBlocker(useCallback(() => dirty, [dirty]));

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);

  const saved = workflowQuery.data?.data;
  const current = currentWorkflow(editor, saved);
  const newerDraft = Boolean(
    dirty && current && saved && saved.revision > current.revision,
  );
  const objects = objectsQuery.data?.data ?? [];
  const nativeObjects = objects.filter(
    (o) =>
      !o.config.studio?.collection?.kind ||
      o.config.studio.collection.kind === "crm",
  );
  const selected =
    current?.definition.nodes.find((node) => node.id === selectedNode) ??
    current?.definition.nodes[0];
  const removableDefinition =
    current && selected
      ? removeNativeNode(current.definition, selected.id)
      : null;
  const deletionBlocked =
    !!current &&
    !!selected &&
    current.definition.nodes.length > 1 &&
    !removableDefinition &&
    current.definition.nodes[0].id === selected.id &&
    selected.type === "condition" &&
    !!selected.next &&
    !!selected.otherwise &&
    selected.next !== selected.otherwise;

  const update = useCallback(
    (edit: (workflow: NativeWorkflow) => NativeWorkflow) => {
      setEditor((local) => {
        const workflow = currentWorkflow(local, saved);
        if (!workflow) return local;
        const next = edit(workflow);
        return next === workflow ? local : { workflow: next, dirty: true };
      });
    },
    [saved],
  );
  const definition = current?.definition;
  const graphNodes = useMemo<Node<GraphData>[]>(() => {
    if (!definition) return [];
    const positions = (definition as NativeDefinition).positions ?? {};
    return definition.nodes.map((step, index) => ({
      id: step.id,
      type: "nativeStep",
      position: positions[step.id] ?? {
        x: index % 2 ? 330 : 90,
        y: index * 180,
      },
      data: { step, selected: step.id === selectedNode },
      selected: step.id === selectedNode,
    }));
  }, [definition, selectedNode]);
  const graphEdgeList = useMemo(
    () => (definition ? graphEdges(definition) : []),
    [definition],
  );

  const updateDefinition = useCallback(
    (edit: (definition: NativeDefinition) => WorkflowDefinition) => {
      update((workflow) => {
        const next = edit(workflow.definition);
        return next === workflow.definition
          ? workflow
          : { ...workflow, definition: next };
      });
    },
    [update],
  );
  const onNodesChange = useCallback(
    (changes: NodeChange<Node<GraphData>>[]) => {
      if (!definition) return;
      const updated = applyNodeChanges(changes, graphNodes);
      const positions = Object.fromEntries(
        updated.map((node) => [node.id, node.position]),
      );
      const selectedChange = changes.find(
        (change) => change.type === "select" && change.selected,
      );
      if (selectedChange?.type === "select") {
        setSelectedNode(selectedChange.id);
        setInspector("step");
        setMobileInspectorOpen(true);
      }
      const moved = changes.some(
        (change) => change.type === "position" && change.dragging === false,
      );
      if (moved)
        updateDefinition((graph) => setNativePositions(graph, positions));
    },
    [definition, graphNodes, updateDefinition],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      const removed = new Set(
        changes
          .filter((change) => change.type === "remove")
          .map((change) => change.id),
      );
      if (!removed.size) return;
      updateDefinition((graph) => {
        let next: WorkflowDefinition = graph;
        for (const edge of graphEdges(graph))
          if (removed.has(edge.id))
            next = disconnectNativeEdge(
              next,
              edge.source,
              edge.sourceHandle ?? null,
            );
        return next;
      });
    },
    [updateDefinition],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!definition) return;
      if (!canConnectNativeNodes(definition, connection)) {
        setError(
          "That connection would create a cycle or uses an invalid branch.",
        );
        return;
      }
      setError("");
      updateDefinition((graph) => connectNativeNodes(graph, connection));
    },
    [definition, updateDefinition],
  );

  const onReconnect: OnReconnect = useCallback(
    (oldEdge, connection) => {
      if (!definition) return;
      const reconnect = (graph: WorkflowDefinition) => {
        const disconnected = disconnectNativeEdge(
          graph,
          oldEdge.source,
          oldEdge.sourceHandle ?? null,
        );
        const next = connectNativeNodes(disconnected, connection);
        return next === disconnected ? graph : next;
      };
      if (reconnect(definition) === definition)
        setError(
          "That connection would create a cycle or uses an invalid branch.",
        );
      else updateDefinition(reconnect);
    },
    [definition, updateDefinition],
  );

  const cacheWorkflow = (next: NativeWorkflow) =>
    workflowQuery.mutate(
      (cached) =>
        cached && cached.data.revision > next.revision
          ? cached
          : { data: next },
      false,
    );

  const acceptDraft = async (
    savedDraft: NativeWorkflow,
    acceptedRevision: number,
    message?: string,
  ) => {
    setEditor((local) => {
      if (!local?.dirty || local.workflow === current)
        return { workflow: savedDraft, dirty: false, notice: message };
      return {
        dirty: local.dirty,
        workflow: {
          ...savedDraft,
          // A newer read can include a different editor's changes.
          revision: Math.min(savedDraft.revision, acceptedRevision),
          name: local.workflow.name,
          definition: local.workflow.definition,
        },
      };
    });
    await cacheWorkflow(savedDraft);
  };

  const reportWriteError = async (cause: unknown) => {
    setError(requestError(cause));
    if (requestStatus(cause) === 409)
      await workflowQuery.mutate().catch(() => undefined);
  };

  const save = async () => {
    if (!current || newerDraft) return;
    setBusy(true);
    setError("");
    try {
      const parsed = workflowDraftSchema.safeParse({
        name: current.name,
        definition: current.definition,
      });
      if (!parsed.success)
        throw new Error(
          parsed.error.issues.map((issue) => issue.message).join(". "),
        );
      const result = await nativeWorkflowRequest<{ data: NativeWorkflow }>(
        orgId,
        current.id ? `/workflows/${current.id}` : "/workflows",
        current.id ? "PUT" : "POST",
        {
          ...parsed.data,
          ...(current.id ? { revision: current.revision } : {}),
        },
      );
      await acceptDraft(
        result.data,
        current.id ? current.revision + 1 : 1,
        "Draft saved. Publish when the workflow is ready.",
      );
    } catch (cause) {
      await reportWriteError(cause);
    } finally {
      setBusy(false);
    }
  };

  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await Promise.all([
        workflowQuery.mutate(),
        historyQuery.mutate(),
        inboxQuery.mutate(),
      ]);
    } catch (cause) {
      await reportWriteError(cause);
    } finally {
      setBusy(false);
    }
  };

  const addNode = () => {
    if (!current || current.definition.nodes.length >= 50) return;
    let n = current.definition.nodes.length + 1;
    while (current.definition.nodes.some((node) => node.id === `step_${n}`))
      n++;
    const added = newStep(newType, `step_${n}`, nativeObjects[0]?.name ?? "");
    updateDefinition((graph) => ({ ...graph, nodes: [...graph.nodes, added] }));
    setSelectedNode(added.id);
    setInspector("step");
  };

  const removeNode = () => {
    if (!current || !selected) return;
    const next = removeNativeNode(current.definition, selected.id);
    if (!next) {
      setError(
        "This step cannot be removed safely. Reconnect its incoming branch first.",
      );
      return;
    }
    updateDefinition((graph) => removeNativeNode(graph, selected.id) ?? graph);
    setSelectedNode(next.nodes[0].id);
  };

  const selectedExecution = useSWR(
    selectedRun
      ? `/savia/native/${orgId}/workflow-executions/${selectedRun}`
      : null,
    () =>
      nativeWorkflowRequest<{ data: NativeRun }>(
        orgId,
        `/workflow-executions/${selectedRun}`,
      ),
  );

  if (workflowQuery.isLoading || objectsQuery.isLoading)
    return (
      <main className="native-page">
        <p role="status">Loading Savia workflow…</p>
      </main>
    );
  const readError =
    blockingReadError(workflowQuery.error, dirty && current !== null) ??
    blockingReadError(objectsQuery.error, dirty && !!objectsQuery.data);
  if (readError)
    return (
      <main className="native-page">
        <p role="alert">{requestError(readError)}</p>
        <Link to={`/org/${orgId}/workflows`}>Back to workflows</Link>
      </main>
    );
  if (!current)
    return (
      <main className="native-page">
        <p role="alert">Workflow not found.</p>
      </main>
    );

  const trigger = current.definition.trigger;
  const refreshError = workflowQuery.error ?? objectsQuery.error;
  const publication =
    saved && saved.revision >= current.revision ? saved : current;
  const publishedVersion = publication.published_version;
  const triggerSummary = publication.published_trigger;
  // Hosts without a summary can infer the trigger only for the published revision.
  const publishedTrigger =
    triggerSummary === undefined &&
    publishedVersion === `${publication.id}:${publication.revision}`
      ? publication.definition.trigger
      : triggerSummary;
  const runTrigger = publishedVersion ? publishedTrigger : trigger;
  const manualInput = runTrigger?.type === "manual" ? runTrigger : null;
  const manualObject = nativeObjects.find(
    (item) => item.name === manualInput?.collection,
  );
  const enabled = Boolean(publication.enabled);
  const manualData =
    manualInputValues && manualInputValues.version === publishedVersion
      ? manualInputValues.values
      : {};

  return (
    <main className="native-page">
      <header className="native-editor-header">
        <div className="native-editor-heading">
          <Link to={`/org/${orgId}/workflows`} aria-label="Back to workflows">
            <ArrowLeft size={18} />
          </Link>
          <div>
            <p className="native-eyebrow">Savia workflow</p>
            <Input
              aria-label="Workflow name"
              value={current.name}
              onChange={(event) => {
                const name = event.target.value;
                update((workflow) => ({ ...workflow, name }));
              }}
            />
          </div>
        </div>
        <div className="native-editor-actions">
          <span
            className={
              enabled ? "wf-badge wf-badge-ok" : "wf-badge wf-badge-muted"
            }
          >
            {enabled ? "Active" : "Inactive"}
          </span>
          <Button
            disabled={busy || !dirty || newerDraft}
            onClick={() => void save()}
          >
            <Save size={15} /> Save draft
          </Button>
          <Button
            variant="outline"
            disabled={busy || dirty || !current.id}
            onClick={() =>
              void action(async () => {
                const response = await publishNativeWorkflow(
                  orgId,
                  current.id,
                  current.revision,
                );
                await acceptDraft(
                  response.data,
                  current.revision,
                  "An immutable version was published.",
                );
              })
            }
          >
            Publish
          </Button>
          {publishedVersion ? (
            <Button
              variant="outline"
              disabled={busy || dirty}
              onClick={() =>
                void action(async () => {
                  const response = await nativeWorkflowRequest<{
                    data: NativeWorkflow;
                  }>(orgId, `/workflows/${current.id}/enabled`, "POST", {
                    enabled: !enabled,
                  });
                  await acceptDraft(response.data, current.revision);
                })
              }
            >
              {enabled ? "Deactivate" : "Activate"}
            </Button>
          ) : null}
        </div>
      </header>
      {newerDraft ? (
        <div
          className="native-notice flex flex-wrap items-center gap-3"
          role="status"
        >
          <p>
            A newer draft was saved in another session. Your edits are
            preserved.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setEditor(null);
              setError("");
            }}
          >
            Reload and discard draft
          </Button>
        </div>
      ) : null}
      {blocker.state === "blocked" ? (
        <section
          className="native-navigation-warning"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="native-unsaved-title"
          aria-describedby="native-unsaved-description"
        >
          <div>
            <strong id="native-unsaved-title">Unsaved workflow changes</strong>
            <p id="native-unsaved-description">
              Leave this page and discard the current draft changes?
            </p>
          </div>
          <div>
            <Button variant="outline" onClick={() => blocker.reset()}>
              Stay on this page
            </Button>
            <Button variant="destructive" onClick={() => blocker.proceed()}>
              Leave and discard
            </Button>
          </div>
        </section>
      ) : null}
      {notice ? (
        <p className="native-notice" role="status">
          {notice}
        </p>
      ) : null}
      {refreshError ? (
        <div
          className="native-inline-error flex flex-wrap items-center gap-3"
          role="alert"
        >
          <p>{requestError(refreshError)}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={workflowQuery.isValidating || objectsQuery.isValidating}
            onClick={() =>
              void Promise.allSettled([
                workflowQuery.error ? workflowQuery.mutate() : undefined,
                objectsQuery.error ? objectsQuery.mutate() : undefined,
              ])
            }
          >
            Retry refresh
          </Button>
        </div>
      ) : null}
      {error ? (
        <p className="native-inline-error" role="alert">
          {error}
        </p>
      ) : null}
      <section className="native-editor-toolbar" aria-label="Graph controls">
        <label>
          Step type
          <select
            value={newType}
            onChange={(event) =>
              setNewType(event.target.value as WorkflowNode["type"])
            }
          >
            {(Object.keys(stepLabels) as WorkflowNode["type"][]).map((type) => (
              <option key={type} value={type}>
                {t(stepLabels[type])}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="outline"
          onClick={addNode}
          disabled={current.definition.nodes.length >= 50}
        >
          <Plus size={15} /> Add step
        </Button>
        <div className="native-editor-tabs">
          <Button
            variant={inspector === "trigger" ? "secondary" : "ghost"}
            onClick={() => {
              setInspector("trigger");
              setMobileInspectorOpen(true);
            }}
          >
            Trigger
          </Button>
          <Button
            variant={inspector === "step" ? "secondary" : "ghost"}
            onClick={() => {
              setInspector("step");
              setMobileInspectorOpen(true);
            }}
          >
            Selected step
          </Button>
        </div>
      </section>
      <div className="native-editor-grid">
        <section className="native-graph-shell" aria-label="Workflow graph">
          <div className="native-node-list" aria-label="Select a workflow step">
            {current.definition.nodes.map((node) => (
              <button
                key={node.id}
                aria-pressed={selected?.id === node.id}
                onClick={() => {
                  setSelectedNode(node.id);
                  setInspector("step");
                  setMobileInspectorOpen(true);
                }}
              >
                {titleFor(node, t)} <small>{node.id}</small>
              </button>
            ))}
          </div>
          <div className="native-graph">
            <ReactFlow
              nodes={graphNodes}
              edges={graphEdgeList}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onReconnect={onReconnect}
              onNodeClick={(_, node) => {
                setSelectedNode(node.id);
                setInspector("step");
                setMobileInspectorOpen(true);
              }}
              edgesReconnectable
              deleteKeyCode={["Backspace", "Delete"]}
              fitView
              fitViewOptions={{ padding: 0.3 }}
              aria-label="Savia workflow nodes"
            >
              <Background gap={20} />
              <Controls />
            </ReactFlow>
          </div>
        </section>
        <aside
          className={`native-inspector${mobileInspectorOpen ? " is-open" : ""}`}
          aria-label="Workflow settings"
        >
          <div className="native-inspector-head">
            <h2>
              {inspector === "trigger" ? "Start conditions" : "Step settings"}
            </h2>
            <div>
              {inspector === "step" &&
              selected &&
              current.definition.nodes.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={removeNode}
                  disabled={!removableDefinition}
                  aria-label="Remove selected step"
                  aria-describedby={
                    deletionBlocked ? "native-delete-help" : undefined
                  }
                >
                  <Trash2 size={15} /> Remove
                </Button>
              ) : null}
              <Button
                className="native-inspector-close"
                variant="ghost"
                size="sm"
                onClick={() => setMobileInspectorOpen(false)}
                aria-label="Close settings"
              >
                <X size={16} />
              </Button>
            </div>
          </div>
          {deletionBlocked ? (
            <p
              id="native-delete-help"
              className="native-inline-error"
              role="status"
            >
              Reconnect or remove one output branch before deleting the entry
              condition.
            </p>
          ) : null}
          {inspector === "trigger" ? (
            <TriggerEditor
              definition={current.definition}
              objects={nativeObjects}
              onChange={({ trigger }) =>
                updateDefinition((graph) => ({ ...graph, trigger }))
              }
            />
          ) : selected ? (
            <StepEditor
              node={selected}
              definition={current.definition}
              objects={nativeObjects}
              organizationId={orgId}
              onChange={(patch) =>
                updateDefinition((graph) => {
                  if (!graph.nodes.some((node) => node.id === selected.id))
                    return graph;
                  return {
                    ...graph,
                    nodes: graph.nodes.map((node) =>
                      node.id === selected.id
                        ? ({ ...node, ...patch } as WorkflowNode)
                        : node,
                    ),
                  };
                })
              }
            />
          ) : null}
        </aside>
      </div>
      {trigger.type === "webhook" || publishedTrigger?.type === "webhook" ? (
        current.id ? (
          <WorkflowWebhookSettings
            organizationId={orgId}
            workflowId={current.id}
          />
        ) : (
          <p className="wf-muted">Save the draft to create its webhook URL.</p>
        )
      ) : null}
      {manualInput ? (
        <section className="wf-manual native-panel">
          <h2>Manual run</h2>
          <p className="wf-muted">
            Run the currently published version with these input values.
          </p>
          {manualObject
            ? fieldEntries(manualObject).map(([key, field]) => (
                <ValueInput
                  key={key}
                  label={field.label}
                  value={manualData[key] ?? ""}
                  variables={[]}
                  onChange={(value) =>
                    setManualInputValues({
                      version: publishedVersion,
                      values: { ...manualData, [key]: value },
                    })
                  }
                />
              ))
            : null}
          <Button
            disabled={busy || dirty || !enabled || !current.id}
            onClick={() =>
              void action(async () => {
                const fingerprint = JSON.stringify([
                  current.id,
                  publishedVersion,
                  manualData,
                ]);
                if (manualAttempt.current?.fingerprint !== fingerprint)
                  manualAttempt.current = {
                    fingerprint,
                    key: crypto.randomUUID(),
                  };
                const response = await nativeWorkflowRequest<{
                  data: NativeRun;
                }>(orgId, `/workflows/${current.id}/start`, "POST", {
                  data: manualData,
                  key: manualAttempt.current.key,
                  ...(triggerSummary?.type === "manual" && publishedVersion
                    ? { expectedVersion: publishedVersion }
                    : {}),
                });
                manualAttempt.current = null;
                setSelectedRun(response.data.id);
              })
            }
          >
            <Play size={15} /> Run published version
          </Button>
        </section>
      ) : null}
      <section className="native-panel native-support-grid">
        <div>
          <h2>
            <History size={16} /> Run history
          </h2>
          {historyQuery.data?.data.map((run) => (
            <button
              className="native-support-row"
              key={run.id}
              aria-pressed={selectedRun === run.id}
              onClick={() => setSelectedRun(run.id)}
            >
              <span
                className={`wf-badge ${run.status === "completed" ? "wf-badge-ok" : run.status === "failed" || run.status === "blocked" ? "wf-badge-error" : "wf-badge-muted"}`}
              >
                {run.status}
              </span>
              <small>{run.created_at}</small>
            </button>
          ))}
          {historyQuery.data?.data.length === 0 ? (
            <p className="wf-muted">No runs yet.</p>
          ) : null}
          {selectedExecution.data?.data ? (
            <NativeRunDetails
              run={selectedExecution.data.data}
              busy={busy}
              onCancel={() =>
                void action(async () => {
                  await nativeWorkflowRequest(
                    orgId,
                    `/workflow-executions/${selectedRun}/cancel`,
                    "POST",
                  );
                })
              }
              onRetry={() =>
                void action(async () => {
                  await nativeWorkflowRequest(
                    orgId,
                    `/workflow-executions/${selectedRun}/retry`,
                    "POST",
                  );
                })
              }
            />
          ) : null}
        </div>
        <div>
          <h2>
            <Inbox size={16} /> Task inbox
          </h2>
          {inboxQuery.data?.data
            .filter((task) => task.status !== "done")
            .map((task) => (
              <div className="native-support-row" key={task.id}>
                <span>
                  <strong>{task.title}</strong>
                  <small>{task.kind}</small>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void action(async () => {
                      await nativeWorkflowRequest(
                        orgId,
                        `/workflow-inbox/${task.id}/resolve`,
                        "POST",
                      );
                    })
                  }
                >
                  Resolve
                </Button>
              </div>
            ))}
          {inboxQuery.data?.data.filter((task) => task.status !== "done")
            .length === 0 ? (
            <p className="wf-muted">No tasks waiting for you.</p>
          ) : null}
        </div>
      </section>
      <section className="native-panel native-bundles">
        <h2>Workflow bundles</h2>
        <p className="wf-muted">
          Prepare related collections and draft workflows from a bundle.
        </p>
        {bundlesQuery.data?.data.map((bundle) => (
          <article key={bundle.id}>
            <div>
              <strong>{bundle.label}</strong>
              <p className="wf-muted">{bundle.description}</p>
            </div>
            <Button
              variant="outline"
              disabled={busy || !!bundle.missing.length}
              onClick={() =>
                void action(async () => {
                  await nativeWorkflowRequest(
                    orgId,
                    `/workflow-bundles/${bundle.id}/prepare`,
                    "POST",
                  );
                  await globalMutate(
                    (key) =>
                      typeof key === "string" && key.includes("/objects"),
                  );
                })
              }
            >
              {bundle.missing.length
                ? `Missing: ${bundle.missing.join(", ")}`
                : "Prepare"}
            </Button>
          </article>
        ))}
      </section>
    </main>
  );
}
