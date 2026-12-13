import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { RequestStep } from "./types";

type Pair = { id: number; key: string; value: string };
let nextPairId = 0;
const secretName =
  /(?:authorization|cookie|password|secret|token|api[-_]?key|credential)/i;

function queryPairs(url: string): Pair[] {
  try {
    const parsed = new URL(url, "https://visual-editor.invalid");
    return [...parsed.searchParams.entries()].map(([key, value]) => ({
      id: ++nextPairId,
      key,
      value,
    }));
  } catch {
    return [];
  }
}

function withQuery(url: string, pairs: Pair[]): string {
  try {
    const templates: string[] = [];
    const protect = (value: string) =>
      value.replace(/\{\{[^{}]+\}\}/g, (template) => {
        const index = templates.push(template) - 1;
        return `savia_template_token_${index}_z`;
      });
    const protectedUrl = protect(url);
    const absolute = /^[a-z][a-z\d+.-]*:\/\//i.test(protectedUrl);
    const parsed = new URL(protectedUrl, "https://visual-editor.invalid");
    parsed.search = "";
    for (const pair of pairs)
      if (pair.key)
        parsed.searchParams.append(protect(pair.key), protect(pair.value));
    let value = absolute
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!absolute && !protectedUrl.split(/[?#]/, 1)[0].startsWith("/"))
      value = value.replace(/^\//, "");
    return value.replace(
      /savia_template_token_(\d+)_z/g,
      (token, index: string) => templates[Number(index)] ?? token,
    );
  } catch {
    return url;
  }
}

function headerPairs(headers: Record<string, string>): Pair[] {
  return Object.entries(headers).map(([key, value]) => ({
    id: ++nextPairId,
    key,
    value,
  }));
}

export function VisualEditor({
  step,
  working,
  onUpdate,
}: {
  step: RequestStep;
  working: boolean;
  onUpdate(patch: Partial<RequestStep>): void;
}) {
  const [query, setQuery] = useState(() => queryPairs(step.url));
  const [headers, setHeaders] = useState(() => headerPairs(step.headers));
  const sourceStepId = useRef(step.id);
  const sourceUrl = useRef(step.url);
  const sourceHeaders = useRef(JSON.stringify(step.headers));
  const lastPropUrl = useRef(step.url);
  const lastPropHeaders = useRef(JSON.stringify(step.headers));

  useEffect(() => {
    const newStep = sourceStepId.current !== step.id;
    const nextHeaders = JSON.stringify(step.headers);
    if (
      newStep ||
      (step.url !== lastPropUrl.current && step.url !== sourceUrl.current)
    ) {
      setQuery(queryPairs(step.url));
      sourceUrl.current = step.url;
    }
    if (
      newStep ||
      (nextHeaders !== lastPropHeaders.current &&
        nextHeaders !== sourceHeaders.current)
    ) {
      setHeaders(headerPairs(step.headers));
      sourceHeaders.current = nextHeaders;
    }
    sourceStepId.current = step.id;
    lastPropUrl.current = step.url;
    lastPropHeaders.current = nextHeaders;
  }, [step.id, step.url, step.headers]);

  const updateQuery = (next: Pair[]) => {
    setQuery(next);
    const url = withQuery(sourceUrl.current, next);
    sourceUrl.current = url;
    onUpdate({ url });
  };
  const updateHeaders = (next: Pair[]) => {
    setHeaders(next);
    const value: Record<string, string> = {};
    for (const pair of next) if (pair.key) value[pair.key] = pair.value;
    sourceHeaders.current = JSON.stringify(value);
    onUpdate({ headers: value });
  };

  return (
    <div className="space-y-4 rounded-md border p-3">
      <section aria-labelledby="visual-query-heading" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium" id="visual-query-heading">
            Parámetros de consulta
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={working}
            onClick={() =>
              updateQuery([...query, { id: ++nextPairId, key: "", value: "" }])
            }
          >
            <Plus aria-hidden="true" /> Agregar parámetro
          </Button>
        </div>
        {query.length ? (
          <div className="space-y-2">
            {query.map((pair, index) => (
              <div
                className="grid grid-cols-[1fr_1fr_auto] gap-2"
                key={pair.id}
              >
                <Input
                  aria-label={`Nombre del parámetro ${index + 1}`}
                  autoComplete="off"
                  disabled={working}
                  value={pair.key}
                  onChange={(event) =>
                    updateQuery(
                      query.map((item) =>
                        item.id === pair.id
                          ? { ...item, key: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                <Input
                  aria-label={`Valor del parámetro ${index + 1}`}
                  autoComplete="off"
                  disabled={working}
                  type={secretName.test(pair.key) ? "password" : "text"}
                  value={pair.value}
                  onChange={(event) =>
                    updateQuery(
                      query.map((item) =>
                        item.id === pair.id
                          ? { ...item, value: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Quitar parámetro ${index + 1}`}
                  disabled={working}
                  onClick={() =>
                    updateQuery(query.filter((item) => item.id !== pair.id))
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            La URL no tiene parámetros.
          </p>
        )}
      </section>

      <section aria-labelledby="visual-headers-heading" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium" id="visual-headers-heading">
            Cabeceras
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={working}
            onClick={() =>
              updateHeaders([
                ...headers,
                { id: ++nextPairId, key: "", value: "" },
              ])
            }
          >
            <Plus aria-hidden="true" /> Agregar cabecera
          </Button>
        </div>
        {headers.length ? (
          <div className="space-y-2">
            {headers.map((pair, index) => (
              <div
                className="grid grid-cols-[1fr_1fr_auto] gap-2"
                key={pair.id}
              >
                <Input
                  aria-label={`Nombre de la cabecera ${index + 1}`}
                  autoComplete="off"
                  disabled={working}
                  value={pair.key}
                  onChange={(event) =>
                    updateHeaders(
                      headers.map((item) =>
                        item.id === pair.id
                          ? { ...item, key: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                <Input
                  aria-label={`Valor de la cabecera ${index + 1}`}
                  autoComplete="off"
                  disabled={working}
                  type={secretName.test(pair.key) ? "password" : "text"}
                  value={pair.value}
                  onChange={(event) =>
                    updateHeaders(
                      headers.map((item) =>
                        item.id === pair.id
                          ? { ...item, value: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Quitar cabecera ${index + 1}`}
                  disabled={working}
                  onClick={() =>
                    updateHeaders(headers.filter((item) => item.id !== pair.id))
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No hay cabeceras.</p>
        )}
      </section>

      <section aria-labelledby="visual-body-heading" className="space-y-2">
        <h3 className="text-sm font-medium" id="visual-body-heading">
          Cuerpo
        </h3>
        <label className="grid max-w-xs gap-1 text-sm">
          Tipo de cuerpo
          <select
            aria-label="Tipo de cuerpo"
            className="h-9 rounded-md border bg-background px-2"
            disabled={working}
            value={step.bodyType ?? (step.body ? "text" : "none")}
            onChange={(event) => onUpdate({ bodyType: event.target.value })}
          >
            <option value="none">Sin cuerpo</option>
            <option value="json">JSON</option>
            <option value="text">Texto</option>
            <option value="xml">XML</option>
          </select>
        </label>
        <Textarea
          aria-label="Cuerpo de la solicitud"
          disabled={working || step.bodyType === "none"}
          value={step.body}
          onChange={(event) => onUpdate({ body: event.target.value })}
          rows={8}
          className="font-mono text-xs"
        />
      </section>
    </div>
  );
}
