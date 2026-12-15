import { NewRequestDialog } from "./new-request-button";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { useLocation } from "react-router-dom";
import {
  ChevronRight,
  FileCode2,
  CheckCircle2,
  CircleX,
  Clock3,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  KeyRound,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { SidebarFlowsSkeleton } from "@/components/admin/page-skeletons";
import { useSaviaRequestWorkspace } from "./savia-request-provider";
import { SaviaRequestBundleRow } from "./savia-request-bundle-row";
import { DeleteDialog, useDeleteConfirmation } from "./editor/delete-dialog";
import type { FlowSummary } from "./types";

type FolderNode = {
  name: string;
  path: string;
  children: FolderNode[];
  flows: FlowSummary[];
};

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

function matchesQuery(value: string, terms: string[]) {
  if (!terms.length) return true;
  const normalized = normalize(value);
  return terms.every((term) => normalized.includes(term));
}

function countTreeFolders(node: FolderNode): number {
  return node.children.reduce(
    (count, child) => count + 1 + countTreeFolders(child),
    0,
  );
}

function buildTree(folders: string[], flows: FlowSummary[]) {
  const nodes = new Map<string, FolderNode>();
  const root: FolderNode = { name: "", path: "", children: [], flows: [] };
  nodes.set("", root);

  for (const path of [
    ...folders,
    ...flows.map((flow) => flow.folderPath ?? ""),
  ]) {
    if (!path) continue;
    const parts = path.split("/").filter(Boolean);
    let parent = root;
    let currentPath = "";
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let node = nodes.get(currentPath);
      if (!node) {
        node = { name: part, path: currentPath, children: [], flows: [] };
        nodes.set(currentPath, node);
        parent.children.push(node);
      }
      parent = node;
    }
  }

  for (const flow of flows) {
    nodes.get(flow.folderPath ?? "")?.flows.push(flow);
  }

  const sortNode = (node: FolderNode) => {
    node.children.sort((left, right) => left.name.localeCompare(right.name));
    node.flows.sort((left, right) => left.name.localeCompare(right.name));
    node.children.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

function pathAncestors(path?: string) {
  if (!path) return [];
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

export function SaviaRequestSidebar({
  nested = false,
  onNavigate,
}: {
  nested?: boolean;
  onNavigate?(): void;
}) {
  const location = useLocation();
  const {
    active,
    api,
    busy,
    error,
    flow,
    flows,
    folders,
    refreshNavigation,
    selectFlow,
    updateDraft,
    openSecrets,
    view,
  } = useSaviaRequestWorkspace();
  const sessionGeneration = useSessionGeneration();
  const folderScope = useMemo(
    () => ({ api, sessionGeneration }),
    [api, sessionGeneration],
  );
  const currentFolderScope = useRef<typeof folderScope | null>(null);
  const currentWorkspace = useRef<{
    scope: typeof folderScope;
    flow: typeof flow;
  } | null>(null);
  const draggedFlowId = useRef<string | null>(null);
  const [moveStatus, setMoveStatus] = useState("");
  type PendingMove = {
    scope: typeof folderScope;
    id: string;
    destination: string;
    name: string;
    sourceFlowId: string | null;
    armed: boolean;
  };
  const [pendingMove, setPendingMove] = useState<PendingMove>();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  type FolderForm = {
    scope: typeof folderScope;
    path: string;
    saved: boolean;
    pending: boolean;
    error?: string;
  };
  const [folderForm, setFolderForm] = useState<FolderForm>();
  const [requestTarget, setRequestTarget] = useState<{
    scope: typeof folderScope;
    path: string;
  }>();
  const openRequest = (path: string) =>
    setRequestTarget({ scope: folderScope, path });
  const form = folderForm?.scope === folderScope ? folderForm : undefined;
  const { deletion, confirmDeletion, closeDeletion } = useDeleteConfirmation(
    api,
    active,
  );
  const normalizedQuery = normalize(query.trim());
  const queryTerms = useMemo(
    () => normalizedQuery.split(/\s+/).filter(Boolean),
    [normalizedQuery],
  );
  const filteredFlows = useMemo(
    () =>
      queryTerms.length
        ? flows.filter((candidate) =>
            matchesQuery(
              [
                candidate.name,
                candidate.id,
                candidate.folderPath,
                ...candidate.steps.map((step) => `${step.method} ${step.name}`),
              ].join(" "),
              queryTerms,
            ),
          )
        : flows,
    [flows, queryTerms],
  );
  const visibleFolders = useMemo(
    () =>
      queryTerms.length === 0
        ? folders
        : folders.filter((path) => matchesQuery(path, queryTerms)),
    [folders, queryTerms],
  );
  const tree = useMemo(
    () => buildTree(visibleFolders, filteredFlows),
    [filteredFlows, visibleFolders],
  );
  const resultFolderCount = normalizedQuery ? countTreeFolders(tree) : 0;

  useLayoutEffect(() => {
    currentFolderScope.current = folderScope;
    currentWorkspace.current = { scope: folderScope, flow };
    setRequestTarget(undefined);
    setFolderForm(undefined);
    setPendingMove(undefined);
    setQuery("");
    setExpanded(new Set());
    return () => {
      currentFolderScope.current = null;
      currentWorkspace.current = null;
      draggedFlowId.current = null;
    };
  }, [folderScope]);

  useLayoutEffect(() => {
    currentWorkspace.current = { scope: folderScope, flow };
  }, [flow, folderScope]);

  useEffect(() => {
    if (!flow) return;
    setExpanded((current) => {
      const next = new Set(current);
      for (const path of pathAncestors(flow.folderPath)) next.add(path);
      return next;
    });
  }, [flow]);

  useEffect(() => {
    if (!pendingMove?.armed) return;
    const isCurrent =
      pendingMove.scope === folderScope &&
      currentFolderScope.current === folderScope &&
      sessionGeneration === getSessionGeneration();
    if (!isCurrent) {
      setPendingMove(undefined);
      return;
    }
    if (flow?.id === pendingMove.id && !busy) {
      updateDraft({
        ...flow,
        folderPath: pendingMove.destination || undefined,
      });
      setMoveStatus(
        `Se movió «${pendingMove.name}» a ${pendingMove.destination ? `«${pendingMove.destination}»` : "la raíz"}. Guarda los cambios del flow para conservarlo.`,
      );
      setPendingMove(undefined);
      return;
    }
    const params = new URLSearchParams(location.search);
    const routeFlowId = params.get("flow");
    const routeView = params.get("view");
    if (
      !busy &&
      (error ||
        (routeFlowId !== pendingMove.id &&
          routeFlowId !== pendingMove.sourceFlowId) ||
        (routeView && routeView !== "flow"))
    )
      setPendingMove(undefined);
  }, [
    busy,
    error,
    flow,
    folderScope,
    location.search,
    pendingMove,
    sessionGeneration,
    updateDraft,
  ]);

  if (!active) return null;

  const select = async (id: string) => {
    await selectFlow(id, 0);
    onNavigate?.();
  };
  const openSecretsScreen = () => {
    openSecrets();
    onNavigate?.();
  };
  const toggle = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const moveFlow = async (id: string, destination: string) => {
    const isCurrent = () =>
      currentFolderScope.current === folderScope &&
      sessionGeneration === getSessionGeneration();
    if (!isCurrent() || busy) return;
    const candidate = flows.find((item) => item.id === id);
    if (!candidate || (candidate.folderPath ?? "") === destination) return;
    const applyMove = (selected: NonNullable<typeof flow>) => {
      if (!isCurrent() || currentWorkspace.current?.scope !== folderScope)
        return;
      if (currentWorkspace.current.flow?.id !== id || selected.id !== id)
        return;
      updateDraft({ ...selected, folderPath: destination || undefined });
      setMoveStatus(
        `Se movió «${candidate.name}» a ${destination ? `«${destination}»` : "la raíz"}. Guarda los cambios del flow para conservarlo.`,
      );
    };
    const selected = currentWorkspace.current?.flow;
    if (selected?.id === id) {
      if (busy) return;
      applyMove(selected);
      return;
    }
    setPendingMove({
      scope: folderScope,
      id,
      destination,
      name: candidate.name,
      sourceFlowId: new URLSearchParams(location.search).get("flow"),
      armed: false,
    });
    try {
      await selectFlow(id, 0);
      if (!isCurrent()) {
        setPendingMove(undefined);
        return;
      }
      setPendingMove((pending) =>
        pending?.scope === folderScope && pending.id === id
          ? { ...pending, armed: true }
          : pending,
      );
    } catch {
      setPendingMove(undefined);
    }
  };
  const dropOnFolder = (event: DragEvent, path: string) => {
    event.preventDefault();
    event.stopPropagation();
    const id =
      event.dataTransfer.getData("application/x-savia-request-flow") ||
      draggedFlowId.current;
    draggedFlowId.current = null;
    if (id) void moveFlow(id, path);
  };
  const createFolder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const isCurrent = () =>
      currentFolderScope.current === folderScope &&
      sessionGeneration === getSessionGeneration();
    if (!form || busy || form.pending || !isCurrent()) return;
    if (!form.path.trim()) {
      setFolderForm({ ...form, error: "Escribe la ruta de la carpeta." });
      return;
    }
    let attempt: FolderForm = { ...form, pending: true, error: undefined };
    setFolderForm(attempt);
    try {
      if (!attempt.saved) {
        const { path } = await api.createFolder(form.path.trim());
        if (!isCurrent()) return;
        attempt = { ...attempt, path, saved: true };
        setFolderForm(attempt);
      }
      await refreshNavigation();
      if (!isCurrent()) return;
      setExpanded(
        (current) => new Set([...current, ...pathAncestors(attempt.path)]),
      );
      setFolderForm(undefined);
    } catch (exception) {
      if (!isCurrent()) return;
      setFolderForm({
        ...attempt,
        pending: false,
        error: attempt.saved
          ? "La carpeta se creó, pero no pudimos actualizar la lista."
          : exception instanceof Error
            ? exception.message
            : "No pudimos crear la carpeta.",
      });
    }
  };
  const removeFolder = (path: string) => {
    confirmDeletion({
      title: "Eliminar carpeta",
      description: `¿Eliminar la carpeta «${path}»?`,
      run: async (isCurrent) => {
        await api.removeFolder(path);
        await refreshNavigation();
        if (!isCurrent()) return;
        setExpanded(
          (current) =>
            new Set(
              [...current].filter(
                (candidate) =>
                  candidate !== path && !candidate.startsWith(`${path}/`),
              ),
            ),
        );
      },
    });
  };

  return (
    <SidebarGroup
      className={cn(
        "py-2 group-data-[collapsible=icon]:hidden",
        nested ? "border-0 px-0" : "border-sidebar-border/70 border-t",
      )}
    >
      <div
        className={cn(
          "group/flows-header flex h-8 items-center justify-between",
          nested ? "px-1.5" : "px-1",
        )}
      >
        {nested ? (
          <p className="px-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase">
            Flows
          </p>
        ) : (
          <SidebarGroupLabel className="static h-auto px-1 text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground/80 uppercase">
            Flows
          </SidebarGroupLabel>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Nuevo request"
          title="Nuevo request"
          className="ml-auto size-7 opacity-0 transition-opacity group-hover/flows-header:opacity-100 group-focus-within/flows-header:opacity-100 [@media(hover:none)]:opacity-100"
          disabled={busy || form?.pending}
          onClick={() => openRequest(flow?.folderPath || "")}
        >
          <Plus aria-hidden="true" className="size-4" />
        </Button>
        <Button
          aria-label="Crear carpeta"
          title="Crear carpeta"
          className="size-7 opacity-0 transition-opacity group-hover/flows-header:opacity-100 group-focus-within/flows-header:opacity-100 [@media(hover:none)]:opacity-100"
          disabled={busy || form?.pending}
          onClick={() =>
            setFolderForm(
              form ?? {
                scope: folderScope,
                path: "",
                saved: false,
                pending: false,
              },
            )
          }
          size="icon"
          type="button"
          variant="ghost"
        >
          <FolderPlus />
        </Button>
      </div>
      {requestTarget?.scope === folderScope && (
        <NewRequestDialog
          folderPath={requestTarget.path}
          onClose={() => setRequestTarget(undefined)}
          onCreated={() => {
            setRequestTarget(undefined);
            setQuery("");
            onNavigate?.();
          }}
        />
      )}
      <SidebarGroupContent>
        <nav
          aria-label="Flows de Savia Request"
          className={cn(
            "min-h-0 overflow-y-auto",
            nested
              ? "max-h-[min(50vh,32rem)] px-1.5"
              : "max-h-[min(42vh,27rem)] px-2",
          )}
        >
          <div className="group/savia-flow-search relative mb-1.5">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <SidebarInput
              aria-label="Buscar flows"
              aria-describedby="savia-flow-search-status"
              className="h-8 py-1 pr-8 pl-7 text-xs"
              onKeyDown={(event) => {
                if (event.key === "Escape" && query) {
                  event.preventDefault();
                  setQuery("");
                }
              }}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar flows"
              type="search"
              value={query}
            />
            {query ? (
              <Button
                aria-label="Limpiar búsqueda"
                className="absolute top-1/2 right-1 size-6 -translate-y-1/2 text-muted-foreground"
                onClick={() => setQuery("")}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
          <p
            className={
              normalizedQuery
                ? "px-2 py-1 text-xs text-muted-foreground"
                : "sr-only"
            }
            id="savia-flow-search-status"
            role="status"
            aria-live="polite"
          >
            {query.trim()
              ? `${filteredFlows.length} ${filteredFlows.length === 1 ? "flow" : "flows"}, ${resultFolderCount} ${resultFolderCount === 1 ? "carpeta" : "carpetas"}`
              : "Busca por nombre, identificador del flow, carpeta, paso o método HTTP."}
          </p>
          <p aria-live="polite" className="sr-only">
            {moveStatus}
          </p>
          {form ? (
            <form className="mb-2 grid gap-1.5" onSubmit={createFolder}>
              <SidebarInput
                aria-label="Ruta de la carpeta"
                autoFocus
                disabled={busy || form.pending || form.saved}
                onChange={(event) =>
                  setFolderForm({
                    ...form,
                    path: event.target.value,
                    error: undefined,
                  })
                }
                placeholder="Ej.: Cotizaciones/Autos"
                type="text"
                value={form.path}
              />
              {form.error ? (
                <p className="text-xs text-destructive" role="alert">
                  {form.error}
                </p>
              ) : null}
              <div className="flex gap-1.5">
                <Button disabled={busy || form.pending} size="sm" type="submit">
                  {form.saved ? "Actualizar lista" : "Crear"}
                </Button>
                <Button
                  disabled={busy || form.pending}
                  onClick={() => setFolderForm(undefined)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {form.saved ? "Cerrar" : "Cancelar"}
                </Button>
              </div>
            </form>
          ) : null}
          {busy && flows.length === 0 ? (
            <SidebarFlowsSkeleton count={3} />
          ) : error && flows.length === 0 && folders.length === 0 ? (
            <p className="px-2 py-3 text-xs leading-5 text-destructive">
              No pudimos cargar los flows.
            </p>
          ) : tree.flows.length === 0 && tree.children.length === 0 ? (
            <p className="px-2 py-3 text-xs leading-5 text-muted-foreground">
              {query.trim()
                ? "No encontramos resultados. Prueba con otras palabras."
                : "No hay flows todavía."}
            </p>
          ) : (
            <SidebarMenu className="gap-0.5">
              {tree.flows.map((item) => (
                <FlowButton
                  flow={item}
                  key={item.id}
                  onSelect={select}
                  onDragStart={(id) => {
                    draggedFlowId.current = id;
                  }}
                  onDragEnd={() => {
                    draggedFlowId.current = null;
                  }}
                  selected={view === "flow" && flow?.id === item.id}
                />
              ))}
              {tree.children.map((node) => (
                <FolderBranch
                  expanded={expanded}
                  forceExpanded={queryTerms.length > 0}
                  key={node.path}
                  node={node}
                  onNew={busy || form?.pending ? undefined : openRequest}
                  onRemove={removeFolder}
                  onDrop={dropOnFolder}
                  onDragStart={(id) => {
                    draggedFlowId.current = id;
                  }}
                  onDragEnd={() => {
                    draggedFlowId.current = null;
                  }}
                  onSelect={select}
                  onToggle={toggle}
                  selectedFlowId={view === "flow" ? flow?.id : undefined}
                />
              ))}
            </SidebarMenu>
          )}
        </nav>
      </SidebarGroupContent>
      <div
        className={cn(
          "mt-2 border-sidebar-border/70 border-t px-2 pt-2",
          nested && "px-1.5",
        )}
      >
        <SidebarMenu className="gap-0.5">
          <SaviaRequestBundleRow />
          <SidebarMenuItem>
            <SidebarMenuButton
              aria-current={view === "secretos" ? "page" : undefined}
              className="h-8"
              isActive={view === "secretos"}
              onClick={openSecretsScreen}
              type="button"
            >
              <KeyRound />
              <span className="truncate">Secretos</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </div>
      {deletion ? (
        <DeleteDialog action={deletion} onClose={closeDeletion} />
      ) : null}
    </SidebarGroup>
  );
}

function FolderBranch({
  node,
  expanded,
  forceExpanded,
  selectedFlowId,
  onToggle,
  onSelect,
  onNew,
  onRemove,
  onDrop,
  onDragStart,
  onDragEnd,
}: {
  node: FolderNode;
  expanded: Set<string>;
  forceExpanded: boolean;
  selectedFlowId?: string;
  onToggle(path: string): void;
  onSelect(id: string): Promise<void>;
  onNew?: (path: string) => void;
  onRemove(path: string): void;
  onDrop(event: DragEvent, path: string): void;
  onDragStart(id: string): void;
  onDragEnd(): void;
}) {
  const open = forceExpanded || expanded.has(node.path);
  return (
    <SidebarMenuItem>
      <div className="group/folder-row flex items-center">
        <SidebarMenuButton
          aria-expanded={open}
          className="h-8 min-w-0 flex-1"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }}
          onDrop={(event) => onDrop(event, node.path)}
          onClick={() => onToggle(node.path)}
          type="button"
        >
          <ChevronRight
            className={cn(
              "transition-transform duration-200",
              open && "rotate-90",
            )}
          />
          {open ? <FolderOpen /> : <Folder />}
          <span className="truncate">{node.name}</span>
        </SidebarMenuButton>

        <div className="flex shrink-0 opacity-0 transition-opacity group-hover/folder-row:opacity-100 group-focus-within/folder-row:opacity-100 [@media(hover:none)]:opacity-100">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            title="Nuevo request"
            aria-label={`Nuevo request en ${node.path}`}
            disabled={!onNew}
            onClick={() => onNew?.(node.path)}
          >
            <Plus aria-hidden="true" className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            title="Eliminar carpeta"
            aria-label={`Eliminar carpeta ${node.name}`}
            onClick={() => onRemove(node.path)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      {open ? (
        <SidebarMenuSub className="mx-1.5 translate-x-0 px-1.5">
          {node.flows.map((flow) => (
            <FlowButton
              flow={flow}
              key={flow.id}
              onSelect={onSelect}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              selected={selectedFlowId === flow.id}
            />
          ))}
          {node.children.map((child) => (
            <FolderBranch
              expanded={expanded}
              forceExpanded={forceExpanded}
              key={child.path}
              node={child}
              onNew={onNew}
              onRemove={onRemove}
              onDrop={onDrop}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onSelect={onSelect}
              onToggle={onToggle}
              selectedFlowId={selectedFlowId}
            />
          ))}
        </SidebarMenuSub>
      ) : null}
    </SidebarMenuItem>
  );
}

function FlowButton({
  flow,
  selected,
  onSelect,
  onDragStart,
  onDragEnd,
}: {
  flow: FlowSummary;
  selected: boolean;
  onSelect(id: string): Promise<void>;
  onDragStart(id: string): void;
  onDragEnd(): void;
}) {
  const last = flow.lastRun;
  const Icon = !last
    ? FileCode2
    : last.status === "success"
      ? CheckCircle2
      : last.status === "failed"
        ? CircleX
        : Clock3;
  const hint = last
    ? [
        last.mode === "mock" ? "Simulación" : "Real",
        last.status === "success"
          ? "completada"
          : last.status === "failed"
            ? "fallida"
            : last.status === "cancelled"
              ? "cancelada"
              : "en curso",
        new Date(last.createdAt).toLocaleString("es-CO"),
      ].join(" · ")
    : "Sin ejecuciones";
  return (
    <SidebarMenuSubItem>
      <SidebarMenuButton
        title={hint}
        aria-description={hint}
        aria-current={selected ? "page" : undefined}
        className="h-auto min-h-8 py-1.5"
        draggable
        onDragStart={(event) => {
          onDragStart(flow.id);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(
            "application/x-savia-request-flow",
            flow.id,
          );
          event.dataTransfer.setData("text/plain", flow.id);
        }}
        onDragEnd={onDragEnd}
        isActive={selected}
        onClick={() => void onSelect(flow.id)}
        type="button"
      >
        <Icon
          aria-hidden
          className={
            "size-3.5 shrink-0 " +
            (last?.status === "failed"
              ? "text-destructive"
              : last?.status === "success"
                ? "text-emerald-700 dark:text-emerald-300"
                : "text-muted-foreground")
          }
        />
        <span className="min-w-0 flex-1 truncate text-left">{flow.name}</span>
        <span
          aria-hidden="true"
          className="shrink-0 text-[0.65rem] text-muted-foreground"
        >
          {flow.steps.length}
        </span>
      </SidebarMenuButton>
    </SidebarMenuSubItem>
  );
}
