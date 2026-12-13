import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RequestStep, RequestVariable } from "./types";

export function StepMappings({
  step,
  onUpdate,
  working,
}: {
  step: RequestStep;
  onUpdate(patch: Partial<RequestStep>): void;
  working: boolean;
}) {
  const { mock, outputs = [] } = step;
  return (
    <fieldset
      disabled={working}
      className="mt-4 grid gap-3 border-t pt-3 text-sm"
    >
      <legend className="font-medium">Encadenar respuestas</legend>
      <p className="text-xs text-muted-foreground">
        Usa el valor público en los siguientes pasos con {"{{variable}}"}.
      </p>
      {outputs.map((item, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          {(["path", "key"] as const).map((field) => (
            <Input
              key={field}
              className="min-w-32 flex-1"
              aria-label={
                field === "path" ? "Ruta de respuesta" : "Variable de destino"
              }
              placeholder={field === "path" ? "data.0.id" : "variable"}
              value={item[field]}
              onChange={(e) =>
                onUpdate({
                  outputs: outputs.map((o, j) =>
                    i === j ? { ...o, [field]: e.target.value } : o,
                  ),
                })
              }
            />
          ))}
          <Button
            variant="ghost"
            type="button"
            onClick={() =>
              onUpdate({ outputs: outputs.filter((_, j) => j !== i) })
            }
          >
            Quitar enlace
          </Button>
        </div>
      ))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={outputs.length >= 30}
        onClick={() =>
          onUpdate({ outputs: [...outputs, { path: "", key: "" }] })
        }
      >
        Enlazar campo
      </Button>
      <label>
        <input
          type="checkbox"
          checked={!!mock}
          onChange={(e) =>
            onUpdate({
              mock: e.target.checked
                ? { status: 200, body: "{}", contentType: "application/json" }
                : undefined,
            })
          }
        />{" "}
        Personalizar respuesta simulada
      </label>
      {mock && (
        <>
          <div className="flex gap-2">
            <Input
              type="number"
              className="w-28"
              min={200}
              max={599}
              aria-label="Estado HTTP simulado"
              value={mock.status}
              onChange={(e) =>
                onUpdate({ mock: { ...mock, status: Number(e.target.value) } })
              }
            />
            <select
              aria-label="Tipo simulado"
              value={mock.contentType}
              onChange={(e) =>
                onUpdate({
                  mock: {
                    ...mock,
                    contentType: e.target.value as typeof mock.contentType,
                  },
                })
              }
            >
              {["application/json", "text/plain", "application/xml"].map(
                (t) => (
                  <option key={t}>{t}</option>
                ),
              )}
            </select>
          </div>
          <textarea
            className="min-h-32 rounded border bg-background p-2 font-mono"
            aria-label="Contenido simulado"
            maxLength={65536}
            value={mock.body}
            onChange={(e) =>
              onUpdate({ mock: { ...mock, body: e.target.value } })
            }
          />
        </>
      )}
    </fieldset>
  );
}

export function EnvironmentGrid({
  variables,
}: {
  variables: RequestVariable[];
}) {
  const rows = new Map(variables.map((v) => [v.key, v]));
  const keys = [
    ...new Set(
      variables.map((v) =>
        v.key.replace(/^env\.(development|test|production)\./, ""),
      ),
    ),
  ].filter(Boolean);
  return (
    <details className="mb-3 overflow-auto rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Comparar entornos
      </summary>
      <table className="mt-3 w-full text-left text-xs">
        <thead>
          <tr>
            {["Clave", "Base", "Desarrollo", "Pruebas", "Producción"].map(
              (t) => (
                <th className="p-2" key={t}>
                  {t}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key} className="border-t">
              <th className="p-2">{key}</th>
              {["", "development", "test", "production"].map((env) => {
                const override = rows.get(env ? "env." + env + "." + key : key);
                const row = override ?? rows.get(key);
                return (
                  <td
                    key={env}
                    className={
                      "max-w-56 break-all p-2 " +
                      (env && override
                        ? "bg-primary/10"
                        : "text-muted-foreground")
                    }
                  >
                    {!row ? "—" : row.secret ? "••••" : row.value || "(vacío)"}
                    {env && !override && row ? " · base" : ""}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
