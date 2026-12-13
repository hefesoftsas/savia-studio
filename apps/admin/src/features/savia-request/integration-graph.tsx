import {
  previewRoute,
  type PreviewResult,
  type PreviewRoute,
} from "./graph-preview";
import { useWorkspaceFocus } from "./workspace-focus";
import { createSaviaRequestApi } from "./savia-request-api";
import { IntegrationGraphMap, type Point } from "./integration-graph-map";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowRight,
  ArrowUpRight,
  GitBranch,
  PlugZap,
  Sparkles,
  Workflow,
} from "lucide-react";
import { redactKnownValues } from "./assistant-redaction";
import { workflowHref } from "../savia-flows/native-link";
import { useMemo, useState, useEffect, useRef } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RequestHelp } from "./request-help";
import { useAppServices } from "@/features/assistant/assistant-context";
import { requestSelectionAI } from "@/features/pages/selection-ai-request";
import type { FlowSummary, RequestFlow, RequestRun } from "./types";
import {
  buildNativeDefinition,
  parseGraphProposal,
  validateGraph,
  type GraphNode,
} from "./integration-graph-model";

export function IntegrationGraph({
  visible = true,
  flow,
  flows,
  run: _run,
  tenant,
  working,
  apiClient,
}: {
  visible?: boolean;
  flow: RequestFlow;
  flows: FlowSummary[];
  run: RequestRun | null;
  tenant: string;
  working: boolean;
  apiClient: ApiClient;
}) {
  const { apiClient: assistantApi } = useAppServices();
  const list = useRef<HTMLOListElement>(null);
  const focusSelectedNode = useRef(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [pinnedInputs, setPinnedInputs] = useState<
    { name: string; version: string; keys: string[] }[]
  >([]);
  const [nodes, setNodes] = useState<GraphNode[]>([
    { id: "request_1", kind: "request", flowId: flow.id, label: flow.name },
  ]);
  const [selectedNodeId, setSelectedNodeId] = useState("request_1");
  const [undoHistory, setUndoHistory] = useState<GraphNode[][]>([]);
  const [redoHistory, setRedoHistory] = useState<GraphNode[][]>([]);
  const currentNodes = useRef(nodes);
  currentNodes.current = nodes;
  function commitGraph(next: GraphNode[]) {
    const previous = currentNodes.current;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    setUndoHistory((history) => [...history.slice(-49), previous]);
    setRedoHistory([]);
    currentNodes.current = next;
    setNodes(next);
    setReview(undefined);
    setSimulation(undefined);
    setCreatedId("");
  }
  function undoGraph() {
    const previous = undoHistory.at(-1);
    if (!previous) return;
    const current = currentNodes.current;
    setUndoHistory(undoHistory.slice(0, -1));
    setRedoHistory([...redoHistory.slice(-49), current]);
    currentNodes.current = previous;
    setNodes(previous);
    setReview(undefined);
    setSimulation(undefined);
    setSelectedNodeId(
      previous.some((node) => node.id === selectedNodeId)
        ? selectedNodeId
        : (previous[0]?.id ?? ""),
    );
    setCreatedId("");
    setNotice("Se restauró la versión anterior del gráfico.");
  }
  function redoGraph() {
    const next = redoHistory.at(-1);
    if (!next) return;
    const current = currentNodes.current;
    setRedoHistory(redoHistory.slice(0, -1));
    setUndoHistory([...undoHistory.slice(-49), current]);
    currentNodes.current = next;
    setNodes(next);
    setReview(undefined);
    setSimulation(undefined);
    setSelectedNodeId(
      next.some((node) => node.id === selectedNodeId)
        ? selectedNodeId
        : (next[0]?.id ?? ""),
    );
    setCreatedId("");
    setNotice("Se reaplicó el cambio del gráfico.");
  }
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [createdId, setCreatedId] = useState("");
  const [draftName, setDraftName] = useState(`Integración: ${flow.name}`);
  const focus = useWorkspaceFocus(visible);
  const api = useMemo(
    () => createSaviaRequestApi(apiClient, { tenant }),
    [apiClient, tenant],
  );
  const [layout, setLayout] = useState<{
    revision: number;
    points: Record<string, Point>;
  }>({ revision: 0, points: {} });
  const points = useRef<Record<string, Point>>({});
  const recordPositions = useRef((current: Record<string, Point>) => {
    points.current = current;
  }).current;
  const [canvasMessage, setCanvasMessage] = useState("");
  const [savingLayout, setSavingLayout] = useState(false);
  const [layoutDirty, setLayoutDirty] = useState(false);
  const markLayoutChanged = useRef(() => setLayoutDirty(true)).current;
  async function saveCanvas() {
    const savedNodes = nodes;
    const savedPoints = points.current;
    setSavingLayout(true);
    try {
      await api.writePrivate("canvas:" + flow.id, {
        nodes,
        points: points.current,
      });
      const unchanged =
        currentNodes.current === savedNodes && points.current === savedPoints;
      if (unchanged) {
        setLayoutDirty(false);
        setCanvasMessage("Lienzo guardado en tu espacio privado.");
      } else {
        setCanvasMessage(
          "Lienzo guardado. Los cambios hechos durante el guardado todavía no están guardados.",
        );
      }
    } catch {
      setCanvasMessage("No se pudo guardar el lienzo. Revisa tus permisos.");
    } finally {
      setSavingLayout(false);
    }
  }
  async function restoreCanvas() {
    if (busy || savingLayout) return;
    if (
      (nodes.length > 1 ||
        undoHistory.length ||
        redoHistory.length ||
        layoutDirty) &&
      !window.confirm("¿Reemplazar el diseño actual por tu lienzo guardado?")
    )
      return;
    setBusy(true);
    try {
      const saved = await api.readPrivate<{
        nodes: GraphNode[];
        points: Record<string, Point>;
      }>("canvas:" + flow.id);
      if (!saved) {
        setCanvasMessage(
          "Todavía no tienes un lienzo guardado para esta solicitud.",
        );
        return;
      }
      const restored = parseGraphProposal(
        JSON.stringify({ nodes: saved.nodes }),
        flows,
      );
      const positions = Object.fromEntries(
        restored.flatMap(({ id }) => {
          const point = saved.points?.[id];
          return point &&
            Number.isFinite(point.x) &&
            Number.isFinite(point.y) &&
            point.x >= 0 &&
            point.y >= 0 &&
            point.x <= 15000 &&
            point.y <= 7000
            ? [[id, { x: point.x, y: point.y }]]
            : [];
        }),
      );
      setNodes(restored);
      currentNodes.current = restored;
      setLayout((prev) => ({ revision: prev.revision + 1, points: positions }));
      setLayoutDirty(false);
      setSelectedNodeId(restored[0].id);
      setUndoHistory([]);
      setRedoHistory([]);
      setPinnedInputs([]);
      setCreatedId("");
      setNotice("");
      setCanvasMessage("Lienzo recuperado.");
    } catch {
      setCanvasMessage(
        "No se pudo abrir el lienzo. Comprueba el acceso a sus solicitudes.",
      );
    } finally {
      setBusy(false);
    }
  }
  const validation = useMemo(() => validateGraph(nodes), [nodes]);
  useEffect(() => {
    if (!focusSelectedNode.current) return;
    focusSelectedNode.current = false;
    const index = nodes.findIndex((node) => node.id === selectedNodeId);
    const selected = list.current?.children[index] as HTMLElement | undefined;
    const field = selected?.querySelector<HTMLInputElement>(
      "input:not(:disabled)",
    );
    (field ?? selected)?.focus({ preventScroll: true });
  }, [nodes, selectedNodeId]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const collisionDetection = (args: Parameters<typeof closestCenter>[0]) =>
    args.pointerCoordinates ? pointerWithin(args) : closestCenter(args);

  const destinations = (id?: string) => {
    if (!id) return "Fin";
    const index = nodes.findIndex((node) => node.id === id);
    const destination = nodes[index];
    if (!destination) return id;
    const label =
      destination.kind === "request"
        ? (flows.find((candidate) => candidate.id === destination.flowId)
            ?.name ?? destination.label)
        : destination.label;
    return `Paso ${index + 1} · ${label}`;
  };
  const conditionOperator = {
    eq: "es igual a",
    neq: "es distinto de",
    contains: "contiene",
    empty: "está vacío",
  } as const;

  function updateNode(id: string, patch: Partial<GraphNode>) {
    commitGraph(
      nodes.map((node) =>
        node.id === id ? ({ ...node, ...patch } as GraphNode) : node,
      ),
    );
  }

  function nextNodeId(kind: GraphNode["kind"]) {
    const prefix = kind === "request" ? "request" : "condition";
    let index = 1;
    while (nodes.some((node) => node.id === `${prefix}_${index}`)) index++;
    return `${prefix}_${index}`;
  }

  function addNode(kind: GraphNode["kind"]) {
    if (nodes.length >= 20) return;
    const id = nextNodeId(kind);
    const previous = nodes.at(-1);
    const added: GraphNode =
      kind === "request"
        ? {
            id,
            kind,
            flowId: flows[0]?.id ?? flow.id,
            label: "Nueva solicitud",
          }
        : {
            id,
            kind,
            label: "Nueva condición",
            left: "trigger.id",
            operator: "eq",
            right: "",
          };
    const updated = [...nodes];
    if (
      previous &&
      !previous.next &&
      (previous.kind !== "condition" || !previous.otherwise)
    )
      updated[updated.length - 1] = { ...previous, next: id };
    commitGraph([...updated, added]);
    setSelectedNodeId(id);
    setCreatedId("");
  }

  function moveNode(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= nodes.length) return;
    const reordered = [...nodes];
    [reordered[index], reordered[target]] = [
      reordered[target]!,
      reordered[index]!,
    ];
    const isLinear = nodes.every(
      (node, position) =>
        (node.kind !== "condition" || !node.otherwise) &&
        node.next === nodes[position + 1]?.id,
    );
    const candidate = isLinear
      ? reordered.map((node, position) => ({
          ...node,
          next: reordered[position + 1]?.id,
        }))
      : reordered;
    const validation = validateGraph(candidate);
    if (validation) {
      setNotice(`No se puede reordenar sin romper las rutas: ${validation}`);
      return;
    }
    commitGraph(candidate);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || busy || working || createdId) return;
    const sourceId = String(active.id).replace(/^map:/, "");
    const target = String(over.id).replace(/^map:/, "");
    if (target.startsWith("route:")) {
      const [, nodeId, branch] = target.split(":");
      if (!nodeId || (branch !== "next" && branch !== "otherwise")) return;
      const destination = nodes.find((node) => node.id === sourceId);
      const owner = nodes.find((node) => node.id === nodeId);
      if (!destination || !owner || destination.id === owner.id) return;
      if (branch === "otherwise" && owner.kind !== "condition") return;
      updateNode(owner.id, { [branch]: destination.id });
      setNotice(
        `${branch === "otherwise" ? "Si no" : "Siguiente"} de ${owner.label} conectada con ${destination.label}.`,
      );
      return;
    }
    const from = nodes.findIndex((node) => node.id === sourceId);
    const to = nodes.findIndex((node) => node.id === target);
    if (from < 0 || to < 0 || from === to) return;
    const reordered = [...nodes];
    const [item] = reordered.splice(from, 1);
    if (!item) return;
    reordered.splice(to, 0, item);
    const isLinear = nodes.every(
      (node, position) =>
        (node.kind !== "condition" || !node.otherwise) &&
        node.next === nodes[position + 1]?.id,
    );
    const candidate = isLinear
      ? reordered.map((node, position) => ({
          ...node,
          next: reordered[position + 1]?.id,
        }))
      : reordered;
    const error = validateGraph(candidate);
    if (error) {
      setNotice(`No se puede reordenar sin romper las rutas: ${error}`);
      return;
    }
    commitGraph(candidate);
    setNotice("Se actualizó el orden de los pasos.");
  }

  function removeNode(id: string) {
    const removed = nodes.find((node) => node.id === id);
    if (!removed) return;
    const targets = [
      removed.next,
      ...(removed.kind === "condition" ? [removed.otherwise] : []),
    ].filter((target): target is string => !!target);
    if (targets.length > 1) {
      setNotice(
        "Desconecta o simplifica las dos rutas de esta condición antes de eliminarla.",
      );
      return;
    }
    const remaining = nodes.filter((node) => node.id !== id);
    commitGraph(
      remaining.map((node) => {
        const next = node.next === id ? targets[0] : node.next;
        if (node.kind === "request")
          return { ...node, ...(next ? { next } : { next: undefined }) };
        const otherwise = node.otherwise === id ? targets[0] : node.otherwise;
        return {
          ...node,
          ...(next ? { next } : { next: undefined }),
          ...(otherwise ? { otherwise } : { otherwise: undefined }),
        };
      }),
    );
    setSelectedNodeId(remaining[0]?.id ?? "");
    setCreatedId("");
  }

  const [review, setReview] = useState<{
    original: GraphNode[];
    proposal: GraphNode[];
  }>();
  const candidate = review?.original === nodes ? review.proposal : undefined;
  const [sampleTrigger, setSampleTrigger] = useState(
    '{"id":"demo","status":"ready"}',
  );
  const [simulation, setSimulation] = useState<{
    nodes: GraphNode[];
    versions: string;
    results: PreviewResult[];
    route: PreviewRoute;
  }>();
  const tested =
    simulation?.nodes === (candidate ?? nodes) ? simulation : undefined;
  function approve() {
    if (!candidate) return;
    const proposal = candidate;
    setReview(undefined);
    setInstruction("");
    commitGraph(proposal);
    setSelectedNodeId(proposal[0]?.id ?? "");
    setPinnedInputs([]);
    setCreatedId("");
    setNotice(
      "Propuesta recibida. Revisa las rutas antes de crear el borrador.",
    );
  }
  async function propose(repair = false) {
    if ((!repair && !instruction.trim()) || busy || createdId) return;
    setBusy(true);
    setNotice("");
    try {
      const controller = new AbortController();
      pending.current = controller;
      const answer = await requestSelectionAI(assistantApi, {
        signal: controller.signal,
        text: JSON.stringify({
          flows: flows.map(({ id, name }) => ({
            id,
            name: redactKnownValues(name, flow),
          })),
          request: repair
            ? "Corrige la secuencia con los resultados de simulación. Conserva la intención original y todos los pasos necesarios."
            : redactKnownValues(instruction.trim().slice(0, 1000), flow),
          ...(repair
            ? { simulation: tested?.results, route: tested?.route }
            : {}),
          currentGraph: (repair && candidate ? candidate : nodes).map(
            (node) => ({
              id: node.id,
              kind: node.kind,
              ...(node.kind === "request" ? { flowId: node.flowId } : {}),
              ...(node.kind === "condition"
                ? {
                    left: redactKnownValues(node.left, flow),
                    operator: node.operator,
                    hasComparisonValue: node.operator !== "empty",
                  }
                : {}),
              ...(node.next ? { next: node.next } : {}),
              ...(node.kind === "condition" && node.otherwise
                ? { otherwise: node.otherwise }
                : {}),
            }),
          ),
        }),
        instruction:
          'Refina el workflow actual según la nueva instrucción y devuelve JSON estricto: {"nodes":[...]}. Conserva las partes no afectadas. Las condiciones existentes omiten sus valores. Para mantener el mismo valor usa right="__KEEP__" con el mismo id, left y operator. Un nodo request tiene solo id, kind="request", flowId conocido, label opcional y next opcional. Un nodo condition tiene solo id, kind="condition", label opcional, left, operator (eq|neq|contains|empty), right, next opcional, otherwise opcional. Usa solo IDs conocidos, referencias estructurales y valores genéricos. El grafo debe ser alcanzable, acíclico y tener como máximo 20 nodos. No incluyas datos de solicitudes ni campos adicionales. Si no puedes describir ramas, puedes devolver el formato alternativo de array JSON de flowIds conocidos.',
      });
      if (controller.signal.aborted) return;
      const proposal = parseGraphProposal(answer, flows).map((node) => {
        // Private comparison values stay local. Retain them when refining the same predicate.
        const previous = (repair && candidate ? candidate : nodes).find(
          (old) => old.id === node.id,
        );
        if (
          previous?.kind === "condition" &&
          node.kind === "condition" &&
          node.left === previous.left &&
          node.operator === previous.operator &&
          node.right === "__KEEP__"
        )
          return { ...node, right: previous.right };
        return node;
      });
      if (
        proposal.some(
          (node) => node.kind === "condition" && node.right === "__KEEP__",
        )
      )
        throw new Error("Revisa el valor de la condición antes de continuar.");
      setReview({ original: nodes, proposal });
      setNotice("");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo generar la propuesta.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveDraft(preview = false) {
    const graph = preview && candidate ? candidate : nodes;
    if (
      (!preview && (!draftName.trim() || candidate)) ||
      validateGraph(graph) ||
      busy
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      const controller = new AbortController();
      pending.current = controller;
      const requestNodes = graph.filter(
        (node): node is Extract<GraphNode, { kind: "request" }> =>
          node.kind === "request",
      );
      const { actions } = await apiClient.get<{
        actions: { flowId: string; versionId: string; inputs: string[] }[];
      }>(
        "/v1/savia-request/api/connectors/catalog?tenant=" +
          encodeURIComponent(tenant),
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const pinned = requestNodes.map((node) => {
        const action = actions.find((a) => a.flowId === node.flowId);
        if (!action)
          throw Error(
            "Publica la solicitud o revisa los permisos de " + node.label + ".",
          );
        return [
          node.flowId,
          {
            id: action.versionId,
            input: Object.fromEntries(action.inputs.map((key) => [key, ""])),
          },
        ] as const;
      });
      const definition = buildNativeDefinition(
        graph,
        requestNodes.map((node) => ({ id: node.flowId })),
        Object.fromEntries(pinned),
      );
      const versions = JSON.stringify(
        pinned.map(([flowId, v]) => [flowId, v.id]),
      );
      if (preview) {
        let trigger: Record<string, unknown>;
        try {
          trigger = JSON.parse(sampleTrigger);
          if (!trigger || typeof trigger !== "object" || Array.isArray(trigger))
            throw Error();
        } catch {
          throw Error("Usa un objeto JSON para el evento de prueba.");
        }
        const results: PreviewResult[] = [];
        for (const node of definition.nodes) {
          if (node.type !== "savia_request") continue;
          const result = await apiClient.post<{
            success: boolean;
            httpStatus?: number;
          }>(
            "/v1/savia-request/api/flows/" +
              encodeURIComponent(node.flowId) +
              "/versions/" +
              encodeURIComponent(node.versionId) +
              "/preview?tenant=" +
              encodeURIComponent(tenant),
            {},
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          results.push({
            id: node.id,
            success: result.success === true,
            ...(Number.isInteger(result.httpStatus)
              ? { httpStatus: result.httpStatus }
              : {}),
          });
        }
        if (!results.length) throw Error("Añade una solicitud para simular.");
        setSimulation({
          nodes: graph,
          versions,
          results,
          route: previewRoute(definition, results, trigger),
        });
        return;
      }
      if (tested && tested.versions !== versions)
        throw Error(
          "Cambió una versión. Repite la simulación antes de guardar.",
        );
      const organizationId = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
      if (!organizationId)
        throw new Error("No se pudo identificar la organización de Studio.");
      const created = await apiClient.post<{ data: { id: string } }>(
        `/v1/studio/${organizationId}/api/workflows`,
        { name: draftName.trim(), definition },
      );
      setPinnedInputs(
        definition.nodes.flatMap((n) =>
          n.type === "savia_request"
            ? [
                {
                  name: n.flowId,
                  version: n.versionId,
                  keys: Object.entries(n.input).flatMap(([key, value]) =>
                    value && typeof value === "object" && "ref" in value
                      ? [key + " ← " + value.ref]
                      : [],
                  ),
                },
              ]
            : [],
        ),
      );
      setCreatedId(created.data.id);
      setNotice(
        `Borrador guardado en Savia Studio (${created.data.id}). Revisa allí el gráfico antes de publicarlo.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo guardar el borrador.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragEnd={handleDragEnd}
    >
      <section
        ref={focus.root}
        className={
          focus.expanded
            ? "fixed inset-0 z-[80] grid content-start gap-3 overflow-auto overscroll-contain bg-background p-3 text-sm sm:p-6"
            : "grid min-w-0 gap-4 text-sm"
        }
      >
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="inline-flex items-center gap-2 text-base font-semibold">
            <Workflow aria-hidden className="size-4 text-primary" />
            Diseñar en Savia Flows
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                busy || savingLayout || working || !!validation || !!candidate
              }
              onClick={saveCanvas}
            >
              Guardar lienzo
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || savingLayout || working || !!createdId}
              onClick={restoreCanvas}
            >
              Abrir lienzo
            </Button>
            <Button
              ref={focus.toggle}
              type="button"
              size="sm"
              aria-pressed={focus.expanded}
              onClick={() => focus.setExpanded((v) => !v)}
            >
              {focus.expanded
                ? "Salir de pantalla completa"
                : "Pantalla completa"}
            </Button>
          </div>
          <a
            className={
              focus.expanded
                ? "hidden"
                : "inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
            }
            href={workflowHref(tenant)}
          >
            Ver workflows existentes
            <ArrowUpRight aria-hidden className="size-4" />
          </a>
        </header>
        {canvasMessage && (
          <p role="status" className="text-xs text-muted-foreground">
            {canvasMessage}
          </p>
        )}
        <p
          hidden={focus.expanded}
          className="max-w-prose text-muted-foreground"
        >
          Diseña la secuencia, pruébala y guarda un borrador para revisarlo en
          Savia Flows.
        </p>
        <div
          className={
            focus.expanded
              ? "grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,32%)]"
              : "grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          }
        >
          <div className="grid min-w-0 content-start gap-2 self-start lg:sticky lg:top-16 lg:max-h-[calc(100dvh-5rem)] lg:overflow-auto lg:p-1">
            <details
              key={String(focus.expanded)}
              open={!focus.expanded}
              className="group/ai min-w-0"
            >
              <summary className="mb-2 cursor-pointer font-medium text-primary">
                Diseñar con IA
              </summary>
              <div className="grid min-w-0 gap-2">
                <label>
                  ¿Qué debe hacer la integración?
                  <textarea
                    placeholder="Consulta un pedido y revisa su estado"
                    className="mt-2 block min-h-24 w-full rounded-md border bg-background p-3"
                    maxLength={1000}
                    value={instruction}
                    disabled={busy || working || !!createdId}
                    onChange={(e) => setInstruction(e.target.value)}
                  />
                </label>
                <RequestHelp
                  label="Qué comparte la IA"
                  children="La IA recibe tu instrucción, los nombres e identificadores de las solicitudes y las rutas del gráfico. Omite datos sensibles."
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    working || busy || !!createdId || !instruction.trim()
                  }
                  onClick={() => void propose()}
                >
                  <Sparkles aria-hidden />
                  Proponer gráfico
                </Button>
              </div>
            </details>
            {candidate && (
              <div
                className="grid gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3"
                aria-label="Propuesta pendiente"
                role="region"
              >
                <strong>Revisar propuesta</strong>
                <ol className="grid gap-1">
                  {candidate.map((node, i) => (
                    <li key={node.id} className="break-words">
                      {i + 1}. {node.label} ·{" "}
                      {node.kind === "request"
                        ? flows.find((f) => f.id === node.flowId)?.name
                        : node.left +
                          " " +
                          node.operator +
                          " " +
                          node.right}{" "}
                      → {node.next ?? "Fin"}
                      {node.kind === "condition"
                        ? " / " + (node.otherwise ?? "Fin")
                        : ""}
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || working}
                    type="button"
                    onClick={approve}
                  >
                    Aplicar al lienzo
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="ghost"
                    onClick={() => setReview(undefined)}
                  >
                    Descartar propuesta
                  </Button>
                </div>
              </div>
            )}
            {(candidate ?? nodes).some((n) => n.kind === "condition") && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  Evento de prueba para las condiciones
                </summary>
                <label className="grid gap-1 py-2">
                  JSON del evento simulado
                  <textarea
                    className="rounded-md border bg-background p-2 font-mono text-xs"
                    maxLength={4000}
                    value={sampleTrigger}
                    disabled={busy}
                    onChange={(e) => {
                      setSampleTrigger(e.target.value);
                      setSimulation(undefined);
                    }}
                  />
                </label>
                <p className="text-xs text-muted-foreground">
                  Solo se evalúa en este navegador. Usa datos ficticios.
                </p>
              </details>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={
                  working ||
                  busy ||
                  !!createdId ||
                  !!validateGraph(candidate ?? nodes)
                }
                onClick={() => void saveDraft(true)}
              >
                Simular integración
              </Button>
              {(tested?.route.stoppedAt ||
                tested?.results.some((row) => !row.success)) && (
                <Button
                  type="button"
                  disabled={working || busy || !!createdId}
                  variant="outline"
                  onClick={() => void propose(true)}
                >
                  Proponer corrección
                </Button>
              )}
            </div>
            {tested && (
              <div
                role="status"
                className="grid gap-1 rounded-md bg-muted/50 p-2 text-xs"
              >
                <strong>Simulación por solicitud</strong>Se validaron las rutas
                y se probaron todas las solicitudes con entradas sintéticas.
                <p className="break-words">
                  Ruta simulada · {tested.route.visited.join(" → ")}
                </p>
                {tested.route.stoppedAt && (
                  <p>
                    Se detuvo en {tested.route.stoppedAt}.{" "}
                    {tested.route.missingInput
                      ? "Revisa el evento y las referencias. El simulador no expone cuerpos de respuesta."
                      : ""}
                  </p>
                )}
                {tested.results.map((row) => (
                  <p key={row.id}>
                    {row.id} · {row.success ? "Correcta" : "Fallida"}{" "}
                    {row.httpStatus ? "HTTP " + row.httpStatus : ""}
                  </p>
                ))}
              </div>
            )}
            {(nodes.length > 1 || focus.expanded) && (
              <IntegrationGraphMap
                key={layout.revision}
                initialPositions={layout.points}
                onPositions={recordPositions}
                onLayoutChange={markLayoutChanged}
                expanded={focus.expanded}
                nodes={nodes}
                dragEnabled={!working && !busy && !createdId}
                selectedNodeId={selectedNodeId}
                onJump={(index) => {
                  const node = nodes[index];
                  if (node) {
                    if (node.id === selectedNodeId) {
                      const selected = list.current?.children[index] as
                        HTMLElement | undefined;
                      const field = selected?.querySelector<HTMLInputElement>(
                        "input:not(:disabled)",
                      );
                      (field ?? selected)?.focus({ preventScroll: true });
                    } else {
                      focusSelectedNode.current = true;
                      setSelectedNodeId(node.id);
                    }
                  }
                }}
              />
            )}
          </div>
          <div className="grid min-w-0 content-start gap-3 [&_button]:justify-self-start">
            <div className="flex items-center gap-2">
              <h4 className="font-medium">Secuencia del borrador</h4>
              <RequestHelp label="Cómo conectar los pasos">
                Elige el destino en Siguiente o Si no. Puedes usar el teclado o
                la pantalla táctil. Deshacer y Rehacer incluyen propiedades,
                conexiones y orden.
              </RequestHelp>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={working || busy || !!createdId || nodes.length >= 20}
                onClick={() => addNode("request")}
              >
                Añadir solicitud
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={working || busy || !!createdId || nodes.length >= 20}
                onClick={() => addNode("condition")}
              >
                Añadir condición
              </Button>
              {undoHistory.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={working || busy || !!createdId}
                  onClick={undoGraph}
                >
                  Deshacer cambio
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={working || busy || !!createdId || !redoHistory.length}
                onClick={redoGraph}
              >
                Rehacer
              </Button>
            </div>
            {validation && (
              <p role="alert" className="text-destructive">
                {validation}
              </p>
            )}
            <ol
              ref={list}
              aria-label="Nodos del workflow"
              className="grid max-h-[62dvh] gap-2 overflow-y-auto pl-10 pr-1 py-1"
            >
              <SortableContext
                items={nodes.map((node) => node.id)}
                strategy={verticalListSortingStrategy}
              >
                {nodes.map((node, index) => {
                  const title =
                    node.kind === "request"
                      ? (flows.find((f) => f.id === node.flowId)?.name ??
                        node.label)
                      : node.label;
                  return (
                    <SortableGraphNode
                      key={node.id}
                      id={node.id}
                      index={index}
                      title={title}
                      disabled={working || busy || !!createdId}
                      selected={selectedNodeId === node.id}
                      onSelect={() => setSelectedNodeId(node.id)}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute -left-[2.15rem] top-3 grid size-6 place-items-center rounded-full border bg-background text-xs font-semibold text-primary"
                      >
                        {index + 1}
                      </span>
                      <div className="flex min-w-0 items-start gap-2">
                        <button
                          type="button"
                          aria-current={
                            selectedNodeId === node.id ? "step" : undefined
                          }
                          aria-label={`Seleccionar paso ${index + 1}: ${title}`}
                          onClick={() => setSelectedNodeId(node.id)}
                          onKeyDown={(event) => {
                            if (
                              event.key !== "ArrowDown" &&
                              event.key !== "ArrowUp"
                            )
                              return;
                            event.preventDefault();
                            const nextIndex =
                              (index +
                                (event.key === "ArrowDown" ? 1 : -1) +
                                nodes.length) %
                              nodes.length;
                            const nextNode = nodes[nextIndex]!;
                            if (nextNode.id === selectedNodeId) {
                              const selected = list.current?.children[
                                nextIndex
                              ] as HTMLElement | undefined;
                              const field =
                                selected?.querySelector<HTMLInputElement>(
                                  "input:not(:disabled)",
                                );
                              (field ?? selected)?.focus({
                                preventScroll: true,
                              });
                            } else {
                              focusSelectedNode.current = true;
                              setSelectedNodeId(nextNode.id);
                            }
                          }}
                          className="flex min-w-0 items-start gap-2 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {node.kind === "request" ? (
                            <PlugZap
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0 text-primary"
                            />
                          ) : (
                            <GitBranch
                              aria-hidden="true"
                              className="mt-0.5 size-4 shrink-0 text-primary"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium">{title}</p>
                            <p className="mt-1 font-mono text-xs text-muted-foreground">
                              {node.id}
                            </p>
                          </div>
                        </button>
                      </div>
                      {selectedNodeId === node.id && (
                        <>
                          <div
                            className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2 [&_label]:min-w-0 [&_select]:w-full"
                            aria-label={`Propiedades del paso ${index + 1}`}
                          >
                            <label className="grid gap-1">
                              Nombre del paso
                              <Input
                                aria-label={`Nombre del paso ${index + 1}`}
                                value={node.label}
                                disabled={working || busy || !!createdId}
                                maxLength={100}
                                onChange={(event) =>
                                  updateNode(node.id, {
                                    label: event.target.value,
                                  })
                                }
                              />
                            </label>
                            {node.kind === "request" ? (
                              <label className="grid gap-1">
                                Solicitud
                                <select
                                  aria-label={`Solicitud del paso ${index + 1}`}
                                  className="h-9 min-w-0 rounded-md border bg-background px-3"
                                  value={node.flowId}
                                  disabled={working || busy || !!createdId}
                                  onChange={(event) =>
                                    updateNode(node.id, {
                                      flowId: event.target.value,
                                      label:
                                        flows.find(
                                          (item) =>
                                            item.id === event.target.value,
                                        )?.name ?? node.label,
                                    })
                                  }
                                >
                                  {flows.map((item) => (
                                    <option key={item.id} value={item.id}>
                                      {item.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : (
                              <>
                                <label className="grid gap-1">
                                  Campo de entrada
                                  <Input
                                    aria-label={`Campo de entrada del paso ${index + 1}`}
                                    value={node.left}
                                    disabled={working || busy || !!createdId}
                                    maxLength={250}
                                    onChange={(event) =>
                                      updateNode(node.id, {
                                        left: event.target.value,
                                      })
                                    }
                                  />
                                </label>
                                <label className="grid gap-1">
                                  Operador
                                  <select
                                    aria-label={`Operador del paso ${index + 1}`}
                                    className="h-9 min-w-0 rounded-md border bg-background px-3"
                                    value={node.operator}
                                    disabled={working || busy || !!createdId}
                                    onChange={(event) =>
                                      updateNode(node.id, {
                                        operator: event.target
                                          .value as typeof node.operator,
                                      })
                                    }
                                  >
                                    {Object.entries(conditionOperator).map(
                                      ([value, label]) => (
                                        <option key={value} value={value}>
                                          {label}
                                        </option>
                                      ),
                                    )}
                                  </select>
                                </label>
                                <label className="grid gap-1">
                                  Valor
                                  <Input
                                    aria-label={`Valor del paso ${index + 1}`}
                                    value={node.right}
                                    disabled={
                                      node.operator === "empty" ||
                                      working ||
                                      busy ||
                                      !!createdId
                                    }
                                    maxLength={4000}
                                    onChange={(event) =>
                                      updateNode(node.id, {
                                        right: event.target.value,
                                      })
                                    }
                                  />
                                </label>
                              </>
                            )}
                            <label className="grid gap-1">
                              Siguiente
                              <select
                                aria-label={`Siguiente del paso ${index + 1}`}
                                className="h-9 min-w-0 rounded-md border bg-background px-3"
                                value={node.next ?? ""}
                                disabled={working || busy || !!createdId}
                                onChange={(event) =>
                                  updateNode(node.id, {
                                    next: event.target.value || undefined,
                                  })
                                }
                              >
                                <option value="">Fin</option>
                                {nodes
                                  .filter(
                                    (candidate) => candidate.id !== node.id,
                                  )
                                  .map((candidate) => (
                                    <option
                                      key={candidate.id}
                                      value={candidate.id}
                                    >
                                      {candidate.id} · {candidate.label}
                                    </option>
                                  ))}
                              </select>
                            </label>
                            {node.kind === "condition" && (
                              <label className="grid gap-1">
                                Si no
                                <select
                                  aria-label={`Si no del paso ${index + 1}`}
                                  className="h-9 min-w-0 rounded-md border bg-background px-3"
                                  value={node.otherwise ?? ""}
                                  disabled={working || busy || !!createdId}
                                  onChange={(event) =>
                                    updateNode(node.id, {
                                      otherwise:
                                        event.target.value || undefined,
                                    })
                                  }
                                >
                                  <option value="">Fin</option>
                                  {nodes
                                    .filter(
                                      (candidate) => candidate.id !== node.id,
                                    )
                                    .map((candidate) => (
                                      <option
                                        key={candidate.id}
                                        value={candidate.id}
                                      >
                                        {candidate.id} · {candidate.label}
                                      </option>
                                    ))}
                                </select>
                              </label>
                            )}
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                working || busy || !!createdId || index === 0
                              }
                              onClick={() => moveNode(index, -1)}
                            >
                              Subir paso {index + 1}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                working ||
                                busy ||
                                !!createdId ||
                                index === nodes.length - 1
                              }
                              onClick={() => moveNode(index, 1)}
                            >
                              Bajar paso {index + 1}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                working ||
                                busy ||
                                !!createdId ||
                                nodes.length <= 1
                              }
                              onClick={() => removeNode(node.id)}
                            >
                              Eliminar paso {index + 1}
                            </Button>
                            {node.kind === "condition" ? (
                              <>
                                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-sm bg-muted px-2 py-1 text-xs">
                                  <ArrowRight
                                    aria-hidden="true"
                                    className="size-3 shrink-0"
                                  />
                                  <span className="font-medium">
                                    Si se cumple
                                  </span>
                                  <span className="text-muted-foreground">
                                    → {destinations(node.next)}
                                  </span>
                                </span>
                                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-sm bg-muted px-2 py-1 text-xs">
                                  <ArrowRight
                                    aria-hidden="true"
                                    className="size-3 shrink-0"
                                  />
                                  <span className="font-medium">Si no</span>
                                  <span className="text-muted-foreground">
                                    → {destinations(node.otherwise)}
                                  </span>
                                </span>
                              </>
                            ) : (
                              <span className="inline-flex min-w-0 items-center gap-1.5 rounded-sm bg-muted px-2 py-1 text-xs">
                                <ArrowRight
                                  aria-hidden="true"
                                  className="size-3 shrink-0"
                                />
                                <span className="font-medium">Siguiente</span>
                                <span className="text-muted-foreground">
                                  → {destinations(node.next)}
                                </span>
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </SortableGraphNode>
                  );
                })}
              </SortableContext>
            </ol>
            <label>
              Nombre del workflow
              <Input
                value={draftName}
                disabled={busy || !!createdId}
                onChange={(e) => setDraftName(e.target.value)}
              />
            </label>
            {notice && (
              <p role="status" className="break-words">
                {notice}
              </p>
            )}
            {createdId && (
              <details className="min-w-0 text-sm">
                <summary className="cursor-pointer font-medium">
                  Versiones y entradas del borrador
                </summary>
                {pinnedInputs.map((row, index) => (
                  <div key={index} className="mt-2 break-all">
                    <p>
                      {row.name} · {row.version}
                    </p>
                    {row.keys.map((key) => (
                      <p key={key} className="font-mono text-xs">
                        {key}
                      </p>
                    ))}
                  </div>
                ))}
              </details>
            )}
            {createdId ? (
              <a
                className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground"
                href={workflowHref(tenant, createdId)}
              >
                Abrir el borrador en Savia Flows
              </a>
            ) : (
              <Button
                type="button"
                disabled={
                  working ||
                  busy ||
                  !!candidate ||
                  !draftName.trim() ||
                  !!validation
                }
                onClick={() => void saveDraft()}
              >
                Guardar borrador en Studio
              </Button>
            )}
          </div>
        </div>
      </section>
    </DndContext>
  );
}

function SortableGraphNode({
  id,
  index,
  title,
  disabled,
  selected,
  onSelect,
  children,
}: {
  id: string;
  index: number;
  title: string;
  disabled: boolean;
  selected: boolean;
  onSelect(): void;
  children: React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      tabIndex={-1}
      aria-label={`Paso ${index + 1}: ${title}`}
      className={`relative min-w-0 break-words rounded-md border bg-card p-3 shadow-sm [overflow-wrap:anywhere] before:absolute before:-left-[1.7rem] before:top-5 before:h-px before:w-4 before:bg-border ${selected ? "border-primary ring-1 ring-primary/30" : ""} ${isDragging ? "z-10 opacity-60" : ""}`}
    >
      <div className="mb-2 flex justify-end">
        <button
          ref={setActivatorNodeRef}
          type="button"
          aria-label={`Arrastrar paso ${index + 1} para cambiar el orden`}
          className="touch-none cursor-grab rounded border px-2 py-1 text-xs text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          disabled={disabled}
          {...attributes}
          {...listeners}
        >
          Mover
        </button>
      </div>
      {children}
    </li>
  );
}
