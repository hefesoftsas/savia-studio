import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ArrowRight, ArrowLeft, Download, BookOpen } from "lucide-react";
import {
  configureStep,
  portableTemplate,
  readTemplate,
} from "./integration-templates";
import type { RequestFlow, RequestStep } from "./types";
const samples = [
  {
    name: "Buscar registros",
    method: "GET",
    query: ["page", "limit"],
    body: [],
    status: "200",
  },
  {
    name: "Crear un registro",
    method: "POST",
    query: [],
    body: ["name", "reference"],
    status: "201",
  },
  {
    name: "Actualizar un estado",
    method: "PATCH",
    query: [],
    body: ["status"],
    status: "200",
  },
];
export function IntegrationLibrary({
  flow,
  working,
  onAdd,
}: {
  flow: RequestFlow;
  working: boolean;
  onAdd: (steps: RequestStep[], keys: string[]) => void;
}) {
  const [stage, setStage] = useState(0);
  const [choice, setChoice] = useState("0");
  const [source, setSource] = useState("");
  const [templates, setTemplates] = useState<ReturnType<typeof readTemplate>>(
    [],
  );
  const [urls, setUrls] = useState<string[]>([]);
  const [draft, setDraft] = useState<ReturnType<typeof configureStep>[]>([]);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  function next() {
    setError("");
    try {
      if (!stage) {
        const list =
          choice === "custom"
            ? readTemplate(source)
            : choice === "sequence"
              ? [samples[0], samples[2]]
              : [samples[Number(choice)]];
        setTemplates(list);
        if (JSON.stringify(templates) !== JSON.stringify(list))
          setUrls(list.map(() => ""));
      } else if (stage === 1) {
        const prepared = templates.map((t, i) =>
          configureStep(t, urls[i], flow.steps.length + i),
        );
        const keys = prepared.flatMap((item) => item.inputs);
        if (
          keys.some(
            (k) =>
              flow.variables.some((v) => v.key === k) ||
              Object.hasOwn(flow.input, k),
          )
        )
          throw Error(
            "Hay entradas con el mismo nombre. Revisa las variables del borrador.",
          );
        setDraft(prepared);
      } else {
        onAdd(
          draft.map((d) => d.step),
          draft.flatMap((d) => d.inputs),
        );
        return;
      }
      setStage(stage + 1);
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "Revisa el formato JSON."
          : e instanceof TypeError
            ? "Escribe la URL HTTPS completa de cada paso."
            : e instanceof Error
              ? e.message
              : "No se pudo preparar la integración.",
      );
    }
  }
  let portable = "";
  let exportError = "";
  if (exporting) {
    try {
      portable = portableTemplate(flow.steps);
    } catch (e) {
      exportError =
        e instanceof Error
          ? e.message
          : "No se pudo preparar la plantilla para compartir.";
    }
  }
  return (
    <section className="grid min-w-0 gap-4 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <BookOpen className="size-4" />
          Biblioteca de integraciones
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setExporting(!exporting)}
        >
          {exporting ? "Cerrar vista previa" : "Compartir como plantilla"}
        </Button>
      </header>
      {exporting && (
        <div className="grid min-w-0 gap-2">
          <p>
            Se incluyen métodos, nombres de campos y códigos HTTP. Revisa los
            nombres antes de compartir. Cada organización debe configurar sus
            destinos y conexiones.
          </p>
          {exportError ? (
            <p role="alert" className="text-destructive">
              {exportError}
            </p>
          ) : (
            <Textarea
              aria-label="Plantilla para compartir"
              value={portable}
              readOnly
              rows={6}
            />
          )}
          {!exportError && (
            <a
              className="inline-flex items-center gap-1 text-primary underline"
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(portable)
              }
              download="savia-request.json"
            >
              <Download className="size-4" />
              Descargar plantilla
            </a>
          )}
        </div>
      )}
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {["Elegir", "Configurar", "Revisar"].map((label, i) => (
          <li
            key={label}
            aria-current={i === stage ? "step" : undefined}
            className={
              "border-t-2 pt-2 " +
              (i === stage
                ? "border-primary font-medium text-primary"
                : "text-muted-foreground")
            }
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">
        {stage === 0
          ? "Empieza con una operación habitual o importa una plantilla. Solo se trasladan la estructura y los nombres de campos; configurarás cada destino en el siguiente paso."
          : stage === 1
            ? "Añade la dirección HTTPS de tu servicio para cada paso. Las credenciales se configuran después mediante conexiones seguras."
            : "Comprueba destinos, campos y respuestas esperadas antes de añadir estos pasos al borrador."}
      </p>
      {stage === 0 ? (
        <>
          <label className="grid gap-2">
            Plantilla
            <select
              className="h-9 rounded-md border bg-background px-2"
              disabled={readingFile}
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                setError("");
              }}
            >
              {samples.map((item, i) => (
                <option key={item.method} value={i}>
                  {item.name} · {item.method}
                </option>
              ))}
              <option value="sequence">
                Buscar registros y actualizar un estado · GET → PATCH
              </option>
              <option value="custom">Importar plantilla de Savia</option>
            </select>
          </label>
          {choice === "custom" ? (
            <div className="grid gap-2">
              <label>
                Pega el JSON de la plantilla
                <Textarea
                  aria-label="JSON de la plantilla"
                  value={source}
                  disabled={readingFile}
                  onChange={(e) => {
                    setError("");
                    setSource(e.target.value);
                  }}
                />
              </label>
              <label>
                O importa un archivo JSON
                <Input
                  aria-label="Archivo JSON de plantilla"
                  type="file"
                  accept=".json,application/json"
                  disabled={readingFile}
                  onChange={async (e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    if (!file) return;
                    setError("");
                    if (file.size > 100000) {
                      setError("La plantilla supera el tamaño permitido.");
                      input.value = "";
                      return;
                    }
                    setReadingFile(true);
                    try {
                      const text = await file.text();
                      readTemplate(text);
                      setSource(text);
                    } catch (e) {
                      setError(
                        e instanceof SyntaxError
                          ? "Revisa el formato JSON."
                          : e instanceof Error
                            ? e.message
                            : "No se pudo leer el archivo.",
                      );
                    } finally {
                      setReadingFile(false);
                      input.value = "";
                    }
                  }}
                />
              </label>
            </div>
          ) : (
            <p className="text-muted-foreground">
              Usa una plantilla de ejemplo o importa una de otra aplicación u
              organización.
            </p>
          )}
        </>
      ) : stage === 1 ? (
        <>
          {templates.map((item, i) => (
            <label key={i} className="grid gap-1">
              Destino del paso {i + 1} · {item.method}
              <Input
                className="w-full min-w-0"
                type="url"
                placeholder="https://api.example.com/records"
                value={urls[i]}
                onChange={(e) =>
                  setUrls(
                    urls.map((url, j) => (i === j ? e.target.value : url)),
                  )
                }
              />
            </label>
          ))}
        </>
      ) : (
        <>
          {draft.map(({ step, inputs }, index) => (
            <div
              key={step.id}
              className="min-w-0 break-all rounded-md border p-3"
            >
              <p className="mb-1 text-xs text-muted-foreground">
                Paso {index + 1} · HTTP esperado {step.checks?.[0]?.expected}
              </p>
              <strong>{step.method}</strong> {step.url}
              <p>Datos que completarás · {inputs.join(", ") || "Ninguno"}</p>
              {step.body && (
                <pre className="max-w-full overflow-auto whitespace-pre-wrap break-all text-xs">
                  {step.body}
                </pre>
              )}
            </div>
          ))}
          <p>
            {draft.length === 1
              ? "Se añadirá un paso al borrador."
              : `Se añadirán ${draft.length} pasos al borrador.`}{" "}
            Elige las conexiones locales y prueba en simulación antes de
            publicar.
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {stage > 0 && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError("");
              setStage(stage - 1);
            }}
          >
            <ArrowLeft />
            Atrás
          </Button>
        )}
        <Button type="button" onClick={next} disabled={working || readingFile}>
          {stage === 2 ? "Añadir al borrador" : "Continuar"}
          <ArrowRight />
        </Button>
      </div>
    </section>
  );
}
