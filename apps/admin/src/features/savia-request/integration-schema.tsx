import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ApiClient } from "@/api/api-client";
import type { StudioObject } from "@savia/studio-shared/metadata";
import { RequestHelp } from "./request-help";
import {
  inferArraySchema,
  objectPayload,
  type InferredChild,
  type InferredField,
} from "./integration-schema-inference";

type Props = {
  rows: Record<string, unknown>[] | undefined;
  arrayLabel: string;
  studioPath: string | null;
  objects: StudioObject[];
  apiClient: ApiClient;
  working: boolean;
  onCreated: (objects: StudioObject[]) => void;
};

export function IntegrationSchema({
  rows,
  arrayLabel,
  studioPath,
  objects,
  apiClient,
  working,
  onCreated,
}: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [children, setChildren] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const schema = useMemo(
    () => inferArraySchema(rows ?? [], name || "imported_records"),
    [rows, name],
  );
  const selectedChildren = schema.children.filter((child) =>
    children.includes(child.key),
  );
  const candidateNames = [name, ...selectedChildren.map((child) => child.name)];
  const collisions = candidateNames.filter(
    (candidate, index) =>
      objects.some((object) => object.name === candidate) ||
      candidateNames.indexOf(candidate) !== index,
  );
  const invalidChildren = selectedChildren.filter(
    (child) =>
      !child.fields.length || !/^[a-z][a-z0-9_]{0,47}$/.test(child.name),
  );
  const valid = Boolean(
    rows?.length &&
    studioPath &&
    /^[a-z][a-z0-9_]{0,47}$/.test(name) &&
    label.trim() &&
    schema.fields.length &&
    !collisions.length &&
    !invalidChildren.length &&
    !busy &&
    !working,
  );

  async function create() {
    if (!valid || !studioPath) return;
    setBusy(true);
    setError("");
    setNotice("");
    const created: StudioObject[] = [];
    try {
      const response = await apiClient.post<{ data: StudioObject }>(
        `${studioPath}/objects`,
        objectPayload(name, label.trim(), schema.fields),
      );
      created.push(response.data);
      for (const child of selectedChildren) {
        const childResponse = await apiClient.post<{ data: StudioObject }>(
          `${studioPath}/objects`,
          objectPayload(child.name, child.label, child.fields),
        );
        created.push(childResponse.data);
        await apiClient.post(`${studioPath}/collection-relations`, {
          sourceObject: name,
          targetObject: child.name,
          sourceLabel: child.label,
          targetLabel: label.trim(),
          cardinality: "one-to-many",
          storage: "local",
          sourceField: "id",
          targetField: "id",
        });
      }
      onCreated(created);
      setNotice(
        `Colección ${label.trim()} creada${created.length > 1 ? ` con ${created.length - 1} colección(es) relacionada(s)` : ""}.`,
      );
      setOpen(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "No se pudo crear el esquema.",
      );
      if (created.length) onCreated(created);
    } finally {
      setBusy(false);
    }
  }

  if (!rows?.length) return null;
  return (
    <div className="min-w-0 max-w-full rounded-md border p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <h4 className="font-medium">Crear esquema desde la respuesta</h4>
          <p className="text-xs text-muted-foreground">
            Propone una colección a partir de {arrayLabel}.
          </p>
        </div>
        <div className="flex items-center gap-1">
          {" "}
          <RequestHelp label="Acerca del esquema inferido">
            Se usan campos escalares seguros de la lista. Revisa los nombres y
            tipos antes de crear. Las listas anidadas son opcionales.
          </RequestHelp>
          <Button
            aria-expanded={open}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen((value) => !value);
              setError("");
            }}
            disabled={working || busy}
          >
            {open ? "Ocultar esquema" : "Inferir esquema"}
          </Button>
        </div>
      </div>
      {open ? (
        <div className="mt-3 grid min-w-0 max-w-full gap-3">
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-sm">
              <span>Identificador de colección</span>
              <input
                className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3"
                value={name}
                onChange={(event) =>
                  setName(
                    event.target.value
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9_]/g, "_"),
                  )
                }
                placeholder="customer_records"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-sm">
              <span>Nombre visible</span>
              <input
                className="h-9 min-w-0 max-w-full rounded-md border bg-background px-3"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Registros de clientes"
              />
            </label>
          </div>
          <div>
            <h5 className="text-sm font-medium">
              Campos propuestos · {schema.fields.length}
            </h5>
            <ul className="mt-1 grid min-w-0 gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {schema.fields.map((field) => (
                <li className="min-w-0 break-words" key={field.name}>
                  {field.label} · {field.name} · {field.type}
                </li>
              ))}
            </ul>
            {!schema.fields.length ? (
              <p className="text-sm text-destructive">
                No se encontraron campos escalares seguros para crear.
              </p>
            ) : null}
          </div>
          {schema.children.length ? (
            <fieldset className="grid gap-2 rounded border p-2">
              <legend className="px-1 text-sm font-medium">
                Listas anidadas
              </legend>
              {schema.children.map((child) => (
                <label
                  className="flex items-start gap-2 text-sm"
                  key={child.key}
                >
                  <input
                    type="checkbox"
                    checked={children.includes(child.key)}
                    disabled={!child.fields.length || working || busy}
                    onChange={(event) =>
                      setChildren((current) =>
                        event.target.checked
                          ? [...current, child.key]
                          : current.filter((key) => key !== child.key),
                      )
                    }
                  />
                  <span className="min-w-0 break-words">
                    {child.label} → {child.name} · {child.fields.length} campos
                    · relación uno a varios
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="min-w-0 max-w-full rounded bg-muted/40 p-2">
            <h5 className="text-sm font-medium">Vista previa del esquema</h5>
            <pre className="mt-1 max-h-48 min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(
                {
                  collection: objectPayload(
                    name || "collection_name",
                    label || "Collection",
                    schema.fields,
                  ),
                  relatedCollections: schema.children
                    .filter((child) => children.includes(child.key))
                    .map((child) => ({
                      collection: objectPayload(
                        child.name,
                        child.label,
                        child.fields,
                      ),
                      relationship: {
                        cardinality: "one-to-many",
                        storage: "local",
                      },
                    })),
                },
                null,
                2,
              )}
            </pre>
          </div>
          {collisions.length ? (
            <p role="alert" className="text-sm text-destructive">
              Los identificadores de las colecciones deben ser únicos y no
              pueden existir previamente: {collisions.join(", ")}.
            </p>
          ) : null}
          {invalidChildren.length ? (
            <p role="alert" className="text-sm text-destructive">
              Corrige las listas seleccionadas sin campos seguros o con un
              identificador inválido:{" "}
              {invalidChildren.map((child) => child.key).join(", ")}.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            La creación se habilita al completar ambos nombres y cuando no hay
            conflictos.
          </p>
          <Button type="button" onClick={() => void create()} disabled={!valid}>
            {busy ? "Creando esquema…" : "Confirmar y crear esquema"}
          </Button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="mt-2 text-sm">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

export type { InferredChild, InferredField };
