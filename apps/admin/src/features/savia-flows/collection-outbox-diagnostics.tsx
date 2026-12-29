import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { ApiClient } from "@/api/api-client";
import type { AuthPermissions, AuthSession } from "@/auth/auth-session";
import { useSessionGeneration } from "@/auth/session-scope";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useMessages } from "@/i18n/core";
import { collectionOutboxMessages } from "./collection-outbox-messages";

const diagnosticSchema = z.object({
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  oldestPendingAgeMs: z.number().nonnegative().nullable(),
  oldestFailedAgeMs: z.number().nonnegative().nullable(),
  failures: z.array(
    z.object({
      id: z.string().max(128),
      collection: z.string().max(256),
      operation: z.enum(["created", "updated", "deleted", "restored"]),
      attempts: z.number().int().nonnegative(),
      ageMs: z.number().nonnegative(),
      reviewable: z.boolean().optional().default(false),
      cause: z.object({
        category: z.enum([
          "admission_rejected",
          "transport_unavailable",
          "unknown",
        ]),
        httpStatus: z.number().int().min(400).max(599).optional(),
      }),
    }),
  ),
  nextCursor: z.string().max(256).nullable(),
  recovery: z.enum(["blocked", "review"]).optional().default("blocked"),
});
type Diagnostic = z.infer<typeof diagnosticSchema>;

export function validCollectionRecoveryReason(reason: string): boolean {
  const trimmed = reason.trim();
  return (
    trimmed.length >= 12 &&
    trimmed.length <= 500 &&
    !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(reason)
  );
}

export function canDiagnoseCollectionOutbox(
  permissions: AuthPermissions | undefined,
  tenantId: number,
) {
  return Boolean(
    permissions?.canManageIdentity ||
    permissions?.memberships?.some(
      (membership) =>
        (membership.tenantId ?? membership.agencyId) === tenantId &&
        ["agency_admin", "tenant_admin", "owner", "admin"].includes(
          membership.role,
        ),
    ),
  );
}

export function CollectionOutboxDiagnostics({
  tenantId,
  client,
  authSession,
}: {
  tenantId: number;
  client: ApiClient;
  authSession?: Pick<AuthSession, "getPermissions">;
}) {
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  if (paused || !authSession) return null;
  return (
    <DiagnosticPermissionGate
      key={`${tenantId}:${generation}`}
      tenantId={tenantId}
      client={client}
      authSession={authSession}
    />
  );
}

function DiagnosticPermissionGate({
  tenantId,
  client,
  authSession,
}: {
  tenantId: number;
  client: ApiClient;
  authSession: Pick<AuthSession, "getPermissions">;
}) {
  const [permissionResult, setPermissionResult] = useState<{
    session: Pick<AuthSession, "getPermissions">;
    permissions: AuthPermissions;
  }>();
  useEffect(() => {
    let current = true;
    void authSession
      .getPermissions()
      .then((value) => {
        if (current)
          setPermissionResult({ session: authSession, permissions: value });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [authSession]);
  if (
    permissionResult?.session !== authSession ||
    !canDiagnoseCollectionOutbox(permissionResult.permissions, tenantId)
  )
    return null;
  return <DiagnosticPanel tenantId={tenantId} client={client} />;
}

function DiagnosticPanel({
  tenantId,
  client,
}: {
  tenantId: number;
  client: ApiClient;
}) {
  const t = useMessages(collectionOutboxMessages);
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Diagnostic | null>(null);
  const [error, setError] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{
    outcome: "success" | "blocked" | "unconfirmed" | "failed";
    eventId: string;
    collection: string;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const attempted = useRef(new Set<string>());
  const cursor = cursors.at(-1);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let current = true;
    const controller = new AbortController();
    const query = new URLSearchParams({
      tenant: `tenant:${tenantId}`,
      limit: "25",
    });
    if (cursor) query.set("cursor", cursor);
    void client
      .get<unknown>(`/v1/savia-flows/collection-outbox?${query}`, {
        signal: controller.signal,
      })
      .then((data) => {
        if (!current) return;
        const parsed = diagnosticSchema.safeParse(data);
        if (!parsed.success) throw new Error("Invalid diagnostics");
        setResult(parsed.data);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [open, client, tenantId, cursor, revision]);

  const clear = () => {
    setResult(null);
    setError(false);
    setReviewId(null);
    setReason("");
    setAcknowledged(false);
  };
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const cancelReview = () => {
    if (request.current) return;
    setReviewId(null);
    setReason("");
    setAcknowledged(false);
  };
  const selectedFailure = result?.failures.find(
    (item) => item.id === reviewId && item.reviewable,
  );
  const recover = async () => {
    const failure = selectedFailure;
    if (
      !result ||
      result.recovery !== "review" ||
      !failure?.reviewable ||
      !acknowledged ||
      !validCollectionRecoveryReason(reason) ||
      request.current ||
      attempted.current.has(failure.id)
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    attempted.current.add(failure.id);
    setSubmitting(true);
    setNotice(null);
    let outcome: "success" | "blocked" | "unconfirmed" | "failed";
    try {
      const response = await client.post<unknown>(
        "/v1/savia-flows/collection-outbox/recover",
        {
          tenant: `tenant:${tenantId}`,
          eventId: failure.id,
          reason: reason.trim(),
        },
        { signal: controller.signal },
        { expectedSuccessStatus: 200 },
      );
      outcome =
        response &&
        typeof response === "object" &&
        (response as { outcome?: unknown }).outcome === "delivered"
          ? "success"
          : "unconfirmed";
    } catch (cause) {
      const status = (cause as { status?: unknown })?.status;
      const code = (cause as { code?: unknown })?.code;
      outcome =
        status === 409 && code === "RECOVERY_BLOCKED"
          ? "blocked"
          : typeof status === "number" && status >= 400 && status < 500
            ? "failed"
            : "unconfirmed";
    }
    if (!mounted.current || request.current !== controller) return;
    request.current = null;
    setSubmitting(false);
    setNotice({ outcome, eventId: failure.id, collection: failure.collection });
    clear();
    setCursors([null]);
    setRevision((value) => value + 1);
  };
  const age = (ms: number | null) =>
    ms === null
      ? "—"
      : t("%{minutes} min", { minutes: Math.floor(ms / 60_000) });
  const operations = {
    created: "Creado",
    updated: "Actualizado",
    deleted: "Eliminado",
    restored: "Restaurado",
  } as const;

  return (
    <div className="min-w-0 shrink-0 px-3 py-2 sm:px-5">
      <button
        type="button"
        className="rounded-md border px-3 py-2 text-sm"
        aria-expanded={open}
        aria-controls="collection-outbox-diagnostics"
        disabled={submitting}
        onClick={() => {
          clear();
          setCursors([null]);
          setOpen(!open);
        }}
      >
        {open ? t("Cerrar diagnóstico") : t("Diagnóstico de eventos")}
      </button>
      {open && (
        <section
          id="collection-outbox-diagnostics"
          aria-label={t("Diagnóstico de eventos")}
          className="mt-2 grid max-h-[min(55dvh,32rem)] min-w-0 gap-3 overflow-y-auto overscroll-contain rounded-md border bg-card p-3 text-sm [overflow-wrap:anywhere] sm:p-4"
        >
          {result?.recovery === "blocked" && (
            <p>
              {t(
                "El reenvío está bloqueado. Revisa las ejecuciones y los efectos antes de definir una recuperación segura.",
              )}
            </p>
          )}
          {notice && (
            <div role={notice.outcome === "success" ? "status" : "alert"}>
              <p>
                {t("Evento %{id}", { id: notice.eventId })} ·{" "}
                {notice.collection}
              </p>
              <p>
                {notice.outcome === "success"
                  ? t("Evento recuperado correctamente.")
                  : notice.outcome === "blocked"
                    ? t(
                        "La recuperación está bloqueada. Revisa el estado actualizado.",
                      )
                    : notice.outcome === "unconfirmed"
                      ? t(
                          "No se pudo confirmar la recuperación. Revisa manualmente las ejecuciones y los efectos antes de cualquier otra acción.",
                        )
                      : t(
                          "No se pudo solicitar la recuperación. Comprueba tu acceso y el estado actualizado.",
                        )}
              </p>
            </div>
          )}
          <button
            type="button"
            className="justify-self-start rounded-md border px-3 py-2"
            disabled={submitting}
            onClick={() => {
              clear();
              setCursors([null]);
              setRevision((n) => n + 1);
            }}
          >
            {t("Actualizar diagnóstico")}
          </button>
          {error ? (
            <p role="alert">
              {t(
                "No se pudo cargar el diagnóstico. Comprueba tu acceso y vuelve a intentarlo.",
              )}
            </p>
          ) : !result ? (
            <p role="status">{t("Cargando diagnóstico…")}</p>
          ) : (
            <>
              <div className="grid gap-1" role="status">
                <p>{t("Pendientes: %{count}", { count: result.pending })}</p>
                <p>{t("Fallidos: %{count}", { count: result.failed })}</p>
                <p>
                  {t("Más antiguo pendiente: %{age}", {
                    age: age(result.oldestPendingAgeMs),
                  })}
                </p>
                <p>
                  {t("Más antiguo fallido: %{age}", {
                    age: age(result.oldestFailedAgeMs),
                  })}
                </p>
              </div>
              {result.failures.length ? (
                <ul className="grid min-w-0 gap-2">
                  {result.failures.map((failure) => (
                    <li
                      key={failure.id}
                      className="min-w-0 rounded-md border p-2"
                    >
                      <p className="break-all font-medium">
                        {t("Evento %{id}", { id: failure.id })}
                      </p>
                      <p>
                        {failure.collection} ·{" "}
                        {t(operations[failure.operation])} ·{" "}
                        {age(failure.ageMs)}
                      </p>
                      <p>
                        {t("Intentos: %{count}", { count: failure.attempts })}
                      </p>
                      <p>
                        {failure.cause.category === "admission_rejected" &&
                        failure.cause.httpStatus
                          ? t("Admisión rechazada (HTTP %{status})", {
                              status: failure.cause.httpStatus,
                            })
                          : failure.cause.category === "transport_unavailable"
                            ? t("Comunicación no disponible")
                            : t("Causa sin clasificar")}
                      </p>
                      {result.recovery === "review" &&
                        failure.reviewable &&
                        !attempted.current.has(failure.id) && (
                          <button
                            type="button"
                            className="mt-2 rounded-md border px-3 py-2"
                            aria-label={t("Revisar recuperación de %{id}", {
                              id: failure.id,
                            })}
                            disabled={submitting}
                            onClick={(event) => {
                              reviewTrigger.current = event.currentTarget;
                              setReviewId(failure.id);
                              setReason("");
                              setAcknowledged(false);
                            }}
                          >
                            {t("Revisar recuperación")}
                          </button>
                        )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("Sin fallos registrados.")}</p>
              )}
              {result.recovery === "review" && selectedFailure && (
                <Dialog
                  open
                  onOpenChange={(visible) => {
                    if (!visible) cancelReview();
                  }}
                >
                  <DialogContent
                    className="max-h-[90dvh] overflow-y-auto overscroll-contain"
                    closeDisabled={submitting}
                    onCloseAutoFocus={(event) => {
                      if (reviewTrigger.current?.isConnected) {
                        event.preventDefault();
                        reviewTrigger.current.focus();
                      }
                    }}
                  >
                    <DialogHeader className="pr-6 text-left">
                      <DialogTitle>{t("Revisar recuperación")}</DialogTitle>
                      <DialogDescription>
                        {t(
                          "Esta acción puede ejecutar flujos y producir efectos externos. Revisa el evento antes de confirmar un único intento.",
                        )}
                      </DialogDescription>
                    </DialogHeader>
                    <form
                      className="grid min-w-0 gap-3 text-sm"
                      aria-label={t("Revisar recuperación")}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void recover();
                      }}
                    >
                      <div className="rounded-md bg-muted p-3 [overflow-wrap:anywhere]">
                        <p className="font-medium">
                          {selectedFailure.collection}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("Evento %{id}", { id: selectedFailure.id })}
                        </p>
                      </div>
                      <label className="grid gap-1">
                        <span>{t("Motivo del operador")}</span>
                        <textarea
                          className="min-w-0 rounded-md border bg-background p-2"
                          rows={2}
                          maxLength={500}
                          value={reason}
                          disabled={submitting}
                          onChange={(event) => setReason(event.target.value)}
                          aria-describedby="collection-recovery-reason-help"
                        />
                      </label>
                      <p
                        id="collection-recovery-reason-help"
                        className="text-xs text-muted-foreground"
                      >
                        {t(
                          "Escribe un motivo de una sola línea, de 12 a 500 caracteres, sin caracteres de control.",
                        )}
                      </p>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={acknowledged}
                          disabled={submitting}
                          onChange={(event) =>
                            setAcknowledged(event.target.checked)
                          }
                        />
                        {t("He revisado el evento y sus posibles efectos.")}
                      </label>
                      <div className="flex flex-col gap-2 sm:flex-row-reverse">
                        <Button
                          type="submit"
                          disabled={
                            submitting ||
                            !acknowledged ||
                            !validCollectionRecoveryReason(reason)
                          }
                        >
                          {submitting
                            ? t("Procesando recuperación…")
                            : t("Recuperar evento una vez")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitting}
                          onClick={cancelReview}
                        >
                          {t("Cancelar revisión")}
                        </Button>
                      </div>
                    </form>
                  </DialogContent>
                </Dialog>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md border px-3 py-2"
                  disabled={submitting || cursors.length < 2}
                  onClick={() => {
                    clear();
                    setCursors((items) => items.slice(0, -1));
                  }}
                >
                  {t("Página anterior")}
                </button>
                <button
                  type="button"
                  className="rounded-md border px-3 py-2"
                  disabled={submitting || !result.nextCursor}
                  onClick={() => {
                    if (result.nextCursor) {
                      clear();
                      setCursors((items) => [...items, result.nextCursor]);
                    }
                  }}
                >
                  {t("Página siguiente")}
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
