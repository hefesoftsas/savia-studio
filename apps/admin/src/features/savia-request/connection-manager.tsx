import { Plug, Plus } from "lucide-react";
import { environmentNames } from "./request-tools";
import { useRef, useState } from "react";
import { useSaviaRequestWorkspace } from "./savia-request-provider";
import type {
  RequestConnection,
  RequestConnectionEnvironment,
} from "./savia-request-api";

type HeaderDraft = { name: string; value: string; remove?: boolean };
type Draft = {
  id: string;
  name: string;
  allowedHosts: string;
  expiresAt: string;
  headers: HeaderDraft[];
};

const emptyDraft = (): Draft => ({
  id: "",
  name: "",
  allowedHosts: "",
  expiresAt: "",
  headers: [{ name: "", value: "" }],
});
const localDateTimeValue = (value: string) => {
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};
const fromConnection = (connection: RequestConnection): Draft => ({
  id: connection.id,
  name: connection.name,
  allowedHosts: connection.allowedHosts.join("\n"),
  expiresAt: connection.expiresAt
    ? localDateTimeValue(connection.expiresAt)
    : "",
  headers: connection.headerNames.map((name) => ({ name, value: "" })),
});

export function ConnectionManager({
  environment = "base",
}: {
  environment?: RequestConnectionEnvironment;
}) {
  const { api, busy, dirty } = useSaviaRequestWorkspace();
  const [open, setOpen] = useState(false);
  const [connections, setConnections] = useState<RequestConnection[] | null>(
    null,
  );
  const [loadingConnections, setLoadingConnections] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [message, setMessage] = useState<string | null>(null);
  const [messageKind, setMessageKind] = useState<"status" | "alert">("status");
  const [saving, setSaving] = useState(false);
  const [checkUrl, setCheckUrl] = useState("");
  const validationRequest = useRef(0);

  const updateDraft = (next: Draft) => {
    validationRequest.current += 1;
    setDraft(next);
    setMessage(null);
  };

  const loadConnections = async () => {
    setLoadingConnections(true);
    setMessage(null);
    try {
      setConnections(await api.listConnections(environment));
    } catch (error) {
      setMessageKind("alert");
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudieron cargar las conexiones.",
      );
    } finally {
      setLoadingConnections(false);
    }
  };

  const openManager = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (connections || loadingConnections) return;
    await loadConnections();
  };

  const save = async () => {
    if (saving || dirty || busy) return;
    const hosts = draft.allowedHosts
      .split(/[\n,]+/)
      .map((host) => host.trim())
      .filter(Boolean);
    const headers: Record<string, string> = {};
    const removeHeaders: string[] = [];
    for (const header of draft.headers) {
      if (!header.name.trim()) continue;
      if (header.remove) removeHeaders.push(header.name.trim());
      else headers[header.name.trim()] = header.value;
    }
    setSaving(true);
    setMessage(null);
    try {
      const saved = await api.saveConnection(draft.id, {
        name: draft.name,
        allowedHosts: hosts,
        expiresAt: draft.expiresAt
          ? new Date(draft.expiresAt).toISOString()
          : null,
        headers,
        removeHeaders,
        environment,
      });
      setConnections((current) =>
        [...(current ?? []).filter((item) => item.id !== saved.id), saved].sort(
          (a, b) => a.id.localeCompare(b.id),
        ),
      );
      updateDraft(fromConnection(saved));
      setMessageKind("status");
      setMessage(
        "Conexión guardada. Los valores secretos no se pueden volver a consultar.",
      );
    } catch (error) {
      setMessageKind("alert");
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo guardar la conexión.",
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (connection: RequestConnection) => {
    if (
      saving ||
      dirty ||
      busy ||
      !window.confirm(`¿Eliminar la conexión ${connection.name}?`)
    )
      return;
    setSaving(true);
    setMessage(null);
    try {
      await api.deleteConnection(connection.id, environment);
      setConnections((current) =>
        (current ?? []).filter((item) => item.id !== connection.id),
      );
      if (draft.id === connection.id) updateDraft(emptyDraft());
      setMessageKind("status");
      setMessage("Conexión eliminada.");
    } catch (error) {
      setMessageKind("alert");
      setMessage(
        error instanceof Error
          ? error.message
          : "No se pudo eliminar la conexión.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-5 rounded-lg border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Plug className="size-4 text-primary" aria-hidden />
            Conexiones compartidas
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Guarda credenciales cifradas por organización y reutilízalas en
            solicitudes autorizadas en{" "}
            {environment === "base" ? "Base" : environmentNames[environment]}.
          </p>
        </div>
        <button
          type="button"
          onClick={openManager}
          aria-expanded={open}
          className="rounded-md border px-3 py-2 text-sm"
        >
          {open ? "Cerrar" : "Administrar conexiones"}
        </button>
      </div>
      {open && (
        <div className="mt-5 space-y-5">
          <div className="flex flex-wrap gap-2">
            {(connections ?? []).map((connection) => (
              <div
                key={connection.id}
                className="flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm [overflow-wrap:anywhere]"
              >
                <button
                  type="button"
                  onClick={() => {
                    updateDraft(fromConnection(connection));
                  }}
                  aria-pressed={draft.id === connection.id}
                  className="font-medium hover:underline aria-pressed:text-primary aria-pressed:underline"
                >
                  {connection.name}
                </button>
                {connection.expiresAt && (
                  <time
                    dateTime={connection.expiresAt}
                    className={
                      Date.parse(connection.expiresAt) <= Date.now()
                        ? "text-xs text-destructive"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {Date.parse(connection.expiresAt) <= Date.now()
                      ? "Vencida"
                      : "Vence"}{" "}
                    · {new Date(connection.expiresAt).toLocaleString()}
                  </time>
                )}
                <button
                  type="button"
                  disabled={saving || dirty || busy}
                  onClick={() => void remove(connection)}
                  className="text-destructive disabled:opacity-50"
                >
                  Eliminar
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                updateDraft(emptyDraft());
              }}
              className="rounded-md border px-3 py-2 text-sm"
            >
              <Plus className="mr-1 inline size-4" aria-hidden />
              Nueva conexión
            </button>
          </div>
          {connections?.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aún no hay conexiones para este entorno. Crea una para reutilizar
              credenciales en solicitudes autorizadas.
            </p>
          ) : null}
          {loadingConnections ? (
            <p role="status" className="text-sm text-muted-foreground">
              Cargando conexiones…
            </p>
          ) : connections === null ? (
            <div className="rounded-md border border-destructive/30 p-3 text-sm">
              <p role="alert" className="text-destructive">
                {message ?? "No se pudieron cargar las conexiones."}
              </p>
              <button
                type="button"
                onClick={() => void loadConnections()}
                className="mt-2 rounded-md border px-3 py-2 hover:bg-muted"
              >
                Reintentar
              </button>
            </div>
          ) : (
            <div className="grid min-w-0 gap-4 md:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>Identificador</span>
                <input
                  value={draft.id}
                  disabled={
                    !!connections.find(
                      (connection) => connection.id === draft.id,
                    )
                  }
                  onChange={(event) =>
                    updateDraft({ ...draft, id: event.target.value })
                  }
                  placeholder="acme-api"
                  className="w-full min-w-0 rounded-md border bg-background px-3 py-2"
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>Nombre</span>
                <input
                  value={draft.name}
                  onChange={(event) =>
                    updateDraft({ ...draft, name: event.target.value })
                  }
                  placeholder="API de Acme"
                  className="w-full min-w-0 rounded-md border bg-background px-3 py-2"
                />
              </label>
              <label className="space-y-1 text-sm md:col-span-2">
                <span>Hosts HTTPS permitidos (uno por línea)</span>
                <textarea
                  value={draft.allowedHosts}
                  onChange={(event) =>
                    updateDraft({ ...draft, allowedHosts: event.target.value })
                  }
                  placeholder="api.acme.example"
                  rows={3}
                  className="w-full min-w-0 rounded-md border bg-background px-3 py-2"
                />
              </label>
              <label className="space-y-1 text-sm md:col-span-2">
                <span>La credencial expira (opcional)</span>
                <input
                  type="datetime-local"
                  value={draft.expiresAt}
                  onChange={(event) =>
                    updateDraft({ ...draft, expiresAt: event.target.value })
                  }
                  className="w-full min-w-0 rounded-md border bg-background px-3 py-2"
                />
                <span className="block text-xs text-muted-foreground">
                  Al vencer, los requests se bloquean antes de contactar al
                  proveedor. Rota el secreto para continuar.
                </span>
              </label>
              <div className="space-y-3 md:col-span-2">
                <p className="text-sm font-medium">Encabezados secretos</p>
                {draft.headers.map((header, index) => (
                  <div
                    key={index}
                    className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                  >
                    <input
                      aria-label={`Nombre del encabezado ${index + 1}`}
                      value={header.name}
                      onChange={(event) =>
                        updateDraft({
                          ...draft,
                          headers: draft.headers.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, name: event.target.value }
                              : row,
                          ),
                        })
                      }
                      placeholder="x-api-key"
                      className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
                    />
                    <input
                      aria-label={`Valor secreto ${index + 1}`}
                      type="password"
                      autoComplete="new-password"
                      value={header.value}
                      onChange={(event) =>
                        updateDraft({
                          ...draft,
                          headers: draft.headers.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, value: event.target.value }
                              : row,
                          ),
                        })
                      }
                      placeholder={
                        header.name
                          ? "Guardado; vacío conserva el valor"
                          : "Valor secreto"
                      }
                      className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
                    />
                    {header.name &&
                    connections.some(
                      (connection) =>
                        connection.id === draft.id &&
                        connection.headerNames.some(
                          (name) =>
                            name.toLowerCase() === header.name.toLowerCase(),
                        ),
                    ) ? (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={header.remove ?? false}
                          onChange={(event) =>
                            updateDraft({
                              ...draft,
                              headers: draft.headers.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, remove: event.target.checked }
                                  : row,
                              ),
                            })
                          }
                        />
                        Eliminar
                      </label>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateDraft({
                      ...draft,
                      headers: [...draft.headers, { name: "", value: "" }],
                    })
                  }
                  className="text-sm text-primary hover:underline"
                >
                  Agregar encabezado
                </button>
              </div>
              <div className="md:col-span-2">
                <button
                  type="button"
                  disabled={saving || dirty || busy}
                  onClick={() => void save()}
                  className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
                >
                  {saving ? "Guardando…" : "Guardar conexión"}
                </button>
                {connections.some(
                  (connection) => connection.id === draft.id,
                ) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input
                      aria-label="URL para validar la conexión"
                      value={checkUrl}
                      onChange={(event) => {
                        validationRequest.current += 1;
                        setCheckUrl(event.target.value);
                        setMessage(null);
                      }}
                      placeholder="https://api.acme.example"
                      className="w-full min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm sm:w-auto"
                    />
                    <button
                      type="button"
                      disabled={saving || !checkUrl.trim()}
                      onClick={async () => {
                        const request = ++validationRequest.current;
                        setSaving(true);
                        setMessage(null);
                        try {
                          const result = await api.checkConnection(
                            draft.id,
                            environment,
                            checkUrl.trim(),
                          );
                          if (validationRequest.current === request) {
                            setMessageKind("status");
                            setMessage(
                              `Conexión válida para ${result.host}. Encabezados configurados · ${result.headerNames.join(", ") || "ninguno"}. ${result.expiresAt ? `Vence ${new Date(result.expiresAt).toLocaleString()}. ` : "Sin vencimiento configurado. "}No se envió ningún request.`,
                            );
                          }
                        } catch (error) {
                          if (validationRequest.current === request)
                            setMessageKind("alert");
                          if (validationRequest.current === request)
                            setMessage(
                              error instanceof Error
                                ? error.message
                                : "No se pudo validar la conexión.",
                            );
                        } finally {
                          setSaving(false);
                        }
                      }}
                      className="rounded-md border px-3 py-2 text-sm disabled:opacity-50"
                    >
                      Validar localmente
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          {message && connections !== null && (
            <p
              role={messageKind}
              className={`text-sm ${messageKind === "alert" ? "text-destructive" : "text-muted-foreground"}`}
            >
              {message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
