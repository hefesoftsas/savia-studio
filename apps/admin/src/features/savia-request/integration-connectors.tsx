import { Link, useLocation } from "react-router-dom";
import { useSessionGeneration } from "@/auth/session-scope";
import { readSaviaRequestTenantId } from "./savia-request-route";
import { useState, useEffect } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FlowSummary, RequestFlow } from "./types";
import { JsonInspector } from "./json-inspector";
type Action = {
  flowId: string;
  name: string;
  versionId: string;
  inputs: string[];
};
type Connector = {
  id: string;
  name: string;
  revision: string;
  actions: Action[];
  allowLive: boolean;
  allowAutomation?: boolean;
  retryPolicy?: "off" | "reads" | "idempotent";
  permission: "manage" | "read" | "execute";
  readRoles?: string[];
  runRoles?: string[];
  employees?: string[];
};
type Props = {
  employeeSetup?: boolean;
  apiClient: ApiClient;
  tenant: string;
  flow: RequestFlow;
  flows: FlowSummary[];
  working: boolean;
};
const split = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];
const base = "/v1/savia-request/api/connectors";
export function IntegrationConnectors({
  employeeSetup,
  apiClient,
  tenant,
  flow,
  flows,
  working,
}: Props) {
  const query = "?tenant=" + encodeURIComponent(tenant);
  const [items, setItems] = useState<Connector[]>([]);
  const [current, setCurrent] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [id, setId] = useState(flow.id);
  const [name, setName] = useState(flow.name);
  const [selected, setSelected] = useState([flow.id]);
  const [read, setRead] = useState("");
  const [run, setRun] = useState("");
  const [employees, setEmployees] = useState("");
  const [retryPolicy, setRetryPolicy] = useState("off");
  const [automation, setAutomation] = useState(false);
  const [live, setLive] = useState(false);
  const [options, setOptions] = useState<{
    roles: string[];
    employees: { id: string; name: string; handle: string }[];
  }>();
  const [search, setSearch] = useState("");
  const item = items.find((c) => c.id === current);
  function select(next?: Connector) {
    setCurrent(next?.id ?? "");
    setName(next?.name ?? flow.name);
    setId(next?.id ?? flow.id);
    setSelected(next?.actions.map((a) => a.flowId) ?? [flow.id]);
    setRead(next?.readRoles?.join(", ") ?? "");
    setRun(next?.runRoles?.join(", ") ?? "");
    setEmployees(next?.employees?.join(", ") ?? "");
    setRetryPolicy(next?.retryPolicy ?? "off");
    setAutomation(next?.allowAutomation ?? false);
    setLive(next?.allowLive ?? false);
    setSearch("");
    setNotice("");
    setError("");
  }
  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    setError("");
    void apiClient
      .get<NonNullable<typeof options>>(base + "/access-options" + query, {
        signal: controller.signal,
      })
      .then((data) => {
        if (
          !controller.signal.aborted &&
          Array.isArray(data?.roles) &&
          Array.isArray(data?.employees)
        )
          setOptions(data);
      })
      .catch(() => undefined);
    void apiClient
      .get<Connector[]>(base + query, { signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted) {
          setItems(rows);
          setReady(true);
          select(
            rows.find((entry) =>
              entry.actions.some((a) => a.flowId === flow.id),
            ) ?? (employeeSetup ? undefined : rows[0]),
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("No se pudo consultar el catálogo de conectores.");
      });
    return () => controller.abort();
  }, [apiClient, query, reload, flow.id, employeeSetup]);
  async function publish(remove = false) {
    if (busy || working) return;
    if (
      item &&
      !remove &&
      !window.confirm(
        "La nueva revisión invalidará los workflows vinculados a la publicación actual. ¿Actualizar el conector?",
      )
    )
      return;
    if (
      remove &&
      !window.confirm(
        "¿Retirar este conector para todos los usuarios y aplicaciones?",
      )
    )
      return;
    if (
      !remove &&
      live &&
      !window.confirm(
        automation
          ? "¿Autorizar llamadas reales también desde workflows sin confirmación por ejecución?"
          : "¿Permitir ejecuciones reales de estas versiones a los roles autorizados?",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (remove && item) {
        await apiClient.request(
          base +
            "/" +
            item.id +
            query +
            "&revision=" +
            encodeURIComponent(item.revision),
          {
            method: "DELETE",
            body: "{}",
            headers: { "content-type": "application/json" },
          },
        );
        setItems(items.filter((c) => c.id !== item.id));
        select();
        setNotice("Conector retirado.");
      } else {
        const saved = await apiClient.put<Connector>(
          base + "/" + encodeURIComponent(id) + query,
          {
            name,
            revision: item?.revision,
            flowIds: selected,
            readRoles: split(read),
            runRoles: split(run),
            employees: split(employees),
            allowLive: live,
            ...(live && retryPolicy !== "off" ? { retryPolicy } : {}),
            ...(live && automation ? { allowAutomation: true } : {}),
          },
        );
        setItems([...items.filter((c) => c.id !== saved.id), saved]);
        select(saved);
        setNotice("Conector publicado en esta organización.");
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo cambiar la publicación.",
      );
    } finally {
      setBusy(false);
    }
  }
  const visible = flows
    .filter((f) =>
      [f.name, f.id, f.folderPath]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    .slice(0, 50);
  return (
    <section className="grid min-w-0 gap-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1">
          Conectores de la organización
          <select
            className="h-9 rounded border bg-background px-2"
            value={current}
            disabled={!ready || busy}
            onChange={(e) => select(items.find((c) => c.id === e.target.value))}
          >
            <option value="">Nuevo conector</option>
            {items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => setReload((n) => n + 1)}
        >
          Actualizar catálogo
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {employeeSetup && (
        <p role="status">
          {item && item.permission !== "manage"
            ? "Necesitas permiso de administración para cambiar los empleados autorizados."
            : "Elige un empleado virtual y revisa los roles de ejecución. El usuario y el empleado deben estar autorizados. Cada invocación requiere confirmación."}
        </p>
      )}
      {ready && (!item || item.permission === "manage") && (
        <details
          key={current}
          open={!item || employeeSetup}
          className="rounded-md border p-3"
        >
          <summary className="cursor-pointer font-medium">
            {item
              ? "Editar acciones y permisos"
              : "Publicar una colección de acciones"}
          </summary>
          <fieldset disabled={busy || working} className="mt-3 grid gap-3">
            <p className="text-muted-foreground">
              Se fija la última versión publicada de cada flow. Las aplicaciones
              de esta organización pueden usar la API interna con su sesión y
              los permisos indicados.
            </p>
            <div className="grid gap-2 md:grid-cols-2">
              <label>
                Nombre del conector
                <Input
                  value={name}
                  maxLength={120}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                ID de la API interna
                <Input
                  value={id}
                  disabled={!!item}
                  onChange={(e) => setId(e.target.value)}
                />
              </label>
            </div>
            <label>
              Acciones seleccionadas · {selected.length}/30
              <Input
                placeholder="Buscar por nombre, carpeta o ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="grid max-h-48 gap-2 overflow-auto sm:grid-cols-2">
              {visible.map((f) => (
                <label key={f.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(f.id)}
                    disabled={!selected.includes(f.id) && selected.length >= 30}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, f.id]
                          : selected.filter((key) => key !== f.id),
                      )
                    }
                  />{" "}
                  {f.name}
                </label>
              ))}
            </div>
            <p>
              Separa los identificadores con comas. Solo los administradores
              tienen acceso por defecto. Para usar un empleado, el usuario
              también necesita permiso de ejecución.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label>
                Roles de lectura
                <Input
                  placeholder="viewer"
                  value={read}
                  onChange={(e) => setRead(e.target.value)}
                />
              </label>
              <label>
                Roles de ejecución
                <Input
                  placeholder="operator"
                  value={run}
                  onChange={(e) => setRun(e.target.value)}
                />
              </label>
            </div>
            {options?.roles.length ? (
              <p className="text-xs text-muted-foreground">
                Roles activos del equipo · {options.roles.join(", ")}
              </p>
            ) : null}
            {options?.employees.length ? (
              <div className="grid gap-1">
                <h4 className="font-medium">Empleados disponibles</h4>
                {options.employees.map((person) => (
                  <label key={person.id}>
                    <input
                      type="checkbox"
                      checked={split(employees).includes(person.id)}
                      onChange={(e) =>
                        setEmployees(
                          (e.target.checked
                            ? [...split(employees), person.id]
                            : split(employees).filter((id) => id !== person.id)
                          ).join(", "),
                        )
                      }
                    />{" "}
                    {person.name} · @{person.handle}
                  </label>
                ))}
              </div>
            ) : null}
            <label>
              IDs de empleados virtuales autorizados
              <Input
                value={employees}
                onChange={(e) => setEmployees(e.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={live}
                onChange={(e) => {
                  setLive(e.target.checked);
                  setRetryPolicy("off");
                  setAutomation(false);
                }}
              />{" "}
              Permitir llamadas reales al proveedor
            </label>
            {live && (
              <label className="grid gap-1">
                Reintentos ante errores temporales
                <select
                  className="rounded border bg-background p-2"
                  value={retryPolicy}
                  onChange={(e) => setRetryPolicy(e.target.value)}
                >
                  <option value="off">Desactivados</option>
                  <option value="reads">Solo GET y HEAD</option>
                  <option value="idempotent">
                    Confirmo que el proveedor respeta Idempotency-Key en todas
                    las escrituras
                  </option>
                </select>
                <small>
                  Hasta tres intentos por paso. Se conserva la misma clave
                  durante cada reintento.
                </small>
              </label>
            )}
            {live && (
              <label>
                <input
                  type="checkbox"
                  checked={automation}
                  onChange={(e) => setAutomation(e.target.checked)}
                />{" "}
                Autorizar workflows en segundo plano sin confirmación individual
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  !name.trim() ||
                  !selected.length ||
                  !/^[a-z0-9-]{1,80}$/.test(id)
                }
                onClick={() => void publish()}
              >
                {item ? "Actualizar publicación" : "Publicar conector"}
              </Button>
              {item && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void publish(true)}
                >
                  Retirar conector
                </Button>
              )}
            </div>
          </fieldset>
        </details>
      )}
      {ready && (
        <Link
          className="w-fit text-primary underline"
          to={"/savia-request/shared?tenantId=" + tenant.slice(7)}
        >
          Explorar catálogo del equipo
        </Link>
      )}
      {ready && item?.permission === "manage" && (
        <ConnectorChanges
          key={"changes:" + item.revision}
          item={item}
          query={query}
          client={apiClient}
        />
      )}
      {ready && item && (
        <Link
          className="w-fit text-primary underline"
          to={
            "/savia-request/shared?tenantId=" +
            tenant.slice(7) +
            "&connector=" +
            encodeURIComponent(item.id)
          }
        >
          Abrir enlace para el equipo
        </Link>
      )}
      {ready && item && (
        <ActionExplorer
          key={item.revision}
          item={item}
          query={query}
          client={apiClient}
          disabled={busy || working}
        />
      )}
    </section>
  );
}
function ActionExplorer({
  item,
  query,
  client,
  disabled,
}: {
  item: Connector;
  query: string;
  client: ApiClient;
  disabled: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [output, setOutput] = useState<unknown>();
  const [documentText, setDocumentText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const action = item.actions[index];
  const root = base + "/" + item.id;
  const path = root + "/actions/" + action.flowId + query;
  const example = JSON.stringify(
    {
      revision: item.revision,
      mode: "mock",
      input: Object.fromEntries(action.inputs.map((key) => [key, ""])),
    },
    null,
    2,
  );
  async function invoke(mode: "mock" | "live" | "docs") {
    if (
      mode === "live" &&
      !window.confirm("¿Ejecutar esta acción real en el proveedor?")
    )
      return;
    setBusy(true);
    setError("");
    setOutput(undefined);
    setDocumentText("");
    try {
      if (mode === "docs") {
        const contract = await client.get(root + "/openapi.json" + query);
        setDocumentText(JSON.stringify(contract, null, 2));
      } else {
        const result = await client.post<{ status: string }>(path, {
          revision: item.revision,
          mode,
          input: values,
        });
        setOutput(result);
        if (result.status !== "success")
          setError(
            "La ejecución no se completó. Revisa el resultado antes de repetirla.",
          );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Acción no disponible.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset
      className="grid min-w-0 gap-3 rounded-md border p-3"
      disabled={disabled || busy}
    >
      <legend className="font-medium">Documentación interactiva</legend>
      <label>
        Acción publicada
        <select
          className="block h-9 w-full rounded border bg-background px-2"
          value={index}
          onChange={(e) => {
            setIndex(Number(e.target.value));
            setValues({});
            setOutput(undefined);
            setError("");
          }}
        >
          {item.actions.map((a, i) => (
            <option key={a.flowId} value={i}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <code className="break-all rounded bg-muted p-2 text-xs">
        POST {path}
      </code>
      <p className="break-all text-xs text-muted-foreground">
        Versión {action.versionId} · Revisión {item.revision}
      </p>
      <details>
        <summary className="cursor-pointer">
          Ejemplo de petición para otra aplicación
        </summary>
        <p className="my-2 text-xs text-muted-foreground">
          Usa la sesión autorizada de Savia y sustituye los campos vacíos. El
          ejemplo excluye los valores introducidos.
        </p>
        <pre className="max-h-60 overflow-auto rounded bg-muted p-3 text-xs">
          {example}
        </pre>
      </details>
      {action.inputs.map((key) => (
        <label key={key}>
          {key}
          <Input
            autoComplete="off"
            type={/password|token|key|secret/i.test(key) ? "password" : "text"}
            value={Object.hasOwn(values, key) ? values[key] : ""}
            onChange={(e) => setValues({ ...values, [key]: e.target.value })}
          />
        </label>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void invoke("docs")}
        >
          Ver OpenAPI
        </Button>
        {item.permission !== "read" && (
          <>
            <Button type="button" onClick={() => void invoke("mock")}>
              Probar simulación
            </Button>
            {item.allowLive && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void invoke("live")}
              >
                Ejecutar en vivo
              </Button>
            )}
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {documentText && (
        <div className="grid gap-2">
          <a
            className="w-fit text-primary underline"
            download={item.id + ".openapi.json"}
            href={
              "data:application/json;charset=utf-8," +
              encodeURIComponent(documentText)
            }
          >
            Descargar OpenAPI
          </a>
          <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs">
            {documentText}
          </pre>
        </div>
      )}
      {output !== undefined && (
        <JsonInspector label="Inspeccionar respuesta" value={output} />
      )}
    </fieldset>
  );
}

export function SharedRequestConnector({ client }: { client: ApiClient }) {
  const { search } = useLocation();
  const session = useSessionGeneration();
  const tenantId = readSaviaRequestTenantId(search);
  const id = new URLSearchParams(search).get("connector");
  if (!tenantId || (id !== null && !/^[a-z0-9-]{1,80}$/.test(id)))
    return <p role="alert">El enlace del conector no es válido.</p>;
  return (
    <SharedAction
      key={JSON.stringify([session, tenantId, id])}
      tenantId={tenantId}
      id={id}
      client={client}
    />
  );
}
function SharedAction({
  tenantId,
  id,
  client,
}: {
  tenantId: number;
  id: string | null;
  client: ApiClient;
}) {
  const query = "?tenant=" + encodeURIComponent("tenant:" + tenantId);
  const [items, setItems] = useState<Connector[] | null>();
  const [search, setSearch] = useState("");
  const item = items?.find((row) => row.id === id);
  const catalog = "/savia-request/shared?tenantId=" + tenantId;
  const matches = items?.filter((row) =>
    [
      row.name,
      row.id,
      ...row.actions.flatMap((action) => [action.flowId, action.name]),
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  useEffect(() => {
    const controller = new AbortController();
    void client
      .get<Connector[]>(base + query, { signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted) setItems(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setItems(null);
      });
    return () => controller.abort();
  }, [client, id, query]);
  return (
    <main className="mx-auto grid max-w-3xl gap-4 py-6">
      <p className="text-xs text-muted-foreground">
        Savia Requests · Organización {tenantId}
      </p>
      {items === undefined ? (
        <p role="status">Cargando conector…</p>
      ) : items && !id ? (
        <>
          <h1 className="text-2xl font-semibold">Catálogo de conectores</h1>
          <Input
            aria-label="Buscar conector o acción"
            placeholder="Buscar conector o acción"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!matches?.length && (
            <p role="status">
              {items.length
                ? "Sin coincidencias."
                : "No hay conectores compartidos contigo."}
            </p>
          )}
          {matches?.map((row) => (
            <Link
              key={row.id}
              to={catalog + "&connector=" + encodeURIComponent(row.id)}
              className="grid gap-1 rounded-lg border p-4 hover:bg-muted"
            >
              <span className="font-semibold">{row.name}</span>
              <span className="text-sm">
                {row.actions.map((action) => action.name).join(" · ")}
              </span>
              <span className="text-xs text-muted-foreground">
                {row.permission === "read"
                  ? "Solo lectura"
                  : row.allowLive
                    ? "Simulación y ejecución real"
                    : "Solo simulación"}
              </span>
            </Link>
          ))}
        </>
      ) : !item ? (
        <p role="alert">
          Conector no disponible. Comprueba la organización y tus permisos.
        </p>
      ) : (
        <>
          <Link className="text-sm text-primary underline" to={catalog}>
            Catálogo del equipo
          </Link>
          <h1 className="text-2xl font-semibold">{item.name}</h1>
          <ActionExplorer
            item={item}
            query={query}
            client={client}
            disabled={false}
          />
        </>
      )}
    </main>
  );
}

type Changes = {
  revision: string;
  actions: {
    flowId: string;
    versionId: string;
    latest: string | null;
    added: string[];
    removed: string[];
  }[];
  workflows: string[];
  forms: string[];
  truncated: boolean;
};
function ConnectorChanges({
  client,
  item,
  query,
}: {
  client: ApiClient;
  item: Connector;
  query: string;
}) {
  const [report, setReport] = useState<Changes>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function inspect() {
    setPending(true);
    setReport(undefined);
    setError("");
    try {
      const changes = await client.get<Changes>(
        base + "/" + item.id + "/changes" + query,
      );
      if (changes.revision !== item.revision)
        setError("La publicación cambió. Actualiza el catálogo.");
      else setReport(changes);
    } catch {
      setError("No se pudieron consultar los cambios.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        className="w-fit"
        onClick={() => void inspect()}
      >
        {pending ? "Comparando…" : "Revisar cambios e impacto"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <div className="grid gap-2 rounded-md border p-3">
          <h3 className="font-semibold">
            Comparación con las últimas versiones publicadas
          </h3>
          {report.actions.map((action) => (
            <div key={action.flowId}>
              <strong>{action.flowId}</strong> ·{" "}
              {!action.latest
                ? "Versión no disponible"
                : action.latest === action.versionId
                  ? "Al día"
                  : "Nueva versión disponible"}
              {action.added.length > 0 && (
                <p>Entradas nuevas · {action.added.join(", ")}</p>
              )}
              {action.removed.length > 0 && (
                <p className="text-destructive">
                  Entradas retiradas · {action.removed.join(", ")}
                </p>
              )}
            </div>
          ))}
          {report.workflows.length > 0 && (
            <p role="alert">
              Actualizar o retirar el conector interrumpirá estas acciones hasta
              que vuelvas a vincular los workflows publicados ·{" "}
              {report.workflows.join(", ")}
            </p>
          )}
          {report.forms.length > 0 && (
            <p>
              Formularios que usan estas operaciones · {report.forms.join(", ")}
              . Revisa los campos si cambió el contrato.
            </p>
          )}
          {report.truncated && (
            <p role="alert">
              Resultados parciales. Se revisaron hasta 200 workflows y 200
              formularios.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
