import { RecordSyncRetry } from "@/local-data/record-sync-retry";
import { useOnlineStatus } from "@/offline/use-online-status";
import { canPreloadRoutes } from "@/route-preload";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import { intlLocale, useAppLocale } from "@/i18n/core";
import { useMessages } from "@/i18n/core";
import { recordsMessages } from "@/i18n/locales/records";
import { FieldValueDisplay } from "./field-value-display";
const RecordHistory = preloadablePage(() => import("./record-history"));
import { supportsRecordHistory } from "./record-history-client";
import { canDuplicateRecord } from "./record-duplication";
import { CreateOfficeAttachment } from "./create-office-attachment";
import { OfficeEditButton } from "./office-edit-button";
import { DocumentDeliveryActions } from "./document-delivery-actions";
import { documentDeliveryMessages } from "@/i18n/locales/document-delivery";
import { recordOptionLabel } from "./record-option-label";
import { RecordOriginLinks } from "./record-origin-links";
import RecordLinks, {
  HorizontalScrollControls,
  recordLinkReadMeta,
  recordLinkPageOptions,
  UnavailableHubSpotRelationsNotice,
  useDiscardUnavailableRecordLinkPages,
  useHorizontalScroll,
} from "./record-links";
import { studioRecordLinkQueryKeys } from "./studio-realtime";
import {
  collectionCapabilities,
  supportsLocalRecordTools,
} from "./collection-capabilities";
import { getStudioRuntime } from "./runtime";
import { api, downloadCrm } from "./api";
import { preloadablePage } from "@/preloadable-page";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Copy,
  Download,
  Paperclip,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/admin/toast";
import {
  fieldEntries,
  R2_ATTACHMENT_TYPE,
  resolveFieldLabel,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/metadata";
import type { RecordRelationGroup } from "@savia/studio-shared/relations";
import { useFieldLabelLocale } from "./localized-field-label-editor";
import {
  formatMapLocationSummary,
  parseMapLocation,
} from "@savia/studio-shared/map-location";
import { OperationError, OperationPager, TaskPanel } from "./operations";
import "./operations.css";
import { RecordChatShareAction } from "./record-chat-share";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";
import { isReadAccessDenied } from "@/queries/read-state";
import { isHubspotCollection } from "@/features/studio/studio-navigation";

type Relation = {
  object: string;
  label: string;
  field: string;
  fieldLabel: string;
  direction: string;
  total: number;
  records: StudioRecord[];
};
type FileInfo = {
  id: string;
  field?: string | null;
  name: string;
  mime: string;
  size: number;
  version: number;
  created_at: string;
};
type Activity = {
  id: string;
  body: string;
  kind: string;
  version: number;
  created_at: string;
};
const relationTabKey = (group: RecordRelationGroup) =>
  `${group.definition.id}:${group.direction}`;
const label = (record: StudioRecord) =>
  String(
    record.name ??
      record.display_name ??
      record.organization_display_name ??
      record.title ??
      record.subject ??
      record.id,
  );
const display = (value: unknown, locale = "es-CO"): string => {
  const location = parseMapLocation(value);
  if (location) return formatMapLocationSummary(location);
  return value === null || value === undefined || value === ""
    ? "—"
    : typeof value === "boolean"
      ? value
        ? locale.startsWith("en")
          ? "Yes"
          : locale.startsWith("pt")
            ? "Sim"
            : "Sí"
        : locale.startsWith("pt")
          ? "Não"
          : "No"
      : Array.isArray(value)
        ? value.map((item) => display(item, locale)).join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
};

const activityNames: Record<string, keyof typeof recordsMessages> = {
  note: "Nota",
  call: "Llamada",
  meeting: "Reunión",
  email: "Correo registrado",
  "record.created": "Registro creado",
  "record.updated": "Registro actualizado",
  "record.restored": "Registro restaurado",
  "task.created": "Tarea programada",
  "task.updated": "Tarea actualizada",
  "task.completed": "Tarea completada",
  "file.uploaded": "Archivo adjuntado",
  "file.deleted": "Archivo eliminado",
};
function activityBody(
  item: Activity,
  t: ReturnType<typeof useMessages<typeof recordsMessages>>,
) {
  if (item.version) return item.body;
  try {
    const parsed = JSON.parse(item.body);
    if (parsed.title)
      return `${parsed.title}${parsed.due_at ? ` · ${parsed.due_at}` : ""}`;
    if (parsed.name) return parsed.name;
    if (parsed.before && parsed.after) {
      const changed = Object.keys(parsed.after).filter(
        (key) =>
          JSON.stringify(parsed.after[key]) !==
          JSON.stringify(parsed.before[key]),
      );
      return changed.length
        ? t("Campos modificados: %{p0}", { p0: changed.join(", ") })
        : t("Datos actualizados");
    }
    return t("Cambio guardado en el historial del registro.");
  } catch {
    return item.body;
  }
}

export default function RecordDetail({
  object,
  record,
  refreshError,
  onRetryRead,
  onPrepareEdit,
  onEdit,
  onDuplicate,
  onClose,
  onRefresh,
  onQuotation,
  onNavigate,
}: {
  object: StudioObject;
  record: StudioRecord;
  refreshError?: Error | null;
  onRetryRead?: () => void;
  onPrepareEdit?: () => void;
  onEdit?: (record: StudioRecord) => void;
  onDuplicate?: (record: StudioRecord) => void;
  onClose: () => void;
  onRefresh: () => void;
  onQuotation?: (record: StudioRecord) => void;
  onNavigate?: (object: string, id: string) => void;
}) {
  const uiLocale = intlLocale(useAppLocale());

  const t = useMessages(recordsMessages);
  const deliveryT = useMessages(documentDeliveryMessages);
  const appServices = useOptionalAppServices();

  const labelLocale = useFieldLabelLocale();
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateError, setDuplicateError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [tab, setTab] = useState("summary"),
    [relationPage, setRelationPage] = useState(1),
    [activityPage, setActivityPage] = useState(1),
    [body, setBody] = useState(""),
    [kind, setKind] = useState("note"),
    [saving, setSaving] = useState(false),
    [fileError, setFileError] = useState("");
  const collectionLinks = Boolean(onNavigate);
  const online = useOnlineStatus();
  const requestCollection = Boolean(object.config.studio?.requestPage?.crud);
  const managedCustomer = !supportsLocalRecordTools(object);
  const capabilities = collectionCapabilities(object);
  const isHubSpotCollection = isHubspotCollection(
    object.config.studio?.collection,
  );
  const client = useQueryClient(),
    relationRuntime = getStudioRuntime(),
    base = `${encodeURIComponent(object.name)}/${encodeURIComponent(record.id)}`;
  const detail = useQuery({
    // HubSpot relations are read separately. The record prop already holds
    // the same provider read that the expanded endpoint would repeat.
    enabled: !isHubSpotCollection && !requestCollection,
    queryKey: ["record-detail", object.name, record.id, relationPage],
    queryFn: () =>
      api<{ data: { record: StudioRecord; relations: Relation[] } }>(
        `/record-detail/${base}?page=${relationPage}`,
      ),
  });
  const detailData = isHubSpotCollection ? undefined : detail.data?.data;
  const detailError = isHubSpotCollection ? null : detail.error;
  const linkKeys = studioRecordLinkQueryKeys(
    relationRuntime,
    object.name,
    record.id,
  );
  const relatedLinks = useQuery({
    enabled: collectionLinks,
    queryKey: [...linkKeys.metadata, 1],
    queryFn: ({ signal }) =>
      api<{
        data: RecordRelationGroup[];
        hasUnavailableRelations?: boolean;
      }>(
        `/record-links/${base}?page=1&perPage=20&includeRecords=false`,
        "GET",
        undefined,
        { signal },
      ),
    meta: recordLinkReadMeta,
  });
  useDiscardUnavailableRecordLinkPages(
    object.name,
    record.id,
    relatedLinks.error,
  );
  const relationsLoading = isHubSpotCollection
    ? collectionLinks && relatedLinks.isPending
    : detail.isPending;
  const relationGroups =
    object.config.studio?.collection?.kind === "crm"
      ? [...(relatedLinks.data?.data ?? [])].sort(
          (a, b) =>
            Number(b.total > 0) - Number(a.total > 0) ||
            a.label.localeCompare(b.label, uiLocale),
        )
      : relatedLinks.data?.data;
  const usesCollectionRelationGroups =
    collectionLinks && (relationGroups?.length ?? 0) > 0;
  const hasUnavailableRelationMetadata =
    isHubSpotCollection && relatedLinks.data?.hasUnavailableRelations === true;
  const relationMetadataError = isHubSpotCollection ? relatedLinks.error : null;
  const hasRelationMetadataIssue =
    Boolean(relationMetadataError) || hasUnavailableRelationMetadata;
  const retryRelationMetadata = () => {
    void client.invalidateQueries({ queryKey: linkKeys.metadata });
    void client.invalidateQueries({ queryKey: linkKeys.rows });
  };
  const relationMetadataNotice = relationMetadataError ? (
    <OperationError
      error={relationMetadataError}
      retry={retryRelationMetadata}
    />
  ) : hasUnavailableRelationMetadata ? (
    <UnavailableHubSpotRelationsNotice onRetry={retryRelationMetadata} />
  ) : null;
  const activity = useQuery({
    enabled: !managedCustomer && tab === "activity",
    queryKey: ["record-activity", object.name, record.id, activityPage],
    queryFn: () =>
      api<{ data: Activity[]; total: number }>(
        `/record-activity/${base}?page=${activityPage}`,
      ),
  });
  const files = useQuery({
    enabled: !managedCustomer && online,
    queryKey: ["record-files", object.name, record.id],
    queryFn: () => api<{ data: FileInfo[] }>(`/files/${base}`),
  });
  const filesOffline = !online && !files.data && !saving && !fileError;
  const current = detailData?.record ?? record;
  const legacyRelations = detailData?.relations ?? [];
  const selectedLegacyRelation = tab.startsWith("legacy-relation:")
    ? legacyRelations[Number(tab.slice("legacy-relation:".length))]
    : undefined;
  const displayedLegacyRelations = selectedLegacyRelation
    ? [selectedLegacyRelation]
    : legacyRelations;
  const studioTitle =
    object.config.studio?.collection?.kind === "crm"
      ? [current.firstname, current.lastname]
          .filter((value) => typeof value === "string" && value.trim())
          .join(" ")
          .trim() || current[object.config.fieldOrder?.[0] ?? ""]
      : undefined;
  const shareableFields = fieldEntries(object)
    .filter(
      ([name]) =>
        /^[a-z][a-z0-9_]{0,47}$/.test(name) &&
        current[name] !== null &&
        current[name] !== undefined &&
        current[name] !== "",
    )
    .slice(0, 50);
  const shareRuntime = getStudioRuntime();
  const shareApiBasePath = shareRuntime.apiBasePath;
  const recordShare =
    appServices &&
    shareApiBasePath &&
    shareableFields.length > 0 &&
    String(current.id).length > 0 &&
    (() => {
      const shareUrl = new URL(window.location.href);
      const currentHashQuery = shareUrl.hash.includes("?")
        ? shareUrl.hash.slice(shareUrl.hash.indexOf("?") + 1)
        : "";
      const tenantId =
        new URLSearchParams(currentHashQuery).get("tenantId") ??
        String(shareRuntime.tenantId ?? "");
      if (!/^\d+$/.test(tenantId)) return undefined;
      const params = new URLSearchParams({
        tenantId,
        object: object.name,
        view: "records",
        record: String(current.id),
      });
      shareUrl.hash = `/studio?${params.toString()}`;
      const summary = shareableFields
        .map(
          ([name, field]) =>
            `${resolveFieldLabel(field, labelLocale)}: ${display(current[name], uiLocale)}`,
        )
        .join("\n")
        .slice(0, 5000);
      return {
        title: display(studioTitle || label(current), uiLocale).slice(0, 500),
        summary,
        url: shareUrl.toString(),
        context: {
          apiBasePath: shareApiBasePath,
          collection: object.name,
          recordId: String(current.id),
          fields: shareableFields.map(([name]) => name),
        },
      };
    })();
  const detailTabs = [
    { id: "summary", label: t("Información") },
    ...(usesCollectionRelationGroups
      ? (relationGroups ?? []).map((group) => ({
          id: `relation:${relationTabKey(group)}`,
          label: group.label,
          count: group.total,
        }))
      : hasRelationMetadataIssue
        ? [{ id: "relations", label: t("Relaciones") }]
        : legacyRelations.length
          ? legacyRelations.map((relation, index) => ({
              id: `legacy-relation:${index}`,
              label:
                relation.direction === "incoming"
                  ? relation.label
                  : relation.fieldLabel,
              count: relation.total,
            }))
          : [{ id: "relations", label: t("Relaciones") }]),
    ...(supportsRecordHistory(object) && capabilities.read
      ? [{ id: "history", label: t("Historial") }]
      : []),
    { id: "activity", label: t("Actividad") },
    { id: "tasks", label: t("Tareas") },
    {
      id: "files",
      label: `${deliveryT("Documents")}${files.data ? ` (${files.data.data.length})` : ""}`,
    },
  ].filter(
    (item) =>
      !managedCustomer ||
      item.id === "summary" ||
      item.id === "history" ||
      item.id === "relations" ||
      item.id.startsWith("relation:") ||
      item.id.startsWith("legacy-relation:"),
  );
  const activeTab =
    isHubSpotCollection &&
    (tab === "relations" || tab.startsWith("relation:")) &&
    !detailTabs.some((item) => item.id === tab)
      ? (detailTabs.find(
          (item) => item.id === "relations" || item.id.startsWith("relation:"),
        )?.id ?? tab)
      : tab;
  const relationTimer = useRef<number | undefined>(undefined);
  const cancelRelationHint = () => window.clearTimeout(relationTimer.current);
  useEffect(
    () => cancelRelationHint,
    [relationRuntime, object.name, record.id],
  );
  function prepareRelation(tabId: string) {
    cancelRelationHint();
    if (
      !tabId.startsWith("relation:") ||
      managedCustomer ||
      !capabilities.read ||
      !canPreloadRoutes() ||
      getSessionReadsPaused() ||
      relationRuntime !== getStudioRuntime() ||
      (relationRuntime.sessionGeneration !== undefined &&
        relationRuntime.sessionGeneration !== getSessionGeneration())
    )
      return;
    void client.prefetchQuery(
      recordLinkPageOptions(
        object.name,
        record.id,
        1,
        false,
        tabId.slice("relation:".length),
      ),
    );
  }
  const detailTabScroll = useHorizontalScroll(
    detailTabs.map((item) => item.id).join("|"),
  );
  useEffect(() => {
    setRelationPage(1);
    setActivityPage(1);
    setBody("");
    setFileError("");
    setTab("summary");
  }, [base]);
  function refresh() {
    void client.invalidateQueries({
      queryKey: ["record-detail", object.name, record.id],
    });
    void client.invalidateQueries({
      queryKey: ["record-activity", object.name, record.id],
    });
    void client.invalidateQueries({
      queryKey: ["record-files", object.name, record.id],
    });
    onRefresh();
  }
  function attachmentValue(field: string) {
    if (filesOffline)
      return t("Conéctate para consultar los archivos adjuntos.");
    if (files.isPending) return t("Cargando archivos…");
    if (files.error)
      return (
        <OperationError error={files.error} retry={() => files.refetch()} />
      );
    const attachments =
      files.data?.data.filter((file) => file.field === field) ?? [];
    if (!attachments.length) return "—";
    return (
      <ul className="grid gap-2">
        {attachments.map((file) => (
          <li
            key={file.id}
            className="flex min-w-0 items-center gap-2 rounded-md border p-2"
          >
            <Paperclip size={16} aria-hidden="true" className="shrink-0" />
            <div className="min-w-0 flex-1">
              <span className="block break-all font-medium">{file.name}</span>
              <span className="block break-all text-xs text-muted-foreground">
                {(file.size / 1024).toLocaleString(uiLocale, {
                  maximumFractionDigits: 1,
                })}{" "}
                {t("KB ·")} {file.mime}
              </span>
            </div>
            <OfficeEditButton file={file} />
            <DocumentDeliveryActions file={file} />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t("Descargar %{p0}", { p0: file.name })}
              onClick={() =>
                void downloadCrm(
                  `/api/file/${file.id}/download`,
                  file.name,
                ).catch((error: Error) => toast.error(error.message))
              }
            >
              <Download size={16} aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  async function addNote() {
    setSaving(true);
    try {
      await api(`/record-notes/${base}`, "POST", { body, kind });
      setBody("");
      setActivityPage(1);
      refresh();
      toast.success(t("Actividad registrada"));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function upload(file?: File, propagateError = false) {
    if (!file) return;
    setFileError("");
    if (!file.size || file.size > 5 * 1024 * 1024) {
      setFileError(t("El archivo debe pesar entre 1 byte y 5 MB."));
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await api<{
        data?: { id: string };
        error?: string;
      }>(`/files/${base}`, "POST", form);
      if (!result?.data?.id)
        throw new Error(result?.error ?? t("No se pudo cargar el archivo."));
      refresh();
      toast.success(t("Archivo guardado"));
      return result.data;
    } catch (error) {
      setFileError((error as Error).message);
      if (propagateError) throw error;
    } finally {
      setSaving(false);
    }
  }
  async function removeFile(file: FileInfo) {
    setSaving(true);
    setFileError("");
    try {
      await api(`/file/${file.id}`, "DELETE", { version: file.version });
      refresh();
    } catch (e) {
      setFileError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  if (isReadAccessDenied(detailError)) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          className="record-detail-dialog"
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>{t("Registro no disponible")}</DialogTitle>
          </DialogHeader>
          <p role="alert">{detailError?.message}</p>
          <Button variant="outline" onClick={onClose}>
            {t("Cerrar")}
          </Button>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="record-detail-dialog"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <div className="op-section-title">
            <div>
              <span className="op-muted">{object.label}</span>
              <DialogTitle>
                {studioTitle ? display(studioTitle, uiLocale) : label(current)}
              </DialogTitle>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onDuplicate && canDuplicateRecord(object) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={duplicating}
                  onClick={async () => {
                    setDuplicating(true);
                    setDuplicateError("");
                    try {
                      const result = await detail.refetch();
                      if (result.error) throw result.error;
                      const source = result.data?.data.record;
                      if (!source?.id)
                        throw new Error(
                          t("No se pudo cargar el registro. Reintenta."),
                        );
                      if (mounted.current) onDuplicate(source);
                    } catch (error) {
                      if (mounted.current)
                        setDuplicateError(
                          error instanceof Error
                            ? error.message
                            : t("No se pudo cargar el registro. Reintenta."),
                        );
                    } finally {
                      if (mounted.current) setDuplicating(false);
                    }
                  }}
                >
                  <Copy size={15} />{" "}
                  {duplicating ? t("Cargando copia…") : t("Duplicar")}
                </Button>
              )}
              {capabilities.update && onEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  onFocus={onPrepareEdit}
                  onPointerEnter={onPrepareEdit}
                  onClick={() => onEdit(current)}
                >
                  <Pencil size={15} /> {t("Editar")}
                </Button>
              )}
              {recordShare ? (
                <RecordChatShareAction
                  share={recordShare}
                  personalIntegrations={appServices!.personalIntegrations}
                />
              ) : null}
            </div>
          </div>
          {refreshError && onRetryRead && (
            <OperationError error={refreshError} retry={onRetryRead} />
          )}
          {duplicateError && !detailError && (
            <p role="alert">{duplicateError}</p>
          )}
          {capabilities.update && (
            <RecordSyncRetry
              collection={object.name}
              id={record.id}
              notice={t(
                "El servidor rechazó el cambio. Tu edición sigue guardada en este dispositivo.",
              )}
              failedNotice={t(
                "No se pudo reintentar el envío. Tu edición sigue en este dispositivo.",
              )}
              label={t("Reintentar")}
            />
          )}
          <RecordOriginLinks record={current} />
        </DialogHeader>
        <nav
          className="op-tabs record-detail-tabs"
          aria-label={t("Ficha del registro")}
        >
          <div className="op-tabs-scroll-shell">
            <div ref={detailTabScroll.viewportRef} className="op-tabs-scroll">
              {detailTabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={activeTab === item.id ? "page" : undefined}
                  onPointerEnter={(event) => {
                    if (
                      event.pointerType === "touch" ||
                      !item.id.startsWith("relation:")
                    )
                      return;
                    cancelRelationHint();
                    relationTimer.current = window.setTimeout(
                      () => prepareRelation(item.id),
                      100,
                    );
                  }}
                  onPointerLeave={cancelRelationHint}
                  onFocus={() => prepareRelation(item.id)}
                  onClick={() => {
                    cancelRelationHint();
                    setTab(item.id);
                  }}
                >
                  <span>{item.label}</span>
                  {"count" in item && item.count !== undefined ? (
                    <span className="record-links-tab-count">{item.count}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <HorizontalScrollControls
              {...detailTabScroll}
              leftLabel="Ver tabs a la izquierda"
              rightLabel="Ver tabs a la derecha"
            />
          </div>
        </nav>
        <div className="op-detail-body">
          <OperationError error={detailError} retry={() => detail.refetch()} />
          {tab === "summary" && (
            <>
              <dl className="op-record-fields">
                {fieldEntries(object).map(([name, field]) => (
                  <div key={name}>
                    <dt>{resolveFieldLabel(field, labelLocale)}</dt>
                    <dd>
                      {field.type === R2_ATTACHMENT_TYPE ? (
                        attachmentValue(name)
                      ) : field.config?.relation ? (
                        (() => {
                          const related = detailData?.relations.find(
                            (r) =>
                              r.direction === "outgoing" && r.field === name,
                          );
                          return related?.records.length
                            ? related.records.map(label).join(", ") +
                                (related.total > related.records.length
                                  ? ` (+${related.total - related.records.length})`
                                  : "")
                            : display(
                                recordOptionLabel(current[name], field.options),
                                uiLocale,
                              );
                        })()
                      ) : (
                        <FieldValueDisplay
                          value={current[name]}
                          field={field}
                        />
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="op-record-meta">
                {current.created_at &&
                  Number.isFinite(Date.parse(current.created_at)) && (
                    <span>
                      {t("Creado:")}{" "}
                      {new Date(current.created_at).toLocaleString(uiLocale)}
                    </span>
                  )}
                {current.updated_at &&
                  Number.isFinite(Date.parse(current.updated_at)) && (
                    <span>
                      {t("Actualizado:")}{" "}
                      {new Date(current.updated_at).toLocaleString(uiLocale)}
                    </span>
                  )}
                <small>
                  {t("ID:")} {current.id}
                </small>
              </div>
            </>
          )}
          {usesCollectionRelationGroups &&
            activeTab.startsWith("relation:") && (
              <>
                {relationMetadataNotice}
                <RecordLinks
                  object={object}
                  record={current}
                  onNavigate={onNavigate!}
                  activeGroupKey={activeTab.slice("relation:".length)}
                  showGroupTabs={false}
                  showHeading={false}
                  unavailableNoticeHandled={hasRelationMetadataIssue}
                />
              </>
            )}
          {(activeTab === "relations" || tab.startsWith("legacy-relation:")) &&
            !usesCollectionRelationGroups && (
              <section>
                <div className="op-section-title">
                  <div>
                    <h3>
                      {selectedLegacyRelation?.label ??
                        t("Registros relacionados")}
                    </h3>
                    <p>
                      {selectedLegacyRelation
                        ? t("Registros vinculados a esta cotización.")
                        : t(
                            "Referencias de este registro y objetos que apuntan a él.",
                          )}
                    </p>
                  </div>
                </div>
                {relationMetadataNotice ? (
                  relationMetadataNotice
                ) : relationsLoading ? (
                  <p>{t("Cargando relaciones…")}</p>
                ) : !legacyRelations.length ? (
                  <div className="op-empty">
                    {t("Este objeto no tiene relaciones configuradas.")}
                  </div>
                ) : (
                  displayedLegacyRelations.map((relation, i) => (
                    <article
                      className="op-relation"
                      key={`${relation.direction}-${relation.object}-${relation.field}-${i}`}
                    >
                      <h4>
                        {relation.fieldLabel}{" "}
                        <span className="op-muted">
                          · {relation.label} · {relation.total}
                        </span>
                      </h4>
                      <p className="op-muted">
                        {relation.direction === "incoming"
                          ? t("Relacionados con este registro")
                          : t("Referencias de este registro")}
                      </p>
                      {!relation.records.length ? (
                        <p className="op-muted">
                          {relation.total
                            ? t("No hay registros en esta página.")
                            : t("Sin registros relacionados.")}
                        </p>
                      ) : (
                        relation.records.map((related) => (
                          <div key={related.id} className="op-related-record">
                            <details>
                              <summary>
                                {label(related)}
                                <small>{related.id.slice(0, 8)}</small>
                              </summary>
                              <dl className="op-record-fields">
                                {Object.entries(related)
                                  .filter(
                                    ([key]) =>
                                      !key.startsWith("_") &&
                                      ![
                                        "id",
                                        "created_at",
                                        "updated_at",
                                      ].includes(key),
                                  )
                                  .map(([key, value]) => (
                                    <div key={key}>
                                      <dt>{key}</dt>
                                      <dd>{display(value, uiLocale)}</dd>
                                    </div>
                                  ))}
                              </dl>
                            </details>
                            {onNavigate ? (
                              <Button
                                className="mt-2"
                                onClick={() =>
                                  onNavigate(relation.object, related.id)
                                }
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                {t("Abrir")} {label(related)}
                              </Button>
                            ) : null}
                          </div>
                        ))
                      )}
                    </article>
                  ))
                )}
                {detailData && (
                  <OperationPager
                    page={relationPage}
                    total={Math.max(
                      0,
                      ...displayedLegacyRelations.map(
                        (relation) => relation.total,
                      ),
                    )}
                    onPage={setRelationPage}
                  />
                )}
              </section>
            )}
          {tab === "activity" && (
            <section>
              <form
                className="op-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addNote();
                }}
              >
                <div className="op-toolbar">
                  <Label htmlFor="activity-kind">{t("Registrar")}</Label>
                  <select
                    id="activity-kind"
                    className="op-select"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="note">{t("Nota")}</option>
                    <option value="call">{t("Llamada")}</option>
                    <option value="meeting">{t("Reunión")}</option>
                    <option value="email">
                      {t("Correo recibido o enviado")}
                    </option>
                  </select>
                </div>
                <Label htmlFor="activity-note">
                  {t("Detalle de la actividad")}
                </Label>
                <textarea
                  id="activity-note"
                  className="op-textarea"
                  required
                  maxLength={10000}
                  rows={3}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={t("Acuerdos, contexto y próximos pasos…")}
                />
                <div className="op-actions">
                  <Button type="submit" disabled={saving || !body.trim()}>
                    {saving ? t("Guardando…") : t("Guardar actividad")}
                  </Button>
                </div>
              </form>
              <div className="op-section-title">
                <h3>{t("Historial")}</h3>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("Actualizar actividad")}
                  onClick={() => activity.refetch()}
                >
                  <RefreshCw size={15} />
                </Button>
              </div>
              <OperationError
                error={activity.error}
                retry={() => activity.refetch()}
              />
              {activity.isPending ? (
                <p>{t("Cargando historial…")}</p>
              ) : !activity.data?.data.length ? (
                <div className="op-empty">
                  {t("Aún no hay actividad registrada.")}
                </div>
              ) : (
                <ol className="op-timeline">
                  {activity.data.data.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>
                          {activityNames[item.kind]
                            ? t(activityNames[item.kind])
                            : item.kind}
                        </strong>
                        <time>
                          {new Date(item.created_at).toLocaleString(uiLocale)}
                        </time>
                      </div>
                      <p>{activityBody(item, t)}</p>
                      {item.version > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          onClick={async () => {
                            setSaving(true);
                            try {
                              await api(`/record-notes/${item.id}`, "DELETE", {
                                version: item.version,
                              });
                              refresh();
                            } catch (e) {
                              toast.error((e as Error).message);
                            } finally {
                              setSaving(false);
                            }
                          }}
                        >
                          <Trash2 size={13} /> {t("Eliminar actividad")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {activity.data && (
                <OperationPager
                  page={activityPage}
                  total={activity.data.total}
                  onPage={setActivityPage}
                />
              )}
            </section>
          )}
          {tab === "history" &&
            supportsRecordHistory(object) &&
            capabilities.read && (
              <RecordHistory.Route
                fallback={<p role="status">{t("Cargando historial…")}</p>}
                pageProps={{
                  object,
                  recordId: record.id,
                  onRestored: () => {
                    void client.invalidateQueries();
                  },
                }}
              />
            )}
          {tab === "tasks" && (
            <TaskPanel
              objectName={object.name}
              recordId={record.id}
              onChange={refresh}
            />
          )}
          {tab === "files" && filesOffline && (
            <p role="status" className="op-muted">
              {t("Conéctate para consultar los archivos adjuntos.")}
            </p>
          )}
          {tab === "files" && !filesOffline && (
            <section>
              <div className="mb-3 flex justify-end">
                <CreateOfficeAttachment
                  disabled={
                    saving ||
                    !capabilities.update ||
                    (files.data?.data.length ?? 0) >= 50
                  }
                  onCreate={(file) => upload(file, true)}
                />
              </div>
              <div className="op-upload">
                <Paperclip size={24} />
                <div>
                  <Label htmlFor="record-file">{t("Adjuntar archivo")}</Label>
                  <p>
                    {t("Hasta 5 MB por archivo y 50 adjuntos por registro.")}
                  </p>
                  <Input
                    id="record-file"
                    type="file"
                    disabled={saving || (files.data?.data.length ?? 0) >= 50}
                    onChange={(e) => {
                      void upload(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
              {saving && (
                <p className="op-muted" role="status">
                  {t("Guardando cambios…")}
                </p>
              )}
              <OperationError
                error={fileError || files.error}
                retry={() => files.refetch()}
              />
              {!files.data?.data.length ? (
                <div className="op-empty">
                  {t("Todavía no hay archivos adjuntos.")}
                </div>
              ) : (
                <div className="op-task-list">
                  {files.data.data.map((file) => (
                    <article className="op-task" key={file.id}>
                      <Paperclip size={18} />
                      <div className="op-grow">
                        <strong className="op-break">{file.name}</strong>
                        <p>
                          {(file.size / 1024).toLocaleString(uiLocale, {
                            maximumFractionDigits: 1,
                          })}{" "}
                          {t("KB ·")}{" "}
                          {new Date(file.created_at).toLocaleDateString(
                            uiLocale,
                          )}
                        </p>
                      </div>
                      <OfficeEditButton file={file} disabled={saving} />
                      <DocumentDeliveryActions file={file} disabled={saving} />
                      <Button variant="ghost" size="icon" asChild>
                        <a
                          aria-label={t("Descargar %{p0}", { p0: file.name })}
                          href={`/api/file/${file.id}/download`}
                          download
                          onClick={(e) => {
                            e.preventDefault();
                            void downloadCrm(
                              `/api/file/${file.id}/download`,
                              file.name,
                            ).catch((e) => toast.error(e.message));
                          }}
                        >
                          <Download size={16} />
                        </a>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={saving}
                        aria-label={t("Eliminar %{p0}", { p0: file.name })}
                        onClick={() => removeFile(file)}
                      >
                        <Trash2 size={16} />
                      </Button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
