import { useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "./api";

type StoreConnectorField = {
  name: string;
  type: "string" | "number" | "boolean";
  required: boolean;
  secret: boolean;
};

export type StoreConnectorDeclaration = {
  id: string;
  label: string;
  fields: StoreConnectorField[];
};

type ConnectionSummary = {
  connectionId: string;
  connectorId: string;
  configured: true;
};

function fieldValue(
  field: StoreConnectorField,
  raw: string,
  checked: boolean,
): unknown {
  if (field.type === "boolean") return checked;
  if (field.type === "number") return raw.trim() === "" ? "" : Number(raw);
  return raw;
}

/**
 * Configuración de conexiones de un plugin del store: los valores
 * (incluidos secretos) se guardan cifrados en el host y solo se usan
 * en la ejecución server-side de sus acciones http.
 */
export function StoreConnections(props: StoreConnectionProps) {
  return <ConnectionEditor key={props.extensionId} {...props} />;
}
type StoreConnectionProps = {
  extensionId: string;
  connectors: StoreConnectorDeclaration[];
  mutationPending?: boolean;
  runMutation?: (operation: () => Promise<void>) => Promise<void>;
};
function ConnectionEditor({
  extensionId,
  connectors,
  mutationPending = false,
  runMutation = (operation) => operation(),
}: StoreConnectionProps) {
  const t = useMessages(automationMessages);
  const [summaries, setSummaries] = useState<ConnectionSummary[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    {},
  );
  const [checks, setChecks] = useState<Record<string, Record<string, boolean>>>(
    {},
  );
  const isBi = extensionId.startsWith("custom.bi-");
  const fieldLabels: Record<string, string> = isBi
    ? {
        accessToken: t("Token de acceso"),
        serviceToken: t("Token de servicio"),
        sessionToken: t("Token de sesión"),
        apiKey: t("Clave de API"),
        endpoint: t("URL del servidor"),
      }
    : {};
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState("");
  const [mutationError, setMutationError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const readGeneration = useRef(0);
  const error = mutationError || readError;
  const operationPending = mutationPending || busy !== null;

  async function reload() {
    const generation = ++readGeneration.current;
    setReading(true);
    try {
      const response = await api<{ data: ConnectionSummary[] }>(
        `/extensions/${extensionId}/connections`,
      );
      if (generation === readGeneration.current) {
        setSummaries(response.data);
        setReadError("");
      }
    } catch (reason) {
      if (generation === readGeneration.current)
        setReadError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (generation === readGeneration.current) setReading(false);
    }
  }

  useEffect(() => {
    void reload();
    return () => {
      readGeneration.current += 1;
    };
  }, [extensionId]);

  async function save(connectorId: string, fields: StoreConnectorField[]) {
    setBusy(connectorId);
    setMutationError("");
    try {
      const values: Record<string, unknown> = {};
      for (const field of fields) {
        const value = fieldValue(
          field,
          drafts[connectorId]?.[field.name] ?? "",
          checks[connectorId]?.[field.name] ?? false,
        );
        if (value === "" && !field.required && field.type !== "boolean")
          continue;
        values[field.name] = value;
      }
      await api(
        `/extensions/${extensionId}/connections/${connectorId}`,
        "PUT",
        { connectorId, values },
      );
      setDrafts((current) => ({ ...current, [connectorId]: {} }));
      setChecks((current) => ({ ...current, [connectorId]: {} }));
      await reload();
    } catch (reason) {
      setMutationError(
        reason instanceof Error ? reason.message : String(reason),
      );
    } finally {
      setBusy(null);
    }
  }

  async function remove(connectionId: string) {
    setBusy(connectionId);
    setMutationError("");
    try {
      await api(
        `/extensions/${extensionId}/connections/${connectionId}`,
        "DELETE",
      );
      setDrafts((current) => ({ ...current, [connectionId]: {} }));
      setChecks((current) => ({ ...current, [connectionId]: {} }));
      await reload();
    } catch (reason) {
      setMutationError(
        reason instanceof Error ? reason.message : String(reason),
      );
    } finally {
      setBusy(null);
    }
  }

  const configured = new Set(summaries.map((item) => item.connectionId));

  return (
    <div className="min-w-0 space-y-3 px-4 pb-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-foreground">
          {t("Conexiones")}
        </h4>
        {isBi && (
          <span className="inline-flex rounded-md bg-muted px-2 py-1 text-xs font-medium">
            {t("Analítica y BI")}
          </span>
        )}
      </div>
      {reading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Cargando…")}
        </p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
          {readError && (
            <Button
              type="button"
              variant="link"
              size="sm"
              disabled={reading || operationPending}
              onClick={() => void reload()}
            >
              {t("Reintentar")}
            </Button>
          )}
        </p>
      ) : null}
      {!reading && !readError && summaries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("Sin conexiones configuradas.")}
        </p>
      ) : null}
      {connectors.map((connector) => (
        <div key={connector.id} className="space-y-2 rounded-md border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{connector.label}</span>
            {configured.has(connector.id) ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={operationPending}
                onClick={() => void runMutation(() => remove(connector.id))}
                aria-label={t("Eliminar %{value0}", {
                  value0: connector.label,
                })}
              >
                {t("Eliminar")}
              </Button>
            ) : null}
          </div>
          <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
            {connector.fields.map((field) => (
              <label key={field.name} className="min-w-0 space-y-1 text-sm">
                <span className="text-muted-foreground">
                  {fieldLabels[field.name] ?? field.name}
                  {field.required ? " *" : ""}
                </span>
                {field.type === "boolean" ? (
                  <input
                    disabled={operationPending}
                    type="checkbox"
                    checked={checks[connector.id]?.[field.name] ?? false}
                    onChange={(event) =>
                      setChecks((current) => ({
                        ...current,
                        [connector.id]: {
                          ...current[connector.id],
                          [field.name]: event.target.checked,
                        },
                      }))
                    }
                  />
                ) : (
                  <Input
                    type={
                      field.secret
                        ? "password"
                        : field.type === "number"
                          ? "number"
                          : "text"
                    }
                    value={drafts[connector.id]?.[field.name] ?? ""}
                    onChange={(event) =>
                      setDrafts((current) => ({
                        ...current,
                        [connector.id]: {
                          ...current[connector.id],
                          [field.name]: event.target.value,
                        },
                      }))
                    }
                    autoComplete="off"
                    disabled={operationPending}
                    aria-required={field.required}
                    spellCheck={false}
                    autoCapitalize="none"
                    placeholder={
                      isBi && field.name === "endpoint"
                        ? t("https://…")
                        : undefined
                    }
                  />
                )}
              </label>
            ))}
          </div>
          <Button
            size="sm"
            disabled={operationPending}
            onClick={() =>
              void runMutation(() => save(connector.id, connector.fields))
            }
            aria-label={t("Configurar conexión de %{value0}", {
              value0: connector.label,
            })}
          >
            {t("Guardar conexión")}
          </Button>
        </div>
      ))}
    </div>
  );
}
