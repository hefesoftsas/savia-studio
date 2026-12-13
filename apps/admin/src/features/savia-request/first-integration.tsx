import { useState } from "react";
import { Route, ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RequestStep } from "./types";

export function exampleSequence(): RequestStep[] {
  const basic = {
    method: "GET",
    pre: "",
    post: "",
    body: "",
    headers: { accept: "application/json" },
    checks: [{ kind: "status" as const, path: "$status", expected: "200" }],
  };
  return [
    {
      ...basic,
      id: crypto.randomUUID(),
      name: "Consultar pedido",
      url: "https://example.invalid/orders/demo",
      outputs: [{ key: "demoOrder", path: "order" }],
      mock: {
        status: 200,
        contentType: "application/json",
        body: '{"order":"DEMO-001"}',
      },
    },
    {
      ...basic,
      id: crypto.randomUUID(),
      name: "Comprobar estado",
      url: "https://example.invalid/orders/{{demoOrder}}/status",
      outputs: [{ key: "status", path: "status" }],
      mock: {
        status: 200,
        contentType: "application/json",
        body: '{"status":"ready"}',
      },
    },
  ];
}

export function FirstIntegration({
  disabled,
  conflict,
  create,
  onConfirm,
}: {
  disabled: boolean;
  conflict?: boolean;
  create?: boolean;
  onConfirm: (steps: RequestStep[]) => void;
}) {
  const [page, setPage] = useState(0);
  return (
    <details className="group min-w-0 rounded-lg border bg-card p-3 text-left text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium text-primary">
        <Route className="size-4" />
        Mi primera integración
        <ArrowRight className="ml-auto size-4 group-open:rotate-90" />
      </summary>
      <div className="mt-4 grid gap-3">
        <ol className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
          {["Consultar", "Conectar", "Simular"].map((label, i) => (
            <li
              key={label}
              aria-current={i === page ? "step" : undefined}
              className={
                "border-t-2 pt-2 " +
                (i <= page
                  ? "border-primary text-primary"
                  : "text-muted-foreground")
              }
            >
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">
          Aprende con un ejemplo guiado. No necesitas una cuenta de API ni se
          enviarán solicitudes externas: ambos pasos usan respuestas ficticias.
        </p>
        <div
          aria-live="polite"
          className="grid gap-2 rounded-md bg-muted/50 p-3"
        >
          {page === 0 ? (
            <>
              <strong>Busca un pedido de ejemplo</strong>
              <code className="break-all">GET /orders/demo</code>
              <p>
                La respuesta simulada contiene el pedido DEMO-001. El primer
                paso guarda su código en la variable demoOrder.
              </p>
            </>
          ) : page === 1 ? (
            <>
              <strong>Usa el resultado en la segunda solicitud</strong>
              <code className="break-all">
                {"GET /orders/{{demoOrder}}/status"}
              </code>
              <p>
                La variable se sustituye por DEMO-001. Esperamos una respuesta
                HTTP 200 con el estado ready.
              </p>
            </>
          ) : (
            <>
              <strong>Prueba los dos pasos</strong>
              <p>
                {create
                  ? "Se creará una solicitud de ejemplo."
                  : "Se añadirán dos pasos al borrador actual."}{" "}
                Selecciona Ejecutar simulación y revisa la respuesta del segundo
                paso. En Integraciones podrás elegir un destino.
              </p>
              <p>El ejemplo usa datos ficticios y direcciones de prueba.</p>
            </>
          )}
        </div>
        {conflict && (
          <p role="status" className="text-xs text-muted-foreground">
            Este borrador ya usa demoOrder o status. Abre una solicitud vacía
            para probar el ejemplo sin sobrescribir datos.
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {page > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage(page - 1)}
            >
              Atrás
            </Button>
          )}
          {page < 2 ? (
            <Button type="button" size="sm" onClick={() => setPage(page + 1)}>
              Siguiente paso <ArrowRight />
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={disabled || conflict}
              onClick={() => onConfirm(exampleSequence())}
            >
              <Check />
              {create ? "Crear ejemplo" : "Añadir ejemplo al borrador"}
            </Button>
          )}
        </div>
      </div>
    </details>
  );
}
