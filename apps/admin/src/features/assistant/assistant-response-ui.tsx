import { createContext, useContext, type ComponentProps } from "react";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAppLocale, useMessages, intlLocale } from "@/i18n/core";
import Markdown, { type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BarChart3, Table as TableIcon, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

type TablePresentation = {
  title: string;
  description?: string;
  kind: "table";
  columns: string[];
  rows: Array<Array<string | number | null>>;
};

type ChartPresentation = {
  title: string;
  description?: string;
  kind: "bar" | "line";
  valueLabel: string;
  series: Array<{ label: string; value: number }>;
};

export type AssistantPresentation = TablePresentation | ChartPresentation;

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textValue(value: unknown, maximumLength: number): string | null {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maximumLength
    ? value.trim()
    : null;
}

function cellValue(value: unknown): string | number | null {
  if (value === null) return null;
  if (typeof value === "string" && value.length <= 160) return value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function tablePresentation(
  value: Record<string, unknown>,
): TablePresentation | null {
  const visualization = objectValue(value.visualization);
  const title = textValue(value.title, 120);
  if (!visualization || !title || visualization.kind !== "table") return null;

  const columns = Array.isArray(visualization.columns)
    ? visualization.columns.map((column) => textValue(column, 80))
    : [];
  const rows = Array.isArray(visualization.rows) ? visualization.rows : [];
  if (
    columns.length === 0 ||
    columns.length > 6 ||
    columns.some((column) => column === null) ||
    rows.length === 0 ||
    rows.length > 50
  ) {
    return null;
  }

  const parsedRows = rows.map((row) => {
    if (!Array.isArray(row) || row.length !== columns.length) return null;
    const parsed = row.map(cellValue);
    return parsed.some((cell, index) => row[index] !== null && cell === null)
      ? null
      : parsed;
  });
  if (parsedRows.some((row) => row === null)) return null;

  const description =
    value.description === undefined
      ? undefined
      : textValue(value.description, 240);
  if (description === null) return null;

  return {
    title,
    description,
    kind: "table",
    columns: columns as string[],
    rows: parsedRows as Array<Array<string | number | null>>,
  };
}

function chartPresentation(
  value: Record<string, unknown>,
): ChartPresentation | null {
  const visualization = objectValue(value.visualization);
  const title = textValue(value.title, 120);
  if (
    !visualization ||
    !title ||
    (visualization.kind !== "bar" && visualization.kind !== "line")
  ) {
    return null;
  }

  const valueLabel = textValue(visualization.valueLabel, 80);
  const series = Array.isArray(visualization.series)
    ? visualization.series
    : [];
  if (!valueLabel || series.length === 0 || series.length > 12) return null;

  const parsedSeries = series.map((point) => {
    const item = objectValue(point);
    const label = item ? textValue(item.label, 80) : null;
    return label &&
      item &&
      typeof item.value === "number" &&
      Number.isFinite(item.value)
      ? { label, value: item.value }
      : null;
  });
  if (parsedSeries.some((point) => point === null)) return null;

  const description =
    value.description === undefined
      ? undefined
      : textValue(value.description, 240);
  if (description === null) return null;

  return {
    title,
    description,
    kind: visualization.kind,
    valueLabel,
    series: parsedSeries as Array<{ label: string; value: number }>,
  };
}

export function presentationFrom(value: unknown): AssistantPresentation | null {
  const record = objectValue(value);
  if (!record) return null;
  const direct = tablePresentation(record) ?? chartPresentation(record);
  if (direct) return direct;
  if (record.output && typeof record.output === "object") {
    const fromOutput = presentationFrom(record.output);
    if (fromOutput) return fromOutput;
  }
  if (record.input && typeof record.input === "object") {
    const fromInput = presentationFrom(record.input);
    if (fromInput) return fromInput;
  }
  return null;
}

const presentationMessages = {
  row: ["1 fila", "1 row", "1 linha"],
  rows: ["%{count} filas", "%{count} rows", "%{count} linhas"],
  bar: ["Gráfico de barras", "Bar chart", "Gráfico de barras"],
  line: ["Tendencia", "Trend", "Tendência"],
} as const;

function formatCell(
  value: string | number | null,
  numbers: Intl.NumberFormat,
): string {
  return value === null
    ? "—"
    : typeof value === "number"
      ? numbers.format(value)
      : value;
}

type MarkdownElement = NonNullable<ExtraProps["node"]>;
const MarkdownLabels = createContext<ReadonlyMap<
  MarkdownElement,
  string
> | null>(null);

function elements(parent: MarkdownElement | undefined, tag: string) {
  return (
    parent?.children.filter(
      (node): node is MarkdownElement =>
        node.type === "element" && node.tagName === tag,
    ) ?? []
  );
}

function headerText(element: MarkdownElement): string {
  return element.children
    .map((child) =>
      child.type === "text"
        ? child.value
        : child.type === "element"
          ? headerText(child)
          : "",
    )
    .join("");
}

// React Markdown passes the corresponding source node to every cell. Keep
// rich content in the cell and repeat only the plain text of its column name.
function markdownLabels(table: MarkdownElement) {
  const [head] = elements(table, "thead");
  const [row] = elements(head, "tr");
  const columns = elements(row, "th").map((th) => headerText(th).trim());
  const labels = new Map<MarkdownElement, string>();
  for (const body of elements(table, "tbody")) {
    for (const record of elements(body, "tr")) {
      elements(record, "td").forEach((cell, index) => {
        if (columns[index]) labels.set(cell, columns[index]);
      });
    }
  }
  return labels;
}

function MarkdownTable({
  className,
  node,
  ...props
}: ComponentProps<"table"> & ExtraProps) {
  const mobile = useIsMobile();
  return (
    <div className="my-3.5 w-full min-w-0 overflow-hidden rounded-xl border border-border/70 bg-card/40 shadow-2xs">
      <MarkdownLabels.Provider
        value={mobile && node ? markdownLabels(node) : null}
      >
        <Table
          stackOnMobile={mobile}
          data-label-first-column={mobile || undefined}
          className={cn(
            "border-collapse text-left",
            !mobile && "min-w-max",
            className,
          )}
          {...props}
        />
      </MarkdownLabels.Provider>
    </div>
  );
}

function MarkdownCell({ children, node }: ComponentProps<"td"> & ExtraProps) {
  const labels = useContext(MarkdownLabels);
  return (
    <TableCell
      className={
        labels
          ? "text-foreground/90"
          : "border-b border-border/40 px-3.5 py-2 align-middle text-sm whitespace-normal text-foreground/90 last:border-b-0"
      }
      mobileLabel={node && labels?.get(node)}
    >
      {children}
    </TableCell>
  );
}

export function AssistantMarkdown({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
        p: ({ children }) => (
          <p className="mb-2.5 leading-relaxed last:mb-0">{children}</p>
        ),
        strong: ({ children }) => (
          <strong className="font-semibold text-foreground">{children}</strong>
        ),
        ul: ({ children }) => (
          <ul className="my-2.5 list-disc space-y-1.5 pl-5">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="my-2.5 list-decimal space-y-1.5 pl-5">{children}</ol>
        ),
        a: ({ children, href }) => (
          <a
            className="font-medium text-primary underline underline-offset-4 transition-opacity hover:opacity-80"
            href={href}
            rel="noreferrer"
            target="_blank"
          >
            {children}
          </a>
        ),
        table: MarkdownTable,
        tr: ({ children }) => (
          <TableRow className="border-0">{children}</TableRow>
        ),
        tbody: ({ children }) => <TableBody>{children}</TableBody>,
        thead: ({ children }) => (
          <thead className="border-b border-border/80 bg-muted/60 text-xs font-semibold uppercase tracking-wider text-foreground">
            {children}
          </thead>
        ),
        th: ({ children }) => (
          <th className="border-b px-3.5 py-2.5 text-xs font-semibold text-foreground">
            {children}
          </th>
        ),
        td: MarkdownCell,
        code: ({ children }) => (
          <code className="rounded-md border border-border/50 bg-muted/80 px-1.5 py-0.5 font-mono text-xs text-primary">
            {children}
          </code>
        ),
      }}
    >
      {text}
    </Markdown>
  );
}

function chartDescription(
  presentation: ChartPresentation,
  numbers: Intl.NumberFormat,
): string {
  const values = presentation.series
    .map(({ label, value }) => `${label} ${formatCell(value, numbers)}`)
    .join(", ");
  return `${presentation.title}. ${presentation.valueLabel}: ${values}.`;
}

function ChartGraphic({
  presentation,
  mobile,
  numbers,
}: {
  presentation: ChartPresentation;
  mobile: boolean;
  numbers: Intl.NumberFormat;
}) {
  const { kind, series } = presentation;
  const values = series.map((point) => point.value);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const range = maximum - minimum || 1;
  if (mobile && kind === "bar") {
    const zero = (-minimum / range) * 100;
    return (
      <dl className="space-y-4">
        {series.map(({ label, value }, index) => {
          const end = ((value - minimum) / range) * 100;
          return (
            <div
              key={index}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[0.9375rem]"
            >
              <dt className="min-w-0 flex-1 basis-32">{label}</dt>
              <dd className="contents">
                <span className="font-semibold tabular-nums">
                  {numbers.format(value)}
                </span>
                <svg
                  aria-hidden="true"
                  className="h-2.5 w-full rounded-sm bg-muted"
                  viewBox="0 0 100 10"
                  preserveAspectRatio="none"
                >
                  <rect
                    className="fill-primary"
                    x={Math.min(zero, end)}
                    y={0}
                    height={10}
                    width={Math.abs(end - zero)}
                  />
                  <line
                    className="stroke-muted-foreground"
                    x1={zero}
                    x2={zero}
                    y1={0}
                    y2={10}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </dd>
            </div>
          );
        })}
      </dl>
    );
  }
  const baseline = 112 - ((0 - minimum) / range) * 96;
  const x = (index: number) =>
    mobile
      ? ((index + 0.5) / series.length) * 300
      : (index / Math.max(1, series.length - 1)) * 300;
  const y = (value: number) => 112 - ((value - minimum) / range) * 96;
  const points = series
    .map((point, index) => `${x(index)},${y(point.value)}`)
    .join(" ");

  return (
    <svg
      aria-label={
        mobile ? presentation.title : chartDescription(presentation, numbers)
      }
      className="h-36 w-full overflow-visible"
      preserveAspectRatio="none"
      role="img"
      viewBox="0 0 300 144"
    >
      <line
        className="stroke-border/50"
        x1="0"
        x2="300"
        y1={baseline}
        y2={baseline}
      />
      {kind === "line" ? (
        <>
          <polyline
            className="fill-none stroke-primary"
            points={points}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="3"
          />
          {series.map((point, index) => (
            <circle
              className="fill-primary"
              cx={x(index)}
              cy={y(point.value)}
              key={`${point.label}-${index}`}
              r="3"
            />
          ))}
        </>
      ) : (
        series.map((point, index) => {
          const width = Math.min(28, 220 / series.length);
          const top = Math.min(y(point.value), baseline);
          return (
            <g key={`${point.label}-${index}`}>
              <rect
                className="fill-primary transition-all hover:opacity-85"
                height={Math.abs(baseline - y(point.value))}
                rx="3"
                width={width}
                x={x(index) - width / 2}
                y={top}
              />
              <text
                className="fill-foreground text-[8px] font-semibold"
                textAnchor="middle"
                x={x(index)}
                y={Math.max(10, top - 3)}
              >
                {numbers.format(point.value)}
              </text>
            </g>
          );
        })
      )}
      {!mobile &&
        series.map((point, index) => (
          <text
            className="fill-muted-foreground text-[9px]"
            key={`${point.label}-${index}`}
            textAnchor="middle"
            x={x(index)}
            y="137"
          >
            {point.label}
          </text>
        ))}
    </svg>
  );
}

export function AssistantPresentationCard({
  presentation,
}: {
  presentation: AssistantPresentation;
}) {
  const { title, description } = presentation;
  const t = useMessages(presentationMessages);
  const numbers = new Intl.NumberFormat(intlLocale(useAppLocale()), {
    maximumFractionDigits: 2,
  });
  const mobile = useIsMobile();
  return (
    <section
      className="mt-3.5 min-w-0 overflow-hidden rounded-xl [overflow-wrap:anywhere] border border-border/70 bg-card/60 shadow-2xs backdrop-blur-xs"
      data-testid="assistant-presentation"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          {presentation.kind === "table" ? (
            <TableIcon className="size-4 shrink-0 text-primary" />
          ) : presentation.kind === "line" ? (
            <TrendingUp className="size-4 shrink-0 text-primary" />
          ) : (
            <BarChart3 className="size-4 shrink-0 text-primary" />
          )}
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              {title}
            </h3>
            {description ? (
              <p className="text-sm text-muted-foreground">{description}</p>
            ) : null}
          </div>
        </div>
        <span className="rounded-md border border-border/40 bg-background/60 px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {presentation.kind === "table"
            ? presentation.rows.length === 1
              ? t("row")
              : t("rows", { count: presentation.rows.length })
            : t(presentation.kind)}
        </span>
      </header>
      {presentation.kind === "table" ? (
        <Table
          stackOnMobile={mobile}
          data-label-first-column={mobile || undefined}
          aria-label={title}
          className={mobile ? "text-left" : "min-w-max text-left"}
        >
          <TableHeader className="border-b border-border/60 bg-muted/40 text-xs font-medium text-muted-foreground">
            <TableRow>
              {presentation.columns.map((column) => (
                <TableHead
                  className="px-3.5 py-2 font-medium"
                  key={column}
                  scope="col"
                >
                  {column}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {presentation.rows.map((row, rowIndex) => (
              <TableRow
                className="border-b border-border/30 transition-colors last:border-b-0 hover:bg-muted/20"
                key={rowIndex}
              >
                {row.map((cell, cellIndex) => (
                  <TableCell
                    mobileLabel={presentation.columns[cellIndex]}
                    className={cn(
                      "px-3.5 py-2",
                      typeof cell === "number" &&
                        (mobile ? "tabular-nums" : "text-right font-mono"),
                    )}
                    key={`${rowIndex}-${cellIndex}`}
                  >
                    {formatCell(cell, numbers)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <figure
          className="px-3 pt-3 pb-3"
          aria-label={mobile ? title : undefined}
        >
          <figcaption
            className={
              mobile
                ? "mb-2 text-sm font-medium text-muted-foreground"
                : "sr-only"
            }
          >
            {mobile
              ? presentation.valueLabel
              : chartDescription(presentation, numbers)}
          </figcaption>
          <ChartGraphic
            presentation={presentation}
            mobile={mobile}
            numbers={numbers}
          />
          {mobile && presentation.kind === "line" && (
            <dl className="divide-y">
              {presentation.series.map(({ label, value }, index) => (
                <div
                  key={index}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-[0.9375rem]"
                >
                  <dt className="min-w-0 flex-1 basis-32">{label}</dt>
                  <dd className="font-semibold tabular-nums">
                    {numbers.format(value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </figure>
      )}
    </section>
  );
}
