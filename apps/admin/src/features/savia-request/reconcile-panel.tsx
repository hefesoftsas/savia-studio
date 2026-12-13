import { useEffect, useMemo, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { RequestHelp } from "./request-help";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import { createSaviaRequestApi } from "./savia-request-api";
import {
  applyReconcilePlan,
  buildReconcilePlan,
  rollbackReconcile,
  type ReconcileChoice,
  type ReconcileJournal,
  type ReconcileRow,
} from "./reconcile-core";

type PrivateState = {
  revision?: number;
  collection?: string;
  rows?: ReconcileRow[];
  journal?: ReconcileJournal | null;
};
function studioPayload(row: ReconcileRow): Record<string, unknown> {
  const { id: _id, _version: _version, ...data } = row;
  return data;
}
async function readStudioRows(
  apiClient: ApiClient,
  studioPath: string,
  collection: string,
): Promise<ReconcileRow[]> {
  const rows: ReconcileRow[] = [];
  for (let page = 1; page <= 25; page++) {
    const response = await apiClient.get<{
      data: StudioRecord[];
      total?: number;
    }>(
      `${studioPath}/records/${encodeURIComponent(collection)}?page=${page}&perPage=200`,
    );
    const batch = Array.isArray(response?.data) ? response.data : [];
    rows.push(...(batch as ReconcileRow[]));
    if (rows.length > 5_000)
      throw new Error(
        "La comparación local admite hasta 5.000 registros; acota la tabla antes de sincronizar.",
      );
    if (typeof response.total === "number") {
      if (rows.length >= response.total) return rows;
    } else if (batch.length < 200) {
      return rows;
    }
  }
  throw new Error(
    "La tabla excede 5.000 registros o no se pudo verificar el total; la sincronización se detuvo sin aplicar cambios.",
  );
}
function privateKey(collection: string, keyField: string): string {
  const safe = `${collection}.${keyField || "default"}`;
  if (!/^[A-Za-z0-9._-]{1,180}$/.test(safe))
    throw new Error(
      "La tabla o clave no se puede guardar con el espacio privado disponible.",
    );
  return `reconcile:${safe}`;
}

export function ReconcilePanel({
  tenant,
  apiClient,
}: {
  tenant: string;
  apiClient: ApiClient;
}) {
  const tenantId = /^tenant:([1-9]\d*)$/.exec(tenant)?.[1];
  const studioPath = tenantId ? `/v1/studio/${tenantId}/api` : "";
  const privateApi = useMemo(
    () => createSaviaRequestApi(apiClient, { tenant }),
    [apiClient, tenant],
  );
  const [opened, setOpened] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [objects, setObjects] = useState<StudioObject[]>([]);
  const [collection, setCollection] = useState("");
  const [keyField, setKeyField] = useState("");
  // Bind the revision to the selected scope, even during a late async response.
  const store = useMemo(() => {
    let revision: number | undefined;
    return {
      async load(key: string) {
        const value = await privateApi.readPrivate<PrivateState>(key);
        revision = value?.revision ?? 0;
        return value;
      },
      async write(key: string, value: PrivateState) {
        if (revision === undefined || key !== privateKey(collection, keyField))
          throw Error("Vuelve a cargar el proveedor local.");
        const current = revision;
        await privateApi.writePrivate(key, { ...value, revision: current });
        revision = current + 1;
      },
    };
  }, [privateApi, collection, keyField]);
  const [localRows, setLocalRows] = useState<ReconcileRow[]>([]);
  const [localText, setLocalText] = useState("[]");
  const [studioRows, setStudioRows] = useState<ReconcileRow[]>([]);
  const [studioLoaded, setStudioLoaded] = useState(false);
  const [plan, setPlan] = useState<ReturnType<typeof buildReconcilePlan>>([]);
  const [choices, setChoices] = useState<Record<string, ReconcileChoice>>({});
  const [journal, setJournal] = useState<ReconcileJournal | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const uniqueFields = useMemo(() => {
    const fields =
      objects.find((object) => object.name === collection)?.config?.fields ??
      {};
    return Object.entries(fields)
      .filter(
        ([name, field]) =>
          field.config?.unique &&
          !field.config?.sensitive &&
          !field.config?.formula &&
          !field.config?.multiple &&
          !field.hidden &&
          !field.readOnly &&
          !/secret|password|token|credential|api.?key|authorization/i.test(
            name,
          ),
      )
      .map(([name]) => name);
  }, [objects, collection]);

  useEffect(() => {
    let active = true;
    setObjects([]);
    setCollection("");
    setKeyField("");
    setLocalRows([]);
    setLocalText("[]");
    setStudioRows([]);
    setStudioLoaded(false);
    setPlan([]);
    setChoices({});
    setJournal(null);
    setReviewed(false);
    if (!studioPath || !opened) return;
    void apiClient
      .get<{ data: StudioObject[] }>(`${studioPath}/objects`)
      .then((response) => {
        if (!active) return;
        const list = Array.isArray(response?.data) ? response.data : [];
        setObjects(list);
      })
      .catch(() => {
        if (active) setNotice("No se pudieron cargar las tablas de Studio.");
      });
    return () => {
      active = false;
    };
  }, [apiClient, privateApi, studioPath, opened]);

  useEffect(() => {
    let active = true;
    setStudioRows([]);
    setStudioLoaded(false);
    setPlan([]);
    setChoices({});
    setReviewed(false);
    setLoaded(false);
    setLocalRows([]);
    setLocalText("[]");
    setJournal(null);
    setNotice("");
    if (!collection || !keyField) {
      setLocalRows([]);
      setLocalText("[]");
      setJournal(null);
      return;
    }
    let key: string;
    try {
      key = privateKey(collection, keyField);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Clave privada no válida.",
      );
      return;
    }
    void store
      .load(key)
      .then((saved) => {
        if (!active) return;
        setLoaded(true);
        const rows = Array.isArray(saved?.rows) ? saved.rows : [];
        setLocalRows(rows);
        setLocalText(JSON.stringify(rows, null, 2));
        setJournal(saved?.journal ?? null);
      })
      .catch(() => {
        if (active)
          setNotice(
            "No se pudo recuperar el almacenamiento privado para esta tabla y clave.",
          );
      });
    return () => {
      active = false;
    };
  }, [collection, keyField, store]);

  useEffect(() => {
    setKeyField((current) =>
      uniqueFields.includes(current) ? current : (uniqueFields[0] ?? ""),
    );
    setStudioRows([]);
    setPlan([]);
    setReviewed(false);
  }, [collection, uniqueFields]);

  const fields =
    objects.find((o) => o.name === collection)?.config?.fields ?? {};
  const allowed = (name: string) => {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    return (
      field &&
      !field.hidden &&
      !field.readOnly &&
      !field.config?.sensitive &&
      !field.config?.formula &&
      !field.config?.multiple &&
      !/secret|password|token|credential|api.?key|authorization|cookie|signature/i.test(
        name,
      )
    );
  };
  const project = (row: ReconcileRow) =>
    Object.fromEntries(
      Object.entries(row).filter(
        ([key]) => ["id", "_version"].includes(key) || allowed(key),
      ),
    ) as ReconcileRow;
  const validateLocal = (rows: ReconcileRow[]) => {
    if (
      rows.length > 5000 ||
      rows.some((row) =>
        Object.keys(row).some((key) => key !== "_version" && !allowed(key)),
      )
    )
      throw Error(
        "Usa hasta 5.000 filas con campos editables y no sensibles de la tabla.",
      );
    buildReconcilePlan(rows, [], keyField);
    return rows;
  };
  const persistLocal = async (rows: ReconcileRow[]) => {
    validateLocal(rows);
    await store.write(privateKey(collection, keyField), {
      collection,
      rows,
      journal,
    });
    setLocalRows(rows);
    setLocalText(JSON.stringify(rows, null, 2));
  };
  const loadStudio = async () => {
    if (!studioPath || !collection || !keyField) return;
    setBusy(true);
    setNotice("");
    setReviewed(false);
    try {
      const rows = await readStudioRows(apiClient, studioPath, collection);
      setStudioRows(rows.map(project));
      setStudioLoaded(true);
      setNotice(`${rows.length} registros de Studio cargados para comparar.`);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudieron leer los registros de Studio.",
      );
    } finally {
      setBusy(false);
    }
  };
  const build = () => {
    try {
      const parsed: unknown = JSON.parse(localText);
      if (
        !Array.isArray(parsed) ||
        parsed.some(
          (row) => !row || typeof row !== "object" || Array.isArray(row),
        )
      )
        throw new Error(
          "El proveedor local debe ser un arreglo de registros JSON.",
        );
      const rows = validateLocal(parsed as ReconcileRow[]);
      const next = buildReconcilePlan(rows, studioRows, keyField, choices);
      setLocalRows(rows);
      setPlan(next);
      setReviewed(false);
      setNotice(
        `${next.length} claves comparadas. Revisa cada conflicto y confirma la vista previa.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "No se pudo comparar.",
      );
    }
  };
  const review = () => {
    try {
      const next = buildReconcilePlan(localRows, studioRows, keyField, choices);
      setPlan(next);
      setReviewed(true);
      setNotice(
        "Vista previa revisada. Confirma la aplicación para iniciar la sincronización.",
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "No se pudo revisar el plan.",
      );
    }
  };
  const adapter = () => ({
    readLocal: async () =>
      (
        await privateApi.readPrivate<PrivateState>(
          privateKey(collection, keyField),
        )
      )?.rows ?? [],
    writeLocal: async (rows: ReconcileRow[]) => {
      const saved = await privateApi.readPrivate<PrivateState>(
        privateKey(collection, keyField),
      );
      await store.write(privateKey(collection, keyField), {
        ...saved,
        collection,
        rows,
      });
      setLocalRows(rows);
      setLocalText(JSON.stringify(rows, null, 2));
    },
    readStudio: async (key: string) => {
      const matches = studioRows.filter((row) => String(row[keyField]) === key);
      if (matches.length > 1)
        throw new Error(`Studio has duplicate ${keyField} ${key}.`);
      if (matches[0]?.id != null) {
        const fresh = await apiClient.get<{ data: StudioRecord }>(
          `${studioPath}/records/${encodeURIComponent(collection)}/${encodeURIComponent(String(matches[0].id))}`,
        );
        return project(fresh.data as ReconcileRow);
      }
      const fresh = await readStudioRows(apiClient, studioPath, collection);
      const current = fresh.filter(
        (row) => String((row as ReconcileRow)[keyField]) === key,
      );
      if (current.length > 1)
        throw new Error(`Studio has duplicate ${keyField} ${key}.`);
      return current[0] ? project(current[0]) : null;
    },
    createStudio: async (row: ReconcileRow) =>
      project(
        (
          await apiClient.post<{ data: StudioRecord }>(
            `${studioPath}/records/${encodeURIComponent(collection)}`,
            studioPayload(row),
          )
        ).data as ReconcileRow,
      ),
    updateStudio: async (id: string, row: ReconcileRow, version: number) =>
      project(
        (
          await apiClient.patch<{ data: StudioRecord }>(
            `${studioPath}/records/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
            { ...studioPayload(row), _version: version },
          )
        ).data as ReconcileRow,
      ),
    deleteStudio: async (id: string, version: number) => {
      await apiClient.request(
        `${studioPath}/records/${encodeURIComponent(collection)}/${encodeURIComponent(id)}?version=${version}`,
        { method: "DELETE" },
      );
    },
    saveJournal: async (next: ReconcileJournal | null) => {
      const saved = await privateApi.readPrivate<PrivateState>(
        privateKey(collection, keyField),
      );
      await store.write(privateKey(collection, keyField), {
        ...saved,
        collection,
        rows: saved?.rows ?? localRows,
        journal: next,
      });
      setJournal(next ? structuredClone(next) : null);
    },
  });
  const apply = async () => {
    if (!loaded || !reviewed || !collection || !keyField || busy || journal)
      return;
    setBusy(true);
    setNotice("");
    try {
      await store.write(privateKey(collection, keyField), {
        collection,
        rows: localRows,
        journal,
      });
      await applyReconcilePlan(
        plan,
        collection,
        keyField,
        adapter(),
        crypto.randomUUID(),
      );
      const completed = await privateApi.readPrivate<PrivateState>(
        privateKey(collection, keyField),
      );
      setJournal(completed?.journal ?? null);
      setReviewed(false);
      setNotice(
        "Sincronización completada. El punto privado de recuperación permite revertir esta ejecución.",
      );
      setPlan([]);
      setChoices({});
      await loadStudio();
    } catch (error) {
      const saved = await privateApi
        .readPrivate<PrivateState>(privateKey(collection, keyField))
        .catch(() => null);
      setJournal(saved?.journal ?? null);
      setNotice(
        `${error instanceof Error ? error.message : "La sincronización quedó incompleta."} Se guardó el estado para recuperar o revertir.`,
      );
    } finally {
      setBusy(false);
    }
  };
  const rollback = async () => {
    if (
      !loaded ||
      !journal ||
      busy ||
      journal.collection !== collection ||
      journal.keyField !== keyField
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      await store.write(privateKey(collection, keyField), {
        collection,
        rows: localRows,
        journal,
      });
      await rollbackReconcile(structuredClone(journal), adapter());
      setJournal(null);
      setReviewed(false);
      setNotice("Reversión completada.");
      setPlan([]);
      setChoices({});
      await loadStudio();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo revertir de forma segura.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <details
      className="rounded-md border text-sm"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="cursor-pointer p-4 font-medium">
        Reconciliar proveedor local con Studio
      </summary>
      <section
        className="grid min-w-0 gap-3 border-t p-4"
        aria-label="Reconciliación local de registros"
      >
        <div className="flex items-center gap-2">
          <p>
            Proveedor local simulado y privado. Studio usa registros reales de
            tu organización.
          </p>
          <RequestHelp label="Pasos de reconciliación">
            Elige la tabla y la clave única. Guarda el JSON de prueba, lee los
            registros de Studio y compara. Revisa el plan antes de confirmar los
            cambios.
          </RequestHelp>
        </div>
        <label>
          Tabla de Studio
          <select
            aria-label="Tabla para reconciliar"
            disabled={busy}
            className="min-w-0 w-full rounded border bg-background p-2 text-foreground"
            value={collection}
            onChange={(event) => setCollection(event.target.value)}
          >
            <option value="">Selecciona una tabla</option>
            {objects.map((object) => (
              <option key={object.name} value={object.name}>
                {object.label ?? object.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Clave única
          <select
            aria-label="Clave única de reconciliación"
            disabled={busy}
            className="min-w-0 w-full rounded border bg-background p-2 text-foreground"
            value={keyField}
            onChange={(event) => {
              setKeyField(event.target.value);
              setPlan([]);
              setReviewed(false);
            }}
          >
            <option value="">Selecciona una clave única</option>
            {uniqueFields.map((field) => (
              <option key={field} value={field}>
                {field}
              </option>
            ))}
          </select>
        </label>
        <label>
          Registros locales simulados (JSON)
          <span className="mt-1 block text-xs text-muted-foreground">
            Arreglo JSON de registros. Solo se permiten campos editables y no
            sensibles de la tabla.
          </span>
          <textarea
            aria-label="Registros locales simulados"
            className="min-h-32 min-w-0 w-full rounded border bg-background p-2 font-mono text-foreground"
            disabled={!loaded || busy || !!journal}
            value={localText}
            onChange={(event) => {
              setLocalText(event.target.value);
              setPlan([]);
              setReviewed(false);
            }}
          />
        </label>
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!loaded || busy || !!journal}
            onClick={() => {
              try {
                const parsed: unknown = JSON.parse(localText);
                if (
                  !Array.isArray(parsed) ||
                  parsed.some(
                    (row) =>
                      !row || typeof row !== "object" || Array.isArray(row),
                  )
                )
                  throw new Error("Se requiere un arreglo de registros JSON.");
                setBusy(true);
                void persistLocal(parsed as ReconcileRow[])
                  .then(() =>
                    setNotice(
                      "Proveedor local guardado en almacenamiento privado.",
                    ),
                  )
                  .catch((e) =>
                    setNotice(
                      e instanceof Error ? e.message : "No se pudo guardar.",
                    ),
                  )
                  .finally(() => setBusy(false));
              } catch (error) {
                setNotice(
                  error instanceof Error ? error.message : "JSON no válido.",
                );
              }
            }}
          >
            Guardar proveedor local
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!loaded || busy}
            onClick={() => void loadStudio()}
          >
            Leer registros de Studio
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!loaded || !studioLoaded || busy || !!journal}
            onClick={build}
          >
            Comparar
          </Button>
        </div>
        {!collection ? (
          <p className="text-xs text-muted-foreground">
            Selecciona una tabla para cargar su clave única y el proveedor
            local.
          </p>
        ) : !keyField ? (
          <p className="text-xs text-muted-foreground">
            Esta tabla no tiene una clave única disponible para comparar.
          </p>
        ) : !loaded ? (
          <p className="text-xs text-muted-foreground">
            Cargando el proveedor privado para esta tabla y clave…
          </p>
        ) : !studioLoaded ? (
          <p className="text-xs text-muted-foreground">
            Lee los registros de Studio antes de comparar.
          </p>
        ) : null}
        {plan.length > 0 ? (
          <div className="grid gap-2">
            <h4>Vista previa</h4>
            {plan.map((entry) => (
              <div
                className="flex min-w-0 flex-wrap items-center gap-2 rounded border p-2"
                key={entry.key}
              >
                <code className="min-w-0 max-w-full break-all">
                  {entry.key}
                </code>
                <span>
                  {entry.status === "conflict"
                    ? "Conflicto"
                    : entry.status === "same"
                      ? "Iguales"
                      : entry.status === "local-only"
                        ? "Solo local"
                        : "Solo Studio"}
                </span>
                {entry.status === "conflict" ? (
                  <span className="text-muted-foreground">
                    Campos distintos:{" "}
                    {Object.keys({ ...entry.local, ...entry.studio })
                      .filter(
                        (field) =>
                          !["id", "_version"].includes(field) &&
                          JSON.stringify(entry.local?.[field]) !==
                            JSON.stringify(entry.studio?.[field]),
                      )
                      .join(", ") || "ninguno"}
                  </span>
                ) : null}
                <select
                  aria-label={`Resolución ${entry.key}`}
                  className="min-w-0 rounded border bg-background p-2 text-foreground"
                  disabled={busy || !!journal || entry.status === "same"}
                  value={
                    Object.hasOwn(choices, entry.key)
                      ? choices[entry.key]
                      : entry.choice
                  }
                  onChange={(event) => {
                    setChoices((current) => ({
                      ...current,
                      [entry.key]: event.target.value as ReconcileChoice,
                    }));
                    setReviewed(false);
                  }}
                >
                  <option value="skip">Omitir</option>
                  {entry.local ? (
                    <option value="local">Aplicar local a Studio</option>
                  ) : null}
                  {entry.studio ? (
                    <option value="studio">Aplicar Studio a local</option>
                  ) : null}
                </select>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={review}
              >
                Revisar plan
              </Button>
              <Button
                type="button"
                disabled={
                  !loaded ||
                  !reviewed ||
                  busy ||
                  !!journal ||
                  !plan.some(
                    (row) => row.choice !== "skip" && row.status !== "same",
                  )
                }
                onClick={() => void apply()}
              >
                Confirmar sincronización
              </Button>
            </div>
            {!reviewed ? (
              <p className="text-xs text-muted-foreground">
                Revisa el plan después de resolver los conflictos para habilitar
                la sincronización.
              </p>
            ) : !plan.some(
                (row) => row.choice !== "skip" && row.status !== "same",
              ) ? (
              <p className="text-xs text-muted-foreground">
                Elige al menos un cambio para aplicar. Las filas iguales no
                requieren acción.
              </p>
            ) : null}
          </div>
        ) : null}
        {journal ? (
          <div className="rounded border border-amber-500 p-2">
            <p>
              {journal.state === "completed"
                ? "Sincronización completada"
                : "Hay una sincronización interrumpida"}{" "}
              ({journal.completed}/{journal.operations.length} cambios). Revisa
              el estado y revierte los cambios seguros antes de iniciar otra
              ejecución.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void rollback()}
              >
                Revertir sincronización
              </Button>
              {journal.state === "completed" ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await store.write(privateKey(collection, keyField), {
                        collection,
                        rows: localRows,
                        journal: null,
                      });
                      setJournal(null);
                      setNotice("Punto de recuperación cerrado.");
                    } catch {
                      setNotice("No se pudo cerrar. Vuelve a cargar la tabla.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Cerrar punto de recuperación
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
      </section>
    </details>
  );
}
