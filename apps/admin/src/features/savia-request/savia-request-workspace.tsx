import { preloadablePage } from "@/preloadable-page";
import type { ComponentProps } from "react";
import { emptyFlow } from "./empty-flow";
import { readPrivateDraft } from "./private-draft";
import { ActionTip } from "./request-help";
import { requestPreflight } from "./request-preflight";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { FirstIntegration } from "./first-integration";
import { RequestSplit } from "./request-split";
import { useWorkspaceFocus } from "./workspace-focus";
import { SimulatedAssistant } from "./simulated-assistant";
import { RequestLab } from "./request-lab";
import { StepDebugger } from "./step-debugger";
import { RequestDiagnostics } from "./request-diagnostics";
import { ConnectionSelector } from "./connection-selector";
import { ContractWatch } from "./contract-watch";
import { JsonInspector } from "./json-inspector";
import { RequestTransfer } from "./request-transfer";
import { StepMappings, EnvironmentGrid } from "./step-mappings";
import { OAuthConnect } from "./oauth-connect";
import { RunAutomation } from "./run-automation";
import { VisualEditor } from "./visual-editor";
import { RequestAssistant } from "./request-assistant";
import { FlowTabs } from "./flow-tabs";
import { SplitPanel } from "./split-panel";
import {
  RequestChecks,
  AuthTools,
  EnvironmentSelect,
  environmentNames,
} from "./request-tools";
import { CacheEditor } from "./cache-editor";
import { RunDetails } from "./run-details";
import {
  useRealtimeRefresh,
  RemoteChangesNotice,
} from "@/realtime/use-realtime-refresh";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation } from "react-router-dom";
import {
  Maximize2,
  Minimize2,
  ArrowLeft,
  ChevronDown,
  Folder,
  Pencil,
  Sparkles,
  Check,
  Layers,
  GitCompare,
  ArrowDown,
  ArrowUp,
  Copy,
  FilePlus2,
  History,
  Play,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RouteLoading } from "@/components/admin/route-loading";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { isReadAccessDenied } from "@/queries/read-state";
import type { RequestResult } from "../../../../api/src/request-results/contracts";
import { useAppServices } from "@/features/assistant/assistant-context";
import { StandardResult } from "./standard-result";
import { SaviaRequestScopeBar } from "./savia-request-scope-bar";
import { useSaviaRequestWorkspace } from "./savia-request-provider";
import {
  hasRenamedVariableKey,
  type RequestFlow,
  type RequestRun,
  type RequestStep,
  type RequestVariable,
} from "./types";
import { ProgressiveCodeEditor as CodeEditor } from "./editor/progressive-code-editor";
import { DeleteDialog, useDeleteConfirmation } from "./editor/delete-dialog";
import { VariableAccessContext } from "./editor/variable-context";
import { VariableInput } from "./editor/variable-input";
import { VariableNames } from "./editor/variable-completion";

function RequestPanelLoading() {
  return <RouteLoading compact />;
}

const IntegrationTools = preloadablePage(async () => ({
  default: (await import("./integration-panel")).IntegrationPanel,
})).withPlaceholder(({ active }) => (active ? <RequestPanelLoading /> : null));

// IntegrationPanel retains a workflow proposal when the user switches tabs.
// The caller keys this host by session, workspace and flow, so a delayed import
// cannot carry a proposal into another scope.
function IntegrationPanel(props: ComponentProps<typeof IntegrationTools>) {
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (props.active) setOpened(true);
  }, [props.active]);
  if (!props.active && !opened) return null;
  return <IntegrationTools {...props} />;
}

const CollectionRunner = preloadablePage(async () => ({
  default: (await import("./collection-runner")).CollectionRunner,
})).withLoading(RequestPanelLoading);
const HistoryPanel = preloadablePage(async () => ({
  default: (await import("./history-panel")).HistoryPanel,
})).withLoading(RequestPanelLoading);
const VersionsPanel = preloadablePage(async () => ({
  default: (await import("./versions-panel")).VersionsPanel,
})).withLoading(RequestPanelLoading);
const SecretsScreen = preloadablePage(async () => ({
  default: (await import("./secrets-screen")).SecretsScreen,
})).withLoading(RequestPanelLoading);

type WorkspaceTab =
  | "steps"
  | "variables"
  | "run"
  | "history"
  | "versions"
  | "batch"
  | "integrations";
type EditorPane = "body" | "headers" | "pre" | "post" | "cache" | "checks";

function requestDestinationLabel(flow: RequestFlow): string {
  const hosts = flow.steps.map((step) => {
    try {
      const url = new URL(step.url);
      return url.username || url.password ? null : url.host;
    } catch {
      return null;
    }
  });
  const uniqueHosts = [...new Set(hosts)];
  if (hosts.length > 0 && hosts.every(Boolean) && uniqueHosts.length === 1) {
    return uniqueHosts[0]!;
  }
  return flow.provider ?? "proveedor";
}

function displayInput(values: Record<string, string>) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => {
        if (!key.endsWith("_request_body")) return [key, value];
        try {
          return [key, JSON.parse(value)];
        } catch {
          return [key, value];
        }
      }),
    ),
    null,
    2,
  );
}

function executionInput(text: string): Record<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(
      "Entrada JSON inválida. Revisa las comillas, comas y llaves.",
    );
  }
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw new Error("La entrada debe ser un objeto JSON.");
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      typeof field === "object" ? JSON.stringify(field) : String(field),
    ]),
  );
}

function emptyStep(): RequestStep {
  return {
    id: crypto.randomUUID(),
    name: "Nuevo request",
    url: "https://",
    method: "GET",
    headers: { accept: "application/json" },
    body: "",
    bodyType: "none",
    pre: "",
    post: "",
  };
}

function bodyLanguage(step: RequestStep): "json" | "xml" | "text" {
  if (
    step.bodyType === "json" ||
    step.headers["content-type"]?.includes("json")
  ) {
    return "json";
  }
  if (step.bodyType === "xml" || !step.bodyType) return "xml";
  return "text";
}

export function SaviaRequestWorkspace() {
  const services = useAppServices();
  const {
    active,
    api,
    busy,
    clearSelection,
    createAndSelectFlow,
    discardDraft,
    dirty,
    duplicateAndSelectFlow,
    error,
    flow,
    flows,
    folders,
    refreshNavigation,
    reportLatestRun,
    reloadFlow,
    retryRoute,
    routeLoading,
    routeReadError,
    saveDraft,
    privateMode,
    setPrivateMode,
    checkpoint,
    scope,
    selectFlow,
    stepIndex,
    updateDraft,
    view,
  } = useSaviaRequestWorkspace();
  const readStandardResult = useCallback(
    (flowId: string, runId: string) =>
      services.requestResults.read(flowId, runId, scope),
    [services.requestResults, scope],
  );
  const [tab, setTab] = useState<WorkspaceTab>("steps");
  const [editor, setEditor] = useState<EditorPane>("body");
  const destinationLabel = flow ? requestDestinationLabel(flow) : "proveedor";
  const sessionGeneration = useSessionGeneration();
  const flowId = active && view === "flow" ? flow?.id : undefined;
  const flowScope = useMemo(
    () => ({ api, flowId, sessionGeneration }),
    [api, flowId, sessionGeneration],
  );
  const location = useLocation();
  const creationScope = useMemo(
    () => ({ flowScope, location }),
    [flowScope, location],
  );
  const [creation, setCreation] = useState<{
    scope: typeof creationScope;
    draft: RequestFlow;
    error?: string;
  }>();
  const currentCreation =
    creation?.scope === creationScope ? creation : undefined;
  const creatingFlow = Boolean(
    currentCreation && currentCreation.error === undefined,
  );
  const [environment, setEnvironment] = useState<RequestRun["environment"]>();
  const [batchRunning, setBatchRunning] = useState(false);
  const [versionRevision, bumpVersions] = useState(0);
  const focusMode = useWorkspaceFocus(
    Boolean(flow) && active && view === "flow",
  );
  const [compact, setCompact] = useState(false);
  const [recovery, setRecovery] = useState<{
    scope: typeof flowScope;
    draft?: RequestFlow;
  }>();
  useEffect(() => {
    let current = true;
    if (flowId)
      void api
        .readPrivate<unknown>("draft:" + flowId)
        .then((draft) => {
          if (current && draft != null)
            setRecovery({
              scope: flowScope,
              draft: readPrivateDraft(draft, flowId),
            });
        })
        .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, flowId, flowScope]);
  const [autosave, setAutosave] = useState(false);
  const [cancellable, setCancellable] = useState(false);
  const runningRequest = useRef<AbortController | null>(null);
  const [liveScope, setLiveScope] = useState<typeof flowScope | null>(null);
  const effectiveMode =
    flowId === "dane-city-lookup" || liveScope === flowScope ? "live" : "mock";
  // Temporary overrides belong to the open tab, never to browser storage.
  const tabInputs = useMemo(
    () => new Map<string, Map<string, string>>(),
    [api, sessionGeneration, active, view],
  );
  const [operationInput, setOperationInput] = useState<{
    scope: typeof flowScope;
    text: string;
  }>();
  const [inputRevision, setInputRevision] = useState(0);
  const input = useMemo(
    () =>
      operationInput?.scope === flowScope
        ? operationInput.text
        : displayInput(flow?.input ?? {}),
    [flowScope, operationInput, flow?.input],
  );
  const inputError = useMemo(() => {
    try {
      executionInput(input);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : "Entrada JSON inválida.";
    }
  }, [input]);
  const findings = useMemo(
    () =>
      flow && !inputError
        ? requestPreflight(
            flow,
            executionInput(input),
            effectiveMode,
            environment,
          )
        : [],
    [flow, input, inputError, effectiveMode, environment],
  );
  const liveExample = findings.some((issue) => issue.blockLive);
  const currentFlowScope = useRef<typeof flowScope | null>(null);
  const historyRequest = useRef(0);
  const [history, setHistory] = useState<{
    scope: typeof flowScope;
    runs: RequestRun[];
    nextOffset?: number;
    failed?: boolean;
  }>();
  const [selectedRun, setSelectedRun] = useState<{
    scope: typeof flowScope;
    run: RequestRun;
    fromHistory?: boolean;
  }>();
  const runs = history?.scope === flowScope ? history.runs : [];
  const activeRun = selectedRun?.scope === flowScope ? selectedRun.run : null;
  const reviewingHistory =
    selectedRun?.scope === flowScope && selectedRun.fromHistory === true;
  const [notice, setNotice] = useState("");
  const [submission, setSubmission] = useState<{
    scope: typeof flowScope;
    kind: "save" | "run" | "other";
  } | null>(null);
  const submitting = submission?.scope === flowScope;
  const { deletion, confirmDeletion, closeDeletion } = useDeleteConfirmation(
    api,
    active && view === "flow",
    flow,
  );

  useLayoutEffect(() => {
    currentFlowScope.current = flowScope;
    const previous = flowScope.flowId
      ? tabInputs.get(flowScope.flowId)?.get("base")
      : undefined;
    setOperationInput(
      previous === undefined ? undefined : { scope: flowScope, text: previous },
    );
    setEnvironment(undefined);
    setAutosave(false);
    setNotice("");
    return () => {
      runningRequest.current?.abort();
      runningRequest.current = null;
      currentFlowScope.current = null;
      historyRequest.current += 1;
    };
  }, [flowScope, tabInputs]);

  const isCurrentFlowScope = useCallback(
    () =>
      currentFlowScope.current === flowScope &&
      flowScope.sessionGeneration === getSessionGeneration(),
    [flowScope],
  );

  const setInput = useCallback(
    (text: string) => {
      if (isCurrentFlowScope() && flowScope.flowId) {
        const inputs =
          tabInputs.get(flowScope.flowId) ?? new Map<string, string>();
        inputs.set(environment ?? "base", text);
        tabInputs.set(flowScope.flowId, inputs);
        setOperationInput({ scope: flowScope, text });
      }
    },
    [flowScope, isCurrentFlowScope, tabInputs, environment],
  );

  const restoreOperationInput = () => {
    if (!isCurrentFlowScope()) return;
    if (flowId) tabInputs.get(flowId)?.delete(environment ?? "base");
    setOperationInput(undefined);
    // Reset the editor immediately so its typing delay cannot lag behind the run payload.
    setInputRevision((current) => current + 1);
  };

  const changeEnvironment = (next: RequestRun["environment"]) => {
    if (!isCurrentFlowScope() || !flowId || environment === next) return;
    const text = tabInputs.get(flowId)?.get(next ?? "base");
    setOperationInput(
      text === undefined ? undefined : { scope: flowScope, text },
    );
    setInputRevision((n) => n + 1);
    setLiveScope(null);
    setSelectedRun(undefined);
    setNotice("");
    setEnvironment(next);
  };
  const setMode = (mode: RequestRun["mode"]) => {
    if (isCurrentFlowScope()) setLiveScope(mode === "live" ? flowScope : null);
  };

  const readStoredVariable = useCallback(
    async (key: string) => {
      if (!flowScope.flowId || !isCurrentFlowScope()) return;
      const { value } = await flowScope.api.revealVariable(
        flowScope.flowId,
        key,
      );
      if (isCurrentFlowScope()) return value;
    },
    [flowScope, isCurrentFlowScope],
  );

  const refreshRuns = useCallback(async () => {
    if (!flowScope.flowId || !isCurrentFlowScope()) return;
    const request = ++historyRequest.current;
    const isCurrent = () =>
      isCurrentFlowScope() && request === historyRequest.current;
    try {
      const nextRuns = await flowScope.api.listRuns(flowScope.flowId);
      if (isCurrent()) reportLatestRun?.(flowScope.flowId, nextRuns[0]);
      if (isCurrent())
        setHistory({
          scope: flowScope,
          runs: nextRuns,
          nextOffset: nextRuns.length === 20 ? 20 : undefined,
        });
    } catch (cause) {
      if (!isCurrent()) return;
      const denied = isReadAccessDenied(cause);
      setHistory((previous) => ({
        scope: flowScope,
        runs: !denied && previous?.scope === flowScope ? previous.runs : [],
        failed: true,
      }));
      if (denied) setSelectedRun(undefined);
      throw cause;
    }
  }, [isCurrentFlowScope, flowScope, reportLatestRun]);

  useEffect(() => {
    void refreshRuns().catch(() => undefined);
  }, [refreshRuns]);

  const remote = useRealtimeRefresh({
    topics: ["integrations"],
    waitForRoute: true,
    tenantId: scope ? Number(scope.replace(/^tenant:/, "")) : 0,
    refreshScope: JSON.stringify([sessionGeneration, flowId]),
    blocked: dirty || busy || submitting || creatingFlow || Boolean(deletion),
    accepts: (event) =>
      !event.collection || event.collection === "savia-request",
    refresh: async () => {
      await refreshNavigation();
      if (flowId && isCurrentFlowScope()) {
        await reloadFlow();
        await refreshRuns();
      }
    },
  });
  const working = busy || submitting || creatingFlow;
  const step = flow?.steps[stepIndex] ?? flow?.steps[0];
  const variableNames = useMemo(
    () =>
      [
        ...(flow?.variables
          .filter(
            (v) =>
              !/^env\.(development|test|production)\./.test(v.key) ||
              (environment && v.key.startsWith("env." + environment + ".")),
          )
          .map((variable) =>
            environment && variable.key.startsWith(`env.${environment}.`)
              ? variable.key.slice(environment.length + 5)
              : variable.key,
          ) ?? []),
        ...Object.keys(flow?.input ?? {}),
        ...(flow?.steps.flatMap((candidate) =>
          [candidate.pre, candidate.post].flatMap((script) =>
            [...script.matchAll(/bru\.setVar\(\s*['"]([^'"]+)['"]/g)].map(
              (match) => match[1] ?? "",
            ),
          ),
        ) ?? []),
      ]
        .filter(Boolean)
        .filter((value, index, values) => values.indexOf(value) === index)
        .sort(),
    [flow, environment],
  );

  const updateStep = (patch: Partial<RequestStep>) => {
    if (!flow || !step) return;
    updateDraft({
      ...flow,
      steps: flow.steps.map((candidate, index) =>
        index === stepIndex ? { ...candidate, ...patch } : candidate,
      ),
    });
  };
  const updateVariable = (index: number, patch: Partial<RequestVariable>) => {
    const variable = flow?.variables[index];
    if (!flow || !variable) return;
    const next = {
      ...variable,
      ...patch,
      draft: variable.draft ?? {
        id: `stored:${variable.key}`,
        originalKey: variable.key,
        originalSecretConfigured: Boolean(
          variable.secret && variable.configured,
        ),
      },
    };
    updateDraft({
      ...flow,
      variables: flow.variables.map((candidate, currentIndex) =>
        currentIndex === index ? next : candidate,
      ),
    });
    return next;
  };
  const saveCurrentDraft = async (explicit = false) => {
    if (privateMode && dirty && !explicit)
      throw new Error(
        "Guarda los cambios compartidos o descarta la copia antes de continuar.",
      );
    if (
      !(await saveDraft({ backgroundNavigation: explicit })) ||
      !isCurrentFlowScope()
    )
      return false;
    if (explicit && flowId && privateMode && recovery?.scope !== flowScope) {
      await api.writePrivate("draft:" + flowId, null);
      setRecovery(undefined);
    }
    return isCurrentFlowScope();
  };
  const withSubmission = async (
    work: () => Promise<void>,
    kind: "save" | "run" | "other" = "other",
  ) => {
    if (!isCurrentFlowScope()) return;
    const action = { scope: flowScope, kind };
    setSubmission(action);
    setNotice("");
    try {
      await work();
    } catch (exception) {
      if (isCurrentFlowScope())
        setNotice(
          exception instanceof Error
            ? exception.message
            : "No pudimos completar la operación.",
        );
    } finally {
      setSubmission((current) => (current === action ? null : current));
    }
  };
  const run = () =>
    withSubmission(async () => {
      if (!flow || liveExample) return;
      const runInput = executionInput(input);
      const newKeys = Object.keys(runInput).filter(
        (key) => !Object.hasOwn(flow.input, key),
      );
      if (newKeys.length > 0)
        throw new Error(
          `Guarda las claves nuevas antes de ejecutar (${newKeys.join(", ")}).`,
        );
      const controller = new AbortController();
      runningRequest.current = controller;
      setCancellable(true);
      let result: RequestRun;
      try {
        if (!(await saveCurrentDraft())) return;
        controller.signal.throwIfAborted();
        result = await api.run(flow.id, effectiveMode, runInput, {
          environment,
          signal: controller.signal,
        });
        controller.signal.throwIfAborted();
      } catch (error) {
        if (controller.signal.aborted) {
          if (isCurrentFlowScope())
            setNotice(
              "Se solicitó cancelar la ejecución. Revisa el historial antes de repetirla.",
            );
          return;
        }
        throw error;
      } finally {
        if (runningRequest.current === controller) {
          runningRequest.current = null;
          setCancellable(false);
        }
      }

      if (!isCurrentFlowScope()) return;

      setSelectedRun({ scope: flowScope, run: result });
      setTab("run");
      const outcome =
        result.status === "success"
          ? effectiveMode === "mock"
            ? "Simulación completada. No se contactó al proveedor."
            : "El proveedor respondió. Revisa el resultado JSON."
          : (result.error ?? "No se completó el flow.");
      setNotice(outcome);
      await refreshRuns().catch((cause) => {
        if (isReadAccessDenied(cause)) throw cause;
        if (isCurrentFlowScope())
          setNotice(outcome + " No se pudo actualizar el historial.");
      });
    }, "run");
  const publish = () =>
    withSubmission(async () => {
      if (!flow || !(await saveCurrentDraft())) return;
      await api.publish(flow.id);
      if (!isCurrentFlowScope()) return;
      bumpVersions((current) => current + 1);
      setNotice("Versión publicada.");
    });
  const createFlow = async (example?: RequestStep[]) => {
    if (!active || working || !isCurrentFlowScope()) return;
    const draft = currentCreation?.draft ?? emptyFlow();
    if (example && !currentCreation) {
      draft.name = "Pedido de ejemplo";
      draft.steps = example;
      setMode("mock");
    }
    const attempt = { scope: creationScope, draft };
    setCreation(attempt);
    try {
      if (!(await createAndSelectFlow(draft, Boolean(currentCreation))))
        setCreation((current) => (current === attempt ? undefined : current));
    } catch (cause) {
      setCreation((current) =>
        current === attempt
          ? {
              ...attempt,
              error:
                cause instanceof Error
                  ? cause.message
                  : "No pudimos crear el flow.",
            }
          : current,
      );
    }
  };
  const duplicateFlow = () =>
    withSubmission(async () => {
      if (flow) await duplicateAndSelectFlow(flow.id);
    });
  const removeFlow = () => {
    if (!flow) return;
    confirmDeletion({
      title: "Eliminar flow",
      description: `¿Eliminar «${flow.name}» con todos sus pasos?`,
      run: async (isCurrent) => {
        await api.removeFlow(flow.id);
        // The deletion already succeeded. Clear the selection if reloading the list fails.
        const [next] = await refreshNavigation().catch(() => []);
        if (!isCurrent()) return;
        if (next) {
          discardDraft();
          await selectFlow(next.id);
        } else clearSelection();
      },
    });
  };
  const reloadRestoredFlow = async (isCurrent: () => boolean) =>
    isCurrent() &&
    (await reloadFlow({ discardOnFailure: true })) &&
    isCurrent();
  const resetFlow = () => {
    if (!scope || !flow?.hasPlatformDefault) return;
    confirmDeletion({
      title: "Restablecer flow",
      confirmLabel: "Restablecer",
      description: `«${flow.name}» volverá a los valores de plataforma. Los cambios sin guardar se perderán.`,
      run: async (isCurrent) => {
        const { reverted } = await api.resetFlow(flow.id);
        if (!isCurrent()) return;
        restoreOperationInput();
        if (await reloadRestoredFlow(isCurrent))
          setNotice(
            reverted
              ? "Flow restablecido a valores de plataforma."
              : "El flow ya usaba los valores de plataforma.",
          );
      },
    });
  };
  const resetVariable = (index: number) =>
    withSubmission(async () => {
      if (!flow) return;
      const variable = flow.variables[index];
      if (
        !scope ||
        !variable?.overridden ||
        !variable.hasPlatformDefault ||
        hasRenamedVariableKey(variable)
      )
        return;
      if (!(await saveCurrentDraft())) return;
      const result = await api.resetVariable(flow.id, variable.key);
      if (await reloadRestoredFlow(isCurrentFlowScope))
        setNotice(
          result.reverted
            ? `«${variable.key}» volvió al valor de plataforma.`
            : `«${variable.key}» ya usaba el valor de plataforma.`,
        );
    });

  const saveInput = () =>
    void withSubmission(async () => {
      if (!flow || inputError) return;
      updateDraft({ ...flow, input: executionInput(input) });
      if (await saveCurrentDraft(true)) {
        tabInputs.get(flow.id)?.delete(environment ?? "base");
        setOperationInput(undefined);
        setNotice("Cambios guardados.");
      }
    }, "save");
  useEffect(() => {
    if (
      !active ||
      !flowId ||
      !(autosave || privateMode) ||
      !dirty ||
      working ||
      deletion ||
      error
    )
      return;
    const timer = setTimeout(() => {
      if (isCurrentFlowScope()) void (privateMode ? checkpoint() : saveDraft());
    }, 2500);
    return () => clearTimeout(timer);
  }, [
    active,
    autosave,
    privateMode,
    checkpoint,
    dirty,
    flowId,
    working,
    flow,
    deletion,
    error,
    isCurrentFlowScope,
    saveDraft,
  ]);

  useEffect(() => {
    if (!active || !flowId) return;
    const handle = (event: KeyboardEvent) => {
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !deletion &&
        !event.repeat
      ) {
        const dest = (
          {
            Digit1: "steps",
            Digit2: "run",
            Digit3: "history",
            Digit4: "integrations",
            Digit5: "versions",
          } as const
        )[event.code as "Digit1" | "Digit2" | "Digit3" | "Digit4" | "Digit5"];
        if (dest) {
          event.preventDefault();
          setTab(dest);
        }
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!working && !inputError && !deletion) saveInput();
      } else if (
        event.key === "Enter" &&
        effectiveMode === "mock" &&
        tab === "run"
      ) {
        event.preventDefault();
        if (!working && !inputError && !event.repeat && !deletion) void run();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  if (view === "secretos") {
    return (
      <main className="mx-auto min-w-0 w-full max-w-6xl pb-10">
        <div className="pt-2">
          <SaviaRequestScopeBar />
          <RemoteChangesNotice {...remote} />
        </div>
        <SecretsScreen />
      </main>
    );
  }

  if (!flow) {
    const creationError = currentCreation?.error;
    const formError = error ?? creationError;
    const createLabel = creatingFlow
      ? "Creando flow…"
      : creationError
        ? "Reintentar creación"
        : "Crear flow";
    return (
      <main className="mx-auto min-w-0 w-full max-w-6xl pb-10">
        <div className="pt-6">
          <SaviaRequestScopeBar />
          <RemoteChangesNotice {...remote} />
        </div>
        <header className="py-6">
          <div className="flex items-center gap-2 text-sm font-medium text-primary">
            <Workflow className="size-4" aria-hidden="true" />
            Administración
          </div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Savia request
          </h1>
        </header>
        {routeLoading ? (
          <RouteLoading label="Cargando flows…" />
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center px-6 py-16 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Workflow className="size-6" aria-hidden="true" />
              </div>
              <h2 className="mt-5 text-2xl font-semibold">
                {error
                  ? "No pudimos cargar Savia Request"
                  : "No hay flows todavía"}
              </h2>
              {formError ? (
                <p
                  className="mt-2 max-w-md text-sm text-destructive"
                  role="alert"
                >
                  {formError}
                </p>
              ) : (
                <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                  Crea el primer flow para organizar requests, variables y
                  ejecuciones desde este espacio.
                </p>
              )}
              <Button
                className="mt-6"
                disabled={working}
                onClick={error ? retryRoute : () => void createFlow()}
                type="button"
              >
                {formError ? <RotateCcw /> : <FilePlus2 />}
                {error ? "Reintentar" : createLabel}
              </Button>
              {!formError && (
                <div className="mt-5 w-full max-w-lg">
                  <FirstIntegration
                    create
                    disabled={working}
                    onConfirm={(steps) => void createFlow(steps)}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </main>
    );
  }

  const installSteps = (steps: RequestStep[], inputs: string[]) => {
    if (working || !steps.length) return;
    const first = flow.steps[0];
    const blank =
      flow.steps.length === 1 &&
      first.name === "Nuevo request" &&
      first.url === "https://" &&
      first.method === "GET" &&
      !first.body &&
      !first.pre &&
      !first.post &&
      !first.connectionId &&
      !first.auth &&
      !first.oauth &&
      !first.cache &&
      !first.mock &&
      !first.checks?.length &&
      !first.outputs?.length &&
      Object.keys(first.headers).every(
        (k) => k === "accept" && first.headers[k] === "application/json",
      );
    const previous = blank ? [] : flow.steps;
    updateDraft({
      ...flow,
      input: {
        ...Object.fromEntries(inputs.map((k) => [k, ""])),
        ...flow.input,
      },
      steps: [...previous, ...steps],
    });
    void selectFlow(flow.id, previous.length);
    setEditor("body");
    setTab("steps");
  };
  const variableKey = (name: string) => {
    if (/^env\.(development|test|production)\./.test(name)) return undefined;
    const override = `env.${environment}.${name}`;
    return environment && flow.variables.some((v) => v.key === override)
      ? override
      : name;
  };
  const access = {
    read: async (name: string) => {
      const values = executionInput(input);
      if (Object.hasOwn(values, name)) {
        return {
          value: values[name] ?? "",
          editable: true,
          note: "Entrada del request",
        };
      }
      const variable = flow.variables.find(
        (candidate) => candidate.key === variableKey(name),
      );
      if (!variable) {
        return {
          value: "",
          editable: false,
          note: "Se calcula durante la ejecución del request.",
        };
      }
      const value =
        variable.secret &&
        variable.configured &&
        !variable.value &&
        !hasRenamedVariableKey(variable)
          ? await readStoredVariable(variable.key)
          : variable.value;
      return {
        value: value ?? "",
        editable: value !== undefined,
        note: variable.secret ? "Variable secreta" : "Variable del flow",
      };
    },
    write: (name: string, value: string) => {
      const values = executionInput(input);
      if (Object.hasOwn(values, name)) {
        setInput(displayInput({ ...values, [name]: value }));
        return;
      }
      const index = flow.variables.findIndex(
        (variable) => variable.key === variableKey(name),
      );
      if (index >= 0) updateVariable(index, { value });
    },
  };

  return (
    <VariableAccessContext.Provider value={access}>
      <VariableNames.Provider value={variableNames}>
        <main
          ref={focusMode.root}
          className={
            focusMode.expanded
              ? "fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-background px-3 pb-6 sm:px-6"
              : compact
                ? "mx-auto min-w-0 w-full pb-4 [&_header]:py-1 [&_button]:text-xs [&_.pt-6]:pt-1 [&_.gap-3]:gap-1"
                : "mx-auto min-w-0 w-full max-w-6xl pb-10"
          }
        >
          <div className="flex flex-wrap items-center gap-x-4 border-b pt-1">
            <SaviaRequestScopeBar />
            <FlowTabs
              api={api}
              compact={compact}
              setCompact={setCompact}
              key={JSON.stringify([sessionGeneration, scope])}
              flow={flow}
              flows={flows}
              stepIndex={stepIndex}
              working={working}
              select={selectFlow}
              onClose={(id) => tabInputs.delete(id)}
            />
          </div>
          <RemoteChangesNotice {...remote} />
          <header className="@container/flow-tools py-2">
            <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              <Folder className="size-3.5" aria-hidden />
              <input
                aria-label="Carpeta"
                placeholder="Sin carpeta"
                className="h-7 w-32 truncate rounded border border-transparent! bg-transparent px-1 text-xs hover:border-border! focus:border-ring! focus:outline-none"
                disabled={working}
                list="savia-request-folders"
                onChange={(event) =>
                  updateDraft({ ...flow, folderPath: event.target.value })
                }
                value={flow.folderPath ?? ""}
              />
              <datalist id="savia-request-folders">
                {[
                  ...new Set([
                    ...folders,
                    ...flows.map((candidate) => candidate.folderPath ?? ""),
                  ]),
                ]
                  .filter(Boolean)
                  .map((path) => (
                    <option key={path} value={path} />
                  ))}
              </datalist>
              {flow.provider && <span> / {flow.provider}</span>}
              {scope && flow.customized && (
                <span className="ml-1 border-l pl-2">Personalizado</span>
              )}
              <span
                role="status"
                className="ml-auto inline-flex items-center gap-1"
              >
                {dirty ? (
                  <>
                    <span className="size-2 rounded-full bg-amber-500" />
                    Cambios sin guardar
                  </>
                ) : (
                  <>
                    <Check className="size-4 text-primary" />
                    Guardado
                  </>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-1 items-center gap-1 @max-[46rem]/flow-tools:basis-full">
                <h1 className="sr-only">{flow.name}</h1>
                <div
                  className="group relative -ml-1 min-w-0"
                  style={{
                    width:
                      "min(100%, " + Math.max(10, flow.name.length + 3) + "ch)",
                    fontSize: "1.5rem",
                  }}
                >
                  <ActionTip label="Editar nombre del flow">
                    <input
                      placeholder="Nombre del flow"
                      className="min-w-0 w-full truncate rounded-md border border-transparent! bg-transparent pl-1 pr-7 py-0.5 @max-[67rem]/flow-tools:min-h-11 pointer-coarse:min-h-11 text-xl font-semibold tracking-tight hover:border-border! focus:border-ring! focus:outline-none sm:text-2xl"
                      aria-label="Nombre del flow"
                      disabled={working}
                      onChange={(event) =>
                        updateDraft({ ...flow, name: event.target.value })
                      }
                      value={flow.name}
                    />
                  </ActionTip>
                  <Pencil
                    className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground group-focus-within:hidden"
                    aria-hidden
                  />
                </div>
                <ActionTip label="Cambiar de flow">
                  <div className="relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-md hover:bg-muted focus-within:ring-2 focus-within:ring-ring @max-[67rem]/flow-tools:size-11 pointer-coarse:size-11">
                    <ChevronDown className="size-4" aria-hidden />{" "}
                    <label
                      className="sr-only"
                      htmlFor="workspace-flow-selector"
                    >
                      Flow activo
                    </label>
                    <select
                      className="absolute inset-0 h-full w-full min-w-0 max-w-full cursor-pointer opacity-0"
                      disabled={working}
                      id="workspace-flow-selector"
                      onChange={(event) => void selectFlow(event.target.value)}
                      value={flow.id}
                    >
                      {flows.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </ActionTip>
              </div>
              <div className="flex flex-wrap items-center gap-1 @max-[46rem]/flow-tools:w-full [&_button]:pointer-coarse:min-h-11">
                <div className="mr-auto flex items-center sm:mr-2 sm:border-r sm:pr-2">
                  <ActionTip
                    label={
                      focusMode.expanded
                        ? "Salir de pantalla completa (Esc)"
                        : "Pantalla completa"
                    }
                  >
                    <Button
                      ref={focusMode.toggle}
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-pressed={focusMode.expanded}
                      aria-label={
                        focusMode.expanded
                          ? "Salir de pantalla completa"
                          : "Pantalla completa"
                      }
                      onClick={() => focusMode.setExpanded((value) => !value)}
                    >
                      {focusMode.expanded ? <Minimize2 /> : <Maximize2 />}
                    </Button>
                  </ActionTip>
                  <DropdownMenu key={flow.id} modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={working}
                        aria-label="Más acciones del flow"
                      >
                        Más <ChevronDown aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      collisionPadding={12}
                      className="z-[100] min-w-44 [&_[role=menuitem]]:min-h-10"
                    >
                      <DropdownMenuItem
                        disabled={working}
                        onSelect={() => void duplicateFlow()}
                      >
                        <Copy />
                        Duplicar
                      </DropdownMenuItem>
                      {scope && flow.hasPlatformDefault && (
                        <DropdownMenuItem
                          disabled={working}
                          onSelect={() => resetFlow()}
                        >
                          <RotateCcw />
                          Restablecer
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={working}
                        variant="destructive"
                        onSelect={() => removeFlow()}
                      >
                        <Trash2 />
                        Eliminar
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>{" "}
                <div className="flex flex-wrap items-center gap-2">
                  <ActionTip label="Guardar (Ctrl o ⌘ + S)">
                    <Button
                      disabled={working || Boolean(inputError)}
                      onClick={saveInput}
                      aria-keyshortcuts="Control+S Meta+S"
                      size="sm"
                      type="button"
                      variant={dirty ? "secondary" : "outline"}
                    >
                      <Save />{" "}
                      {submitting && submission.kind === "save"
                        ? "Guardando…"
                        : "Guardar"}
                    </Button>
                  </ActionTip>
                  <Button
                    disabled={working}
                    onClick={publish}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Publicar versión
                  </Button>
                </div>
              </div>
            </div>
          </header>
          <Card className="min-w-0 gap-0 rounded-lg py-0 shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b bg-muted/30 px-3 py-2 sm:px-4">
              <div className="grid min-w-0 flex-1 grid-cols-2 items-end gap-2 max-sm:[&_button]:col-span-2 sm:[&_button:last-child]:ml-auto max-sm:[&_select]:w-full sm:flex sm:flex-wrap sm:items-center">
                <EnvironmentSelect
                  value={environment}
                  onChange={changeEnvironment}
                  disabled={working || batchRunning}
                />
                {submission?.kind === "run" && submitting && cancellable && (
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => runningRequest.current?.abort()}
                  >
                    Cancelar ejecución
                  </Button>
                )}
                <select
                  aria-label="Modo de ejecución"
                  className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3 text-sm"
                  disabled={working || batchRunning}
                  onChange={(event) =>
                    setMode(event.target.value as "mock" | "live")
                  }
                  value={effectiveMode}
                >
                  <option
                    value="mock"
                    disabled={flow.id === "dane-city-lookup"}
                  >
                    Simulado
                  </option>
                  <option value="live">Real · {destinationLabel}</option>
                </select>
                <Button
                  disabled={
                    working ||
                    batchRunning ||
                    Boolean(inputError) ||
                    liveExample
                  }
                  onClick={run}
                  type="button"
                >
                  <Play />
                  {submitting && submission.kind === "run"
                    ? "Ejecutando…"
                    : effectiveMode === "mock"
                      ? "Ejecutar simulación"
                      : "Ejecutar real"}
                </Button>
              </div>
            </div>
            <CardContent className="min-w-0 space-y-4 px-3 pb-4 sm:px-4">
              <div className="min-w-0 border-b">
                <div
                  className="flex min-w-0 flex-wrap gap-x-1 max-sm:[&_svg]:hidden"
                  role="tablist"
                  aria-label="Editor de flow"
                  onKeyDown={(event) => {
                    const tabs = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]',
                      ),
                    );
                    const i = tabs.indexOf(event.target as HTMLButtonElement);
                    if (i < 0) return;
                    const next =
                      event.key === "ArrowRight"
                        ? (i + 1) % tabs.length
                        : event.key === "ArrowLeft"
                          ? (i + tabs.length - 1) % tabs.length
                          : event.key === "Home"
                            ? 0
                            : event.key === "End"
                              ? tabs.length - 1
                              : -1;
                    if (next >= 0) {
                      event.preventDefault();
                      tabs[next].focus();
                      tabs[next].click();
                    }
                  }}
                >
                  {(
                    [
                      ["steps", "Pasos", Settings2],
                      ["variables", "Variables", SlidersHorizontal],
                      ["run", "Ejecutar", Play],
                      ["history", "Historial", History],
                      ["versions", "Versiones", GitCompare],
                      ["batch", "Colección", Layers],
                      ["integrations", "Integraciones", Workflow],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <Button
                      tabIndex={tab === id ? 0 : -1}
                      aria-selected={tab === id}
                      key={id}
                      onClick={() => setTab(id)}
                      role="tab"
                      size="sm"
                      type="button"
                      variant="ghost"
                      className="h-11 rounded-none border-b-2 border-transparent! px-2 text-muted-foreground aria-selected:border-primary! aria-selected:bg-primary/5 aria-selected:font-semibold aria-selected:text-primary"
                    >
                      <Icon /> {label}
                      {id === "steps" ? ` ${flow.steps.length}` : ""}
                    </Button>
                  ))}
                </div>
              </div>

              {recovery?.scope === flowScope && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {recovery.draft ? (
                    "Hay una copia privada."
                  ) : (
                    <span role="alert">
                      La copia privada no es compatible. Se conserva el flow
                      actual.
                    </span>
                  )}
                  {recovery.draft && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={working || dirty}
                      onClick={() => {
                        if (!recovery.draft) return;
                        setPrivateMode(true);
                        setAutosave(false);
                        setMode("mock");
                        setSelectedRun(undefined);
                        updateDraft(recovery.draft);
                        setRecovery(undefined);
                      }}
                    >
                      Recuperar copia
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={working}
                    onClick={() =>
                      void withSubmission(async () => {
                        if (
                          !window.confirm(
                            "¿Eliminar la copia privada de este flow? No se puede deshacer.",
                          )
                        )
                          return;
                        await api.writePrivate("draft:" + flow.id, null);
                        if (isCurrentFlowScope()) setRecovery(undefined);
                      })
                    }
                  >
                    Eliminar copia
                  </Button>
                </div>
              )}
              {dirty && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  disabled={working}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "¿Descartar las modificaciones del borrador y recuperar la copia guardada en el servidor?",
                      )
                    )
                      return;
                    setAutosave(false);
                    void withSubmission(async () => {
                      if ((await reloadFlow()) && isCurrentFlowScope()) {
                        restoreOperationInput();
                        setNotice("Borrador recuperado.");
                      }
                    });
                  }}
                >
                  Recuperar borrador guardado
                </Button>
              )}
              {tab === "batch" && dirty && (
                <p className="text-sm text-muted-foreground">
                  Guarda el borrador antes de ejecutar la colección.
                </p>
              )}
              {findings.length > 0 && (
                <section
                  aria-label="Revisión previa"
                  className="rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
                >
                  <p role="status" className="font-medium">
                    {liveExample
                      ? "Ejecución real bloqueada por un destino de ejemplo"
                      : "Revisa antes de ejecutar"}
                  </p>
                  <ul className="max-h-48 divide-y divide-amber-500/30 overflow-y-auto">
                    {findings.map(({ index, target, message }) => (
                      <li
                        key={index + message}
                        className="flex flex-wrap items-center justify-between gap-x-3 py-1"
                      >
                        <span>
                          Paso {index + 1} · {message}
                        </span>
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto px-0 text-inherit underline pointer-coarse:min-h-11"
                          disabled={working}
                          onClick={() => {
                            if (target === "variables" || target === "run")
                              setTab(target);
                            else {
                              void selectFlow(flow.id, index);
                              setEditor(target);
                              setTab("steps");
                            }
                          }}
                        >
                          {target === "run"
                            ? "Editar entrada"
                            : target === "variables"
                              ? "Ver variables"
                              : target === "checks"
                                ? "Revisar salidas"
                                : "Editar paso " + (index + 1)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {inputError && (
                <div
                  role="alert"
                  className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {inputError}{" "}
                  {tab !== "run" && (
                    <button
                      className="underline"
                      type="button"
                      onClick={() => setTab("run")}
                    >
                      Revisar entrada
                    </button>
                  )}
                </div>
              )}
              {notice ? (
                <p
                  className="rounded-md bg-primary/8 px-3 py-2 text-sm text-primary"
                  role="status"
                >
                  {notice}
                </p>
              ) : null}
              {error ? (
                <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
                  <p className="text-destructive" role="alert">
                    {error}
                  </p>
                  {routeReadError ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        disabled={working}
                        onClick={retryRoute}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <RotateCcw /> Reintentar selección
                      </Button>
                      <Button
                        disabled={working}
                        onClick={() => void selectFlow(flow.id, stepIndex)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Volver al flow actual
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <details
                hidden={tab === "integrations"}
                className="group/assistant text-sm open:pb-3 open:border-b"
              >
                <summary className="flex w-fit cursor-pointer items-center gap-2 font-medium text-primary min-h-11">
                  <Sparkles className="size-4" /> Asistente IA{" "}
                  <ChevronDown className="size-3.5 group-open/assistant:rotate-180" />
                </summary>
                <SimulatedAssistant
                  key={JSON.stringify([sessionGeneration, scope, flow.id])}
                  flow={flow}
                  disabled={working}
                  onApply={(steps, inputs) => {
                    setMode("mock");
                    installSteps(steps, inputs);
                  }}
                />
                <RequestAssistant
                  key={JSON.stringify([
                    sessionGeneration,
                    scope,
                    flow.id,
                    stepIndex,
                    activeRun?.id,
                  ])}
                  flow={flow}
                  flows={flows}
                  run={activeRun}
                  stepIndex={stepIndex}
                  working={working}
                  onAdd={(next, inputs = []) => installSteps([next], inputs)}
                  onChecks={(checks) => {
                    updateStep({
                      checks: [...(step?.checks ?? []), ...checks].slice(0, 30),
                    });
                    setTab("steps");
                    setEditor("checks");
                  }}
                />
              </details>
              {scope && tab === "versions" && (
                <ContractWatch
                  api={api}
                  key={JSON.stringify([
                    "contract",
                    scope,
                    flow.id,
                    sessionGeneration,
                  ])}
                  tenant={scope}
                  flowId={flow.id}
                  client={services.apiClient}
                />
              )}
              {tab === "versions" && (
                <VersionsPanel
                  key={JSON.stringify([
                    sessionGeneration,
                    scope,
                    flow.id,
                    versionRevision,
                  ])}
                  flow={flow}
                  api={api}
                  working={working}
                  onRestore={(next) => {
                    if (
                      !window.confirm(
                        "¿Reemplazar el borrador y la entrada temporal por esta versión?",
                      )
                    )
                      return;
                    setAutosave(false);
                    setMode("mock");
                    setSelectedRun(undefined);
                    updateDraft(next);
                    tabInputs.delete(flow.id);
                    restoreOperationInput();
                    void selectFlow(flow.id, 0);
                    setTab("steps");
                    setNotice(
                      "Versión restaurada en el borrador. Revisa los cambios antes de guardar.",
                    );
                  }}
                />
              )}
              {scope ? (
                <IntegrationPanel
                  active={tab === "integrations"}
                  busy={working}
                  onInstall={(steps, inputs) => {
                    setMode("mock");
                    installSteps(steps, inputs);
                  }}
                  key={JSON.stringify([scope, flow.id, sessionGeneration])}
                  tenant={scope}
                  flow={flow}
                  flows={flows}
                  apiClient={services.apiClient}
                  run={activeRun}
                  working={working || dirty}
                />
              ) : (
                tab === "integrations" && (
                  <p>
                    Selecciona una organización para gestionar integraciones.
                  </p>
                )
              )}
              {tab === "batch" && (
                <CollectionRunner
                  onRunningChange={setBatchRunning}
                  workspaceEnvironment={{ value: environment }}
                  key={JSON.stringify([sessionGeneration, scope, flow.id])}
                  flows={flows}
                  api={api}
                  working={working || dirty}
                  onFinish={() => void refreshRuns().catch(() => undefined)}
                />
              )}
              {tab === "steps" && step ? (
                <>
                  {editor === "headers" &&
                    step.oauth?.authorizationUrl !== undefined && (
                      <OAuthConnect
                        key={JSON.stringify([
                          sessionGeneration,
                          scope,
                          flow.id,
                          step.id,
                          environment,
                        ])}
                        api={api}
                        id={flow.id}
                        stepId={step.id}
                        environment={environment}
                        disabled={working || dirty}
                      />
                    )}
                  <RequestSplit enabled={Boolean(activeRun)}>
                    <div className="min-w-0">
                      <StepsEditor
                        key={JSON.stringify([
                          sessionGeneration,
                          scope,
                          flow.id,
                        ])}
                        editor={editor}
                        flow={flow}
                        onDelete={() =>
                          confirmDeletion({
                            title: "Eliminar paso",
                            description: `¿Eliminar «${step.name}» de la secuencia?`,
                            run: () =>
                              (() => {
                                const steps = flow.steps.filter(
                                  (_, index) => index !== stepIndex,
                                );
                                updateDraft({ ...flow, steps });
                                void selectFlow(
                                  flow.id,
                                  Math.min(stepIndex, steps.length - 1),
                                );
                              })(),
                          })
                        }
                        onAppendStep={() => {
                          const steps = [...flow.steps, emptyStep()];
                          updateDraft({ ...flow, steps });
                          void selectFlow(flow.id, steps.length - 1);
                        }}
                        onEditorChange={setEditor}
                        onReplaceSteps={(steps) =>
                          updateDraft({ ...flow, steps })
                        }
                        onSelectStep={(index) =>
                          void selectFlow(flow.id, index)
                        }
                        environment={environment}
                        listConnections={api.listConnections}
                        onUpdate={updateStep}
                        selectedIndex={stepIndex}
                        working={working}
                      />
                    </div>
                    {activeRun && (
                      <aside
                        aria-label="Respuesta del paso"
                        className="min-w-0 self-start rounded-lg border p-3 text-sm xl:sticky xl:top-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-medium">Respuesta del paso</h3>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setTab("run")}
                          >
                            Abrir resultado
                          </Button>
                        </div>
                        <p className="my-2 text-xs text-muted-foreground">
                          {activeRun.mode === "mock" ? "Simulación" : "Real"} ·{" "}
                          {new Date(activeRun.createdAt).toLocaleString()}
                        </p>
                        {dirty && (
                          <p className="text-xs">
                            La respuesta es anterior a los cambios del borrador.
                          </p>
                        )}
                        {(() => {
                          const trace = activeRun.steps.find(
                            (s) => s.stepId === step.id,
                          );
                          return trace ? (
                            <div className="max-h-[55vh] overflow-auto break-words">
                              <p className="tabular-nums">
                                {trace.httpStatus &&
                                  "HTTP " + trace.httpStatus + " · "}
                                {trace.durationMs} ms
                              </p>
                              {trace.error && <p>{trace.error}</p>}
                              {trace.responseJson !== undefined && (
                                <JsonInspector
                                  label="Inspeccionar JSON del paso"
                                  value={trace.responseJson}
                                />
                              )}
                            </div>
                          ) : (
                            <p>Sin respuesta registrada para este paso.</p>
                          );
                        })()}
                      </aside>
                    )}
                  </RequestSplit>
                </>
              ) : null}

              {tab === "variables" ? (
                <>
                  <EnvironmentGrid variables={flow.variables} />{" "}
                  <VariablesEditor
                    flow={flow}
                    allowReset={Boolean(scope)}
                    readStoredValue={readStoredVariable}
                    onReset={(index) => {
                      void resetVariable(index);
                    }}
                    onRemove={(index) =>
                      confirmDeletion({
                        title: "Eliminar variable",
                        description: "La variable se retirará del borrador.",
                        run: () =>
                          updateDraft({
                            ...flow,
                            variables: flow.variables.filter(
                              (_, current) => current !== index,
                            ),
                          }),
                      })
                    }
                    environment={environment}
                    onAdd={(key = "", secret = false) =>
                      updateDraft({
                        ...flow,
                        variables: [
                          ...flow.variables,
                          {
                            key,
                            value: "",
                            secret,
                            draft: { id: `new:${crypto.randomUUID()}` },
                          },
                        ],
                      })
                    }
                    onUpdate={updateVariable}
                    working={working}
                  />
                </>
              ) : null}

              {tab === "run" ? (
                <>
                  {reviewingHistory && (
                    <Button
                      id="request-return-history"
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setTab("history")}
                    >
                      <ArrowLeft />
                      Volver al historial
                    </Button>
                  )}
                  {activeRun?.status === "failed" && (
                    <RequestDiagnostics
                      key={activeRun.id}
                      run={activeRun}
                      disabled={working}
                      steps={flow.steps}
                      onRepair={(index, patch) => {
                        if (!isCurrentFlowScope()) return;
                        updateDraft({
                          ...flow,
                          steps: flow.steps.map((current, i) =>
                            i === index ? { ...current, ...patch } : current,
                          ),
                        });
                        setMode("mock");
                        void selectFlow(flow.id, index);
                        setTab("steps");
                        setEditor(
                          patch.body !== undefined || patch.url !== undefined
                            ? "body"
                            : patch.headers
                              ? "headers"
                              : "checks",
                        );
                      }}
                      onInspect={(index) => {
                        void selectFlow(flow.id, index);
                        setTab("steps");
                        setEditor("body");
                      }}
                    />
                  )}
                  {effectiveMode === "mock" && !dirty && !inputError && (
                    <StepDebugger
                      key={JSON.stringify([
                        sessionGeneration,
                        scope,
                        flow.id,
                        environment,
                        inputRevision,
                      ])}
                      inputText={input}
                      api={api}
                      flow={flow}
                      environment={environment}
                      input={() => executionInput(input)}
                      disabled={working}
                    />
                  )}
                  {effectiveMode === "mock" &&
                    !dirty &&
                    !inputError &&
                    flow.steps.length > 0 && (
                      <RequestLab
                        key={JSON.stringify([
                          sessionGeneration,
                          scope,
                          flow.id,
                          inputRevision,
                          flow.steps.map((s) => s.id),
                        ])}
                        flow={flow}
                        api={api}
                        disabled={working}
                        initialIndex={stepIndex}
                        inputText={input}
                        input={() => executionInput(input)}
                      />
                    )}
                  <RunPanel
                    activeRun={activeRun}
                    flow={flow}
                    input={input}
                    inputRevision={inputRevision}
                    key={JSON.stringify([sessionGeneration, scope, flow.id])}
                    mode={effectiveMode}
                    onInputChange={setInput}
                    onRestoreInput={restoreOperationInput}
                    readStandardResult={readStandardResult}
                    working={working}
                  />
                  <RunAutomation
                    key={JSON.stringify([
                      sessionGeneration,
                      scope,
                      flow.id,
                      effectiveMode,
                      environment,
                    ])}
                    api={api}
                    flow={flow}
                    mode={effectiveMode}
                    environment={environment}
                    run={activeRun}
                    tenant={scope}
                    disabled={working || dirty || Boolean(inputError)}
                    input={() => executionInput(input)}
                    blockSchedule={liveExample}
                    refresh={refreshRuns}
                  />
                </>
              ) : null}

              {tab === "history" || reviewingHistory ? (
                <HistoryPanel
                  active={tab === "history"}
                  key={JSON.stringify([sessionGeneration, scope, flow.id])}
                  loadState={
                    history?.scope !== flowScope
                      ? "loading"
                      : history.failed
                        ? "error"
                        : "ready"
                  }
                  hasMore={
                    history?.scope === flowScope &&
                    history.nextOffset !== undefined
                  }
                  onLoadMore={async () => {
                    if (
                      !flowScope.flowId ||
                      history?.scope !== flowScope ||
                      history.nextOffset === undefined
                    )
                      return;
                    const request = ++historyRequest.current;
                    const offset = history.nextOffset;
                    try {
                      const page = await flowScope.api.listRuns(
                        flowScope.flowId,
                        offset,
                      );
                      if (
                        request !== historyRequest.current ||
                        !isCurrentFlowScope()
                      )
                        return;
                      const seen = new Set(runs.map((run) => run.id));
                      setHistory({
                        scope: flowScope,
                        runs: [
                          ...runs,
                          ...page.filter((run) => !seen.has(run.id)),
                        ],
                        nextOffset:
                          page.length === 20 ? offset + 20 : undefined,
                      });
                    } catch (error) {
                      if (
                        request === historyRequest.current &&
                        isCurrentFlowScope()
                      ) {
                        const denied = isReadAccessDenied(error);
                        if (denied) setSelectedRun(undefined);
                        setHistory({
                          ...history,
                          runs: denied ? [] : runs,
                          nextOffset: denied ? undefined : offset,
                          failed: true,
                        });
                      }
                    }
                  }}
                  onRefresh={() => void withSubmission(refreshRuns)}
                  onSelect={(run) => {
                    setNotice("");
                    setSelectedRun({
                      scope: flowScope,
                      run,
                      fromHistory: true,
                    });
                    setTab("run");
                  }}
                  runs={runs}
                  working={working}
                />
              ) : null}
              {(tab !== "integrations" || privateMode || autosave) && (
                <div className="flex flex-wrap border-t pt-3 gap-x-6 gap-y-2 text-xs text-muted-foreground max-md:[&_label]:min-h-11">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      className="size-4 shrink-0 accent-primary"
                      type="checkbox"
                      checked={autosave && !privateMode}
                      disabled={privateMode}
                      onChange={(e) => setAutosave(e.target.checked)}
                    />
                    Autoguardar borrador en el servidor
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      className="size-4 shrink-0 accent-primary"
                      type="checkbox"
                      checked={privateMode}
                      onChange={(e) => {
                        setAutosave(false);
                        setPrivateMode(e.target.checked);
                      }}
                    />
                    Copia privada automática
                  </label>
                  {(privateMode || autosave) && (
                    <p className="basis-full">
                      {privateMode
                        ? "La copia privada excluye secretos de variables y entradas temporales. Guardar comparte los cambios."
                        : "El autoguardado excluye la entrada temporal."}
                    </p>
                  )}
                </div>
              )}
              {deletion ? (
                <DeleteDialog action={deletion} onClose={closeDeletion} />
              ) : null}
            </CardContent>
          </Card>
        </main>
      </VariableNames.Provider>
    </VariableAccessContext.Provider>
  );
}

function StepsEditor({
  environment,
  listConnections,
  flow,
  selectedIndex,
  editor,
  working,
  onSelectStep,
  onEditorChange,
  onReplaceSteps,
  onAppendStep,
  onUpdate,
  onDelete,
}: {
  flow: RequestFlow;
  selectedIndex: number;
  editor: EditorPane;
  working: boolean;
  onSelectStep(index: number): void;
  onEditorChange(value: EditorPane): void;
  onReplaceSteps(steps: RequestStep[]): void;
  environment?: RequestRun["environment"];
  listConnections: Parameters<typeof ConnectionSelector>[0]["listConnections"];
  onAppendStep(): void;
  onUpdate(patch: Partial<RequestStep>): void;
  onDelete(): void;
}) {
  const step = flow.steps[selectedIndex];
  if (!step) return null;
  const move = (direction: number) => {
    const nextIndex = selectedIndex + direction;
    if (nextIndex < 0 || nextIndex >= flow.steps.length) return;
    const steps = [...flow.steps];
    [steps[selectedIndex], steps[nextIndex]] = [
      steps[nextIndex]!,
      steps[selectedIndex]!,
    ];
    onReplaceSteps(steps);
    onSelectStep(nextIndex);
  };
  const applyBodyType = (bodyType: string) => {
    const headers = Object.fromEntries(
      Object.entries(step.headers).filter(
        ([name]) => name.toLowerCase() !== "content-type",
      ),
    );
    if (bodyType !== "none")
      headers["content-type"] =
        bodyType === "json"
          ? "application/json"
          : bodyType === "xml"
            ? "text/xml; charset=utf-8"
            : "text/plain";
    onUpdate({
      bodyType,
      body: bodyType === "json" && !step.body ? "{}" : step.body,
      headers,
    });
  };
  return (
    <SplitPanel initial={33} collapsible="secuencia">
      <aside className="min-h-0 min-w-0 @min-[52rem]/panels:pr-2">
        <div className="flex items-center justify-between gap-2">
          <select
            aria-label="Paso activo"
            className="h-10 min-w-0 flex-1 truncate rounded-md border bg-muted/30 px-2 text-sm font-medium @min-[52rem]/panels:hidden"
            value={selectedIndex}
            onChange={(e) => onSelectStep(Number(e.target.value))}
          >
            {flow.steps.map((item, index) => (
              <option key={item.id} value={index}>
                {index + 1}/{flow.steps.length} · {item.method} · {item.name}
              </option>
            ))}
          </select>
          <div className="hidden @min-[52rem]/panels:block">
            <h2 className="text-sm font-semibold">Secuencia</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {flow.steps.length === 1
                ? "1 request"
                : `${flow.steps.length} requests en orden`}
            </p>
          </div>
          <Button
            disabled={working}
            onClick={onAppendStep}
            size="icon"
            type="button"
            variant="ghost"
            aria-label="Agregar paso"
          >
            <Plus />
          </Button>
        </div>
        <div className="mt-3 hidden space-y-1.5 @min-[52rem]/panels:block">
          {flow.steps.map((candidate, index) => (
            <Button
              className="h-auto w-full justify-start border-l-2 border-transparent! py-3 text-left aria-current:border-primary!"
              aria-current={index === selectedIndex ? "step" : undefined}
              key={candidate.id}
              onClick={() => onSelectStep(index)}
              type="button"
              variant={index === selectedIndex ? "secondary" : "ghost"}
            >
              <span className="mr-1 text-xs tabular-nums text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block truncate">{candidate.name}</strong>
                <small className="block truncate text-muted-foreground">
                  <span className="font-mono font-semibold text-primary">
                    {candidate.method}
                  </span>{" "}
                  ·{" "}
                  {candidate.bodyType === "none"
                    ? "Sin cuerpo"
                    : (candidate.bodyType ?? "xml").toUpperCase()}
                </small>
              </span>
            </Button>
          ))}
        </div>
      </aside>
      <div className="@container/request min-w-0">
        <div className="mb-3 grid grid-cols-2 gap-2 rounded-md bg-muted/40 p-2 @min-[38rem]/request:grid-cols-[7rem_minmax(0,1fr)_8rem]">
          <label className="grid gap-1.5 text-sm font-medium">
            Método
            <select
              className="h-9 min-w-0 max-w-full rounded-md border bg-primary/5 px-3 font-mono font-semibold text-primary"
              disabled={working}
              onChange={(event) => {
                const method = event.target.value;
                onUpdate({
                  method,
                  ...(step.cache?.enabled && !["GET", "HEAD"].includes(method)
                    ? { cache: { ...step.cache, enabled: false } }
                    : {}),
                });
              }}
              value={step.method}
            >
              {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(
                (method) => (
                  <option key={method}>{method}</option>
                ),
              )}
            </select>
          </label>
          <label className="col-span-2 row-start-2 min-w-0 [&_input]:font-mono [&_input]:text-sm @min-[38rem]/request:col-span-1 @min-[38rem]/request:row-start-auto grid gap-1.5 text-sm font-medium">
            Endpoint
            <VariableInput
              aria-label="Endpoint"
              disabled={working}
              onChange={(value) => onUpdate({ url: value })}
              value={step.url}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Tipo de body
            <select
              className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3"
              disabled={working}
              onChange={(event) => applyBodyType(event.target.value)}
              value={step.bodyType ?? "xml"}
            >
              {["none", "json", "xml", "text"].map((type) => (
                <option key={type} value={type}>
                  {type === "none" ? "Sin cuerpo" : type.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex items-end justify-between gap-2">
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium">
            Nombre del paso
            <Input
              disabled={working}
              onChange={(event) => onUpdate({ name: event.target.value })}
              value={step.name}
            />
          </label>
          <div className="flex gap-1">
            <ActionTip label="Subir paso">
              <Button
                aria-label="Subir paso"
                disabled={working || selectedIndex === 0}
                onClick={() => move(-1)}
                size="icon"
                type="button"
                variant="outline"
              >
                <ArrowUp />
              </Button>
            </ActionTip>
            <ActionTip label="Bajar paso">
              <Button
                aria-label="Bajar paso"
                disabled={working || selectedIndex === flow.steps.length - 1}
                onClick={() => move(1)}
                size="icon"
                type="button"
                variant="outline"
              >
                <ArrowDown />
              </Button>
            </ActionTip>
            <ActionTip label="Eliminar paso">
              <Button
                disabled={working || flow.steps.length === 1}
                onClick={onDelete}
                type="button"
                variant="outline"
              >
                <Trash2 /> <span className="max-sm:sr-only">Eliminar</span>
              </Button>
            </ActionTip>
          </div>
        </div>
        <ConnectionSelector
          key={JSON.stringify([step.id, environment])}
          environment={environment}
          listConnections={listConnections}
          value={step.connectionId}
          onChange={(connectionId) => onUpdate({ connectionId })}
          disabled={working}
        />
        <div className="mt-3 border-t pt-2">
          <RequestTransfer
            key={JSON.stringify([flow.id, step.id])}
            step={step}
            working={working}
            onAppend={(incoming) => {
              const replace =
                flow.steps.length === 1 &&
                step.url === "https://" &&
                step.name === "Nuevo request" &&
                !step.body &&
                !step.connectionId &&
                !step.oauth &&
                !step.auth &&
                !step.cache &&
                !step.mock &&
                !step.outputs?.length &&
                !step.checks?.length &&
                step.method === "GET" &&
                Object.keys(step.headers).length === 1 &&
                step.headers.accept === "application/json" &&
                !step.pre &&
                !step.post;
              const previous = replace ? [] : flow.steps;
              onReplaceSteps([...previous, ...incoming]);
              onSelectStep(previous.length);
              onEditorChange("body");
            }}
          />
        </div>
        <details className="mt-3 rounded-md border px-3 text-sm open:pb-3">
          <summary className="min-h-11 cursor-pointer py-3 font-medium">
            Editor visual de parámetros, cabeceras y cuerpo
          </summary>
          <VisualEditor
            key={step.id}
            step={step}
            working={working}
            onUpdate={(patch) =>
              patch.bodyType !== undefined
                ? applyBodyType(patch.bodyType)
                : onUpdate(patch)
            }
          />
        </details>
        <div
          className="mt-4 flex flex-wrap gap-1"
          role="tablist"
          aria-label="Editor de request"
        >
          {(["body", "headers", "pre", "post", "cache", "checks"] as const).map(
            (pane) => (
              <Button
                aria-selected={editor === pane}
                key={pane}
                onClick={() => onEditorChange(pane)}
                role="tab"
                size="sm"
                type="button"
                variant={editor === pane ? "secondary" : "ghost"}
              >
                {pane === "body"
                  ? "Body"
                  : pane === "headers"
                    ? "Headers / Auth"
                    : pane === "pre"
                      ? "Pre-request JS"
                      : pane === "cache"
                        ? "Caché"
                        : pane === "checks"
                          ? "Pruebas"
                          : "Post-response JS"}
              </Button>
            ),
          )}
        </div>
        <div className="mt-3">
          {editor === "body" &&
            (step.bodyType === "none" ||
              ["GET", "HEAD"].includes(step.method)) && (
              <p className="rounded-md bg-muted/40 px-3 py-3 text-sm text-muted-foreground">
                {["GET", "HEAD"].includes(step.method)
                  ? `Savia no envía cuerpo en solicitudes ${step.method}. Usa los parámetros de la URL o las cabeceras.`
                  : "Elige JSON, XML o texto en Tipo de body para enviar contenido."}
                {step.body &&
                  " El contenido guardado se conserva en el borrador."}
              </p>
            )}
          {editor === "body" &&
          step.bodyType === "none" &&
          !step.body ? null : editor === "checks" ? (
            <>
              <RequestChecks
                step={step}
                working={working}
                onUpdate={onUpdate}
              />
              <StepMappings step={step} working={working} onUpdate={onUpdate} />
            </>
          ) : editor === "cache" ? (
            <CacheEditor
              auth={flow.kind === "auth" || Boolean(step.oauth)}
              step={step}
              working={working}
              onUpdate={onUpdate}
            />
          ) : editor === "headers" ? (
            <HeadersEditor step={step} onUpdate={onUpdate} working={working} />
          ) : (
            <CodeEditor
              key={JSON.stringify([step.id, editor])}
              label={
                editor === "body" ? "Body del request" : "Script JavaScript"
              }
              language={editor === "body" ? bodyLanguage(step) : "javascript"}
              onChange={(value) => onUpdate({ [editor]: value })}
              readOnly={working}
              value={step[editor]}
            />
          )}
        </div>
      </div>
    </SplitPanel>
  );
}

function HeadersEditor({
  step,
  working,
  onUpdate,
}: {
  step: RequestStep;
  working: boolean;
  onUpdate(patch: Partial<RequestStep>): void;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  return (
    <div className="space-y-3 rounded-md border bg-muted/15 p-3">
      <fieldset className="grid gap-2 rounded-md border bg-background/70 p-3">
        <legend className="px-1 text-sm font-medium">Autenticación</legend>
        <label className="grid gap-1.5 text-sm font-medium">
          Tipo de autenticación
          <select
            aria-label="Autenticación"
            className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3"
            disabled={working}
            onChange={(event) =>
              onUpdate({
                oauth:
                  event.target.value === "oauth"
                    ? {
                        tokenUrl: "",
                        clientIdKey: "client_id",
                        clientSecretKey: "client_secret",
                      }
                    : undefined,
                auth:
                  event.target.value === "basic"
                    ? (step.auth ?? { username: "", password: "" })
                    : undefined,
              })
            }
            value={step.oauth ? "oauth" : step.auth ? "basic" : "none"}
          >
            <option value="none">Sin Basic (Bearer en headers)</option>
            <option value="basic">Basic Auth</option>
            <option value="oauth">OAuth 2.0 · Client Credentials / PKCE</option>
          </select>
        </label>
        <AuthTools
          key={step.id}
          step={step}
          working={working}
          onUpdate={onUpdate}
        />
        {step.auth ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium">
              Usuario (variable)
              <VariableInput
                aria-label="Usuario (variable)"
                disabled={working}
                onChange={(username) =>
                  onUpdate({ auth: { ...step.auth!, username } })
                }
                value={step.auth.username}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-medium">
              Contraseña (variable)
              <VariableInput
                aria-label="Contraseña (variable)"
                disabled={working}
                onChange={(password) =>
                  onUpdate({ auth: { ...step.auth!, password } })
                }
                value={step.auth.password}
              />
            </label>
          </div>
        ) : null}
      </fieldset>
      {Object.entries(step.headers).map(([key, headerValue]) => (
        <div
          className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]"
          key={key}
        >
          <Input
            aria-label={key}
            disabled={working}
            onChange={(event) =>
              onUpdate({
                headers: Object.fromEntries(
                  Object.entries(step.headers).map(([candidate, value]) =>
                    candidate === key
                      ? [event.target.value, value]
                      : [candidate, value],
                  ),
                ),
              })
            }
            value={key}
          />
          <VariableInput
            aria-label={`Valor de ${key}`}
            disabled={working}
            onChange={(next) =>
              onUpdate({ headers: { ...step.headers, [key]: next } })
            }
            value={headerValue}
          />
          <ActionTip label="Eliminar encabezado">
            <Button
              aria-label={`Eliminar ${key}`}
              disabled={working}
              onClick={() =>
                onUpdate({
                  headers: Object.fromEntries(
                    Object.entries(step.headers).filter(
                      ([candidate]) => candidate !== key,
                    ),
                  ),
                })
              }
              size="icon"
              type="button"
              variant="ghost"
            >
              <Trash2 />
            </Button>
          </ActionTip>
        </div>
      ))}
      <form
        className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          onUpdate({ headers: { ...step.headers, [name.trim()]: value } });
          setName("");
          setValue("");
        }}
      >
        <Input
          aria-label="Nuevo header"
          disabled={working}
          onChange={(event) => setName(event.target.value)}
          placeholder="Header"
          value={name}
        />
        <Input
          aria-label="Valor del nuevo header"
          disabled={working}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Valor / {{variable}}"
          value={value}
        />
        <Button disabled={working} type="submit" variant="outline">
          Agregar
        </Button>
      </form>
    </div>
  );
}

function VariablesEditor({
  flow,
  working,
  allowReset,
  onUpdate,
  onRemove,
  readStoredValue,
  onReset,
  onAdd,
  environment,
}: {
  environment: RequestRun["environment"];
  flow: RequestFlow;
  working: boolean;
  allowReset: boolean;
  onUpdate(
    index: number,
    patch: Partial<RequestVariable>,
  ): RequestVariable | undefined;
  onRemove(index: number): void;
  readStoredValue(key: string): Promise<string | undefined>;
  onReset(index: number): void;
  onAdd(key?: string, secret?: boolean): void;
}) {
  const [addedKey, setAddedKey] = useState<string>();
  const available = (flow.missingTemplateVariables ?? []).filter(
    ({ key }) => !flow.variables.some((row) => row.key === key),
  );
  const addFromTemplate = (key: string) => {
    const entry = available.find((item) => item.key === key);
    if (!entry || working) return;
    setAddedKey(entry.key);
    onAdd(entry.key, entry.secret);
  };
  return (
    <section className="min-w-0 rounded-lg border p-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-base font-semibold">Variables del flow</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Un secreto vacío conserva su valor guardado.
            {allowReset &&
            flow.variables.some(
              (variable) =>
                variable.overridden &&
                variable.hasPlatformDefault &&
                !hasRenamedVariableKey(variable),
            )
              ? " Restablecer devuelve una variable al valor de plataforma."
              : null}
          </p>
        </div>
        <Button
          disabled={working}
          onClick={() => onAdd()}
          type="button"
          variant="outline"
        >
          <Plus /> Agregar variable
        </Button>
      </div>
      {available.length === 1 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          Disponible en la plantilla
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto max-w-full whitespace-normal py-1.5 break-all"
            disabled={working}
            onClick={() => addFromTemplate(available[0].key)}
          >
            Agregar {available[0].key}
          </Button>
        </div>
      ) : available.length > 1 ? (
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          Agregar de la plantilla
          <select
            className="h-9 max-w-full rounded-md border bg-background px-2"
            value=""
            disabled={working}
            onChange={(event) => addFromTemplate(event.target.value)}
          >
            <option value="">Elige una variable</option>
            {available.map(({ key }) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {environment && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <label className="flex flex-wrap items-center gap-2">
            Personalizar para {environmentNames[environment]}
            <select
              value=""
              className="h-9 max-w-full rounded-md border bg-background px-2"
              disabled={working}
              onChange={(e) => {
                const base = flow.variables.find(
                  (v) => v.key === e.target.value,
                );
                if (base) onAdd(`env.${environment}.${base.key}`, base.secret);
              }}
            >
              <option value="">Elige una variable base</option>
              {flow.variables
                .filter(
                  (v) =>
                    v.key &&
                    !v.key.startsWith("env.") &&
                    !flow.variables.some(
                      (other) => other.key === `env.${environment}.${v.key}`,
                    ),
                )
                .map((v) => (
                  <option key={v.key}>{v.key}</option>
                ))}
            </select>
          </label>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Para cambiar una variable según el entorno, usa env.development.clave,
        env.test.clave o env.production.clave. En los pasos usa la referencia
        sin prefijo, por ejemplo <code>{"{{clave}}"}</code>.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-160 text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="pb-2 pr-3 font-medium">Clave</th>
              <th className="pb-2 pr-3 font-medium">Valor</th>
              <th className="pb-2 pr-3 font-medium">Secreto</th>
              <th className="pb-2" />
            </tr>
          </thead>
          <tbody>
            {flow.variables.map((variable, index) => (
              <tr
                className="border-b last:border-0"
                key={variable.draft?.id ?? `stored:${variable.key}`}
              >
                <td className="py-2 pr-3">
                  <Input
                    aria-label={`Clave ${index + 1}`}
                    disabled={working}
                    onChange={(event) =>
                      onUpdate(index, { key: event.target.value })
                    }
                    value={variable.key}
                  />
                </td>
                <td className="py-2 pr-3">
                  <VariableValueInput
                    autoFocus={
                      variable.key === addedKey &&
                      !!variable.draft?.id.startsWith("new:")
                    }
                    disabled={working}
                    onChange={(value) => onUpdate(index, { value })}
                    readStoredValue={readStoredValue}
                    variable={variable}
                  />
                </td>
                <td className="py-2 pr-3">
                  <input
                    aria-label={`Secreto ${variable.key}`}
                    checked={variable.secret}
                    disabled={working}
                    onChange={(event) =>
                      onUpdate(index, { secret: event.target.checked })
                    }
                    type="checkbox"
                  />
                </td>
                <td className="py-2">
                  <span className="flex gap-1">
                    {allowReset &&
                    variable.overridden &&
                    variable.hasPlatformDefault &&
                    !hasRenamedVariableKey(variable) ? (
                      <ActionTip label="Volver al valor de plataforma">
                        <Button
                          aria-label={`Restablecer ${variable.key}`}
                          disabled={working}
                          onClick={() => onReset(index)}
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          <RotateCcw />
                        </Button>
                      </ActionTip>
                    ) : null}
                    <ActionTip label="Eliminar variable">
                      <Button
                        aria-label={`Eliminar ${variable.key}`}
                        disabled={working}
                        onClick={() => onRemove(index)}
                        size="icon"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 />
                      </Button>
                    </ActionTip>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function VariableValueInput({
  autoFocus,
  variable,
  disabled,
  onChange,
  readStoredValue,
}: {
  autoFocus: boolean;
  variable: RequestVariable;
  disabled: boolean;
  onChange(value: string): RequestVariable | undefined;
  readStoredValue(key: string): Promise<string | undefined>;
}) {
  // A stored secret belongs to this field until an explicit edit updates the draft.
  const [preview, setPreview] = useState<{
    variable: RequestVariable;
    read: typeof readStoredValue;
    status: "loading" | "visible" | "error";
    value?: string;
  }>();
  const current =
    preview?.variable === variable && preview.read === readStoredValue
      ? preview
      : undefined;
  const pending = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    setPreview((previous) =>
      previous?.variable === variable && previous.read === readStoredValue
        ? previous
        : undefined,
    );
    return () => {
      pending.current = null;
    };
  }, [variable, readStoredValue]);

  const visible = current?.status === "visible";
  const loading = current?.status === "loading";
  const configuredForKey =
    variable.configured && !hasRenamedVariableKey(variable);
  // Older workers report only the presence of a tenant row. A new worker
  // also marks an empty secret override that falls back to the platform.
  const platformOnly =
    variable.secret &&
    configuredForKey &&
    !variable.value &&
    (variable.inheritedSecret ||
      (variable.hasPlatformDefault && variable.overridden === false));
  const toggle = async () => {
    if (visible) {
      setPreview(undefined);
      return;
    }
    const source = { variable, read: readStoredValue };
    if (!configuredForKey || variable.value) {
      setPreview({ ...source, status: "visible" });
      return;
    }
    const request = Symbol();
    pending.current = request;
    setPreview({ ...source, status: "loading" });
    try {
      const value = await readStoredValue(variable.key);
      if (pending.current === request) {
        setPreview(
          value === undefined
            ? undefined
            : { ...source, status: "visible", value },
        );
      }
    } catch {
      if (pending.current === request)
        setPreview({ ...source, status: "error" });
    }
  };

  return (
    <>
      <div className="flex min-w-56 gap-2">
        <Input
          aria-label={`Valor de ${variable.key}`}
          autoComplete="off"
          autoFocus={autoFocus}
          disabled={disabled}
          onChange={(event) => {
            const next = onChange(event.target.value);
            setPreview(
              visible && next
                ? { variable: next, read: readStoredValue, status: "visible" }
                : undefined,
            );
          }}
          placeholder={
            platformOnly
              ? "Solo en la plataforma"
              : configuredForKey && variable.secret
                ? "•••••••• · guardado"
                : "Escribe un valor"
          }
          type={variable.secret && !visible ? "password" : "text"}
          value={current?.value ?? variable.value}
        />
        {variable.secret && !platformOnly ? (
          <Button
            disabled={disabled || loading}
            onClick={() => void toggle()}
            size="sm"
            type="button"
            variant="outline"
          >
            {visible ? "Ocultar" : loading ? "Mostrando…" : "Mostrar"}
          </Button>
        ) : null}
      </div>
      {current?.status === "error" ? (
        <p className="mt-1 text-sm text-destructive" role="alert">
          No se pudo mostrar el secreto.
        </p>
      ) : null}
    </>
  );
}

function RunPanel({
  flow,
  input,
  inputRevision,
  mode,
  working,
  activeRun,
  onInputChange,
  onRestoreInput,
  readStandardResult,
}: {
  flow: RequestFlow;
  input: string;
  inputRevision: number;
  mode: "mock" | "live";
  working: boolean;
  activeRun: RequestRun | null;
  onInputChange(value: string): void;
  onRestoreInput(): void;
  readStandardResult(flowId: string, runId: string): Promise<RequestResult>;
}) {
  const inputHeading = useRef<HTMLHeadingElement>(null);
  return (
    <SplitPanel initial={40} collapsible="entrada">
      <section className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h2
            ref={inputHeading}
            tabIndex={-1}
            className="scroll-mt-20 text-base font-semibold"
          >
            Datos de la operación
          </h2>
          <ActionTip label="Restaurar entrada del flow">
            <Button
              disabled={working}
              onClick={onRestoreInput}
              size="sm"
              type="button"
              variant="ghost"
              aria-label="Restaurar entrada del flow"
            >
              <RotateCcw aria-hidden />
              Restaurar
            </Button>
          </ActionTip>
        </div>
        <p
          className={
            mode === "mock"
              ? "my-2 text-sm text-muted-foreground"
              : "my-2 break-words rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
          }
        >
          {mode === "mock"
            ? "La simulación usa datos de ejemplo sin llamar al proveedor."
            : `La próxima ejecución enviará estos datos a ${requestDestinationLabel(flow)} sin reintentos.`}
        </p>
        <CodeEditor
          key={inputRevision}
          height="16rem"
          label="Entrada JSON"
          readOnly={working}
          onChange={onInputChange}
          value={input}
        />
        <p className="mt-2 text-xs text-muted-foreground">
          La entrada es temporal. Usa Guardar para conservarla en el flow.
        </p>
      </section>
      <section
        className={
          activeRun ? "min-w-0 @max-[52rem]/panels:order-first" : "min-w-0"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h2 className="text-base font-semibold">Resultado de la ejecución</h2>
          {activeRun && (
            <Button
              className="@min-[52rem]/panels:hidden"
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                inputHeading.current?.focus({ preventScroll: true });
                inputHeading.current?.scrollIntoView({ block: "start" });
              }}
            >
              Ver entrada <ArrowDown aria-hidden />
            </Button>
          )}
        </div>
        {!activeRun ? (
          <div className="flex min-h-48 flex-col items-center justify-center text-center">
            <Workflow className="size-8 text-primary" />
            <h3 className="mt-3 font-semibold">Todo listo para empezar</h3>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Al ejecutar verás el estado de cada request y el resultado final.
            </p>
          </div>
        ) : (
          <div key={activeRun.id} className="mt-2 min-w-0 space-y-4">
            <RunDetails run={activeRun} />
            <StandardResult
              flowId={activeRun.flowId}
              read={readStandardResult}
              runId={activeRun.id}
            />
          </div>
        )}
      </section>
    </SplitPanel>
  );
}
