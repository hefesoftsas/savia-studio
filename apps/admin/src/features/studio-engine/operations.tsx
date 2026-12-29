import { useLoadingDelay } from "@/components/admin/use-loading-delay";
import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { recordsMessages } from "@/i18n/locales/records";
import { formatRetryTime, retryDeadlineFromError } from "@/api/retry-after";
import { retryIsBlocked, useRetryBlocked } from "@/hooks/use-retry-blocked";
import {
  supportsLocalRecordTools,
  collectionCapabilities,
} from "./collection-capabilities";
import { downloadCrm } from "./api";
import MicrosoftExcel from "@thesvg/react/microsoft-excel";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  Check,
  Download,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Trash2,
  Pencil,
  Zap,
  ChartNoAxesCombined,
  ArrowRight,
  Info,
} from "lucide-react";
import { toast } from "@/components/admin/toast";
import { api } from "./api";
import { fieldEntries, type StudioObject } from "@savia/studio-shared/metadata";
import { parseCsv } from "@savia/studio-shared/csv";
import { localTimeZone } from "@savia/studio-shared/civil-date";
import { useTaskCivilDay } from "./use-task-civil-day";
import "./operations.css";
import { StudioFlowsEntry } from "@/features/savia-flows/studio-entry";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const dateLabel = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(value));
export function OperationError({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  const t = useMessages(automationMessages);

  return error ? (
    <div className="op-error" role="alert">
      {message(error)}{" "}
      {retry && (
        <Button size="sm" variant="outline" onClick={retry}>
          {t("Reintentar")}
        </Button>
      )}
    </div>
  ) : null;
}
export function OperationPager({
  page,
  total,
  onPage,
}: {
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const t = useMessages(automationMessages);

  return (
    <div className="op-pager">
      <span>
        {total} {t("resultados · página")} {page} {t("de")}{" "}
        {Math.max(1, Math.ceil(total / 20))}
      </span>
      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          {t("Anterior")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={page * 20 >= total}
          onClick={() => onPage(page + 1)}
        >
          {t("Siguiente")}
        </Button>
      </div>
    </div>
  );
}

type Task = {
  id: string;
  title: string;
  owner: string;
  due_at: string;
  status: "pending" | "done";
  version: number;
  object_name: string;
  record_id: string;
};
export function TaskPanel({
  objectName,
  recordId,
  status: controlledStatus,
  onStatusChange,
  onChange,
}: {
  objectName?: string;
  recordId?: string;
  status?: string;
  onStatusChange?: (value: string) => void;
  onChange?: () => void;
}) {
  const t = useMessages(automationMessages);
  const locale = useAppLocale();
  const timeZone = localTimeZone();
  const today = useTaskCivilDay(timeZone);

  const [page, setPage] = useState(1),
    [localStatus, setLocalStatus] = useState("pending"),
    [editing, setEditing] = useState<Partial<Task> | null>(null),
    [saving, setSaving] = useState(false);
  const status = controlledStatus ?? localStatus;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [
      "operational-tasks",
      objectName,
      recordId,
      page,
      status,
      timeZone,
      today,
    ],
    queryFn: () =>
      api<{ data: Task[]; total: number; overdue: number }>(
        `/tasks?${new URLSearchParams({ page: String(page), status, timeZone, ...(objectName ? { object: objectName } : {}), ...(recordId ? { record: recordId } : {}) })}`,
      ),
  });
  const showLoading = useLoadingDelay(query.isPending);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["operational-tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["record-activity"] });
    onChange?.();
  };
  useEffect(() => {
    setPage(1);
  }, [objectName, recordId, status]);
  async function save(task: Partial<Task>) {
    setSaving(true);
    try {
      await api(
        task.id ? `/tasks/${task.id}` : "/tasks",
        task.id ? "PATCH" : "POST",
        task,
      );
      setEditing(null);
      refresh();
      toast.success(task.id ? t("Tarea actualizada") : t("Tarea creada"));
    } catch (e) {
      toast.error(message(e));
    } finally {
      setSaving(false);
    }
  }
  async function remove(task: Task) {
    setSaving(true);
    try {
      await api(`/tasks/${task.id}`, "DELETE", { version: task.version });
      refresh();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="op-section">
      <div className="op-section-title">
        <div>
          <h3>
            {t(
              controlledStatus === undefined
                ? "Tareas y seguimiento"
                : "Tareas de Savia",
            )}
          </h3>
          <p>
            {query.data?.overdue
              ? t("%{value0} tareas vencidas en el espacio de trabajo", {
                  value0: query.data.overdue,
                })
              : t("Fechas, responsables y próximos pasos")}
          </p>
        </div>
        {recordId && (
          <Button
            size="sm"
            onClick={() =>
              setEditing({
                title: "",
                owner: "",
                due_at: today,
                status: "pending",
                object_name: objectName,
                record_id: recordId,
              })
            }
          >
            <Plus size={15} /> {t("Tarea")}
          </Button>
        )}
      </div>
      <div className="op-toolbar">
        <Label htmlFor="task-status">{t("Mostrar")}</Label>
        <select
          id="task-status"
          className="op-select"
          value={status}
          onChange={(e) => {
            setPage(1);
            (onStatusChange ?? setLocalStatus)(e.target.value);
          }}
        >
          <option value="pending">{t("Pendientes")}</option>
          <option value="overdue">{t("Vencidas")}</option>
          <option value="done">{t("Completadas")}</option>
          <option value="">{t("Todas")}</option>
        </select>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void queryClient.invalidateQueries({
              queryKey: ["operational-tasks"],
            })
          }
          aria-label={t("Actualizar tareas")}
        >
          <RefreshCw size={15} />
        </Button>
      </div>
      <OperationError error={query.error} retry={() => query.refetch()} />
      {query.isPending && !showLoading ? null : query.isPending ? (
        <div className="space-y-3" role="status" aria-live="polite">
          <p className="op-muted">{t("Cargando tareas…")}</p>
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div
                key={i}
                className="flex items-center gap-3 rounded-lg border bg-card p-3"
              >
                <Skeleton className="size-5 rounded-md" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-32" />
                </div>
                <Skeleton className="h-6 w-16 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      ) : !query.data?.data.length ? (
        <div className="op-empty">
          {t("No hay tareas en esta vista.")}
          {!recordId && (
            <p>
              {t(
                "Abre la ficha de un registro para programar su siguiente actividad.",
              )}
            </p>
          )}
        </div>
      ) : (
        <div className="op-task-list">
          {query.data.data.map((task) => (
            <article className="op-task" key={task.id}>
              <Button
                size="icon"
                variant="outline"
                disabled={saving}
                aria-label={
                  task.status === "done"
                    ? t("Reabrir tarea")
                    : t("Completar tarea")
                }
                onClick={() =>
                  save({
                    ...task,
                    status: task.status === "done" ? "pending" : "done",
                  })
                }
              >
                <Check size={16} opacity={task.status === "done" ? 1 : 0.25} />
              </Button>
              <div className="op-grow">
                <strong className={task.status === "done" ? "op-strike" : ""}>
                  {task.title}
                </strong>
                <p>
                  <span
                    className={
                      task.status === "pending" && task.due_at < today
                        ? "op-overdue"
                        : ""
                    }
                  >
                    {dateLabel(task.due_at, intlLocale(locale))}
                  </span>{" "}
                  · {task.owner || t("Sin responsable")}
                  {!recordId && (
                    <>
                      {" "}
                      · {task.object_name}{" "}
                      <small title={task.record_id}>
                        {task.record_id.slice(0, 8)}
                      </small>
                    </>
                  )}
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("Editar %{value0}", { value0: task.title })}
                onClick={() => setEditing(task)}
              >
                <Pencil size={15} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                disabled={saving}
                aria-label={t("Eliminar %{value0}", { value0: task.title })}
                onClick={() => remove(task)}
              >
                <Trash2 size={15} />
              </Button>
            </article>
          ))}
        </div>
      )}
      {query.data && (page > 1 || query.data.total > 20) && (
        <OperationPager page={page} total={query.data.total} onPage={setPage} />
      )}
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing?.id ? t("Editar tarea") : t("Programar tarea")}
            </DialogTitle>
            <DialogDescription>
              {t("Asocia el siguiente paso a este registro.")}
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <form
              className="op-form"
              onSubmit={(e) => {
                e.preventDefault();
                void save(editing);
              }}
            >
              <Label htmlFor="task-title">{t("Título")}</Label>
              <Input
                id="task-title"
                required
                maxLength={200}
                value={editing.title ?? ""}
                onChange={(e) =>
                  setEditing({ ...editing, title: e.target.value })
                }
              />
              <Label htmlFor="task-owner">{t("Responsable")}</Label>
              <Input
                id="task-owner"
                maxLength={100}
                value={editing.owner ?? ""}
                onChange={(e) =>
                  setEditing({ ...editing, owner: e.target.value })
                }
              />
              <Label htmlFor="task-due">{t("Vencimiento")}</Label>
              <Input
                id="task-due"
                type="date"
                required
                value={editing.due_at ?? ""}
                onChange={(e) =>
                  setEditing({ ...editing, due_at: e.target.value })
                }
              />
              <Button disabled={saving} type="submit">
                {saving ? t("Guardando…") : t("Guardar tarea")}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

type ImportResult = {
  data: {
    row: number;
    status: string;
    error?: string;
    id?: string;
    data?: Record<string, unknown>;
  }[];
  total: number;
  importId: string;
  summary: { ready: number; created: number; skipped: number; errors: number };
};
type ImportOperationKind = "read" | "preview" | "commit";
type ImportOperation = {
  kind: ImportOperationKind;
  controller: AbortController;
};

export function ImportExport({ objects }: { objects: StudioObject[] }) {
  const t = useMessages(automationMessages);
  const recordsText = useMessages(recordsMessages);
  const locale = useAppLocale();

  const [objectName, setObjectName] = useState(objects[0]?.name ?? ""),
    [csv, setCsv] = useState(""),
    [headers, setHeaders] = useState<string[]>([]),
    [mapping, setMapping] = useState<Record<string, string>>({}),
    [duplicateField, setDuplicateField] = useState(""),
    [policy, setPolicy] = useState("skip"),
    [result, setResult] = useState<ImportResult | null>(null),
    [committed, setCommitted] = useState(false),
    [pending, setPending] = useState<ImportOperationKind>(),
    [error, setError] = useState(""),
    [page, setPage] = useState(1);
  const [exportingCsv, setExportingCsv] = useState(false);
  const exportController = useRef<AbortController | null>(null);
  const activeImport = useRef<ImportOperation | null>(null);
  const [exportDeadlines, setExportDeadlines] = useState(
    () => new Map<string, number>(),
  );
  const exportDeadline = exportDeadlines.get(objectName);
  const exportBlocked = useRetryBlocked(exportDeadline);
  const retryTime = exportBlocked
    ? formatRetryTime(
        { status: 429, retryAt: exportDeadline },
        intlLocale(locale),
      )
    : undefined;
  const object = objects.find((o) => o.name === objectName);
  const managedCustomer =
    object?.config.studio?.business === "managed-customer";
  const exportLabel = managedCustomer
    ? t("Exportar CSV (máximo 10.000)")
    : t("Exportar CSV completo");
  const managedObject = ["managed-customer", "managed-agency"].includes(
    object?.config.studio?.business ?? "",
  );
  const queryClient = useQueryClient();
  const committing = pending === "commit";
  function beginImport(kind: ImportOperationKind) {
    const operation = { kind, controller: new AbortController() };
    activeImport.current = operation;
    setPending(kind);
    return operation;
  }
  function finishImport(operation: ImportOperation) {
    if (activeImport.current !== operation) return;
    activeImport.current = null;
    setPending(undefined);
  }
  const invalidatePreview = () => {
    const operation = activeImport.current;
    if (operation?.kind === "commit") return false;
    if (operation) {
      operation.controller.abort();
      finishImport(operation);
    }
    setError("");
    setResult(null);
    setCommitted(false);
    setPage(1);
    return true;
  };
  useEffect(
    () => () => {
      const operation = activeImport.current;
      if (!operation || operation.kind === "commit") return;
      activeImport.current = null;
      operation.controller.abort();
    },
    [],
  );
  useEffect(() => {
    if (!objectName && objects.length) setObjectName(objects[0].name);
  }, [objects, objectName]);
  async function exportCsv(name: string) {
    if (exportController.current || retryIsBlocked(exportDeadlines.get(name)))
      return;
    const controller = new AbortController();
    exportController.current = controller;
    setExportingCsv(true);
    try {
      await downloadCrm(
        `/api/export/${encodeURIComponent(name)}`,
        `${name}.csv`,
        "text/csv",
        // The full export can stream more records than a table export.
        { useBodyDeadline: false, signal: controller.signal },
      );
    } catch (error) {
      const retryAt = retryDeadlineFromError(error);
      if (retryAt !== undefined)
        setExportDeadlines((previous) => new Map(previous).set(name, retryAt));
      toast.error(message(error));
    } finally {
      if (exportController.current === controller) {
        exportController.current = null;
        setExportingCsv(false);
      }
    }
  }
  function cancelCsvExport() {
    const controller = exportController.current;
    if (!controller) return;
    exportController.current = null;
    controller.abort();
    setExportingCsv(false);
  }
  async function read(file?: File) {
    if (!file || !invalidatePreview()) return;
    setCsv("");
    setHeaders([]);
    setMapping({});
    const operation = beginImport("read");
    try {
      if (file.size > 1024 * 1024) throw new Error(t("Máximo 1 MB por CSV."));
      const text = await file.text();
      if (activeImport.current !== operation) return;
      const parsed = parseCsv(text);
      setCsv(text);
      setHeaders(parsed.headers);
      setMapping(
        Object.fromEntries(
          parsed.headers.map((header) => [
            header,
            object?.config.fields[header] ? header : "",
          ]),
        ),
      );
    } catch (e) {
      if (activeImport.current === operation) setError(message(e));
    } finally {
      finishImport(operation);
    }
  }
  async function run(commit: boolean) {
    if (
      activeImport.current ||
      !object ||
      !csv ||
      (commit && (!result?.importId || !result.summary.ready || committed))
    )
      return;
    const operation = beginImport(commit ? "commit" : "preview");
    setError("");
    try {
      const data = await api<ImportResult>(
        `/import/${encodeURIComponent(object.name)}/${commit ? "commit" : "preview"}`,
        "POST",
        {
          csv,
          mapping,
          duplicateField,
          duplicatePolicy: policy,
          ...(commit ? { importId: result?.importId } : {}),
        },
        { signal: operation.controller.signal },
      );
      if (activeImport.current !== operation) return;
      setResult(data);
      setPage(1);
      setCommitted(commit);
      if (commit) {
        void queryClient.invalidateQueries();
        toast.success(
          t("%{value0} registros creados; %{value1} errores", {
            value0: data.summary.created,
            value1: data.summary.errors,
          }),
        );
      }
    } catch (e) {
      if (activeImport.current === operation) setError(message(e));
    } finally {
      finishImport(operation);
    }
  }
  const statusLabel: Record<string, string> = {
    ready: t("Listo"),
    created: t("Creado"),
    skipped: t("Omitido"),
    error: t("Error"),
  };
  return (
    <div className="op-section">
      <div className="op-section-title">
        <div>
          <h3>{t("Entrada y salida de datos")}</h3>
          <p>
            {managedCustomer
              ? t("Exporta hasta 10.000 clientes por archivo CSV.")
              : managedObject
                ? t("Exporta registros a CSV.")
                : t(
                    "Importa hasta 1.000 filas por lote y exporta todos los registros.",
                  )}
          </p>
        </div>
      </div>
      <div className="op-toolbar">
        {objects.length === 1 ? (
          <strong>{object?.label}</strong>
        ) : (
          <>
            {" "}
            <Label htmlFor="csv-object">{t("Objeto")}</Label>
            <select
              id="csv-object"
              className="op-select"
              value={objectName}
              disabled={committing}
              onChange={(e) => {
                if (!invalidatePreview()) return;
                setObjectName(e.target.value);
                setDuplicateField("");
                setCsv("");
                setHeaders([]);
                setMapping({});
              }}
            >
              {objects.map((o) => (
                <option key={o.name} value={o.name}>
                  {o.label}
                </option>
              ))}
            </select>
          </>
        )}
        {object &&
          object.exportFields?.length !== 0 &&
          !object.config.studio?.collection && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={exportLabel}
              aria-describedby={retryTime ? "csv-export-retry" : undefined}
              title={exportLabel}
              aria-busy={exportingCsv}
              disabled={exportingCsv || exportBlocked}
              onClick={() => void exportCsv(object.name)}
            >
              <MicrosoftExcel aria-hidden className="size-4" />
            </Button>
          )}
        {exportingCsv && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={cancelCsvExport}
          >
            {t("Cancelar descarga")}
          </Button>
        )}
      </div>
      {retryTime && (
        <p
          id="csv-export-retry"
          role="status"
          className="text-sm text-muted-foreground"
        >
          {recordsText("Puedes reintentar a partir de %{p0}.", {
            p0: retryTime,
          })}
        </p>
      )}
      {object &&
        supportsLocalRecordTools(object) &&
        collectionCapabilities(object).create && (
          <>
            <div className="op-upload">
              <FileSpreadsheet size={24} />
              <div>
                <Label htmlFor="csv-file">{t("Seleccionar CSV")}</Label>
                <p>
                  {t(
                    "UTF-8, separado por comas o punto y coma. Relaciones: ID; múltiples: arreglo JSON.",
                  )}
                </p>
                <Input
                  id="csv-file"
                  type="file"
                  accept=".csv,text/csv"
                  key={objectName}
                  disabled={committing}
                  onChange={(e) => read(e.target.files?.[0])}
                />
              </div>
            </div>
            {headers.length > 0 && object && (
              <>
                <div className="op-section-title">
                  <h4>{t("Asignar columnas")}</h4>
                  <span className="op-muted">
                    {t("Las columnas sin asignar se omiten")}
                  </span>
                </div>
                <div className="op-mapping">
                  {headers.map((header) => (
                    <div key={header}>
                      <Label htmlFor={`map-${header}`}>{header}</Label>
                      <ArrowRight size={14} />
                      <select
                        id={`map-${header}`}
                        className="op-select"
                        value={mapping[header] ?? ""}
                        disabled={committing}
                        onChange={(e) => {
                          if (invalidatePreview())
                            setMapping({
                              ...mapping,
                              [header]: e.target.value,
                            });
                        }}
                      >
                        <option value="">{t("Omitir columna")}</option>
                        {fieldEntries(object).map(([name, f]) => (
                          <option key={name} value={name}>
                            {f.label}
                            {f.required ? " *" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="op-toolbar">
                  <Label htmlFor="csv-duplicates">
                    {t("Detectar duplicados por")}
                  </Label>
                  <select
                    id="csv-duplicates"
                    className="op-select"
                    value={duplicateField}
                    disabled={committing}
                    onChange={(e) => {
                      if (invalidatePreview())
                        setDuplicateField(e.target.value);
                    }}
                  >
                    <option value="">
                      {t("Campos con restricción única")}
                    </option>
                    {fieldEntries(object).map(([name, f]) => (
                      <option key={name} value={name}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={t("Política de duplicados")}
                    className="op-select"
                    value={policy}
                    disabled={committing}
                    onChange={(e) => {
                      if (invalidatePreview()) setPolicy(e.target.value);
                    }}
                  >
                    <option value="skip">{t("Omitir duplicados")}</option>
                    <option value="error">
                      {t("Marcar duplicados como error")}
                    </option>
                  </select>
                  <Button
                    disabled={Boolean(pending)}
                    variant="outline"
                    onClick={() => run(false)}
                  >
                    {pending ? t("Procesando…") : t("Validar y previsualizar")}
                  </Button>
                </div>
              </>
            )}
            <OperationError error={error} />
            {result && (
              <>
                <div className="op-stats">
                  <div>
                    <strong>
                      {committed
                        ? result.summary.created
                        : result.summary.ready}
                    </strong>
                    <span>
                      {committed ? t("Creados") : t("Listos para importar")}
                    </span>
                  </div>
                  <div>
                    <strong>{result.summary.skipped}</strong>
                    <span>{t("Duplicados omitidos")}</span>
                  </div>
                  <div>
                    <strong>{result.summary.errors}</strong>
                    <span>{t("Filas con error")}</span>
                  </div>
                </div>
                <p className="op-muted">
                  {t(
                    "Se importan únicamente las filas válidas. Corrige los errores en el CSV y vuelve a cargarlo; cada fila muestra su resultado.",
                  )}
                </p>
                <div className="op-table-wrap">
                  <table className="op-table">
                    <thead>
                      <tr>
                        <th>{t("Fila")}</th>
                        <th>{t("Estado")}</th>
                        <th>{t("Datos / resultado")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.data
                        .slice((page - 1) * 20, page * 20)
                        .map((row) => (
                          <tr key={row.row}>
                            <td>{row.row}</td>
                            <td>
                              <span
                                className={`op-badge ${row.status === "error" ? "op-badge-error" : ""}`}
                              >
                                {statusLabel[row.status]}
                              </span>
                            </td>
                            <td className="op-break">
                              {row.error ??
                                (row.id
                                  ? t("ID: %{id}", { id: row.id })
                                  : Object.entries(row.data ?? {})
                                      .map(
                                        ([k, v]) =>
                                          `${object?.config.fields[k]?.label ?? k}: ${Array.isArray(v) ? v.join(", ") : String(v ?? "—")}`,
                                      )
                                      .join(" · "))}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                <OperationPager
                  page={page}
                  total={result.total}
                  onPage={setPage}
                />
                {!committed && (
                  <Button
                    disabled={Boolean(pending) || !result.summary.ready}
                    onClick={() => run(true)}
                  >
                    {t("Importar")} {result.summary.ready} {t("filas válidas")}
                  </Button>
                )}
              </>
            )}
          </>
        )}
    </div>
  );
}

type Automation = {
  id?: string;
  version?: number;
  name: string;
  object_name: string;
  enabled: boolean;
  config: {
    field: string;
    value: string | number | boolean;
    title: string;
    dueDays: number;
    owner: string;
    ownerField: string;
  };
};
function Automations({ objects }: { objects: StudioObject[] }) {
  const t = useMessages(automationMessages);
  const locale = useAppLocale();

  const [editing, setEditing] = useState<Automation | null>(null),
    [saving, setSaving] = useState(false),
    [page, setPage] = useState(1),
    [saveError, setSaveError] = useState("");
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["automations"],
    queryFn: () => api<{ data: Automation[] }>("/automations"),
  });
  const logs = useQuery({
    queryKey: ["automation-runs", page],
    queryFn: () =>
      api<{
        data: {
          id: string;
          status: string;
          created_at: string;
          object_name: string;
          record_id: string;
          detail: { name?: string; error?: string };
        }[];
        total: number;
      }>(`/automation-runs?page=${page}`),
  });
  const object = objects.find((o) => o.name === editing?.object_name),
    field = object?.config.fields[editing?.config.field ?? ""];
  function refresh() {
    void client.invalidateQueries({ queryKey: ["automations"] });
    void client.invalidateQueries({ queryKey: ["automation-runs"] });
  }
  async function save(value: Automation) {
    setSaving(true);
    setSaveError("");
    try {
      await api(
        value.id ? `/automations/${value.id}` : "/automations",
        value.id ? "PATCH" : "POST",
        value,
      );
      setEditing(null);
      refresh();
      toast.success(t("Automatización guardada"));
    } catch (e) {
      setSaveError(message(e));
      toast.error(message(e));
    } finally {
      setSaving(false);
    }
  }
  async function remove(rule: Automation) {
    try {
      await api(`/automations/${rule.id}`, "DELETE", { version: rule.version });
      refresh();
    } catch (e) {
      toast.error(message(e));
    }
  }
  const setConfig = (config: Partial<Automation["config"]>) =>
    editing &&
    setEditing({ ...editing, config: { ...editing.config, ...config } });
  return (
    <div className="op-section">
      <div className="op-section-title">
        <div>
          <h3>{t("Reglas")}</h3>
          <p>
            {t(
              "Al crear un registro o cambiar un campo al valor indicado, programa una tarea.",
            )}
          </p>
        </div>
        <Button
          disabled={!objects.length}
          onClick={() => {
            setSaveError("");
            setEditing({
              name: "",
              object_name: objects[0].name,
              enabled: true,
              config: {
                field: fieldEntries(objects[0])[0]?.[0] ?? "",
                value: "",
                title: "",
                dueDays: 1,
                owner: "",
                ownerField: "",
              },
            });
          }}
        >
          <Plus size={16} /> {t("Nueva regla")}
        </Button>
      </div>
      <OperationError error={query.error} retry={() => query.refetch()} />
      {query.isPending ? (
        <div className="space-y-3" role="status" aria-live="polite">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Cargando reglas…")}
          </p>
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="rounded-lg border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="size-6 rounded-md" />
                </div>
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-3 w-40" />
              </div>
            ))}
          </div>
        </div>
      ) : !query.data?.data.length ? (
        <div className="op-empty">
          {t("Aún no hay automatizaciones.")}
          <p>
            {t(
              "Por ejemplo: al ganar una oportunidad, crear «Preparar bienvenida» para el día siguiente.",
            )}
          </p>
        </div>
      ) : (
        <div className="op-rules">
          {query.data.data.map((rule) => (
            <article key={rule.id}>
              <div>
                <span
                  className={`op-badge ${rule.enabled ? "" : "op-badge-muted"}`}
                >
                  {rule.enabled ? t("Activa") : t("Pausada")}
                </span>
                <h4>{rule.name}</h4>
                <p>
                  {objects.find((o) => o.name === rule.object_name)?.label ??
                    rule.object_name}{" "}
                  · {rule.config.field} = {String(rule.config.value)}
                </p>
                <p>
                  {t("Crear «")}
                  {rule.config.title}» · +{rule.config.dueDays} {t("días ·")}{" "}
                  {rule.config.ownerField ||
                    rule.config.owner ||
                    t("Sin responsable")}
                </p>
              </div>
              <div className="op-actions">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => save({ ...rule, enabled: !rule.enabled })}
                >
                  {rule.enabled ? t("Pausar") : t("Activar")}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Editar %{value0}", { value0: rule.name })}
                  onClick={() => {
                    setSaveError("");
                    setEditing(rule);
                  }}
                >
                  <Pencil size={15} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Eliminar %{value0}", { value0: rule.name })}
                  onClick={() => remove(rule)}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="op-section-title">
        <div>
          <h3>{t("Historial de ejecución")}</h3>
          <p>
            {t(
              "Una tarea por regla y versión del registro, incluso ante reintentos.",
            )}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => logs.refetch()}>
          <RefreshCw size={15} /> {t("Actualizar")}
        </Button>
      </div>
      <OperationError error={logs.error} retry={() => logs.refetch()} />
      {!logs.data?.data.length ? (
        <p className="op-muted">
          {t(
            "Las ejecuciones aparecerán aquí cuando un registro cumpla una regla.",
          )}
        </p>
      ) : (
        <div className="op-table-wrap">
          <table className="op-table">
            <thead>
              <tr>
                <th>{t("Regla")}</th>
                <th>{t("Registro")}</th>
                <th>{t("Estado")}</th>
                <th>{t("Fecha")}</th>
              </tr>
            </thead>
            <tbody>
              {logs.data.data.map((log) => (
                <tr key={log.id}>
                  <td>
                    {log.detail.name ?? t("Regla eliminada")}
                    {log.detail.error && (
                      <p className="op-overdue">{log.detail.error}</p>
                    )}
                  </td>
                  <td>
                    {log.object_name} · {log.record_id.slice(0, 8)}
                  </td>
                  <td>
                    {log.status === "success" ? (
                      t("Tarea creada")
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await api(
                              `/automation-runs/${log.id}/retry`,
                              "POST",
                              {},
                            );
                            refresh();
                          } catch (e) {
                            toast.error(message(e));
                          }
                        }}
                      >
                        {t("Reintentar")}
                      </Button>
                    )}
                  </td>
                  <td>{dateLabel(log.created_at, intlLocale(locale))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {logs.data && (
        <OperationPager page={page} total={logs.data.total} onPage={setPage} />
      )}
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent className="op-dialog">
          <DialogHeader>
            <DialogTitle>
              {editing?.id
                ? t("Editar automatización")
                : t("Nueva automatización")}
            </DialogTitle>
            <DialogDescription>
              {t("Elige el evento y la tarea que debe generarse.")}
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <form
              className="op-form"
              onSubmit={(e) => {
                e.preventDefault();
                void save(editing);
              }}
            >
              <Label htmlFor="rule-name">{t("Nombre de la regla")}</Label>
              <Input
                id="rule-name"
                required
                maxLength={100}
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
              <Label htmlFor="rule-object">{t("Objeto")}</Label>
              <select
                id="rule-object"
                className="op-select"
                value={editing.object_name}
                onChange={(e) => {
                  const next = objects.find((o) => o.name === e.target.value)!;
                  setEditing({
                    ...editing,
                    object_name: next.name,
                    config: {
                      ...editing.config,
                      field: fieldEntries(next)[0]?.[0] ?? "",
                      value: "",
                      ownerField: "",
                    },
                  });
                }}
              >
                {objects.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.label}
                  </option>
                ))}
              </select>
              <div className="op-two">
                <div>
                  <Label htmlFor="rule-field">{t("Cuando cambie")}</Label>
                  <select
                    id="rule-field"
                    className="op-select"
                    value={editing.config.field}
                    onChange={(e) =>
                      setConfig({ field: e.target.value, value: "" })
                    }
                  >
                    {object &&
                      fieldEntries(object).map(([name, f]) => (
                        <option key={name} value={name}>
                          {f.label}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="rule-value">{t("Al valor")}</Label>
                  {field?.options?.length ? (
                    <select
                      id="rule-value"
                      className="op-select"
                      required
                      value={String(editing.config.value)}
                      onChange={(e) =>
                        setConfig({
                          value:
                            field.options?.find(
                              (o) => String(o.value) === e.target.value,
                            )?.value ?? e.target.value,
                        })
                      }
                    >
                      <option value="">{t("Seleccionar")}</option>
                      {field.options.map((o) => (
                        <option key={String(o.value)} value={String(o.value)}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : field?.type === "Toggle" ? (
                    <select
                      id="rule-value"
                      className="op-select"
                      value={String(editing.config.value)}
                      onChange={(e) =>
                        setConfig({ value: e.target.value === "true" })
                      }
                    >
                      <option value="">{t("Seleccionar")}</option>
                      <option value="true">{t("Sí")}</option>
                      <option value="false">{t("No")}</option>
                    </select>
                  ) : (
                    <Input
                      id="rule-value"
                      required
                      value={String(editing.config.value)}
                      type={
                        ["Number", "Currency", "Percentage", "Rating"].includes(
                          field?.type ?? "",
                        )
                          ? "number"
                          : "text"
                      }
                      onChange={(e) =>
                        setConfig({
                          value: [
                            "Number",
                            "Currency",
                            "Percentage",
                            "Rating",
                          ].includes(field?.type ?? "")
                            ? Number(e.target.value)
                            : e.target.value,
                        })
                      }
                    />
                  )}
                </div>
              </div>
              <Label htmlFor="rule-title">{t("Título de la tarea")}</Label>
              <Input
                id="rule-title"
                required
                maxLength={200}
                placeholder={t("Dar seguimiento a {{name}}")}
                value={editing.config.title}
                onChange={(e) => setConfig({ title: e.target.value })}
              />
              <p className="op-muted">
                {t("Puedes insertar valores con")} {"{{nombre_del_campo}}"}.
              </p>
              <div className="op-two">
                <div>
                  <Label htmlFor="rule-due">{t("Vence en días")}</Label>
                  <Input
                    id="rule-due"
                    type="number"
                    min={0}
                    max={365}
                    required
                    value={editing.config.dueDays}
                    onChange={(e) =>
                      setConfig({ dueDays: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="rule-owner">
                    {t("Responsable predeterminado")}
                  </Label>
                  <Input
                    id="rule-owner"
                    value={editing.config.owner}
                    maxLength={100}
                    onChange={(e) => setConfig({ owner: e.target.value })}
                  />
                </div>
              </div>
              <Label htmlFor="rule-owner-field">
                {t("Tomar responsable del registro")}
              </Label>
              <select
                id="rule-owner-field"
                className="op-select"
                value={editing.config.ownerField}
                onChange={(e) => setConfig({ ownerField: e.target.value })}
              >
                <option value="">{t("Usar responsable predeterminado")}</option>
                {object &&
                  fieldEntries(object).map(([name, f]) => (
                    <option key={name} value={name}>
                      {f.label}
                    </option>
                  ))}
              </select>
              <OperationError error={saveError} />
              <Button type="submit" disabled={saving}>
                {saving ? t("Guardando…") : t("Guardar regla")}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Report = {
  object: string;
  label: string;
  total: number;
  amount: number;
  won: number;
  lost: number;
  conversion: number | null;
  groups: { stage: string; owner: string; count: number; amount: number }[];
};
function Reports() {
  const t = useMessages(automationMessages);
  const locale = useAppLocale();

  const query = useQuery({
    queryKey: ["operational-reports"],
    queryFn: () => api<{ data: Report[]; generatedAt: string }>("/reports"),
  });
  const number = (value: number) =>
    new Intl.NumberFormat(intlLocale(locale), {
      maximumFractionDigits: 2,
    }).format(value);
  return (
    <section className="op-section space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-semibold tracking-tight text-foreground">
            {t("Resultados del pipeline")}
          </h3>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                aria-label={t("Resultados del pipeline")}
              >
                <Info size={15} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs">
              {t(
                "Conversión = ganadas ÷ (ganadas + perdidas), usando las etapas de cierre configuradas. Las oportunidades abiertas se excluyen del denominador.",
              )}
            </TooltipContent>
          </Tooltip>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
          className="gap-2 cursor-pointer shadow-2xs hover:bg-muted/80"
        >
          <RefreshCw
            size={14}
            className={query.isFetching ? "animate-spin" : ""}
          />
          <span>{t("Actualizar")}</span>
        </Button>
      </div>

      <OperationError error={query.error} retry={() => query.refetch()} />

      {query.isPending ? (
        <div className="space-y-4" role="status" aria-live="polite">
          <p className="text-xs font-medium text-muted-foreground">
            {t("Cargando reportes…")}
          </p>
          <div className="rounded-2xl border bg-card p-6 space-y-6 shadow-xs">
            <Skeleton className="h-6 w-48 rounded-lg" />
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <div
                  key={i}
                  className="space-y-2 rounded-xl border border-border/60 bg-muted/20 p-4"
                >
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-7 w-28" />
                </div>
              ))}
            </div>
            <div className="overflow-hidden rounded-xl border border-border/60">
              <div className="flex items-center gap-4 border-b bg-muted/40 px-4 py-3">
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className="h-4 w-24" />
                ))}
              </div>
              <div className="divide-y divide-border/40">
                {Array.from({ length: 3 }, (_, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-4 w-16" />
                    <Skeleton className="h-4 w-20" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : !query.data?.data.length ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-card/40 py-16 px-6 text-center shadow-xs">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground ring-8 ring-muted/30 mb-3.5">
            <ChartNoAxesCombined className="size-6" />
          </div>
          <h4 className="text-base font-semibold text-foreground">
            {t("Sin resultados")}
          </h4>
          <p className="mt-1.5 max-w-md text-sm text-muted-foreground leading-relaxed">
            {t(
              "Configura un pipeline en el diseñador de un objeto para ver sus resultados.",
            )}
          </p>
        </div>
      ) : (
        query.data.data.map((report) => (
          <article
            key={report.object}
            className="rounded-2xl border bg-card p-6 shadow-xs space-y-6 mb-6"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-semibold text-foreground">
                {report.label}
              </h4>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {t("Registros")}
                </span>
                <p className="text-2xl font-bold tracking-tight text-foreground">
                  {number(report.total)}
                </p>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {t("Importe total")}
                </span>
                <p className="text-2xl font-bold tracking-tight text-foreground">
                  {number(report.amount)}
                </p>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {t("Ganadas / cerradas")}
                  </span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground cursor-pointer"
                        aria-label={t("Ganadas / cerradas")}
                      >
                        <Info size={13} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs text-xs">
                      {t(
                        "Conversión = ganadas ÷ (ganadas + perdidas), usando las etapas de cierre configuradas. Las oportunidades abiertas se excluyen del denominador.",
                      )}
                    </TooltipContent>
                  </Tooltip>
                </div>
                <p className="text-2xl font-bold tracking-tight text-foreground">
                  {report.conversion === null
                    ? "—"
                    : `${number(report.conversion * 100)}%`}
                </p>
              </div>

              <div className="rounded-xl border border-border/60 bg-muted/20 p-4 space-y-1">
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {t("Ganadas / perdidas")}
                </span>
                <p className="text-2xl font-bold tracking-tight text-foreground">
                  {report.won} / {report.lost}
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-border/60">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-4 py-3 text-left">{t("Etapa")}</th>
                    <th className="px-4 py-3 text-left">{t("Responsable")}</th>
                    <th className="px-4 py-3 text-right">{t("Registros")}</th>
                    <th className="px-4 py-3 text-right">{t("Importe")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {report.groups.map((group, i) => (
                    <tr key={i} className="hover:bg-muted/20 transition-colors">
                      <td className="px-4 py-3 font-medium text-foreground">
                        {group.stage}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {group.owner}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-foreground">
                        {number(group.count)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-foreground">
                        {number(group.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        ))
      )}
    </section>
  );
}

export default function Operations({
  objects,
  tab: controlledTab,
  onTabChange,
}: {
  objects: StudioObject[];
  tab?: string;
  onTabChange?: (tab: string) => void;
}) {
  const t = useMessages(automationMessages);

  const workflows = controlledTab === "workflows";
  if (controlledTab === "import" || controlledTab === "reports") {
    return (
      <section className="operations-page">
        <header className="op-page-title">
          <h1>
            {t(
              controlledTab === "reports" ? "Reportes" : "Importar y exportar",
            )}
          </h1>
        </header>
        {controlledTab === "reports" ? (
          <Reports />
        ) : (
          <ImportExport objects={objects} />
        )}
      </section>
    );
  }
  return (
    <section className="operations-page">
      <header className="op-page-title">
        <h1>{t("Automatizaciones")}</h1>
        <p>
          {t(
            "Usa reglas para acciones sencillas o crea un flujo con varios pasos.",
          )}
        </p>
      </header>
      <nav className="op-tabs" aria-label={t("Automatizaciones")}>
        {[
          { id: "automations", label: t("Reglas"), Icon: Zap },
          { id: "workflows", label: t("Flujos de trabajo"), Icon: ArrowRight },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={
              workflows === (id === "workflows") ? "page" : undefined
            }
            onClick={() => onTabChange?.(id)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      {workflows ? <StudioFlowsEntry /> : <Automations objects={objects} />}
    </section>
  );
}
