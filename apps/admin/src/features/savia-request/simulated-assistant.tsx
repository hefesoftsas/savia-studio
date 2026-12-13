import { RequestHelp } from "./request-help";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { documentedOperations } from "./request-transfer-core";
import type { RequestFlow, RequestStep } from "./types";

const resources = [
  [/pedidos?|orders?/i, "orders", "pedido"],
  [/clientes?|customers?/i, "customers", "cliente"],
  [/facturas?|invoices?/i, "invoices", "factura"],
  [/productos?|products?/i, "products", "producto"],
] as const;

function sampleDocument(goal: string) {
  const match = resources.find(([pattern]) => pattern.test(goal));
  if (!match)
    throw Error(
      "Indica pedidos, clientes, facturas o productos, o añade un documento OpenAPI.",
    );
  const [, path, label] = match;
  const create = /crear|registrar|enviar|alta/i.test(goal);
  const status = /estado|status|seguimiento/i.test(goal);
  const name = (verb: string) => verb + " " + label;
  const base = "/" + path;
  return {
    text: JSON.stringify({
      openapi: "3.0.3",
      servers: [{ url: "https://example.invalid" }],
      paths: {
        [base]: {
          [create ? "post" : "get"]: {
            responses: { [create ? 201 : 200]: {} },
          },
        },
        [base + "/{id}"]: { get: { responses: { "200": {} } } },
        ...(status
          ? { [base + "/{id}/status"]: { get: { responses: { "200": {} } } } }
          : {}),
      },
    }),
    names: [
      name(create ? "Registrar" : "Buscar"),
      name("Consultar"),
      name("Ver estado de"),
    ],
  };
}

export function proposeSequence(
  goal: string,
  source: string,
  flow: RequestFlow,
) {
  const sample = source.trim() ? undefined : sampleDocument(goal);
  const operations = documentedOperations(sample?.text ?? source);
  if (!operations.length || operations.length > 8)
    throw Error(
      "Incluye entre una y ocho operaciones en el orden de ejecución.",
    );
  const reserved = new Set([
    ...Object.keys(flow.input),
    ...flow.variables.map((v) => v.key),
    ...flow.steps.flatMap((s) => s.outputs?.map((o) => o.key) ?? []),
    ...operations.flatMap((o) => o.inputs),
  ]);
  let key = "demoId",
    counter = 1;
  while (reserved.has(key)) key = "demoId" + counter++;
  const inputs = new Set<string>();
  const link =
    operations[0].statuses[0] !== "204" &&
    operations[0].step.method !== "HEAD" &&
    operations.slice(1).some((op) => op.inputs.includes("id"));
  const steps = operations.map(
    ({ step, inputs: fields, statuses }, i): RequestStep => {
      const status = Number(statuses[0] ?? 200);
      for (const field of fields) {
        if (i > 0 && field === "id" && link) continue;
        if (
          flow.variables.some((v) => v.key === field) ||
          flow.steps.some((s) => s.outputs?.some((o) => o.key === field))
        )
          throw Error(
            "Una entrada coincide con una variable o salida existente. Usa una solicitud vacía.",
          );
        inputs.add(field);
      }
      const bind = (s: string) =>
        i > 0 && link ? s.replaceAll("{{id}}", "{{" + key + "}}") : s;
      const url = bind(
        step.url.replace(/^https:\/\/[^/]+/, "https://example.invalid"),
      );
      return {
        ...step,
        url,
        body: bind(step.body),
        name: sample?.names[i] ?? step.name,
        mock: {
          status,
          contentType: "application/json",
          body:
            status === 204
              ? ""
              : JSON.stringify(
                  i === 0 ? { id: "DEMO-001" } : { status: "ready" },
                ),
        },
        checks: [{ kind: "status", path: "$status", expected: String(status) }],
        outputs: i === 0 && link ? [{ key, path: "id" }] : [],
      };
    },
  );
  return { steps, inputs: [...inputs], key: link ? key : null };
}

export function SimulatedAssistant({
  flow,
  disabled,
  onApply,
}: {
  flow: RequestFlow;
  disabled: boolean;
  onApply: (steps: RequestStep[], inputs: string[]) => void;
}) {
  const [useDocument, setUseDocument] = useState(false);
  const [goal, setGoal] = useState("");
  const [source, setSource] = useState("");
  const [plan, setPlan] = useState<{
    flow: RequestFlow;
    result: ReturnType<typeof proposeSequence>;
  }>();
  const [error, setError] = useState("");
  const proposal = plan?.flow === flow ? plan.result : undefined;
  function reset() {
    setPlan(undefined);
    setError("");
  }
  return (
    <details className="my-3 rounded-lg border bg-card p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        IA simulada · Diseñar una secuencia
      </summary>
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 [&_button]:pointer-coarse:min-h-11">
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Origen de la secuencia"
            className="flex rounded-lg bg-muted p-1"
          >
            {[false, true].map((doc) => (
              <Button
                type="button"
                size="sm"
                key={String(doc)}
                variant="ghost"
                aria-pressed={doc === useDocument}
                className="aria-pressed:bg-background aria-pressed:shadow-sm pointer-coarse:min-h-11"
                onClick={() => {
                  if (doc !== useDocument) {
                    setUseDocument(doc);
                    reset();
                  }
                }}
              >
                {doc ? "OpenAPI" : "Objetivo"}
              </Button>
            ))}
          </div>
          <RequestHelp label="Cómo preparar la secuencia">
            {useDocument
              ? "Pega un documento de prueba sin secretos. Se usarán de una a ocho operaciones en el orden del documento."
              : "Usa una plantilla local de pedidos, clientes, facturas o productos. Puedes pedir una consulta, un registro o el estado."}
          </RequestHelp>
        </div>
        {!useDocument ? (
          <>
            <label className="grid min-w-0 gap-1">
              Objetivo de la simulación
              <input
                className="min-w-0 w-full rounded-md border bg-background p-2"
                maxLength={300}
                value={goal}
                placeholder="Crear un pedido y consultar su estado"
                onChange={(e) => {
                  setGoal(e.target.value);
                  reset();
                }}
              />
            </label>
            {!proposal && (
              <div className="flex flex-wrap gap-1">
                {[
                  "Crear un pedido y consultar su estado",
                  "Buscar clientes",
                ].map((example) => (
                  <Button
                    key={example}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-auto whitespace-normal py-1.5 text-left text-xs pointer-coarse:min-h-11"
                    onClick={() => {
                      setGoal(example);
                      reset();
                    }}
                  >
                    {example}
                  </Button>
                ))}
              </div>
            )}
          </>
        ) : (
          <label className="grid min-w-0 gap-1">
            OpenAPI de prueba · Hasta 8 operaciones
            <textarea
              className="min-w-0 w-full rounded-md border bg-background p-2 font-mono text-xs"
              rows={4}
              maxLength={500000}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                reset();
              }}
            />
          </label>
        )}
        {!proposal && (
          <Button
            type="button"
            size="sm"
            className="justify-self-start"
            disabled={disabled || !(useDocument ? source : goal).trim()}
            onClick={() => {
              reset();
              try {
                setPlan({
                  flow,
                  result: proposeSequence(
                    goal,
                    useDocument ? source : "",
                    flow,
                  ),
                });
              } catch (e) {
                setError(
                  e instanceof Error && e.message.startsWith("Indica ")
                    ? e.message
                    : "Revisa el documento, los nombres de entrada y el límite de ocho operaciones.",
                );
              }
            }}
          >
            Preparar secuencia local
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        {proposal && (
          <section
            aria-label="Secuencia propuesta"
            className="grid min-w-0 gap-2 rounded-md bg-muted/40 p-3"
          >
            <strong role="status">
              {proposal.steps.length}{" "}
              {proposal.steps.length === 1 ? "paso" : "pasos"} en simulación
            </strong>
            <ol className="divide-y">
              {proposal.steps.map((s, i) => (
                <li key={s.id} className="grid min-w-0 gap-1 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words font-medium">
                      {i + 1}. {s.name}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      HTTP {s.mock?.status}
                    </span>
                  </div>
                  <code className="break-all text-xs">
                    <span className="font-semibold text-primary">
                      {s.method}
                    </span>{" "}
                    {s.url.replace(/^https:\/\/example\.invalid(?=\/)/, "")}
                  </code>
                </li>
              ))}
            </ol>
            {proposal.key && (
              <p>
                ID del primer paso → <code>{proposal.key}</code>
              </p>
            )}
            {proposal.inputs.length > 0 && (
              <p className="break-words">
                Completa las entradas antes de simular ·{" "}
                {proposal.inputs.join(", ")}
              </p>
            )}
            <details>
              <summary className="cursor-pointer">
                Revisar respuestas de prueba
              </summary>
              {proposal.steps.map((s) => (
                <pre key={s.id} className="whitespace-pre-wrap break-all">
                  {s.mock?.body || "Sin cuerpo"}
                </pre>
              ))}
            </details>
            <p className="text-xs">
              Destino de prueba · <code>example.invalid</code>. Configura el
              proveedor y el acceso antes de usar datos reales.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                type="button"
                disabled={disabled}
                onClick={() => {
                  onApply(proposal.steps, proposal.inputs);
                  reset();
                }}
              >
                Añadir secuencia al borrador
              </Button>
              <Button size="sm" type="button" variant="ghost" onClick={reset}>
                Descartar secuencia
              </Button>
            </div>
          </section>
        )}
      </div>
    </details>
  );
}
