import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
type Change = {
  path: string;
  before: unknown;
  after: unknown;
  kind: "added" | "removed" | "changed";
};

/** Renders a compact, accessible comparison of two JSON-compatible values. */
export function JsonDiff({
  before,
  after,
  checkContract = false,
}: {
  checkContract?: boolean;
  before: unknown;
  after: unknown;
}) {
  const [limit, setLimit] = useState(100);
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const changes = useMemo(() => {
    const rows: Change[] = [];
    collectChanges(before, after, "$", rows);
    return rows;
  }, [before, after]);

  const filtered = useMemo(
    () =>
      changes.filter(
        (c) =>
          (kind === "all" || kind === c.kind) &&
          c.path.toLowerCase().includes(query.toLowerCase().trim()),
      ),
    [changes, kind, query],
  );
  const kindOf = (value: unknown) =>
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const risks = checkContract
    ? changes.filter((c) =>
        c.kind === "removed"
          ? !/\[\d+\]$/.test(c.path)
          : c.kind === "changed" && kindOf(c.before) !== kindOf(c.after),
      )
    : [];
  if (!changes.length) {
    return (
      <p className="rounded-md bg-muted/40 p-3 text-sm" role="status">
        Los valores JSON son iguales.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      {risks.length > 0 && (
        <details
          open
          className="mb-3 rounded-md border border-destructive/40 p-3 text-sm"
        >
          <summary className="cursor-pointer font-medium">
            Posibles incompatibilidades de contrato ({risks.length})
          </summary>
          <p className="my-1 text-muted-foreground">
            Se comparan dos muestras por posición. Confirma si los campos son
            opcionales o si cambió el orden de las listas.
          </p>
          <ul>
            {risks.slice(0, 20).map((r) => (
              <li className="break-all" key={r.path}>
                <code>{r.path}</code> ·{" "}
                {r.kind === "removed"
                  ? "Campo retirado"
                  : kindOf(r.before) + " → " + kindOf(r.after)}
              </li>
            ))}
          </ul>
          {risks.length > 20 && (
            <p>Se muestran los primeros 20. Revisa la tabla completa.</p>
          )}
        </details>
      )}
      <p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
        {changes.length} {changes.length === 1 ? "cambio" : "cambios"}
      </p>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        <input
          type="search"
          aria-label="Buscar ruta JSON"
          className="min-w-32 flex-1 rounded border bg-background px-2 py-1"
          placeholder="Buscar ruta…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(100);
          }}
        />
        <select
          aria-label="Filtrar cambios JSON"
          className="rounded border bg-background px-2 py-1"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value);
            setLimit(100);
          }}
        >
          <option value="all">Todos los cambios</option>
          <option value="added">Agregados</option>
          <option value="removed">Eliminados</option>
          <option value="changed">Modificados</option>
        </select>
        {(query || kind !== "all") && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery("");
              setKind("all");
              setLimit(100);
            }}
          >
            Limpiar filtros
          </Button>
        )}
      </div>
      {filtered.length > 0 && filtered.length !== changes.length && (
        <p role="status" className="text-xs">
          {filtered.length} coincidencias
        </p>
      )}
      {filtered.length === 0 ? (
        <p className="rounded-md bg-muted/40 p-3 text-sm" role="status">
          No hay cambios que coincidan con estos filtros.
        </p>
      ) : (
        <table className="w-full min-w-120 text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="p-2 font-medium" scope="col">
                Ruta
              </th>
              <th className="p-2 font-medium" scope="col">
                Antes
              </th>
              <th className="p-2 font-medium" scope="col">
                Después
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, limit).map((change) => (
              <tr
                className="border-b align-top last:border-0"
                key={change.path}
              >
                <th className="p-2 text-left font-medium" scope="row">
                  <code>{change.path}</code>
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {change.kind === "added"
                      ? " agregado"
                      : change.kind === "removed"
                        ? " eliminado"
                        : " modificado"}
                  </span>
                </th>
                <td className="max-w-80 whitespace-pre-wrap break-words p-2">
                  <JsonValue
                    value={change.before}
                    absent={change.kind === "added"}
                  />
                </td>
                <td className="max-w-80 whitespace-pre-wrap break-words p-2">
                  <JsonValue
                    value={change.after}
                    absent={change.kind === "removed"}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {limit < filtered.length && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setLimit((n) => n + 100)}
        >
          Mostrar más cambios ({filtered.length - limit} pendientes)
        </Button>
      )}
    </div>
  );
}

function JsonValue({ value, absent }: { value: unknown; absent: boolean }) {
  if (absent) return <span className="text-muted-foreground">—</span>;
  let text: string;
  try {
    const serialized = JSON.stringify(value, null, 2);
    text = serialized === undefined ? String(value) : serialized;
  } catch {
    text = String(value);
  }
  return <code>{text}</code>;
}

function collectChanges(
  before: unknown,
  after: unknown,
  path: string,
  changes: Change[],
) {
  if (Object.is(before, after)) return;
  const beforeObject = isContainer(before);
  const afterObject = isContainer(after);
  if (
    beforeObject &&
    afterObject &&
    Array.isArray(before) === Array.isArray(after)
  ) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const left = before as Record<string, unknown>;
    const right = after as Record<string, unknown>;
    for (const key of keys) {
      const childPath = Array.isArray(before)
        ? `${path}[${key}]`
        : `${path}${escapeKey(key)}`;
      if (!Object.hasOwn(before, key)) {
        changes.push({
          path: childPath,
          before: undefined,
          after: right[key],
          kind: "added",
        });
      } else if (!Object.hasOwn(after, key)) {
        changes.push({
          path: childPath,
          before: left[key],
          after: undefined,
          kind: "removed",
        });
      } else {
        collectChanges(left[key], right[key], childPath, changes);
      }
    }
    return;
  }
  changes.push({
    path,
    before,
    after,
    kind:
      before === undefined
        ? "added"
        : after === undefined
          ? "removed"
          : "changed",
  });
}

function isContainer(
  value: unknown,
): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === "object";
}

function escapeKey(key: string) {
  return /^[A-Za-z_$][\w$]*$/.test(key)
    ? "." + key
    : `[${JSON.stringify(key)}]`;
}
