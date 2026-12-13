import { redactKnownValues } from "./assistant-redaction";
import { sourceOperations, type SourceFormat } from "./integration-templates";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAppServices } from "@/features/assistant/assistant-context";
import { requestSelectionAI } from "@/features/pages/selection-ai-request";
import type {
  FlowSummary,
  RequestFlow,
  RequestRun,
  RequestStep,
} from "./types";

type Action = "request" | "errors" | "checks" | "docs";
type RequestAssistantProps = {
  flow: RequestFlow;
  flows: FlowSummary[];
  run: RequestRun | null;
  onAdd(step: RequestStep, inputs?: string[]): void;
  onChecks(checks: NonNullable<RequestStep["checks"]>): void;
  stepIndex: number;
  working: boolean;
};

type SafeContext = {
  action: Action;
  stepCount: number;
  methods: string[];
  currentStepIndex: number;
  currentStepMethod: string;
  relatedFlowCount: number;
  runStatus?: string;
  runSteps?: Array<{ status: string; httpStatus?: number; errorKind?: string }>;
};

const ACTIONS: Array<{ id: Action; label: string }> = [
  { id: "request", label: "Crear solicitud" },
  { id: "errors", label: "Explicar errores" },
  { id: "checks", label: "Generar validaciones" },
  { id: "docs", label: "Documentar colección" },
];

export function RequestAssistant({
  flow,
  flows,
  run,
  onAdd,
  onChecks,
  stepIndex,
  working,
}: RequestAssistantProps) {
  const { apiClient } = useAppServices();
  const latest = useRef({ flow, flows, run, stepIndex, onAdd, onChecks });
  latest.current = { flow, flows, run, stepIndex, onAdd, onChecks };
  const [activeAction, setActiveAction] = useState<Action | null>(null);
  const [userInstruction, setUserInstruction] = useState("");
  const [includeContext, setIncludeContext] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [generatedStep, setGeneratedStep] = useState<RequestStep | null>(null);
  const [generatedChecks, setGeneratedChecks] = useState<NonNullable<
    RequestStep["checks"]
  > | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [],
  );

  const [format, setFormat] = useState<SourceFormat>("OpenAPI");
  const [spec, setSpec] = useState("");
  const [preview, setPreview] =
    useState<ReturnType<typeof sourceOperations>[number]>();
  async function proposeOperation() {
    if (working || busy) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError("");
    setPreview(undefined);
    try {
      const operations = sourceOperations(format, spec);
      const summary = operations.map(
        ({ step, inputs, auth, statuses }, index) => ({
          index,
          operation: /^[a-zA-Z][a-zA-Z0-9_]{0,55}$/.test(step.name)
            ? step.name
            : undefined,
          method: step.method,
          inputs,
          auth,
          statuses,
        }),
      );
      const answer = await requestSelectionAI(apiClient, {
        signal: current.signal,
        text: JSON.stringify({
          operations: summary,
          goal: redactKnownValues(userInstruction.trim(), flow),
        }),
        instruction:
          'Selecciona la operación adecuada al objetivo. Devuelve solo JSON {"index":0,"checks":[{"kind":"status","expected":"200"}]}. Usa el índice y un estado de éxito documentado. No inventes URLs, datos o credenciales.',
      });
      if (current.signal.aborted) return;
      const chosen = parseJson(answer) as { index: number; checks: unknown };
      const operation = Number.isInteger(chosen?.index)
        ? operations[chosen.index]
        : undefined;
      if (!operation)
        throw Error("La operación sugerida no existe en el documento.");
      if (
        operation.inputs.some((name) =>
          flow.variables.some((v) => v.key === name),
        )
      )
        throw Error(
          "Una entrada coincide con una variable configurada. Revisa sus nombres.",
        );
      if (!Array.isArray(chosen.checks))
        throw Error("La IA no propuso validaciones válidas.");
      const checks = parseChecks(JSON.stringify(chosen.checks)).filter(
        (c) =>
          c.kind === "status" &&
          /^2/.test(c.expected ?? "") &&
          (!operation.statuses.length ||
            operation.statuses.includes(c.expected ?? "")),
      );
      if (!checks.length)
        throw Error("Revisa los códigos HTTP de éxito del documento.");
      setPreview({
        ...operation,
        step: { ...operation.step, checks: checks.slice(0, 1) },
      });
    } catch (error) {
      if (!current.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : "No se pudo preparar la solicitud.",
        );
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }
  async function runAction(action: Action) {
    if (busy || working) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setActiveAction(action);
    setResult("");
    setError("");
    setGeneratedStep(null);
    setGeneratedChecks(null);
    try {
      const currentProps = latest.current;
      const context = includeContext
        ? buildSafeContext({ ...currentProps, action })
        : { action };
      const text = JSON.stringify(context);
      const safeInstruction = redactKnownValues(
        userInstruction.trim(),
        currentProps.flow,
      );
      const answer = await requestSelectionAI(apiClient, {
        text,
        instruction: actionInstruction(action, safeInstruction),
        signal: current.signal,
      });
      if (current.signal.aborted) return;
      if (action === "request") {
        const step = parseRequestStep(answer, latest.current.stepIndex);
        setGeneratedStep(step);
      } else if (action === "checks") {
        const checks = parseChecks(answer);
        setGeneratedChecks(checks);
      } else {
        setResult(answer.trim());
      }
    } catch (cause) {
      if (!current.signal.aborted) {
        setError(
          cause instanceof Error
            ? cause.message
            : "No se pudo completar la solicitud al asistente.",
        );
      }
    } finally {
      if (controller.current === current) {
        controller.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section
      className="mt-3 space-y-3 border-t pt-3"
      aria-labelledby="request-assistant-title"
    >
      <div>
        <h3 className="font-semibold" id="request-assistant-title">
          Asistente de solicitudes
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Usa la inferencia configurada para Savia. La instrucción que escribas
          se enviará al asistente; no incluyas secretos, URL, cuerpos ni valores
          reales de solicitudes. No se añade información del flow
          automáticamente.
        </p>
      </div>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Instrucción opcional</span>
        <textarea
          className="min-h-20 rounded-md border bg-background px-3 py-2"
          maxLength={1000}
          value={userInstruction}
          onChange={(event) => {
            setPreview(undefined);
            setUserInstruction(event.target.value);
          }}
          placeholder="Describe qué quieres crear, revisar o documentar, sin incluir valores reales."
          disabled={working || busy}
        />
      </label>
      <details className="rounded-md bg-muted/40 p-3 text-sm">
        <summary className="cursor-pointer font-medium">
          Importar con IA · OpenAPI, cURL, Postman o documentación
        </summary>
        <p className="my-2">
          Escribe el objetivo arriba. Se comparten solo la instrucción,
          identificadores de operación, métodos, nombres de entrada, tipos de
          autenticación y códigos de éxito. Usa nombres sin datos sensibles.
        </p>
        <label>
          Formato de origen
          <select
            value={format}
            disabled={working || busy}
            className="my-2 block h-9 w-full rounded-md border bg-background px-2"
            onChange={(e) => {
              setFormat(e.target.value as SourceFormat);
              setPreview(undefined);
              setSpec("");
              setError("");
            }}
          >
            {["OpenAPI", "cURL", "Postman", "Documentación"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          {format === "OpenAPI"
            ? "OpenAPI en JSON o YAML"
            : format === "Documentación"
              ? "Texto con método y destino, por ejemplo GET https://api.example.com/orders"
              : format === "Postman"
                ? "Colección Postman en JSON"
                : "Comando cURL"}
          <textarea
            className="block w-full rounded-md border bg-background p-2"
            value={spec}
            disabled={busy || working}
            onChange={(e) => {
              setSpec(e.target.value);
              setPreview(undefined);
            }}
          />
        </label>
        <Button
          type="button"
          disabled={!spec.trim() || working || busy}
          onClick={proposeOperation}
        >
          {busy ? "Preparando…" : "Proponer desde " + format}
        </Button>
        {preview && (
          <section className="my-2 grid gap-2 break-words">
            <strong>
              {preview.step.method} {preview.step.url}
            </strong>
            <p>Entradas · {preview.inputs.join(", ") || "Ninguna"}</p>
            <p>
              Autenticación · {preview.auth.join(" / ") || "Sin especificar"}.
              Verifica la conexión antes de ejecutar.
            </p>
            {preview.step.body && (
              <pre className="whitespace-pre-wrap">{preview.step.body}</pre>
            )}
            <p>Validación · HTTP {preview.step.checks?.[0]?.expected}</p>
            <p>
              Revisa los parámetros de ruta y consulta, y los campos simples del
              JSON. Completa manualmente cabeceras, tipos y estructuras
              anidadas.
            </p>
            <Button
              type="button"
              disabled={working || busy}
              onClick={() => {
                onAdd(preview.step, preview.inputs);
                setPreview(undefined);
                setSpec("");
              }}
            >
              Añadir propuesta al borrador
            </Button>
          </section>
        )}
      </details>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={includeContext}
          onChange={(event) => setIncludeContext(event.target.checked)}
          disabled={working || busy}
        />
        <span>
          Incluir contexto estructural de este flow y la ejecución (solo
          métodos, cantidades, estados y códigos HTTP).
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        {ACTIONS.map(({ id, label }) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={activeAction === id ? "default" : "outline"}
            disabled={working || busy}
            onClick={() => void runAction(id)}
          >
            {busy && activeAction === id ? "Procesando…" : label}
          </Button>
        ))}
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="rounded bg-muted/40 p-3 text-sm" aria-live="polite">
          <pre className="whitespace-pre-wrap break-words font-sans">
            {result}
          </pre>
        </div>
      ) : null}
      {generatedStep ? (
        <div
          className="space-y-2 rounded-md border p-3 text-sm"
          aria-live="polite"
        >
          <h4 className="font-medium">Vista previa de la solicitud</h4>
          <p>
            {generatedStep.method} · {generatedStep.name}
          </p>
          <p className="text-muted-foreground">
            URL de marcador: {generatedStep.url}. No se realizará ninguna
            solicitud.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              latest.current.onAdd(generatedStep);
              setResult(
                `Se añadió el paso «${generatedStep.name}». Revisa y completa su URL antes de ejecutarlo.`,
              );
              setGeneratedStep(null);
            }}
          >
            Aplicar solicitud
          </Button>
        </div>
      ) : null}
      {generatedChecks ? (
        <div
          className="space-y-2 rounded-md border p-3 text-sm"
          aria-live="polite"
        >
          <h4 className="font-medium">Vista previa de las validaciones</h4>
          <ul className="list-inside list-disc">
            {generatedChecks.map((check, index) => (
              <li key={`${check.kind}-${check.path}-${index}`}>
                {check.kind} · {check.path} · {check.expected}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              latest.current.onChecks(generatedChecks);
              setResult(`${generatedChecks.length} validaciones añadidas.`);
              setGeneratedChecks(null);
            }}
          >
            Aplicar validaciones
          </Button>
        </div>
      ) : null}
    </section>
  );
}

export function buildSafeContext({
  action,
  flow,
  flows,
  run,
  stepIndex,
}: Pick<RequestAssistantProps, "flow" | "flows" | "run" | "stepIndex"> & {
  action: Action;
}): SafeContext {
  const methods = flow.steps.map((step) => safeMethod(step.method));
  const currentStep = flow.steps[stepIndex];
  const context: SafeContext = {
    action,
    stepCount: flow.steps.length,
    methods,
    currentStepIndex: stepIndex,
    currentStepMethod: currentStep ? safeMethod(currentStep.method) : "NONE",
    relatedFlowCount: flows.length,
  };
  if (action === "errors" && run) {
    context.runStatus = safeStatus(run.status);
    context.runSteps = run.steps.map((step) => ({
      status: safeStatus(step.status),
      ...(Number.isInteger(step.httpStatus)
        ? { httpStatus: step.httpStatus }
        : {}),
      ...(step.status === "failed" || step.error
        ? { errorKind: safeErrorKind(step.error, step.httpStatus) }
        : {}),
    }));
  }
  return context;
}

function actionInstruction(action: Action, userInstruction: string) {
  const instructions: Record<Action, string> = {
    request:
      "Create one generic request step matching the supplied structural metadata. Return only JSON with name and method. Do not include a URL, headers, body, authentication, tokens, examples, or request values. The UI will add an inert placeholder URL.",
    errors:
      "Explain likely causes and next diagnostic steps from the supplied status codes and coarse error categories. Do not ask for or invent request values, URLs, headers, bodies, or secrets. Return concise Spanish text.",
    checks:
      "Generate up to three generic response checks. Return only a JSON array with objects containing kind, path, expected. Allowed kinds: exists, equals, status. Do not request or include secrets or request values. Prefer a status check when response shape is unknown.",
    docs: "Write concise Spanish documentation for the request collection using only the supplied step count and HTTP methods. Do not invent URLs, response fields, request values, headers, or secrets.",
  };
  return userInstruction
    ? `${instructions[action]}\n\nUser instruction: ${userInstruction}`
    : instructions[action];
}

function parseRequestStep(answer: string, stepIndex: number): RequestStep {
  const value = parseJson(answer);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("El asistente no devolvió una solicitud válida.");
  }
  const source = value as Record<string, unknown>;
  const allowedMethods = new Set([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS",
  ]);
  const method =
    typeof source.method === "string" ? source.method.toUpperCase() : "GET";
  const safeMethodValue = allowedMethods.has(method) ? method : "GET";
  const name =
    typeof source.name === "string" && source.name.trim()
      ? source.name.trim().slice(0, 100)
      : `Nueva solicitud ${stepIndex + 1}`;
  return {
    id: crypto.randomUUID(),
    name,
    method: safeMethodValue,
    url: "https://example.invalid/",
    headers: {},
    body: "",
    pre: "",
    post: "",
  };
}

function parseChecks(answer: string): NonNullable<RequestStep["checks"]> {
  const value = parseJson(answer);
  if (!Array.isArray(value))
    throw new Error("El asistente no devolvió validaciones válidas.");
  const checks = value.slice(0, 3).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const source = item as Record<string, unknown>;
    const kind = source.kind;
    if (kind !== "exists" && kind !== "equals" && kind !== "status") return [];
    const path =
      typeof source.path === "string" ? source.path.trim().slice(0, 120) : "";
    const expected =
      typeof source.expected === "string" ? source.expected.slice(0, 128) : "";
    if (kind === "status") {
      if (!/^[1-5]\d{2}$/.test(expected)) return [];
    } else if (
      !path ||
      !/^([\w-]+\.)*[\w-]+$/.test(path) ||
      (kind === "equals" && !expected)
    )
      return [];
    const safeKind: NonNullable<RequestStep["checks"]>[number]["kind"] = kind;
    return [
      { kind: safeKind, path: kind === "status" ? "$status" : path, expected },
    ];
  });
  if (!checks.length)
    throw new Error("No se encontraron validaciones seguras para añadir.");
  return checks;
}

function parseJson(answer: string): unknown {
  const trimmed = answer
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf(trimmed.startsWith("[") ? "[" : "{");
    const end = trimmed.lastIndexOf(trimmed.startsWith("[") ? "]" : "}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        /* invalid JSON */
      }
    }
    throw new Error(
      "El asistente devolvió un formato que no se pudo interpretar.",
    );
  }
}

function safeMethod(method: string) {
  const value = method.toUpperCase();
  return ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(
    value,
  )
    ? value
    : "OTHER";
}

function safeStatus(status: string) {
  return ["success", "failed", "running", "cancelled"].includes(status)
    ? status
    : "other";
}

function safeErrorKind(error: string | undefined, httpStatus?: number) {
  const normalized = (error ?? "").toLowerCase();
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /unauthori[sz]ed|forbidden|credential/.test(normalized)
  )
    return "authentication";
  if (/timeout|timed out|time out/.test(normalized)) return "timeout";
  if (/dns|enotfound|connection refused|network/.test(normalized))
    return "network";
  if (/json|parse|syntax/.test(normalized)) return "response-parse";
  return httpStatus ? "http-error" : "unknown";
}
