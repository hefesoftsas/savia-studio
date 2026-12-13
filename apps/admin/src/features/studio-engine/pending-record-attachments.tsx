import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { createStudioRequest } from "./api";
import {
  attachTemporaryR2Attachments,
  deleteTemporaryR2Attachments,
  type TemporaryR2Attachment,
} from "./r2-attachment-upload";
import { getStudioRuntime, type StudioRuntime } from "./runtime";

type PendingRecordAttachment = TemporaryR2Attachment & { recordId: string };

export function pendingRecordAttachmentsKey(
  runtime: StudioRuntime,
  object: string,
  recordId?: string,
) {
  return [
    "pending-record-attachments",
    runtime.apiBasePath ?? null,
    runtime.tenantId ?? null,
    runtime.localWorkspace?.scope ?? null,
    runtime.sessionGeneration ?? null,
    object,
    recordId ?? null,
  ];
}

export type PendingRecordAttachmentsProps = {
  object: string;
  recordId?: string;
  onOpenRecord?: (recordId: string) => void;
  disabled?: boolean;
};

export function PendingRecordAttachments({
  object,
  recordId,
  onOpenRecord,
  disabled = false,
}: PendingRecordAttachmentsProps) {
  const t = useMessages(recordListMessages);
  const client = useQueryClient();
  const runtime = getStudioRuntime();
  const request = useMemo(() => createStudioRequest(runtime), [runtime]);
  const pendingKey = useMemo(
    () => pendingRecordAttachmentsKey(runtime, object, recordId),
    [object, recordId, runtime],
  );
  const query = useQuery({
    queryKey: pendingKey,
    retry: false,
    queryFn: async ({ signal }) => {
      const suffix = recordId
        ? `?recordId=${encodeURIComponent(recordId)}`
        : "";
      const result = await request<{
        data?: PendingRecordAttachment[];
      }>(
        `/file-drafts/${encodeURIComponent(object)}${suffix}`,
        "GET",
        undefined,
        { signal },
      );
      if (!Array.isArray(result?.data))
        throw new Error(t("No se pudieron cargar los archivos pendientes."));
      return result.data;
    },
  });
  const accessUnavailable =
    isReadAccessDenied(query.error) || isReadMissing(query.error);
  useEffect(() => {
    if (!accessUnavailable) return;
    const cached = client.getQueryCache().find({
      queryKey: pendingKey,
      exact: true,
    });
    if (!cached || cached.state.data === undefined) return;
    cached.setState({
      ...cached.state,
      data: undefined,
      dataUpdatedAt: 0,
    });
  }, [accessUnavailable, client, pendingKey]);
  const [busyId, setBusyId] = useState<string>();
  const [actionError, setActionError] = useState("");
  const [failedAction, setFailedAction] = useState<{
    entry: PendingRecordAttachment;
    action: "attach" | "discard";
  }>();

  async function run(
    entry: PendingRecordAttachment,
    action: "attach" | "discard",
  ) {
    if (busyId || disabled) return;
    setBusyId(entry.id);
    setActionError("");
    setFailedAction(undefined);
    let operationError: unknown;
    let confirmed = false;
    const targetRecordId = recordId ?? entry.recordId;
    const relatedKey = pendingRecordAttachmentsKey(
      runtime,
      object,
      recordId ? undefined : targetRecordId,
    );
    const affectedKeys = [pendingKey, relatedKey];
    try {
      if (action === "attach") {
        await attachTemporaryR2Attachments(targetRecordId, [entry], request);
      } else {
        await deleteTemporaryR2Attachments([entry], request);
      }
      confirmed = true;
    } catch (error) {
      operationError = error;
    }
    try {
      if (confirmed) {
        await Promise.all(
          affectedKeys.map((queryKey) =>
            client.cancelQueries({ queryKey, exact: true }),
          ),
        );
        for (const queryKey of affectedKeys) {
          const cached = client
            .getQueryCache()
            .find<PendingRecordAttachment[]>({ queryKey, exact: true });
          if (!cached?.state.data) continue;
          // Preserve the result of the last read while removing the confirmed draft.
          cached.setState({
            data: cached.state.data.filter(({ id }) => id !== entry.id),
          });
        }
      }
      const refreshes = affectedKeys.map((queryKey) =>
        client.invalidateQueries({ queryKey }),
      );
      if (action === "attach") {
        refreshes.push(
          client.invalidateQueries({
            queryKey: ["r2-attachments", object, targetRecordId, entry.field],
          }),
          client.invalidateQueries({
            queryKey: ["record-files", object, targetRecordId],
          }),
        );
      }
      await Promise.all(refreshes);
      if (!confirmed) {
        const latestError = client.getQueryState(pendingKey)?.error;
        const remainsPending = client
          .getQueryData<PendingRecordAttachment[]>(pendingKey)
          ?.some(({ id }) => id === entry.id);
        if (
          remainsPending &&
          !isReadAccessDenied(latestError) &&
          !isReadMissing(latestError)
        ) {
          setFailedAction({ entry, action });
          setActionError(
            operationError instanceof Error && operationError.message
              ? operationError.message
              : t(
                  action === "attach"
                    ? "No se pudo asociar el archivo pendiente."
                    : "No se pudo descartar el archivo pendiente.",
                ),
          );
        }
      }
    } catch (error) {
      if (!confirmed) {
        setFailedAction({ entry, action });
        setActionError(
          operationError instanceof Error && operationError.message
            ? operationError.message
            : t(
                action === "attach"
                  ? "No se pudo asociar el archivo pendiente."
                  : "No se pudo descartar el archivo pendiente.",
              ),
        );
      } else {
        setActionError(
          error instanceof Error && error.message
            ? error.message
            : t("No se pudieron cargar los archivos pendientes."),
        );
      }
    } finally {
      setBusyId(undefined);
    }
  }

  if (query.isPending && !query.error)
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {t("Cargando archivos pendientes…")}
      </p>
    );

  const entries = accessUnavailable ? [] : (query.data ?? []);
  if (!query.error && entries.length === 0) return null;

  return (
    <section
      aria-busy={Boolean(busyId || query.isFetching)}
      aria-label={t("Archivos pendientes")}
      className="grid gap-3 rounded-lg border bg-muted/20 p-3"
      role="region"
    >
      <div className="flex items-center gap-2">
        <Paperclip
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h3 className="text-sm font-medium">{t("Archivos pendientes")}</h3>
      </div>
      {query.error && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive" role="alert">
            {query.error instanceof Error && query.error.message
              ? query.error.message
              : t("No se pudieron cargar los archivos pendientes.")}
          </p>
          <Button
            disabled={disabled || Boolean(busyId)}
            onClick={() => void query.refetch()}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("Reintentar")}
          </Button>
        </div>
      )}
      {actionError && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive" role="alert">
            {actionError}
          </p>
          {failedAction && (
            <Button
              disabled={disabled || Boolean(busyId)}
              onClick={() => void run(failedAction.entry, failedAction.action)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("Reintentar")}
            </Button>
          )}
        </div>
      )}
      {entries.length > 0 && (
        <ul className="grid gap-2">
          {entries.map((entry) => (
            <li
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border bg-background px-3 py-2"
              key={entry.id}
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {entry.name}
              </span>
              {onOpenRecord && !recordId && (
                <Button
                  disabled={disabled || Boolean(busyId)}
                  onClick={() => onOpenRecord(entry.recordId)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t("Abrir registro")}
                </Button>
              )}
              <Button
                disabled={disabled || Boolean(busyId)}
                onClick={() => void run(entry, "attach")}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("Asociar archivo")}
              </Button>
              <Button
                disabled={disabled || Boolean(busyId)}
                onClick={() => void run(entry, "discard")}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("Descartar archivo pendiente")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
