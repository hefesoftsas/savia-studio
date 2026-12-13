import { useMessages } from "@/i18n/core";
import { dashboardMessages } from "@/i18n/locales/dashboard";
import type { DashboardWidget } from "@savia/studio-shared/dashboard-layout";
import type { KeyboardEvent } from "react";
import "./dashboard-visual.css";

type DashboardRow = Record<string, unknown>;

export type DashboardAggregate = {
  dimension: string;
  value: number | null;
  secondary?: number | null;
  count: number;
};

/** Groups records by the configured dimension and computes finite numeric values. */
export function aggregateRows(
  widget: DashboardWidget,
  rows: DashboardRow[],
): DashboardAggregate[] {
  const groups = new Map<
    string,
    { values: number[]; secondary: number[]; count: number }
  >();
  if (widget.kind === "kpi") {
    const values = rows
      .map((row) => finiteNumber(row[widget.measure]))
      .filter(isNumber);
    const secondary = rows
      .map((row) => finiteNumber(row[widget.secondary]))
      .filter(isNumber);
    return [
      {
        dimension: "",
        value: aggregate(values, widget.aggregate, rows.length),
        ...(secondary.length
          ? { secondary: aggregate(secondary, widget.aggregate, rows.length) }
          : {}),
        count: rows.length,
      },
    ];
  }
  for (const row of rows) {
    const dimension = dimensionLabel(row[widget.dimension]);
    let group = groups.get(dimension);
    if (!group) {
      group = { values: [], secondary: [], count: 0 };
      groups.set(dimension, group);
    }
    group.count += 1;
    const value = finiteNumber(row[widget.measure]);
    if (value !== null) group.values.push(value);
    const secondary = finiteNumber(row[widget.secondary]);
    if (secondary !== null) group.secondary.push(secondary);
  }

  return [...groups.entries()].map(([dimension, group]) => ({
    dimension,
    value: aggregate(group.values, widget.aggregate, group.count),
    ...(widget.secondary && group.secondary.length
      ? { secondary: aggregate(group.secondary, widget.aggregate, group.count) }
      : {}),
    count: group.count,
  }));
}

export function DashboardVisual({
  widget,
  rows,
  onSelect,
}: {
  widget: DashboardWidget;
  rows: DashboardRow[];
  onSelect: (value: string) => void;
}) {
  const t = useMessages(dashboardMessages);
  const color = `dashboard-visual--${widget.color}`;
  const allValue = aggregate(
    rows.map((row) => finiteNumber(row[widget.measure])).filter(isNumber),
    widget.aggregate,
    rows.length,
  );
  const groups = aggregateRows(widget, rows);

  if (
    ["donut", "funnel", "stacked"].includes(widget.kind) &&
    groups.some((g) => (g.value ?? 0) < 0 || (g.secondary ?? 0) < 0)
  )
    return (
      <p role="status">
        {t(
          "Hay valores negativos. Usa barras, línea o tabla para compararlos.",
        )}
      </p>
    );
  if (
    ["line", "bars", "donut", "funnel"].includes(widget.kind) &&
    groups.length > 40
  )
    return (
      <p role="status">
        {t("Más de 40 categorías. Aplica un filtro o elige una tabla.")}
      </p>
    );
  return (
    <section className={`dashboard-visual ${color}`} aria-label={widget.title}>
      {widget.kind === "kpi" ? (
        <button
          className="dashboard-visual__kpi"
          type="button"
          onClick={() => onSelect("")}
          aria-label={t("%{value0}: %{value1}. Ver todos los registros", {
            value0: String(widget.title),
            value1: String(formatValue(allValue, widget.format)),
          })}
        >
          <span className="dashboard-visual__kpi-value">
            {formatValue(allValue, widget.format)}
          </span>
          <span className="dashboard-visual__caption">
            {rows.length} {t("registros")}
          </span>
        </button>
      ) : rows.length === 0 ? (
        <p className="dashboard-visual__empty" role="status">
          {t("Sin datos para mostrar")}
        </p>
      ) : widget.kind === "scatter" ? (
        <Scatter widget={widget} rows={rows} onSelect={onSelect} />
      ) : widget.kind === "table" ? (
        <Table widget={widget} groups={groups} onSelect={onSelect} />
      ) : widget.kind === "donut" ? (
        <Donut widget={widget} groups={groups} onSelect={onSelect} />
      ) : widget.kind === "stacked" ? (
        <Stacked widget={widget} groups={groups} onSelect={onSelect} />
      ) : widget.kind === "funnel" ? (
        <Funnel widget={widget} groups={groups} onSelect={onSelect} />
      ) : (
        <Bars
          widget={widget}
          groups={groups}
          onSelect={onSelect}
          line={widget.kind === "line"}
        />
      )}
    </section>
  );
}

function Bars({
  widget,
  groups,
  onSelect,
  line,
}: {
  widget: DashboardWidget;
  groups: DashboardAggregate[];
  onSelect: (value: string) => void;
  line: boolean;
}) {
  const t = useMessages(dashboardMessages);
  const visible = groups.filter(
    (item): item is DashboardAggregate & { value: number } =>
      item.value !== null,
  );
  const monthly =
    line && visible.every((g) => /^\d{4}-(0[1-9]|1[0-2])$/.test(g.dimension));
  if (monthly) visible.sort((a, b) => a.dimension.localeCompare(b.dimension));
  const values = visible.map((item) => item.value);
  const last = visible.at(-1),
    previous = visible.at(-2);
  const serial = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5));
  const adjacent =
    monthly &&
    last &&
    previous &&
    serial(last.dimension) - serial(previous.dimension) === 1;
  const bounds = chartBounds(values);
  const zeroY = mapY(0, bounds.min, bounds.max);
  const points = visible.map((item, index) => ({
    ...item,
    x:
      visible.length === 1
        ? 180
        : 44 + index * (272 / Math.max(1, visible.length - 1)),
    y: mapY(item.value, bounds.min, bounds.max),
  }));
  if (!points.length)
    return (
      <p className="dashboard-visual__empty" role="status">
        {t("No hay valores numéricos para mostrar")}
      </p>
    );
  return (
    <div className="dashboard-visual__chart-wrap">
      {adjacent && (
        <p className="db-comparison">
          {last.dimension} · {formatValue(last.value, widget.format)} ·{" "}
          {previous.value === 0
            ? t("Sin base")
            : new Intl.NumberFormat("es-CO", {
                style: "percent",
                signDisplay: "exceptZero",
                maximumFractionDigits: 1,
              }).format(
                (last.value - previous.value) / Math.abs(previous.value),
              )}{" "}
          {t("frente a")} {previous.dimension}
        </p>
      )}
      <svg
        className="dashboard-visual__chart"
        viewBox="0 0 360 190"
        role="group"
        aria-label={t(
          line ? "%{title}, gráfico de líneas" : "%{title}, gráfico de barras",
          { title: widget.title },
        )}
      >
        <line
          x1="34"
          x2="350"
          y1={zeroY}
          y2={zeroY}
          className="dashboard-visual__axis"
        />
        {line && points.length > 1 && (
          <polyline
            points={points.map((point) => `${point.x},${point.y}`).join(" ")}
            className="dashboard-visual__line"
          />
        )}
        {points.map((point, index) =>
          line ? (
            <ChartPoint
              key={point.dimension}
              x={point.x}
              y={point.y}
              label={`${point.dimension}: ${formatValue(point.value, widget.format)}`}
              onClick={() => onSelect(point.dimension)}
            />
          ) : (
            <g
              key={point.dimension}
              role="button"
              tabIndex={0}
              aria-label={t("%{value0}: %{value1}. Filtrar", {
                value0: String(point.dimension),
                value1: String(formatValue(point.value, widget.format)),
              })}
              onClick={() => onSelect(point.dimension)}
              onKeyDown={activate(() => onSelect(point.dimension))}
            >
              <rect
                x={36 + index * (308 / points.length)}
                y={Math.min(point.y, zeroY)}
                width={Math.max(8, 260 / points.length)}
                height={Math.max(2, Math.abs(zeroY - point.y))}
                rx="4"
                className="dashboard-visual__bar"
              />
              <text
                x={
                  36 +
                  index * (308 / points.length) +
                  Math.max(8, 260 / points.length) / 2
                }
                y="180"
                className="dashboard-visual__label"
                textAnchor="middle"
              >
                {index % Math.ceil(points.length / 5) === 0
                  ? truncate(point.dimension, 9)
                  : ""}
              </text>
              <title>{`${point.dimension}: ${formatValue(point.value, widget.format)}`}</title>
            </g>
          ),
        )}
        {line &&
          points
            .filter(
              (_, i) =>
                i === points.length - 1 ||
                (i % Math.ceil(points.length / 4) === 0 &&
                  i < points.length - 1),
            )
            .map((point) => (
              <text
                key={`${point.dimension}-label`}
                x={point.x}
                y="180"
                className="dashboard-visual__label"
                textAnchor="middle"
              >
                {truncate(point.dimension, 12)}
              </text>
            ))}
      </svg>
    </div>
  );
}

function ChartPoint({
  x,
  y,
  label,
  onClick,
}: {
  x: number;
  y: number;
  label: string;
  onClick: () => void;
}) {
  const t = useMessages(dashboardMessages);
  return (
    <circle
      cx={x}
      cy={y}
      r="7"
      className="dashboard-visual__point"
      role="button"
      tabIndex={0}
      aria-label={t("%{value0}. Filtrar", { value0: String(label) })}
      onClick={onClick}
      onKeyDown={activate(onClick)}
    >
      <title>{label}</title>
    </circle>
  );
}

function Donut({
  widget,
  groups,
  onSelect,
}: {
  widget: DashboardWidget;
  groups: DashboardAggregate[];
  onSelect: (value: string) => void;
}) {
  const t = useMessages(dashboardMessages);
  const total = groups.reduce(
    (sum, item) => sum + Math.abs(item.value ?? 0),
    0,
  );
  let offset = 0;
  const colors = [
    "var(--dashboard-accent)",
    "#78b8a4",
    "#e7b95e",
    "#a394d2",
    "#e48b76",
    "#77a8d4",
  ];
  return (
    <div className="dashboard-visual__donut-layout">
      <svg
        viewBox="0 0 120 120"
        className="dashboard-visual__donut"
        role="group"
        aria-label={t("%{value0}, distribución por categoría", {
          value0: String(widget.title),
        })}
      >
        <circle
          cx="60"
          cy="60"
          r="45"
          className="dashboard-visual__donut-base"
        />
        {total > 0 &&
          groups
            .filter((item) => item.value !== null)
            .map((item, index) => {
              const length = (Math.abs(item.value!) / total) * 283;
              const start = offset;
              offset += length;
              return (
                <circle
                  key={item.dimension}
                  cx="60"
                  cy="60"
                  r="45"
                  fill="none"
                  stroke={colors[index % colors.length]}
                  strokeWidth="18"
                  strokeDasharray={`${length} ${283 - length}`}
                  strokeDashoffset={-start}
                  transform="rotate(-90 60 60)"
                  className="dashboard-visual__donut-segment"
                  role="button"
                  tabIndex={0}
                  aria-label={t("%{value0}: %{value1}. Filtrar", {
                    value0: String(item.dimension),
                    value1: String(formatValue(item.value, widget.format)),
                  })}
                  onClick={() => onSelect(item.dimension)}
                  onKeyDown={activate(() => onSelect(item.dimension))}
                >
                  <title>{`${item.dimension}: ${formatValue(item.value, widget.format)}`}</title>
                </circle>
              );
            })}
      </svg>
      <ul className="dashboard-visual__legend">
        {groups.map((item, index) => (
          <li key={item.dimension}>
            <button type="button" onClick={() => onSelect(item.dimension)}>
              <i style={{ backgroundColor: colors[index % colors.length] }} />
              {item.dimension}
              <b>{formatValue(item.value, widget.format)}</b>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Table({
  widget,
  groups,
  onSelect,
}: {
  widget: DashboardWidget;
  groups: DashboardAggregate[];
  onSelect: (value: string) => void;
}) {
  return (
    <div className="dashboard-visual__table-wrap">
      <table className="dashboard-visual__table">
        <thead>
          <tr>
            <th scope="col">{widget.dimension}</th>
            <th scope="col">{widget.measure}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((item) => (
            <tr key={item.dimension}>
              <th scope="row">
                <button type="button" onClick={() => onSelect(item.dimension)}>
                  {item.dimension}
                </button>
              </th>
              <td>{formatValue(item.value, widget.format)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Stacked({
  widget,
  groups,
  onSelect,
}: {
  widget: DashboardWidget;
  groups: DashboardAggregate[];
  onSelect: (value: string) => void;
}) {
  const t = useMessages(dashboardMessages);
  const max = Math.max(
    1,
    ...groups.map(
      (item) => Math.abs(item.value ?? 0) + Math.abs(item.secondary ?? 0),
    ),
  );
  return (
    <div
      className="dashboard-visual__stacked"
      role="group"
      aria-label={t("%{value0}, barras apiladas", {
        value0: String(widget.title),
      })}
    >
      {groups.map((item) => {
        const first = (Math.abs(item.value ?? 0) / max) * 100;
        const second = (Math.abs(item.secondary ?? 0) / max) * 100;
        return (
          <button
            type="button"

            className="dashboard-visual__stack-row"
            key={item.dimension}
            onClick={() => onSelect(item.dimension)}
            aria-label={t("%{value0}: %{value1} y %{value2}. Filtrar", {
              value0: String(item.dimension),
              value1: String(formatValue(item.value, widget.format)),
              value2: String(
                formatValue(item.secondary ?? null, widget.format),
              ),
            })}
          >
            <span>{truncate(item.dimension, 22)}</span>
            <i>
              <b style={{ width: `${first}%` }} />
              <b style={{ width: `${second}%` }} />
            </i>
            <small>
              {formatValue(item.value, widget.format)} ·{" "}
              {formatValue(item.secondary ?? null, widget.format)}
            </small>
          </button>
        );
      })}
    </div>
  );
}

function Funnel({
  widget,
  groups,
  onSelect,
}: {
  widget: DashboardWidget;
  groups: DashboardAggregate[];
  onSelect: (value: string) => void;
}) {
  const t = useMessages(dashboardMessages);
  const max = Math.max(1, ...groups.map((item) => Math.abs(item.value ?? 0)));
  return (
    <div
      className="dashboard-visual__funnel"
      role="group"
      aria-label={t("%{value0}, embudo", { value0: String(widget.title) })}
    >
      {[...groups]
        .sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0))
        .map((item) => (
          <button
            type="button"

            key={item.dimension}
            onClick={() => onSelect(item.dimension)}
            aria-label={t("%{value0}: %{value1}. Filtrar", {
              value0: String(item.dimension),
              value1: String(formatValue(item.value, widget.format)),
            })}
          >
            <span>{item.dimension}</span>
            <i
              style={{
                width: `${Math.max(14, (Math.abs(item.value ?? 0) / max) * 100)}%`,
              }}
            />
            <b>{formatValue(item.value, widget.format)}</b>
          </button>
        ))}
    </div>
  );
}

function Scatter({
  widget,
  rows,
  onSelect,
}: {
  widget: DashboardWidget;
  rows: DashboardRow[];
  onSelect: (value: string) => void;
}) {
  const t = useMessages(dashboardMessages);
  const points = aggregateRows(widget, rows)
    .map((row, index) => ({
      x: row.value,
      y: row.secondary ?? null,
      label: row.dimension,
      index,
    }))
    .filter(
      (
        point,
      ): point is { x: number; y: number; label: string; index: number } =>
        point.x !== null && point.y !== null,
    );
  if (!points.length)
    return (
      <p className="dashboard-visual__empty" role="status">
        {t("No hay pares numéricos para mostrar")}
      </p>
    );
  const xs = chartBounds(points.map((point) => point.x));
  const ys = chartBounds(points.map((point) => point.y));
  return (
    <div className="dashboard-visual__chart-wrap">
      <svg
        className="dashboard-visual__chart"
        viewBox="0 0 360 190"
        role="group"
        aria-label={t("%{value0}, dispersión de %{value1} y %{value2}", {
          value0: String(widget.title),
          value1: String(widget.measure),
          value2: String(widget.secondary),
        })}
      >
        <line
          x1="34"
          x2="350"
          y1="160"
          y2="160"
          className="dashboard-visual__axis"
        />
        <line
          x1="34"
          x2="34"
          y1="12"
          y2="160"
          className="dashboard-visual__axis"
        />
        {points.map((point) => (
          <ChartPoint
            key={point.index}
            x={34 + ((point.x - xs.min) / (xs.max - xs.min || 1)) * 310}
            y={150 - ((point.y - ys.min) / (ys.max - ys.min || 1)) * 130}
            label={`${point.label}: ${formatValue(point.x, widget.format)}, ${formatValue(point.y, widget.format)}`}
            onClick={() => onSelect(point.label)}
          />
        ))}
      </svg>
      <div className="dashboard-visual__axis-labels">
        <span>{widget.measure}</span>
        <span>{widget.secondary}</span>
      </div>
    </div>
  );
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : null;
}
function isNumber(value: number | null): value is number {
  return value !== null;
}
export function dimensionLabel(value: unknown): string {
  return value == null || value === "" ? "Sin categoría" : String(value);
}
function aggregate(
  values: number[],
  kind: DashboardWidget["aggregate"],
  count: number,
): number | null {
  if (kind === "count") return count;
  if (!values.length) return null;
  if (kind === "sum") return values.reduce((sum, value) => sum + value, 0);
  if (kind === "avg") return average(values);
  if (kind === "min") return Math.min(...values);
  return Math.max(...values);
}
function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
export function formatValue(
  value: number | null,
  format: DashboardWidget["format"],
): string {
  if (value === null) return "—";
  if (!Number.isFinite(value)) return "—";
  if (format === "currency")
    return new Intl.NumberFormat("es-CO", {
      style: "currency",
      currency: "COP",
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(value);
  if (format === "percent")
    return new Intl.NumberFormat("es-CO", {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(value);
  return new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 }).format(
    value,
  );
}
function chartBounds(values: number[]): { min: number; max: number } {
  return { min: Math.min(0, ...values), max: Math.max(0, ...values, 1) };
}
function mapY(value: number, min: number, max: number): number {
  return 158 - ((value - min) / (max - min || 1)) * 130;
}
function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}
function activate(callback: () => void) {
  return (event: KeyboardEvent<SVGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      callback();
    }
  };
}
