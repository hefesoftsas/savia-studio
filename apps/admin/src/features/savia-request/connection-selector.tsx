import { Plug, ChevronDown } from "lucide-react";
import { environmentNames } from "./request-tools";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type {
  RequestConnection,
  RequestConnectionEnvironment,
} from "./savia-request-api";

export function ConnectionSelector({
  value,
  onChange,
  disabled,
  listConnections,
  environment = "base",
}: {
  value?: string;
  onChange: (id: string | undefined) => void;
  disabled?: boolean;
  listConnections: (
    environment?: RequestConnectionEnvironment,
  ) => Promise<RequestConnection[]>;
  environment?: RequestConnectionEnvironment;
}) {
  const { search } = useLocation();
  const params = new URLSearchParams({ view: "secretos", environment });
  const tenant = new URLSearchParams(search).get("tenantId");
  if (tenant && /^\d+$/.test(tenant)) params.set("tenantId", tenant);
  const connectionsUrl = "/savia-request?" + params.toString();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [connections, setConnections] = useState<RequestConnection[] | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const loadConnections = async () => {
    setLoading(true);
    setError(null);
    try {
      setConnections(await listConnections(environment));
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No se pudieron cargar las conexiones.",
      );
    } finally {
      setLoading(false);
    }
  };

  const show = async () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (connections || loading) return;
    await loadConnections();
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        className="group mt-1 inline-flex min-h-11 max-w-full items-center gap-2 rounded-md text-left text-sm text-primary [overflow-wrap:anywhere] hover:underline disabled:opacity-50"
        aria-expanded={open}
        onClick={show}
        disabled={disabled}
      >
        <Plug aria-hidden className="size-4 shrink-0" />
        {open
          ? "Cerrar conexiones"
          : `Conexión compartida · ${environment === "base" ? "Base" : environmentNames[environment]}${value ? " · " + value : ""}`}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 group-aria-expanded:rotate-180"
        />
      </button>
      {open && (
        <div className="space-y-2">
          {loading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Cargando conexiones…
            </p>
          ) : error ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
              <button
                type="button"
                className="rounded-md border px-3 py-2 text-sm hover:bg-muted"
                onClick={() => void loadConnections()}
              >
                Reintentar
              </button>
            </div>
          ) : connections ? (
            <>
              <select
                aria-label="Conexión compartida"
                className="w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
                value={value ?? ""}
                disabled={disabled}
                onChange={(event) => onChange(event.target.value || undefined)}
              >
                <option value="">Sin conexión compartida</option>
                {value && !connections.some((c) => c.id === value) && (
                  <option value={value} disabled>
                    {value} · No disponible en este entorno
                  </option>
                )}
                {connections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} · {connection.allowedHosts.join(", ")}
                  </option>
                ))}
              </select>
              {connections.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No hay conexiones compartidas para este entorno. Puedes crear
                  una en{" "}
                  <Link
                    className="text-primary underline underline-offset-4"
                    to={connectionsUrl}
                  >
                    Secretos
                  </Link>
                  .
                </p>
              ) : value && !connections.some((c) => c.id === value) ? (
                <p className="text-sm text-muted-foreground">
                  Esta conexión no está disponible en este entorno. Elige otra o
                  crea una en{" "}
                  <Link
                    className="text-primary underline underline-offset-4"
                    to={connectionsUrl}
                  >
                    Secretos
                  </Link>
                  .
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
