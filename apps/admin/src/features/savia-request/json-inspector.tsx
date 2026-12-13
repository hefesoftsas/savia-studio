import { useMemo, useState } from "react";
import { ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function JsonInspector({
  label,
  value,
}: {
  label: string;
  value: unknown;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 text-sm">
      <button
        type="button"
        aria-expanded={open}
        className="group inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded text-left text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronRight
          aria-hidden
          className="size-4 transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
        />
        {label}
      </button>
      {open && <JsonContents value={value} />}
    </div>
  );
}

function JsonContents({ value }: { value: unknown }) {
  const [query, setQuery] = useState("");
  const [feedback, setFeedback] = useState("");
  const [raw, setRaw] = useState(false);
  const [page, setPage] = useState(0);
  const term = query.trim().toLowerCase();
  const lines = useMemo(
    () => (raw || term ? stringify(value).split("\n") : []),
    [value, raw, Boolean(term)],
  );
  const matches = useMemo(() => {
    const indexes: number[] = [];
    if (term)
      lines.forEach((line, index) => {
        if (line.toLowerCase().includes(term)) indexes.push(index);
      });
    return indexes;
  }, [lines, term]);
  const count = term ? matches.length : lines.length;
  const size = 100;
  const start = Math.min(page, Math.max(0, Math.ceil(count / size) - 1)) * size;
  const visible = term
    ? matches
        .slice(start, start + size)
        .map((index) => `${index + 1}  ${lines[index]}`)
    : lines.slice(start, start + size);
  async function copy() {
    try {
      await navigator.clipboard.writeText(stringify(value));
      setFeedback("JSON completo copiado.");
    } catch {
      setFeedback("No se pudo copiar. Selecciona el texto manualmente.");
    }
  }
  return (
    <div className="mb-2 min-w-0 space-y-2 rounded-md border bg-muted/20 p-2">
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-32 flex-1"
          type="search"
          aria-label="Buscar en JSON"
          placeholder="Buscar clave o valor"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
            setFeedback("");
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={raw}
          disabled={Boolean(term)}
          onClick={() => {
            setRaw(!raw);
            setPage(0);
          }}
        >
          {raw ? "Ver árbol" : "Ver texto"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={copy}>
          <Copy aria-hidden="true" />
          Copiar JSON completo
        </Button>
      </div>
      <div role="status" className="text-xs text-muted-foreground">
        {term &&
          (matches.length
            ? `Líneas encontradas: ${matches.length}. `
            : "Sin coincidencias. ")}
        {feedback}
      </div>
      {count > size && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs tabular-nums">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!start}
            onClick={() => setPage(start / size - 1)}
          >
            Anterior
          </Button>
          <span>
            {start + 1}–{start + visible.length} de {count}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={start + size >= count}
            onClick={() => setPage(start / size + 1)}
          >
            Siguiente
          </Button>
        </div>
      )}
      {!raw && !term ? (
        <div
          aria-label="Estructura JSON"
          className="max-h-96 overflow-auto rounded bg-background p-3 font-mono text-xs [overflow-wrap:anywhere]"
        >
          <JsonNode value={value} />
        </div>
      ) : count ? (
        <pre
          key={start}
          className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-background p-3 text-xs [overflow-wrap:anywhere]"
          tabIndex={0}
        >
          {visible.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}

function JsonNode({ value, name }: { value: unknown; name?: string }) {
  const key =
    name === undefined ? null : (
      <span className="text-sky-700 dark:text-sky-300">
        {JSON.stringify(name)}:{" "}
      </span>
    );
  if (value !== null && typeof value === "object")
    return <Branch label={key} value={value} />;
  return (
    <span>
      {key}
      <Primitive value={value} />
    </span>
  );
}

function Branch({ label, value }: { label: React.ReactNode; value: object }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(100);
  const kind = Array.isArray(value) ? "array" : "object";
  const keys = useMemo(() => Object.keys(value), [value]);
  const count = keys.length;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="cursor-pointer text-left"
        onClick={() => setOpen((current) => !current)}
      >
        {label}
        {kind === "array" ? "[" : "{"}
        <span className="ml-1 text-muted-foreground">
          {count}{" "}
          {count === 1
            ? kind === "array"
              ? "elemento"
              : "propiedad"
            : kind === "array"
              ? "elementos"
              : "propiedades"}
        </span>
        {kind === "array" ? "]" : "}"}
      </button>
      {open && (
        <ul className="mt-1 ml-4 border-l pl-3">
          {keys.slice(0, limit).map((key) => (
            <li key={key} className="py-0.5">
              <JsonNode
                name={key}
                value={(value as Record<string, unknown>)[key]}
              />
            </li>
          ))}
          {count > limit && (
            <li>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={() => setLimit((value) => value + 100)}
              >
                Mostrar más ({count - limit} pendientes)
              </Button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function Primitive({ value }: { value: unknown }) {
  if (typeof value === "string")
    return (
      <span className="text-emerald-700 dark:text-emerald-300">
        {JSON.stringify(value)}
      </span>
    );
  if (typeof value === "number" || typeof value === "boolean")
    return (
      <span className="text-amber-700 dark:text-amber-300">
        {String(value)}
      </span>
    );
  return (
    <span className="text-muted-foreground">
      {value === null ? "null" : "undefined"}
    </span>
  );
}

function stringify(value: unknown) {
  try {
    const json = JSON.stringify(value, null, 2);
    return json === undefined ? String(value) : json;
  } catch {
    return "[No se pudo serializar el valor como JSON]";
  }
}
