import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { RequestStep } from "./types";
import {
  generateRequestCode,
  importCurl,
  importOpenApi,
  importPostman,
  type TransferResult,
} from "./request-transfer-core";

type Mode = "curl" | "postman" | "openapi" | "code";
const labels: Record<Mode, string> = {
  curl: "cURL",
  postman: "Postman",
  openapi: "OpenAPI",
  code: "Código",
};

export function RequestTransfer({
  step,
  working,
  onAppend,
}: {
  step: RequestStep;
  working: boolean;
  onAppend(steps: RequestStep[]): void;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [source, setSource] = useState("");
  const [result, setResult] = useState<TransferResult | null>(null);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [format, setFormat] = useState<"curl" | "python" | "javascript">(
    "curl",
  );
  const openImport = (next: Exclude<Mode, "code">) => {
    setMode(next);
    setSource("");
    setResult(null);
    setError("");
  };
  const parse = () => {
    try {
      const parsed =
        mode === "curl"
          ? importCurl(source)
          : mode === "postman"
            ? importPostman(source)
            : importOpenApi(source);
      setResult(parsed);
      setError("");
    } catch (caught) {
      setResult(null);
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudo leer el contenido.",
      );
    }
  };
  const code = mode === "code" ? generateRequestCode(step, format) : "";
  return (
    <>
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="text-muted-foreground" aria-hidden>
          Importar
        </span>
        {(["curl", "postman", "openapi"] as const).map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            className="px-2 text-xs"
            variant="ghost"
            disabled={working}
            onClick={() => openImport(kind)}
          >
            <span className="sr-only">Importar </span>
            {labels[kind]}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="px-2 text-xs text-primary sm:ml-auto"
          disabled={working}
          onClick={() => {
            setMode("code");
            setError("");
          }}
        >
          Generar código
        </Button>
      </div>
      {mode ? (
        <Dialog open onOpenChange={(open) => !open && setMode(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>
                {mode === "code"
                  ? "Código del paso"
                  : `Importar ${labels[mode]}`}
              </DialogTitle>
              <DialogDescription>
                {mode === "code"
                  ? "Se omiten las credenciales reconocidas. Revisa el código y sustituye las variables antes de usarlo."
                  : "Pega el contenido para revisar los pasos antes de agregarlos."}
              </DialogDescription>
            </DialogHeader>
            {mode === "code" ? (
              <>
                <div className="flex gap-2">
                  {(["curl", "python", "javascript"] as const).map((item) => (
                    <Button
                      key={item}
                      type="button"
                      size="sm"
                      variant={format === item ? "default" : "outline"}
                      onClick={() => {
                        setFormat(item);
                        setCopyStatus("");
                      }}
                    >
                      {item === "javascript"
                        ? "JavaScript"
                        : item === "python"
                          ? "Python"
                          : "cURL"}
                    </Button>
                  ))}
                </div>
                <Textarea
                  aria-label="Código generado"
                  readOnly
                  value={code}
                  rows={12}
                  className="font-mono text-xs"
                />
                <p role="status" className="text-xs">
                  {copyStatus}
                </p>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(code);
                        setCopyStatus("Código copiado.");
                      } catch {
                        setCopyStatus(
                          "Selecciona el código y cópialo manualmente.",
                        );
                      }
                    }}
                  >
                    Copiar código
                  </Button>
                  <Button type="button" onClick={() => setMode(null)}>
                    Cerrar
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                {mode !== "curl" && (
                  <label className="grid gap-1 text-sm">
                    {mode === "openapi"
                      ? "Abrir archivo OpenAPI (JSON/YAML)"
                      : "Abrir colección Postman (JSON)"}
                    <input
                      className="max-w-full"
                      type="file"
                      accept={
                        mode === "openapi"
                          ? ".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                          : ".json,application/json"
                      }
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setResult(null);
                        setSource("");
                        setError("");
                        if (file.size > 5_000_000) {
                          setError("El archivo supera 5 MB.");
                          return;
                        }
                        try {
                          setSource(await file.text());
                        } catch {
                          setError("No se pudo abrir el archivo.");
                        }
                      }}
                    />
                  </label>
                )}
                <Textarea
                  aria-label={`Contenido ${labels[mode]}`}
                  value={source}
                  onChange={(event) => {
                    setSource(event.target.value);
                    setResult(null);
                    setError("");
                  }}
                  rows={9}
                  className="font-mono text-xs"
                  placeholder={
                    mode === "curl"
                      ? "curl --request GET 'https://api.example.com/items'"
                      : mode === "openapi"
                        ? "Pega aquí JSON o YAML"
                        : "Pega aquí JSON"
                  }
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={parse}
                    disabled={!source.trim()}
                  >
                    Revisar importación
                  </Button>
                </div>
                {error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
                {result ? (
                  <section
                    aria-live="polite"
                    className="space-y-2 rounded-md border p-3 text-sm"
                  >
                    <p className="font-medium">
                      Vista previa: {result.steps.length} paso(s)
                    </p>
                    <ul className="max-h-40 space-y-1 overflow-y-auto">
                      {result.steps.map((item) => (
                        <li key={item.id} className="truncate">
                          <span className="font-mono">{item.method}</span>{" "}
                          {item.name} —{" "}
                          <span className="font-mono">{item.url}</span>
                        </li>
                      ))}
                    </ul>
                    {result.skipped.length ? (
                      <div>
                        <p className="font-medium">
                          Omitido durante la importación
                        </p>
                        <ul className="list-inside list-disc">
                          {result.skipped.map((item, index) => (
                            <li key={`${index}-${item}`}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </section>
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setMode(null)}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    disabled={!result?.steps.length || working}
                    onClick={() => {
                      if (result) onAppend(result.steps);
                      setMode(null);
                    }}
                  >
                    Agregar pasos
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
