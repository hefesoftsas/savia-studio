import { HostedRecordEditor } from "./hosted-record-editor";
import { usePluginLocale } from "@savia/studio-shared/plugin-locale-react";
import { useWorkbenchMessages } from "./localization";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PluginApi } from "@savia/studio-shared/plugin-api";
import {
  csv,
  errorMessage,
  loadRecords,
  text,
  today,
  type WorkRecord,
} from "./data";
import { RecordEditor } from "./editor";
import { usePhoneLayout } from "./phone-layout";
import { minimumTableWidth, useWorkbenchWidth } from "./workbench-layout";
import type { WorkbenchConfig } from "./types";
import "./workbench.css";

// THESIS: an actionable work queue, with context retained while editing.
// OWN-WORLD: Savia theme tokens, compact controls, tabular figures and quiet rules.
// STORY: identify priority, inspect an account or case, save the next action.
// FIRST VIEWPORT: title/action, operational totals, priority filters, table/editor.
// FORM: existing administrative worklist extended with a responsive inline panel.
export type WorkbenchProps = {
  savia: PluginApi;
  config: WorkbenchConfig;
};

export function Workbench(props: WorkbenchProps) {
  return props.savia.ui?.panel ? (
    <HostedRecordEditor {...props} />
  ) : (
    <WorkbenchList {...props} />
  );
}
function WorkbenchList({
  savia,
  config,
}: {
  savia: PluginApi;
  config: WorkbenchConfig;
}) {
  const locale = usePluginLocale();
  const t = useWorkbenchMessages(config.messages);
  const phone = usePhoneLayout();
  const workbench = useRef<HTMLElement>(null);
  const width = useWorkbenchWidth(workbench);
  const cards =
    phone ||
    (width !== null && width < minimumTableWidth(config.columns.length));

  const [records, setRecords] = useState<WorkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncAttention, setSyncAttention] = useState(false);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [stage, setStage] = useState("");
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ record: WorkRecord | null } | null>(
    null,
  );
  const [asOf, setAsOf] = useState(() => today(config.ui?.timeZone));
  const opener = useRef<HTMLButtonElement | null>(null);
  const phoneList = useRef<HTMLUListElement>(null);
  const focusNewPage = useRef(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    setAsOf(today(config.ui?.timeZone));
    loadRecords(savia, config.object)
      .then((result) => {
        if (active) {
          setRecords(result);
          savia.ui?.preparePanel?.();
        }
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [savia, config.object, revision]);
  useEffect(
    () =>
      savia.localRecords?.subscribe?.((status) => {
        setRevision((n) => n + 1);
        if (status) {
          setSyncAttention(status.conflicts + status.errors > 0);
          if (status.pending === 0 || status.conflicts + status.errors > 0)
            setNotice((current) =>
              current ===
              "Guardado en este dispositivo. Pendiente de sincronización."
                ? ""
                : current,
            );
        }
      }),
    [savia],
  );
  const filtered = useMemo(() => {
    const normalize = (value: string) =>
      value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("es");
    const needle = normalize(query.trim());
    return records.filter(
      (record) =>
        config.matches(record, filter, asOf) &&
        (!stage || record.stage === stage) &&
        (!needle ||
          (config.searchableFields ?? ["name", "owner"]).some((key) =>
            normalize(text(record[key])).includes(needle),
          )),
    );
  }, [records, query, filter, stage, asOf, config]);
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  function goToPage(target: number) {
    focusNewPage.current = cards;
    setPage(target);
  }
  const currentPage = Math.min(page, pages);
  useLayoutEffect(() => {
    if (!focusNewPage.current) return;
    focusNewPage.current = false;
    phoneList.current?.focus({ preventScroll: true });
    phoneList.current?.scrollIntoView?.({ block: "start" });
  }, [currentPage]);
  const visible = filtered.slice((currentPage - 1) * 20, currentPage * 20);
  const metrics = config.metrics(records, asOf);
  const metricSummary = (
    <dl
      className="iw-metrics"
      aria-label={t("Resumen de la colección")}
      aria-busy={loading}
    >
      {metrics.map((metric) => (
        <div key={metric.label}>
          <dt>{metric.label}</dt>
          <dd>
            {loading || error ? "—" : metric.value}
            <small>{metric.detail}</small>
          </dd>
        </div>
      ))}
    </dl>
  );
  const stageFilter = (
    <label className="iw-stage-filter">
      <span className={phone ? undefined : "iw-sr-only"}>
        {t("Filtrar por etapa")}
      </span>
      <select
        value={stage}
        onChange={(event) => {
          setStage(event.target.value);
          setPage(1);
        }}
      >
        <option value="">{t("Todas las etapas")}</option>
        {config.stages.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
  const listActions = (
    <>
      <button
        aria-label={t("Actualizar lista")}
        disabled={loading || !!editor}
        onClick={() => setRevision((value) => value + 1)}
      >
        {t("Actualizar")}
      </button>
      <button
        disabled={loading || !!error || !filtered.length}
        onClick={exportCsv}
      >
        {t("Exportar CSV")}
      </button>
    </>
  );
  function close() {
    setEditor(null);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }
  async function openEditor(record: WorkRecord | null) {
    setNotice("");
    if (!savia.ui) {
      setEditor({ record });
      return;
    }
    setEditor({ record });
    try {
      const result = await savia.ui.openPanel({
        view: "record-editor",
        title: config.singular,
        params: record ? { recordId: record.id } : {},
      });
      if (result.status === "saved") {
        setRevision((n) => n + 1);
        setNotice(
          result.persistence === "local"
            ? "Guardado en este dispositivo. Pendiente de sincronización."
            : "Cambios guardados.",
        );
      }
    } catch (cause) {
      setNotice(errorMessage(cause));
    } finally {
      close();
    }
  }
  function exportCsv() {
    const blob = new Blob(
      [csv([config.exportHeaders, ...filtered.map(config.exportRow)])],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download = `${config.object}-${asOf}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section
      ref={workbench}
      className="iw-workbench"
      data-density={width !== null && width < 1100 ? "compact" : "wide"}
      aria-label={config.title}
    >
      <header className="iw-heading">
        <div>
          {config.ui?.contextLabel && (
            <p className="iw-context">{t(config.ui.contextLabel)}</p>
          )}
          <h1>{config.title}</h1>
          <p>{config.description}</p>
        </div>
        <button
          className="iw-primary"
          disabled={loading || !!error || !!editor}
          onClick={(event) => {
            opener.current = event.currentTarget;
            setNotice("");
            void openEditor(null);
          }}
        >
          {config.createLabel}
        </button>
      </header>
      <div className="iw-announcements" aria-live="polite">
        {notice && <p className="iw-notice">{t(notice)}</p>}
        {syncAttention && (
          <p role="status" className="iw-notice">
            {t("Revisa la sincronización: hay cambios que requieren atención.")}
          </p>
        )}
      </div>
      {error && (
        <div className="iw-error" role="alert">
          <strong>{t("No se pudo cargar la lista.")} </strong>
          <p>{error}</p>
          <button onClick={() => setRevision((value) => value + 1)}>
            {t("Reintentar")}{" "}
          </button>
        </div>
      )}
      {phone && metrics.length > 0 ? (
        <details className="iw-phone-summary">
          <summary>{t("Resumen de la colección")}</summary>
          {metricSummary}
        </details>
      ) : (
        metricSummary
      )}
      <div className="iw-layout">
        <div className="iw-list">
          {!phone && (
            <nav className="iw-filters" aria-label={t("Prioridad")}>
              {config.filters.map((item) => (
                <button
                  key={item.value}
                  aria-pressed={filter === item.value}
                  onClick={() => {
                    setFilter(item.value);
                    setPage(1);
                  }}
                >
                  {item.label}
                  <span>
                    {loading || error
                      ? "—"
                      : records.filter((record) =>
                          config.matches(record, item.value, asOf),
                        ).length}
                  </span>
                </button>
              ))}
            </nav>
          )}
          <div className="iw-toolbar">
            <label className="iw-search">
              <span className={phone ? undefined : "iw-sr-only"}>
                {t("Buscar registros")}{" "}
              </span>
              <input
                type="search"
                placeholder={t(
                  config.ui?.searchPlaceholder ?? "Search records…",
                )}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </label>
            {!phone && (
              <>
                {stageFilter}
                {listActions}
              </>
            )}
          </div>
          {phone && (
            <div className="iw-phone-list-options">
              {(config.filters.length > 1 || config.stages.length > 0) && (
                <details>
                  <summary>
                    {t("Filtros")}
                    {(filter !== "all" || stage) && (
                      <span className="iw-filter-active">{t("Activos")}</span>
                    )}
                  </summary>
                  <div className="iw-phone-filter-fields">
                    {config.filters.length > 1 && (
                      <label>
                        <span>{t("Mostrar")}</span>
                        <select
                          value={filter}
                          onChange={(event) => {
                            setFilter(event.target.value);
                            setPage(1);
                          }}
                        >
                          {config.filters.map((item) => (
                            <option key={item.value} value={item.value}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {config.stages.length > 0 && stageFilter}
                  </div>
                </details>
              )}
              <details>
                <summary>{t("Opciones")}</summary>
                <div className="iw-phone-list-actions">{listActions}</div>
              </details>
            </div>
          )}
          {loading && !records.length ? (
            <div className="iw-loading" role="status">
              <p>{t("Cargando registros…")} </p>
              {[0, 1, 2, 3].map((row) => (
                <div key={row} />
              ))}
            </div>
          ) : (
            !error && (
              <>
                {!filtered.length ? (
                  <div className="iw-empty">
                    <h2>
                      {records.length
                        ? t("No hay coincidencias")
                        : t("Tu gestión de %{title} empieza aquí", {
                            title: config.title.toLowerCase(),
                          })}
                    </h2>
                    <p>
                      {records.length
                        ? t(
                            "Prueba otra búsqueda o elimina los filtros para ver más registros.",
                          )
                        : t(
                            "Crea el primer registro para organizar vencimientos, responsables y próximas acciones.",
                          )}
                    </p>
                    {records.length > 0 && (
                      <button
                        onClick={() => {
                          setQuery("");
                          setFilter("all");
                          setStage("");
                          setPage(1);
                        }}
                      >
                        {t("Limpiar filtros")}{" "}
                      </button>
                    )}
                  </div>
                ) : cards ? (
                  <ul
                    ref={phoneList}
                    tabIndex={-1}
                    className={
                      phone
                        ? "iw-record-cards"
                        : "iw-record-cards iw-adaptive-cards"
                    }
                    aria-label={t("Lista de registros")}
                  >
                    {visible.map((record) => (
                      <li key={record.id}>
                        {config.columns[0] && (
                          <div className="iw-record-title">
                            {config.columns[0].render(record, asOf)}
                          </div>
                        )}
                        {config.columns.length > 1 && (
                          <dl>
                            {config.columns.slice(1).map((column) => (
                              <div key={column.key}>
                                <dt>{column.label}</dt>
                                <dd>{column.render(record, asOf)}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                        <button
                          aria-label={t("Gestionar %{name}", {
                            name: text(record.name),
                          })}
                          disabled={!!editor}
                          onClick={(event) => {
                            opener.current = event.currentTarget;
                            setNotice("");
                            void openEditor(record);
                          }}
                        >
                          {t("Gestionar")}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div
                    className="iw-table-scroll"
                    tabIndex={0}
                    role="region"
                    aria-label={t("Lista de registros")}
                  >
                    <table>
                      <caption className="iw-sr-only">
                        {config.title}: {filtered.length}{" "}
                        {t("registros encontrados")}{" "}
                      </caption>
                      <thead>
                        <tr>
                          {config.columns.map((column) => (
                            <th
                              key={column.key}
                              scope="col"
                              className={
                                column.numeric ? "iw-numeric" : undefined
                              }
                            >
                              {column.label}
                            </th>
                          ))}
                          <th scope="col">
                            <span className="iw-sr-only">{t("Acciones")} </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((record) => (
                          <tr
                            key={record.id}
                            data-selected={editor?.record?.id === record.id}
                          >
                            {config.columns.map((column) => (
                              <td
                                key={column.key}
                                data-label={column.label}
                                className={
                                  column.numeric ? "iw-numeric" : undefined
                                }
                              >
                                {column.render(record, asOf)}
                              </td>
                            ))}
                            <td>
                              <button
                                aria-label={t("Gestionar %{name}", {
                                  name: text(record.name),
                                })}
                                disabled={!!editor}
                                onClick={(event) => {
                                  opener.current = event.currentTarget;
                                  setNotice("");
                                  void openEditor(record);
                                }}
                              >
                                {t("Gestionar")}{" "}
                                <span aria-hidden="true">↗</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <footer className="iw-pagination">
                  <span>
                    {filtered.length}{" "}
                    {filtered.length === 1 ? t("registro") : t("registros")} ·{" "}
                    {config.footerNote ?? t("Values")}
                  </span>
                  <div>
                    <button
                      aria-label={t("Página anterior")}
                      disabled={currentPage <= 1}
                      onClick={() => goToPage(currentPage - 1)}
                    >
                      {t("Anterior")}{" "}
                    </button>
                    <span>
                      {currentPage} / {pages}
                    </span>
                    <button
                      aria-label={t("Página siguiente")}
                      disabled={currentPage >= pages}
                      onClick={() => goToPage(currentPage + 1)}
                    >
                      {t("Siguiente")}{" "}
                    </button>
                  </div>
                </footer>
              </>
            )
          )}
        </div>
        {editor && !savia.ui && (
          <RecordEditor
            key={editor.record?.id ?? "new"}
            config={config}
            savia={savia}
            record={editor.record}
            onClose={close}
            onSaved={() => {
              close();
              setNotice("Cambios guardados.");
              setRevision((value) => value + 1);
            }}
          />
        )}
      </div>
    </section>
  );
}
