import { ExternalErrorNotice } from "./external-error-notice";
import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { RESULT_REACT_EXAMPLE } from "./result-react-example";
import { resultHtmlExample } from "./result-html-example";
import { ResultCards } from "./result-cards";
import { ChevronRight, RefreshCw } from "lucide-react";
import "./request-wizard.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import {
  requestPageSchema,
  type RequestAction,
} from "@savia/studio-shared/request-page";
import {
  requestPageApi,
  executeRequestPageAction,
  type PageRun,
} from "./request-page-api";
import { getStudioRuntime } from "./runtime";
import { jsonPointer } from "@savia/studio-shared/collection-operations";
import { canonicalJson } from "@savia/studio-shared/solution-package";
import DynamicForm from "./dynamic-form";
import { useFormValidationScope } from "./use-form-validation-scope";
import { LookupActions } from "./lookup-actions";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import { useSessionGeneration } from "@/auth/session-scope";
import { isReadAccessDenied } from "@/queries/read-state";
import RequestCrudPage from "./request-crud-page";

function RefreshResultsButton({ onClick }: { onClick: () => void }) {
  const t = useMessages(automationMessages);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t("Actualizar resultados")}
          onClick={onClick}
        >
          <RefreshCw size={15} aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {t("Actualizar resultados")}
      </TooltipContent>
    </Tooltip>
  );
}
function ExecutionModeControl({
  mode,
  busy,
  compact,
  inline,
  onChange,
}: {
  mode: "live" | "mock";
  busy: boolean;
  compact?: boolean;
  inline?: boolean;
  onChange: (mode: "live" | "mock") => void;
}) {
  const t = useMessages(automationMessages);

  function change(next: "live" | "mock") {
    if (
      next === "live" &&
      mode === "mock" &&
      !window.confirm(
        t(
          "En modo Real las cotizaciones contactan a los proveedores. ¿Continuar?",
        ),
      )
    ) {
      return;
    }
    onChange(next);
  }
  if (compact) {
    return (
      <details
        className={`request-execution-mode${inline ? " request-execution-mode--inline" : ""}`}
      >
        <summary>
          <span
            className={`request-mode-chip request-mode-chip--${mode}`}
            aria-hidden="true"
          >
            {mode === "live" ? t("Real") : t("Simulación")}
          </span>
          <span className="request-execution-mode-label">
            {t("Modo de ejecución")}
          </span>
        </summary>
        <fieldset disabled={busy} className="request-execution-mode-options">
          <legend className="sr-only">{t("Modo de ejecución")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="execution-mode"
              checked={mode === "live"}
              onChange={() => change("live")}
            />
            {t("Real — contacta proveedores")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="execution-mode"
              checked={mode === "mock"}
              onChange={() => change("mock")}
            />
            {t("Simulación — respuestas de prueba")}
          </label>
        </fieldset>
      </details>
    );
  }
  return (
    <label className="grid gap-1 text-sm">
      {t("Modo de ejecución")}
      <select
        aria-label={t("Modo de ejecución")}
        className="rounded-md border bg-background p-2"
        value={mode}
        disabled={busy}
        onChange={(e) => change(e.target.value as "live" | "mock")}
      >
        <option value="live">{t("Real")}</option>
        <option value="mock">{t("Simulación")}</option>
      </select>
    </label>
  );
}
function defaultSelectedActions(actions: RequestAction[]) {
  const submitActions = actions.filter((action) => action.kind === "submit");
  return submitActions.length ? [submitActions[0].id] : [];
}

type QuoteSubmission = {
  formFingerprint: string;
  pendingActions: Map<string, string>;
};

export default function RequestPage({
  object,
  onOpenRecord,
}: {
  object: StudioObject;
  onOpenRecord?: (record: StudioRecord) => void;
}) {
  const config = requestPageSchema.parse(object.config.studio?.requestPage);
  if (config.crud)
    return (
      <RequestCrudPage
        object={object}
        config={{ ...config, crud: config.crud }}
        onOpenRecord={onOpenRecord}
      />
    );
  return <LegacyRequestPage object={object} />;
}

function LegacyRequestPage({ object }: { object: StudioObject }) {
  const t = useMessages(automationMessages);
  const locale = useAppLocale();
  const labels: Record<string, string> = {
    running: t("En proceso"),
    complete: t("Completado"),
    success: t("Resultado disponible"),
    partial: t("Resultado parcial"),
    no_result: t("Sin resultados"),
    error: t("No se completó"),
    failed: t("No se completó"),
    pending: t("En proceso"),
  };

  function display(value: unknown, format: string, currency?: string | null) {
    if (value === null || value === undefined || value === "")
      return t("No informado");
    if (format === "money" && Number.isFinite(Number(value))) {
      try {
        return new Intl.NumberFormat(intlLocale(locale), {
          style: "currency",
          currency: currency ?? "COP",
        }).format(Number(value));
      } catch {
        return String(value);
      }
    }
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  }

  const config = requestPageSchema.parse(object.config.studio?.requestPage);
  const submitActions = config.actions.filter(
    (action) => action.kind === "submit",
  );
  const currentConfig = useRef(config);
  currentConfig.current = config;
  const isWizard = !!object.config.studio?.wizard?.enabled;
  const subtitle = isWizard
    ? object.description?.trim()
    : t("Completa los datos y selecciona las operaciones que deseas ejecutar.");
  const [surface, setSurface] = useState<"form" | "results">("form");
  const formVisible = !isWizard || surface === "form";
  const tenantId = String(getStudioRuntime().tenantId ?? 0);
  const sessionGeneration = useSessionGeneration();
  const scopeKey = `${sessionGeneration}:${tenantId}:${object.name}`;
  const [selected, setSelected] = useState(() =>
    defaultSelectedActions(config.actions),
  );
  const availableSelection = selected.filter((id) =>
    submitActions.some((action) => action.id === id),
  );
  if (availableSelection.length !== selected.length) {
    // Keep the draft and remove unavailable products from the selection.
    setSelected(availableSelection);
  }
  const [showHistory, setShowHistory] = useState(false);
  const [mode, setMode] = useState<"live" | "mock">("live");
  const [runs, setRuns] = useState<PageRun[]>([]),
    [runsScope, setRunsScope] = useState(scopeKey),
    [loading, setLoading] = useState(true),
    [resultsError, setResultsError] = useState(""),
    [executionError, setExecutionError] = useState("");
  const [accessError, setAccessError] = useState("");
  const error = accessError || executionError || resultsError;
  const [values, setValues] = useState<Record<string, unknown>>({}),
    [formVersion, setFormVersion] = useState(0);
  const validationSettings = canonicalJson([
    config.actions.map(({ id, kind, operationId, input, output }) => [
      id,
      kind,
      operationId,
      input,
      output,
    ]),
    object.config.fields,
    object.config.studio?.wizard,
  ]);
  const validation = useFormValidationScope(
    scopeKey,
    formVersion,
    formVisible,
    mode,
    validationSettings,
    ...selected,
  );
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const submissions = useRef(new Map<string, QuoteSubmission>());
  const latestSubmission = useRef<Map<string, string> | undefined>(undefined);
  const alive = useRef(true);
  const scopeGeneration = useRef(0);
  const currentScope = useRef(scopeKey);
  const accessBoundary = useRef<{ denial: Error | null }>({ denial: null });
  if (currentScope.current !== scopeKey) {
    currentScope.current = scopeKey;
    scopeGeneration.current++;
    submissions.current.clear();
    latestSubmission.current = undefined;
    accessBoundary.current = { denial: null };
  }
  const hideProtectedRuns = useCallback((denial: Error) => {
    accessBoundary.current = { denial };
    setRuns([]);
    setExecutionError("");
    setResultsError("");
    setAccessError(denial.message);
  }, []);
  const confirmSubmissionAction = useCallback((run: PageRun) => {
    if (run.status !== "complete" && run.status !== "failed") return;
    for (const [fingerprint, { pendingActions }] of submissions.current) {
      if (pendingActions.get(run.actionId) !== run.id) continue;
      pendingActions.delete(run.actionId);
      if (pendingActions.size > 0) continue;
      submissions.current.delete(fingerprint);
      if (latestSubmission.current === pendingActions) {
        latestSubmission.current = undefined;
        setExecutionError("");
      }
    }
  }, []);
  const refreshRunning = useRef(false);
  const refreshAgain = useRef(false);
  const receiptVersion = useRef(0);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  const refresh = useCallback(async () => {
    if (currentScope.current !== scopeKey) return;
    if (refreshRunning.current) {
      refreshAgain.current = true;
      return;
    }
    refreshRunning.current = true;
    const generation = scopeGeneration.current;
    const version = receiptVersion.current;
    const access = accessBoundary.current;
    try {
      const result = await requestPageApi<{ data: PageRun[] }>(
        "/runs?" + new URLSearchParams({ tenantId, pageName: object.name }),
      );
      if (alive.current && generation === scopeGeneration.current) {
        if (
          access !== accessBoundary.current ||
          version !== receiptVersion.current
        ) {
          refreshAgain.current = true;
          return;
        }
        setRuns(result.data);
        setRunsScope(scopeKey);
        setAccessError("");
        setResultsError("");
        for (const run of result.data) confirmSubmissionAction(run);
      }
    } catch (e) {
      if (
        alive.current &&
        generation === scopeGeneration.current &&
        access === accessBoundary.current
      ) {
        if (isReadAccessDenied(e)) hideProtectedRuns(e as Error);
        else setResultsError((e as Error).message);
      }
    } finally {
      if (alive.current && generation === scopeGeneration.current)
        setLoading(false);
      refreshRunning.current = false;
      if (alive.current && refreshAgain.current) {
        refreshAgain.current = false;
        queueMicrotask(() => void refreshRef.current?.());
      }
    }
  }, [
    tenantId,
    object.name,
    scopeKey,
    hideProtectedRuns,
    confirmSubmissionAction,
  ]);
  refreshRef.current = refresh;
  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);
  useEffect(() => {
    setRuns([]);
    setRunsScope(scopeKey);
    setLoading(true);
    setAccessError("");
    setResultsError("");
    setExecutionError("");
    setBusy(false);
    setValues({});
    setFormVersion((version) => version + 1);
    setSelected(defaultSelectedActions(currentConfig.current.actions));
    submitting.current = false;
  }, [scopeKey]);
  const { status: realtimeStatus } = useRealtimeTopics({
    topics: ["request-pages"],
    onConnected: (reason) => {
      if (reason === "initial" || reason === "recovered") void refresh();
    },
    onEvent: (event) => {
      if (event.collection === object.name) void refresh();
    },
  });
  const scopedRuns = runsScope === scopeKey ? runs : [];
  const displayedRuns = showHistory
    ? scopedRuns
    : scopedRuns.filter(
        (run, index) =>
          scopedRuns.findIndex((other) => other.actionId === run.actionId) ===
          index,
      );
  const pending = scopedRuns.some(
    (run) =>
      run.status === "running" &&
      Date.now() - Date.parse(run.createdAt) < 360000,
  );
  useEffect(() => {
    if (!pending && !busy) return;
    const refreshVisible = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    window.addEventListener("focus", refreshVisible);
    if (realtimeStatus === "live")
      document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [realtimeStatus, pending, busy, refresh]);
  const isSubmissionCurrent = () =>
    currentScope.current === scopeKey &&
    formVisible &&
    validation.isCurrent() &&
    !submitting.current;
  const changeMode = (next: typeof mode) => {
    if (next === mode) return;
    validation.invalidate();
    setMode(next);
  };
  const execute = async (
    action: RequestAction,
    data: Record<string, unknown>,
    id?: string,
  ) => {
    if (currentScope.current !== scopeKey)
      throw new Error("The request page changed before execution started.");
    const generation = scopeGeneration.current;
    const access = accessBoundary.current;
    const run = await executeRequestPageAction(
      object.name,
      action,
      data,
      mode,
      id,
    ).catch((reason: unknown) => {
      if (alive.current && generation === scopeGeneration.current) {
        const currentAccess = accessBoundary.current;
        if (access !== currentAccess && currentAccess.denial)
          throw currentAccess.denial;
        if (isReadAccessDenied(reason)) hideProtectedRuns(reason as Error);
      }
      throw reason;
    });
    if (alive.current && generation === scopeGeneration.current) {
      const currentAccess = accessBoundary.current;
      if (access !== currentAccess && currentAccess.denial)
        throw currentAccess.denial;
      receiptVersion.current++;
      setAccessError("");
      setRuns((previous) => {
        if (
          run.status === "running" &&
          previous.some(
            (known) => known.id === run.id && known.status !== "running",
          )
        )
          return previous;
        return [run, ...previous.filter((known) => known.id !== run.id)];
      });
      setRunsScope(scopeKey);
    }
    return run;
  };
  return (
    <section
      className={`mx-auto max-w-6xl ${isWizard ? "request-wizard space-y-4" : "space-y-6"}`}
      aria-label={object.label}
    >
      <header
        className={
          isWizard
            ? "request-wizard-header"
            : "flex flex-wrap items-center justify-between gap-4"
        }
      >
        <div className="request-wizard-heading">
          <h1
            className={
              isWizard ? "text-lg font-semibold" : "text-2xl font-semibold"
            }
          >
            {object.label}
          </h1>
          {subtitle && (
            <p
              className={
                isWizard
                  ? "request-wizard-subtitle"
                  : "mt-1.5 text-sm text-muted-foreground"
              }
            >
              {subtitle}
            </p>
          )}
        </div>
        {isWizard ? (
          <div className="request-wizard-toolbar">
            <ExecutionModeControl
              compact
              inline
              mode={mode}
              busy={busy}
              onChange={changeMode}
            />
            <RefreshResultsButton onClick={() => void refresh()} />
          </div>
        ) : (
          <ExecutionModeControl mode={mode} busy={busy} onChange={changeMode} />
        )}
      </header>
      {isWizard && (
        <nav
          className="view-tabs request-wizard-tabs"
          aria-label={t("Vista del cotizador")}
        >
          <button
            type="button"
            className={surface === "form" ? "selected" : ""}
            aria-pressed={surface === "form"}
            onClick={() => setSurface("form")}
          >
            {t("Preparar cotización")}
          </button>
          <button
            type="button"
            className={surface === "results" ? "selected" : ""}
            aria-pressed={surface === "results"}
            onClick={() => {
              if (formVisible) validation.invalidate();
              setSurface("results");
            }}
          >
            {t("Resultados")}
            {scopedRuns.length ? ` (${scopedRuns.length})` : ""}
          </button>
        </nav>
      )}
      {isWizard && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div
        hidden={!formVisible}
        className="request-capture rounded-xl border bg-card p-6"
      >
        <details className="request-products">
          <summary className="request-products-summary">
            <ChevronRight
              className="request-products-chevron"
              aria-hidden="true"
            />
            <span className="request-products-summary-label">
              {t("Cotizar con")}
            </span>
            <span className="request-products-summary-meta">
              {selected.length}{" "}
              {selected.length === 1 ? t("producto") : t("productos")}
            </span>
          </summary>
          <fieldset disabled={busy} className="request-products-fieldset">
            <legend className="sr-only">{t("Cotizar con")}</legend>
            <div className="request-products-options">
              {submitActions.map((a) => (
                <label className="request-products-option" key={a.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(a.id)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      if (checked === selected.includes(a.id)) return;
                      validation.invalidate();
                      setSelected((v) =>
                        checked ? [...v, a.id] : v.filter((id) => id !== a.id),
                      );
                    }}
                  />
                  <span>{a.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </details>
        <DynamicForm
          key={formVersion}
          object={object}
          values={values}
          isSubmissionCurrent={isSubmissionCurrent}
          submitLabel={busy ? t("Cotizando…") : config.submitLabel}
          renderFieldActions={(field) => {
            const actions = config.actions.filter(
              (a) => a.kind === "lookup" && Object.values(a.input)[0] === field,
            );
            return actions.length ? (
              <LookupActions
                fieldName={field}
                actions={actions}
                execute={execute}
              />
            ) : null;
          }}
          onSave={async (data) => {
            if (!isSubmissionCurrent()) return;
            const selectedActions = submitActions.filter((a) =>
              selected.includes(a.id),
            );
            if (!selectedActions.length)
              throw new Error(t("Selecciona al menos una operación."));
            const formFingerprint = canonicalJson([mode, data]);
            const fingerprint = canonicalJson([
              formFingerprint,
              selectedActions.map((action) => action.id),
            ]);
            let pendingActions =
              submissions.current.get(fingerprint)?.pendingActions;
            if (!pendingActions) {
              const unresolvedActions = new Map<string, string>();
              for (const submission of submissions.current.values()) {
                if (submission.formFingerprint !== formFingerprint) continue;
                for (const [actionId, runId] of submission.pendingActions)
                  unresolvedActions.set(actionId, runId);
              }
              pendingActions = new Map(
                selectedActions.map((action) => [
                  action.id,
                  unresolvedActions.get(action.id) ?? crypto.randomUUID(),
                ]),
              );
              submissions.current.set(fingerprint, {
                formFingerprint,
                pendingActions,
              });
            }
            latestSubmission.current = pendingActions;
            submitting.current = true;
            const generation = scopeGeneration.current;
            setBusy(true);
            setExecutionError("");
            try {
              await Promise.all(
                selectedActions.map(async (a) => {
                  const id = pendingActions.get(a.id);
                  if (!id) return;
                  try {
                    const run = await execute(a, data, id);
                    if (generation === scopeGeneration.current)
                      confirmSubmissionAction(run);
                  } catch (e) {
                    if (
                      alive.current &&
                      generation === scopeGeneration.current &&
                      pendingActions.has(a.id) &&
                      !isReadAccessDenied(e)
                    )
                      setExecutionError((e as Error).message);
                  }
                }),
              );
              await refresh();
              if (
                isWizard &&
                alive.current &&
                generation === scopeGeneration.current
              )
                setSurface("results");
            } finally {
              if (generation === scopeGeneration.current) {
                submitting.current = false;
                if (alive.current) setBusy(false);
              }
            }
          }}
        />
      </div>
      <section
        className="rounded-xl border bg-card p-6 space-y-4"
        hidden={isWizard && surface !== "results"}
        aria-label={t("Resultados de la página")}
      >
        {!isWizard && (
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              {t("Resultados e historial")}
            </h2>
            <RefreshResultsButton onClick={() => void refresh()} />
          </header>
        )}
        <label className="request-results-history flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showHistory}
            onChange={(e) => setShowHistory(e.target.checked)}
          />
          {t("Mostrar todas las ejecuciones")}
        </label>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {accessError ? null : loading ? (
          <div className="space-y-3" role="status" aria-live="polite">
            <p className="text-xs font-medium text-muted-foreground">
              {t("Cargando resultados…")}
            </p>
            <div className="overflow-hidden rounded-md border bg-card">
              <div className="flex items-center gap-4 border-b bg-muted/40 px-4 py-3">
                <Skeleton className="h-4 w-28 my-0.5" />
                <Skeleton className="h-4 w-24 my-0.5" />
                <Skeleton className="h-4 w-32 my-0.5" />
                <Skeleton className="h-4 w-20 my-0.5" />
              </div>
              <div className="divide-y">
                {Array.from({ length: 4 }, (_, rowIndex) => (
                  <div
                    key={rowIndex}
                    className="flex items-center gap-4 px-4 py-3.5"
                  >
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-4 w-16" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : runs.length === 0 ? (
          <p className="text-muted-foreground">
            {t("Al ejecutar una operación, sus resultados aparecerán aquí.")}
          </p>
        ) : config.resultLayout && config.resultLayout !== "table" ? (
          <ResultCards
            customReact={
              config.resultLayout === "react"
                ? config.resultReact || RESULT_REACT_EXAMPLE
                : undefined
            }
            customHtml={
              config.resultLayout === "html"
                ? config.resultHtml?.trim()
                  ? config.resultHtml
                  : resultHtmlExample(config.resultColumns)
                : undefined
            }
            columns={config.resultColumns}
            comparison={
              config.resultLayout === "comparison" ||
              config.resultLayout === "html"
            }
            rows={displayedRuns.flatMap((run) => {
              const rawOffers =
                (run.result as any)?.type === "quote" &&
                Array.isArray((run.result as any)?.data?.offers) &&
                (run.result as any).data.offers.length
                  ? (run.result as any).data.offers
                  : null;
              const offers = rawOffers ?? [null];
              return offers.map((offer: any, index: number) => ({
                id: `${run.id}:${index}`,
                title: run.label,
                status: labels[run.result?.status ?? run.status] ?? run.status,
                simulation: run.mode === "mock",
                date: run.createdAt,
                values: config.resultColumns.map((col) =>
                  display(
                    jsonPointer(offer ?? run.result?.data, col.pointer),
                    col.format,
                    offer?.premium.currency,
                  ),
                ),
                errors: [
                  run.error,
                  ...(run.result?.errors.map((e) => e.message) ?? []),
                ].filter((value): value is string => Boolean(value)),
                response: run.result,
                onLoad: () => {
                  setSurface("form");
                  setValues(run.values);
                  setFormVersion((v) => v + 1);
                  if (
                    config.actions.some(
                      (a) => a.id === run.actionId && a.kind === "submit",
                    )
                  )
                    setSelected([run.actionId]);
                  setMode(run.mode);
                },
              }));
            })}
            disabled={busy}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b">
                  <th className="p-3">{t("Operación / fecha")}</th>
                  <th className="p-3">{t("Estado")}</th>
                  {config.resultColumns.map((col) => (
                    <th className="p-3" key={col.pointer}>
                      {col.label}
                    </th>
                  ))}
                  <th className="p-3">{t("Detalle")}</th>
                </tr>
              </thead>
              <tbody>
                {displayedRuns.map((run) => {
                  const action = config.actions.find(
                    (candidate) => candidate.id === run.actionId,
                  );
                  const rawOffers =
                    (run.result as any)?.type === "quote" &&
                    Array.isArray((run.result as any)?.data?.offers) &&
                    (run.result as any).data.offers.length
                      ? (run.result as any).data.offers
                      : null;
                  const offers = rawOffers ?? [null];
                  return offers.map((offer: any, index: number) => (
                    <tr
                      className="border-b align-top"
                      key={run.id + ":" + index}
                    >
                      <td className="p-3">
                        <strong>{run.label}</strong>
                        <small className="block text-muted-foreground">
                          {new Date(run.createdAt).toLocaleString(
                            intlLocale(locale),
                          )}
                        </small>
                        {run.mode === "mock" && (
                          <small>{t("Simulación")}</small>
                        )}
                      </td>
                      <td className="p-3">
                        {run.status === "running" &&
                        Date.now() - Date.parse(run.createdAt) >= 360000
                          ? t("Sin confirmación")
                          : labels[run.result?.status ?? run.status]}
                        {run.error && <ExternalErrorNotice error={run.error} />}
                        {run.result?.errors.map((e, i) => (
                          <ExternalErrorNotice key={i} error={e} />
                        ))}
                      </td>
                      {config.resultColumns.map((col) => (
                        <td className="p-3" key={col.pointer}>
                          {display(
                            jsonPointer(offer ?? run.result?.data, col.pointer),
                            col.format,
                            offer?.premium.currency,
                          )}
                        </td>
                      ))}
                      <td className="p-3 space-y-2">
                        <details>
                          <summary className="cursor-pointer">
                            {t("Ver respuesta")}
                          </summary>
                          <div className="max-w-md space-y-2">
                            {run.result?.warnings.map((w, i) => (
                              <p key={i}>{w.message}</p>
                            ))}
                            <pre className="max-h-64 overflow-auto text-xs">
                              {JSON.stringify(run.result, null, 2)}
                            </pre>
                          </div>
                        </details>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setSurface("form");
                            setValues(run.values);
                            setFormVersion((v) => v + 1);
                            if (action?.kind === "submit")
                              setSelected([run.actionId]);
                            setMode(run.mode);
                          }}
                        >
                          {t("Cargar datos")}
                        </Button>
                        {action &&
                          (run.status === "failed" ||
                            run.result?.status === "error") && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setSurface("form");
                                setValues(run.values);
                                if (action.kind === "submit")
                                  setSelected([action.id]);
                                setMode(run.mode);
                                setFormVersion((v) => v + 1);
                              }}
                            >
                              {t("Preparar reintento")}
                            </Button>
                          )}
                      </td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
