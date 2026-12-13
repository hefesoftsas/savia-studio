import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/api-client";
import {
  generateRequestPage,
  requestOperations,
  type RequestOperation,
} from "@savia/studio-shared/request-page";
import type { StudioObject } from "@savia/studio-shared/metadata";
import type { RequestFlow, RequestRun } from "./types";

type Props = {
  flow: RequestFlow;
  run: RequestRun | null;
  tenant: string;
  working: boolean;
  apiClient: ApiClient;
};

const FIELD_ID = /^[a-z][a-z0-9_]{0,47}$/;
const FLOW_ID = /^[a-z0-9-]{1,80}$/;

export function IntegrationForms({
  flow,
  run,
  tenant,
  working,
  apiClient,
}: Props) {
  const tenantId = parseTenantId(tenant);
  const [name, setName] = useState(defaultName(flow.id));
  const [label, setLabel] = useState(`${flow.name} · Formulario`);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingContract, setLoadingContract] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [document, setDocument] = useState<unknown>(null);
  const [operation, setOperation] = useState<RequestOperation | null>(null);
  const studioPath = tenantId === null ? null : `/v1/studio/${tenantId}/api`;
  const inputKeys = operation ? Object.keys(operation.input) : [];

  useEffect(() => {
    if (!tenantId || !FLOW_ID.test(flow.id)) {
      setDocument(null);
      setOperation(null);
      setError(
        tenantId
          ? "El identificador del flow no es válido para una página nativa."
          : "Selecciona un tenant válido.",
      );
      return;
    }
    let active = true;
    setLoadingContract(true);
    setError("");
    setNotice("");
    const path = `/v1/savia-request/api/openapi.json?${new URLSearchParams({ tenant })}`;
    apiClient
      .get<unknown>(path)
      .then((contract) => {
        if (!active) return;
        const match = requestOperations(contract).find(
          (candidate) =>
            candidate.id === flow.id &&
            candidate.operationId === `execute_${flow.id}`,
        );
        if (!match)
          throw new Error(
            "El flow no tiene una operación compatible en el OpenAPI actual.",
          );
        setDocument(contract);
        setOperation(match);
        setConfirmed(false);
      })
      .catch((cause) => {
        if (!active) return;
        setDocument(null);
        setOperation(null);
        setError(
          readableError(
            cause,
            "No se pudo cargar el contrato OpenAPI del flow.",
          ),
        );
      })
      .finally(() => {
        if (active) setLoadingContract(false);
      });
    return () => {
      active = false;
    };
  }, [apiClient, flow.id, tenant, tenantId]);

  const formObject = useMemo(() => {
    if (!document || !operation || !FLOW_ID.test(flow.id) || !inputKeys.length)
      return null;
    try {
      return buildRequestPage(document, flow, name, label, inputKeys);
    } catch {
      return null;
    }
  }, [document, flow, inputKeys, label, name, operation]);
  const validName = FIELD_ID.test(name);

  async function confirmCreate() {
    if (!formObject || !studioPath || !validName || working || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await apiClient.post<{ data: StudioObject }>(
        `${studioPath}/objects`,
        formObject,
      );
      if (
        response?.data?.name !== formObject.name ||
        !response.data.config?.studio?.requestPage
      ) {
        throw new Error(
          "Savia no confirmó la creación de la página de solicitud.",
        );
      }
      setConfirmed(false);
      setNotice(
        `Formulario reutilizable creado: ${response.data.label} (${response.data.name}).`,
      );
    } catch (cause) {
      setError(
        readableError(cause, "No se pudo crear el formulario en Savia."),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="space-y-3 rounded-md border p-4"
      aria-labelledby="integration-forms-title"
    >
      <div>
        <h3 className="font-semibold" id="integration-forms-title">
          Crear formulario reutilizable
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Genera una página nativa de solicitudes de Savia con campos del flow.
          La página requiere permiso de administración del tenant; no se publica
          como enlace público.
        </p>
      </div>
      {loadingContract ? (
        <p className="text-sm text-muted-foreground" role="status">
          Cargando contrato del flow…
        </p>
      ) : null}
      {operation && !inputKeys.length ? (
        <p className="text-sm text-muted-foreground" role="status">
          Este flow no declara campos de entrada reutilizables.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Nombre de página</span>
          <input
            className="h-9 rounded-md border bg-background px-3"
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
              setConfirmed(false);
            }}
            disabled={working || saving}
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Identificador</span>
          <input
            className="h-9 rounded-md border bg-background px-3"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setConfirmed(false);
            }}
            pattern="[a-z][a-z0-9_]{0,47}"
            disabled={working || saving}
          />
        </label>
      </div>
      {!validName ? (
        <p className="text-sm text-destructive" role="alert">
          Usa un identificador en minúsculas, con letras, números y guion bajo.
        </p>
      ) : null}
      {formObject ? (
        <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
          <h4 className="font-medium">Vista previa del formulario</h4>
          <p>
            {formObject.config.studio?.requestPage?.actions[0]?.label} · Flow{" "}
            {flow.id}
            {run ? ` · Basado en ejecución ${run.id}` : ""}
          </p>
          <p className="text-xs text-muted-foreground">
            Operación validada: {operation?.operationId}. Savia vuelve a validar
            este contrato al enviar el formulario.
          </p>
          <ol className="list-inside list-decimal">
            {(
              formObject.config.fieldOrder ??
              Object.keys(formObject.config.fields)
            ).map((field) => (
              <li key={field}>
                {formObject.config.fields[field]?.label ?? field}
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">
            Los valores actuales y las variables secretas del flow no se copian
            a los campos.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              disabled={working || saving}
            />
            <span>Confirmo crear esta página nativa en {tenant}.</span>
          </label>
          <Button
            type="button"
            onClick={() => void confirmCreate()}
            disabled={
              !confirmed || !studioPath || !validName || working || saving
            }
          >
            {saving ? "Creando…" : "Confirmar y crear formulario"}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

export function buildRequestPage(
  document: unknown,
  flow: RequestFlow,
  name: string,
  label: string,
  inputKeys = Object.keys(flow.input),
): StudioObject {
  const operation = requestOperations(document).find(
    (candidate) =>
      candidate.id === flow.id &&
      candidate.operationId === `execute_${flow.id}`,
  );
  if (!operation)
    throw new Error("No se encontró el contrato actual del flow.");
  if (
    inputKeys.length !== Object.keys(operation.input).length ||
    inputKeys.some((key) => !Object.hasOwn(operation.input, key))
  ) {
    throw new Error(
      "El contrato de entradas cambió. Recarga Savia request antes de crear el formulario.",
    );
  }
  return generateRequestPage(document, {
    name,
    label,
    operationIds: [flow.id],
  });
}

function defaultName(id: string) {
  const slug = id
    .toLowerCase()
    .replace(/-/g, "_")
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/^[^a-z]+/, "flow_")
    .slice(0, 40);
  return `request_${slug}`.slice(0, 48);
}
function parseTenantId(tenant: string) {
  const match = /^tenant:([1-9]\d*)$/.exec(tenant);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) ? value : null;
}
function readableError(cause: unknown, fallback: string) {
  if (cause instanceof Error && cause.message.trim()) return cause.message;
  return fallback;
}
