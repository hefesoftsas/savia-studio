import { useMessages } from "@/i18n/core";
import { dashboardMessages } from "@/i18n/locales/dashboard";
import { useEffect, useMemo, useState, useRef, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  Plus,
  Settings2,
  Star,
  Trash2,
  RefreshCw,
  Maximize2,
  Minimize2,
  Download,
  Printer,
} from "lucide-react";
import type { ApiClient } from "@/api/api-client";
import type { TenantWorkspace } from "@/api/tenant-workspaces-client";
import {
  dashboardLayoutSchema,
  type DashboardLayout,
  type DashboardBoard as Board,
  type DashboardWidget as Widget,
} from "@savia/studio-shared/dashboard-layout";
import {
  DashboardVisual,
  aggregateRows,
  formatValue,
  dimensionLabel,
} from "./dashboard-visual";
import {
  sources,
  scoped,
  canExport,
  type Source,
  type Dataset,
  type Row,
} from "./dashboard-data";
import "./dashboard-builder.css";

const kinds = {
  kpi: "Indicador",
  bars: "Barras",
  line: "Línea",
  donut: "Anillo",
  table: "Tabla",
  funnel: "Embudo",
  scatter: "Dispersión",
  stacked: "Barras apiladas",
};
const fresh = (): Board => ({
  id: crypto.randomUUID(),
  title: "Mi tablero",
  favorite: false,
  widgets: [],
});
const start = (): Widget => ({
  id: crypto.randomUUID(),
  title: "",
  source: "",
  dimension: "",
  measure: "",
  secondary: "",
  filterField: "",
  kind: "bars",
  aggregate: "count",
  format: "number",
  color: "green",
  width: 1,
  height: 1,
});
function Dialog({
  children,
  close,
  title,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
}) {
  const t = useMessages(dashboardMessages);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="db-dialog" aria-label={title} ref={ref} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button aria-label={t("Cerrar")} onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
type Load = Dataset | "error" | undefined;
function Editor({
  initial,
  onSource,
  catalog,
  data,
  save,
  close,
}: {
  initial: Widget;
  onSource: (v: string) => void;
  catalog: Source[];
  data: Record<string, Load>;
  save: (w: Widget) => void;
  close: () => void;
}) {
  const t = useMessages(dashboardMessages);
  const [w, set] = useState(initial);
  const result = data[w.source],
    fields = result && result !== "error" ? result.fields : [];
  const dual = w.kind === "scatter" || w.kind === "stacked";
  const numeric = fields.filter(
    (k) =>
      result &&
      result !== "error" &&
      result.rows.some(
        (r) =>
          typeof r[k] === "number" ||
          (typeof r[k] === "string" &&
            String(r[k]).trim() &&
            Number.isFinite(Number(r[k]))),
      ),
  );
  function select(
    key: keyof Widget,
    label: string,
    options: Record<string, string> | string[],
    allowEmpty = false,
  ) {
    return (
      <label>
        {label}
        <select
          aria-label={label}
          required={!allowEmpty}
          value={w[key] as string | number}
          onChange={(e) => {
            const value = e.target.value;
            if (key === "source") onSource(value);
            set({
              ...w,
              [key]:
                key === "width" || key === "height" ? Number(value) : value,
              ...(key === "source"
                ? { dimension: "", measure: "", secondary: "", filterField: "" }
                : {}),
              ...(key === "kind" &&
              ["scatter", "stacked"].includes(value) &&
              w.aggregate === "count"
                ? { aggregate: "sum" as const }
                : {}),
            });
          }}
        >
          <option value="">
            {allowEmpty ? t("Sin filtro") : t("Seleccionar")}
          </option>
          {(Array.isArray(options)
            ? options.map((k) => [k, k])
            : Object.entries(options)
          ).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <Dialog title={t("Configurar widget")} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save({
            ...w,
            title: w.title.trim(),
            dimension: w.kind === "kpi" ? "" : w.dimension,
            measure: w.aggregate === "count" ? "" : w.measure,
            secondary: dual ? w.secondary : "",
          });
        }}
      >
        <label className="db-wide">
          {t("Título")}
          <input
            required
            maxLength={80}
            value={w.title}
            onChange={(e) => set({ ...w, title: e.target.value })}
          />
        </label>
        <div className="db-wide">
          {select(
            "source",
            "Origen",
            Object.fromEntries(catalog.map((s) => [s.id, s.label])),
          )}
        </div>
        {w.source && (!result || result === "error" || !fields.length) && (
          <p role="status" className="db-wide">
            {!result
              ? t("Cargando campos…")
              : result === "error"
                ? t("No se pudo leer el origen. Comprueba permisos y límites.")
                : t("Sin campos disponibles.")}
          </p>
        )}
        {select("kind", "Visualización", kinds)}
        {select("aggregate", "Cálculo", {
          ...(!dual ? { count: "Conteo" } : {}),
          sum: "Suma",
          avg: "Promedio",
          min: "Mínimo",
          max: "Máximo",
        } as Record<string, string>)}
        {w.kind !== "kpi" && select("dimension", "Agrupar por", fields)}
        {w.aggregate !== "count" && select("measure", "Medida", numeric)}
        {dual && select("secondary", "Segunda medida", numeric)}
        {select("filterField", "Campo de filtro común", fields, true)}
        {select("format", "Formato", {
          number: "Número",
          currency: "Pesos (COP)",
          percent: "Porcentaje (0 a 1)",
        })}
        {select("color", "Color", {
          green: "Verde",
          blue: "Azul",
          violet: "Violeta",
          amber: "Ámbar",
        })}
        {select("width", "Ancho", {
          "1": "Un tercio",
          "2": "Dos tercios",
          "3": "Completo",
        })}
        {select("height", "Alto", { "1": "Normal", "2": "Ampliado" })}
        <footer className="db-wide">
          <button type="button" onClick={close}>
            {t("Cancelar")}
          </button>
          <button
            className="db-primary"
            disabled={
              !fields.length ||
              !w.title.trim() ||
              (dual && w.secondary === w.measure)
            }
          >
            {t("Aplicar widget")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
type LayoutResponse = { data: DashboardLayout; revision: number };
function Details({
  rows,
  close,
  title,
}: {
  rows: Row[];
  close: () => void;
  title: string;
}) {
  const t = useMessages(dashboardMessages);
  const [page, set] = useState(0);
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return (
    <Dialog title={title} close={close}>
      <p>
        {rows.length} {t("filas del origen")}
      </p>
      <div className="db-over">
        <table>
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(page * 20, page * 20 + 20).map((r, i) => (
              <tr key={i}>
                {keys.map((k) => (
                  <td key={k}>{String(r[k] ?? "—")}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer>
        <button disabled={!page} onClick={() => set(page - 1)}>
          {t("Anterior")}
        </button>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(rows.length / 20))}
        </span>
        <button
          disabled={page * 20 + 20 >= rows.length}
          onClick={() => set(page + 1)}
        >
          {t("Siguiente")}
        </button>
      </footer>
    </Dialog>
  );
}
export default function DashboardBuilder({
  client,
  tenant,
}: {
  client: ApiClient;
  tenant: TenantWorkspace;
}) {
  const t = useMessages(dashboardMessages);
  const path =
    "/v1/tenants/" + tenant.tenantId + "/user-preferences/dashboard-layout";
  const api = useMemo(
    () => sources(client, tenant.apiBasePath),
    [client, tenant.apiBasePath],
  );
  const [layout, setLayout] = useState<LayoutResponse>(),
    [id, choose] = useState(""),
    [dirty, mark] = useState(false),
    [saving, busy] = useState(false),
    [error, fail] = useState(""),
    [info, notify] = useState("");
  const [loaded, ready] = useState(false);
  const [catalog, list] = useState<Source[]>([]),
    [unavailable, warn] = useState(""),
    [data, put] = useState<Record<string, Load>>({}),
    [epoch, refresh] = useState(0),
    [period, repeat] = useState(0);
  const [edit, configure] = useState<Widget>(),
    [filter, filterBy] = useState(""),
    [presentation, present] = useState(false),
    [detail, inspect] = useState<{ rows: Row[]; title: string }>();
  const boards = layout?.data.boards ?? [],
    board =
      boards.find((b) => b.id === id) ??
      boards.find((b) => b.favorite) ??
      boards[0];
  const [draft, draftSource] = useState("");
  const drag = useRef("");

  useEffect(() => {
    const a = new AbortController();
    client
      .get<LayoutResponse>(path, { signal: a.signal })
      .then((r) => {
        if (a.signal.aborted) return;
        const parsed = dashboardLayoutSchema.parse(r.data);
        setLayout({
          ...r,
          data: parsed.boards.length
            ? parsed
            : { version: 1, boards: [fresh()] },
        });
      })
      .catch(() => {
        if (!a.signal.aborted)
          fail(
            "No se pudieron abrir tus tableros. Verifica el acceso al espacio.",
          );
      });
    return () => a.abort();
  }, [path, client]);
  useEffect(() => {
    const c = new AbortController();
    ready(false);
    list([]);
    put({});
    inspect(undefined);
    Promise.allSettled([
      api.collections(c.signal),
      api.metabase(c.signal),
    ]).then((results) => {
      if (c.signal.aborted) return;
      ready(true);
      list(
        results.flatMap<Source>((r) =>
          r.status === "fulfilled" ? r.value : [],
        ),
      );
      warn(
        results
          .map((r, i) =>
            r.status === "rejected" ? (i ? "Metabase" : "Colecciones") : "",
          )
          .filter(Boolean)
          .join(", "),
      );
    });
    return () => c.abort();
  }, [api, epoch]);
  const required = JSON.stringify([
    ...new Set(
      [...(board?.widgets.map((w) => w.source) ?? []), draft].filter(Boolean),
    ),
  ]);
  useEffect(() => {
    const c = new AbortController();
    const tasks = catalog.filter(
      (s) => (JSON.parse(required) as string[]).includes(s.id) && !data[s.id],
    );
    async function worker() {
      while (tasks.length && !c.signal.aborted) {
        const s = tasks.shift()!;
        const result = await api
          .read(s, c.signal)
          .catch(() => "error" as const);
        if (!c.signal.aborted) put((prev) => ({ ...prev, [s.id]: result }));
      }
    }
    void Promise.all([worker(), worker()]);
    return () => c.abort();
  }, [required, catalog, api]);
  useEffect(() => {
    if (!period || edit || detail) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh((n) => n + 1);
    }, period * 1000);
    return () => clearInterval(timer);
  }, [period, edit, detail]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !detail && !edit) present(false);
    };
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", leave);
    };
  }, [dirty, detail, edit]);
  if (!layout || !board)
    return (
      <p role={error ? "alert" : "status"}>
        {error || t("Abriendo tableros…")}
      </p>
    );
  function replace(next: Board[]) {
    setLayout({ ...layout!, data: { version: 1, boards: next } });
    mark(true);
    notify("");
    fail("");
  }
  function update(patch: Partial<Board>) {
    replace(boards.map((b) => (b.id === board.id ? { ...b, ...patch } : b)));
  }
  function move(from: number, to: number) {
    if (from < 0 || to < 0 || to >= board.widgets.length || from === to) return;
    const widgets = [...board.widgets];
    widgets.splice(to, 0, ...widgets.splice(from, 1));
    update({ widgets });
  }
  function openBoard(target: string) {
    choose(target);
    filterBy("");
    inspect(undefined);
  }
  async function save() {
    busy(true);
    fail("");
    try {
      const clean = dashboardLayoutSchema.parse(layout!.data);
      const result = await client.put<LayoutResponse>(path, clean, {
        headers: { "If-Match": '"' + layout!.revision + '"' },
      });
      setLayout(result);
      mark(false);
      notify("Guardado");
    } catch (e) {
      fail(
        (e as { status?: number }).status === 412
          ? "Otra sesión modificó tus tableros. Recarga antes de guardar."
          : "No se pudo guardar. Revisa los títulos, el tamaño y los permisos.",
      );
    } finally {
      busy(false);
    }
  }
  const values = new Set<string>();
  const panels = board.widgets.map((w) => {
    const d = data[w.source],
      source = catalog.find((s) => s.id === w.source);
    let rows: Row[] | undefined;
    if (d && d !== "error" && source) {
      try {
        rows = scoped(d, w, filter);
        if (w.filterField)
          for (const r of d.rows) {
            const value = String(r[w.filterField] ?? "");
            if (value) values.add(value);
          }
      } catch {
        rows = undefined;
      }
    }
    return {
      w,
      rows,
      source,
      failed: d === "error" || (!!d && !rows) || (loaded && !source),
    };
  });
  if (filter) values.add(filter);
  const exportable =
    panels.length > 0 &&
    panels.every(
      ({ w, rows, source }) => rows && source && canExport(source, w),
    );
  function share() {
    const template = dashboardLayoutSchema.safeParse({
      version: 1,
      boards: [board],
    });
    if (!template.success) {
      fail("Revisa la configuración antes de exportar.");
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(template.data, null, 2)], {
        type: "application/json",
      }),
    );
    link.download = "Savia-tablero.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function importBoard(file: File) {
    try {
      if (file.size > 65536) throw Error();
      const parsed = dashboardLayoutSchema.parse(JSON.parse(await file.text()));
      const b = parsed.boards[0];
      if (
        parsed.boards.length !== 1 ||
        boards.length >= 12 ||
        !b ||
        b.widgets.some((w) => !catalog.some((s) => s.id === w.source))
      )
        throw Error();
      if (
        !confirm(
          "¿Abrir una copia de «" +
            b.title +
            "» y consultar sus orígenes en este espacio?",
        )
      )
        return;
      const next = {
        ...b,
        id: crypto.randomUUID(),
        favorite: false,
        widgets: b.widgets.map((w) => ({ ...w, id: crypto.randomUUID() })),
      };
      replace([...boards, next]);
      openBoard(next.id);
    } catch {
      fail(
        "Plantilla inválida, demasiado grande o con orígenes no disponibles en este espacio.",
      );
    }
  }
  async function excel() {
    if (!exportable) return;
    try {
      const x = await import("xlsx");
      const book = x.utils.book_new();
      panels.forEach(({ w, rows }, i) => {
        const aggregates = aggregateRows(w, rows!);
        const sheet = x.utils.aoa_to_sheet([
          [w.title],
          [
            w.dimension || "Total",
            w.measure || "Conteo",
            w.secondary || "",
            "Filas",
          ],
          ...aggregates.map((r) => [
            r.dimension,
            r.value,
            r.secondary ?? "",
            r.count,
          ]),
        ]);
        x.utils.book_append_sheet(book, sheet, "Widget " + (i + 1));
      });
      x.writeFile(book, "Savia.xlsx", { compression: true });
    } catch {
      fail("No se pudo generar Excel.");
    }
  }
  return (
    <div className={"db-builder" + (presentation ? " db-present" : "")}>
      <fieldset disabled={saving}>
        <div className="db-tools">
          {!presentation && (
            <>
              <h1>{t("Mis tableros")}</h1>
              <select
                aria-label={t("Tablero")}
                value={board.id}
                onChange={(e) => openBoard(e.target.value)}
              >
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.favorite ? "★ " : ""}
                    {b.title}
                  </option>
                ))}
              </select>
              <button
                disabled={boards.length >= 12}
                onClick={() => {
                  const b = fresh();
                  b.title = "Tablero " + (boards.length + 1);
                  replace([...boards, b]);
                  openBoard(b.id);
                }}
              >
                <Plus />
                {t("Nuevo tablero")}
              </button>
            </>
          )}
          <span role="status">{dirty ? t("Sin guardar") : info}</span>
          {!presentation && (
            <button className="db-primary" disabled={!dirty} onClick={save}>
              {t("Guardar")}
            </button>
          )}
          <button onClick={() => present(!presentation)}>
            {presentation ? <Minimize2 /> : <Maximize2 />}
            {presentation ? t("Salir") : t("Presentar")}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {unavailable && (
          <p role="status">
            {t("Orígenes no disponibles ·")} {unavailable}
          </p>
        )}
        <div className="db-title">
          {presentation ? (
            <h2>{board.title}</h2>
          ) : (
            <>
              <input
                aria-label={t("Nombre del tablero")}
                maxLength={80}
                value={board.title}
                onChange={(e) => update({ title: e.target.value })}
              />
              <button
                aria-label={t("Favorito")}
                aria-pressed={board.favorite}
                onClick={() => update({ favorite: !board.favorite })}
              >
                <Star fill={board.favorite ? "currentColor" : "none"} />
              </button>
              <button
                aria-label={t("Eliminar tablero")}
                onClick={() => {
                  if (
                    !confirm(
                      "¿Eliminar este tablero? Guarda para confirmar el cambio.",
                    )
                  )
                    return;
                  const next = boards.filter((b) => b.id !== board.id);
                  if (!next.length) next.push(fresh());
                  replace(next);
                  openBoard(next[0].id);
                }}
              >
                <Trash2 />
              </button>
              <button
                className="db-primary"
                disabled={!catalog.length || board.widgets.length >= 24}
                onClick={() => configure(start())}
              >
                <Plus />
                {t("Añadir widget")}
              </button>
            </>
          )}
        </div>
        <div className="db-actions">
          {!presentation && (
            <details className="db-templates">
              <summary>{t("Plantillas")}</summary>
              <div>
                <p>
                  {t(
                    "Comparte el diseño sin filas ni credenciales. Revisa los títulos y nombres de campos antes de compartirlo.",
                  )}
                </p>
                <button onClick={share}>{t("Descargar diseño")}</button>
                <label>
                  {t("Importar copia")}
                  <input
                    type="file"
                    accept=".json"
                    disabled={!loaded || boards.length >= 12}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void importBoard(file);
                    }}
                  />
                </label>
              </div>
            </details>
          )}
          {board.widgets.some((w) => w.filterField) && (
            <label>
              {t("Filtro común")}{" "}
              <select value={filter} onChange={(e) => filterBy(e.target.value)}>
                <option value="">{t("Todos")}</option>
                {[...values].sort().map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          )}
          <button onClick={() => refresh((n) => n + 1)}>
            <RefreshCw />
            {t("Actualizar")}
          </button>
          <select
            aria-label={t("Actualización automática")}
            value={period}
            onChange={(e) => repeat(Number(e.target.value))}
          >
            <option value="0">{t("Manual")}</option>
            {[60, 300, 900].map((n) => (
              <option key={n} value={n}>
                {t("Cada")} {n / 60} {t("min")}
              </option>
            ))}
          </select>
          <button disabled={!exportable} onClick={excel}>
            <Download />
            {t("Excel")}
          </button>
          <button disabled={!exportable} onClick={() => window.print()}>
            <Printer />
            {t("Imprimir / PDF")}
          </button>
        </div>
        {!board.widgets.length && (
          <div className="db-empty">
            <h2>{t("Elige un origen para tu primer widget")}</h2>
            <p>
              {t(
                "Combina colecciones de Savia y preguntas guardadas en Metabase. Solo tú verás este tablero.",
              )}
            </p>
          </div>
        )}
        <div className="db-print">
          <h2>{board.title}</h2>
          {filter && (
            <p>
              {t("Filtro común ·")} {filter}
            </p>
          )}
          {!exportable ? (
            <p>{t("La exportación no está disponible.")}</p>
          ) : (
            panels.map(({ w, source, rows }) => (
              <section key={w.id}>
                <h3>{w.title}</h3>
                <p>
                  {source?.label} · {w.filterField || t("Sin filtro")}
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>{w.dimension || t("Total")}</th>
                      <th>{w.measure || t("Conteo")}</th>
                      {w.secondary && <th>{w.secondary}</th>}
                      <th>{t("Filas")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aggregateRows(w, rows!).map((r) => (
                      <tr key={r.dimension}>
                        <td>{r.dimension || t("Total")}</td>
                        <td>{formatValue(r.value, w.format)}</td>
                        {w.secondary && (
                          <td>{formatValue(r.secondary ?? null, w.format)}</td>
                        )}
                        <td>{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))
          )}
        </div>
        <div className="db-grid">
          {panels.map(({ w, source, rows, failed }, i) => (
            <article
              key={w.id}
              style={
                {
                  "--span": w.width,
                  "--height": w.height,
                } as React.CSSProperties
              }
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                move(
                  board.widgets.findIndex((t) => t.id === drag.current),
                  i,
                );
                drag.current = "";
              }}
            >
              <header>
                <h3>{w.title}</h3>
                {!presentation && (
                  <div className="db-edit">
                    <span
                      draggable
                      onDragStart={(e) => {
                        drag.current = w.id;
                        e.dataTransfer.setData("text/plain", w.id);
                      }}
                      onDragEnd={() => (drag.current = "")}
                    >
                      <GripVertical />
                    </span>
                    <button
                      aria-label={t("Mover antes")}
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowLeft />
                    </button>
                    <button
                      aria-label={t("Mover después")}
                      disabled={i === board.widgets.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowRight />
                    </button>
                    <button
                      aria-label={t("Editar widget")}
                      onClick={() => {
                        draftSource(w.source);
                        configure(w);
                      }}
                    >
                      <Settings2 />
                    </button>
                    <button
                      aria-label={t("Quitar widget")}
                      onClick={() =>
                        update({
                          widgets: board.widgets.filter((t) => t.id !== w.id),
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                )}
              </header>
              <small>
                {source?.label ?? t("Origen no disponible")}
                {w.filterField
                  ? " · " + w.filterField
                  : filter
                    ? t("· Sin filtro")
                    : ""}
              </small>
              <div className="db-chart">
                {failed ? (
                  <p role="alert">
                    {t(
                      "Origen incompleto o sin acceso. Revisa los campos y permisos.",
                    )}
                  </p>
                ) : !rows ? (
                  <p role="status">{t("Consultando…")}</p>
                ) : !rows.length ? (
                  <p>{t("Sin registros para esta selección.")}</p>
                ) : (
                  <DashboardVisual
                    widget={w}
                    rows={rows}
                    onSelect={(v) =>
                      inspect({
                        title: w.title,
                        rows: v
                          ? rows.filter(
                              (r) => dimensionLabel(r[w.dimension]) === v,
                            )
                          : rows,
                      })
                    }
                  />
                )}
              </div>
              {rows && (
                <button
                  className="db-detail"
                  onClick={() => inspect({ title: w.title, rows })}
                >
                  {t("Ver detalle ·")} {rows.length} {t("filas")}
                </button>
              )}
            </article>
          ))}
        </div>
      </fieldset>
      {edit && (
        <Editor
          initial={edit}
          catalog={catalog}
          data={data}
          onSource={draftSource}
          close={() => {
            configure(undefined);
            draftSource("");
          }}
          save={(w) => {
            const items = board.widgets;
            update({
              widgets: items.some((t) => t.id === w.id)
                ? items.map((t) => (t.id === w.id ? w : t))
                : [...items, w],
            });
            configure(undefined);
            draftSource("");
          }}
        />
      )}
      {detail && <Details {...detail} close={() => inspect(undefined)} />}
    </div>
  );
}
