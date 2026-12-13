import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RequestStep, RequestRun } from "./types";

export const environmentNames = {
  development: "Desarrollo",
  test: "Pruebas",
  production: "Producción",
};
export function EnvironmentSelect({
  value,
  onChange,
  disabled,
}: {
  value: RequestRun["environment"];
  onChange(value: RequestRun["environment"]): void;
  disabled: boolean;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      Entorno
      <select
        className="h-9 rounded-md border bg-background px-2"
        disabled={disabled}
        value={value ?? ""}
        onChange={(e) =>
          onChange((e.target.value || undefined) as RequestRun["environment"])
        }
      >
        <option value="">Base</option>
        {Object.entries(environmentNames).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

type Props = {
  step: RequestStep;
  working: boolean;
  onUpdate(patch: Partial<RequestStep>): void;
};
export function RequestChecks({ step, working, onUpdate }: Props) {
  const checks = step.checks ?? [];
  return (
    <fieldset
      className="space-y-3 rounded-md border p-3 text-sm"
      disabled={working}
    >
      <p>
        Comprueba el estado HTTP o un campo de la respuesta. Usa puntos para
        navegar por objetos y listas, por ejemplo <code>data.0.id</code>. El
        primer fallo detiene el flow.
      </p>
      {checks.map((check, index) => {
        const patch = (next: Partial<typeof check>) =>
          onUpdate({
            checks: checks.map((row, i) =>
              i === index ? { ...row, ...next } : row,
            ),
          });
        return (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <select
              className="h-9 rounded-md border bg-background px-2"
              aria-label={`Prueba ${index + 1}`}
              value={check.kind}
              onChange={(e) =>
                patch({
                  kind: e.target.value as typeof check.kind,
                  expected: e.target.value === "status" ? "200" : "",
                  path: "",
                })
              }
            >
              <option value="status">Estado HTTP</option>
              <option value="exists">Existe el campo</option>
              <option value="equals">Campo igual a</option>
            </select>
            {check.kind !== "status" && (
              <Input
                className="min-w-28 flex-1"
                aria-label="Ruta del campo"
                placeholder="data.id"
                value={check.path}
                onChange={(e) => patch({ path: e.target.value })}
              />
            )}
            {check.kind !== "exists" && (
              <Input
                className="min-w-24 flex-1"
                aria-label="Valor esperado"
                placeholder="Valor esperado"
                value={check.expected}
                onChange={(e) => patch({ expected: e.target.value })}
              />
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                onUpdate({ checks: checks.filter((_, i) => i !== index) })
              }
            >
              Quitar prueba
            </Button>
          </div>
        );
      })}
      <Button
        disabled={checks.length >= 30}
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          onUpdate({
            checks: [...checks, { kind: "status", path: "", expected: "200" }],
          })
        }
      >
        Agregar prueba
      </Button>
    </fieldset>
  );
}

export function AuthTools({ step, working, onUpdate }: Props) {
  const [type, setType] = useState("bearer");
  const [key, setKey] = useState("X-API-Key");
  const [variable, setVariable] = useState("");
  const oauth = step.oauth;
  if (oauth)
    return (
      <fieldset disabled={working} className="grid gap-2 text-sm">
        <label>
          OAuth 2.0
          <select
            className="ml-2 rounded border bg-background p-2"
            value={oauth.authorizationUrl === undefined ? "client" : "pkce"}
            onChange={(e) =>
              onUpdate({
                oauth: {
                  ...oauth,
                  authorizationUrl: e.target.value === "pkce" ? "" : undefined,
                  redirectUri: e.target.value === "pkce" ? "" : undefined,
                },
              })
            }
          >
            <option value="client">Credenciales de cliente</option>
            <option value="pkce">Código de autorización · PKCE</option>
          </select>
        </label>
        {oauth.authorizationUrl !== undefined ? (
          <>
            <label>
              URL HTTPS de autorización
              <Input
                value={oauth.authorizationUrl}
                onChange={(e) =>
                  onUpdate({
                    oauth: { ...oauth, authorizationUrl: e.target.value },
                  })
                }
              />
            </label>
            <label>
              URL de retorno registrada
              <Input
                value={oauth.redirectUri ?? ""}
                onChange={(e) =>
                  onUpdate({ oauth: { ...oauth, redirectUri: e.target.value } })
                }
              />
            </label>
          </>
        ) : (
          <p>
            Usa nombres de variables guardadas. El secreto debe estar marcado
            como secreto.
          </p>
        )}
        {(
          [
            ["tokenUrl", "URL HTTPS del token"],
            ["clientIdKey", "Variable del cliente"],
            ["clientSecretKey", "Variable del secreto"],
            ["scope", "Permisos OAuth (opcional)"],
          ] as const
        )
          .filter(
            ([field]) =>
              field !== "clientSecretKey" ||
              oauth.authorizationUrl === undefined,
          )
          .map(([field, label]) => (
            <label key={field}>
              {label}
              <Input
                value={oauth[field] ?? ""}
                onChange={(e) =>
                  onUpdate({ oauth: { ...oauth, [field]: e.target.value } })
                }
              />
            </label>
          ))}
      </fieldset>
    );
  if (step.auth) return null;
  const header = type === "bearer" ? "Authorization" : key.trim();
  const duplicate = Object.keys(step.headers).some(
    (name) => name.toLowerCase() === header.toLowerCase(),
  );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">
        Agregar Bearer o API Key
      </summary>
      <fieldset disabled={working} className="mt-2 grid gap-2">
        <select
          aria-label="Tipo de credencial"
          className="h-9 rounded-md border bg-background px-2"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="bearer">Bearer Token</option>
          <option value="key">API Key</option>
        </select>
        {type === "key" && (
          <label>
            Nombre del header
            <Input value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
        )}
        <label>
          Nombre de la variable secreta
          <Input
            value={variable}
            placeholder="api_token"
            onChange={(e) => setVariable(e.target.value)}
          />
        </label>
        {duplicate && (
          <p>Este header ya existe. Edítalo en la lista de abajo.</p>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            duplicate ||
            !/^[\w-]+$/.test(header) ||
            !/^[\w.-]{1,120}$/.test(variable)
          }
          onClick={() => {
            onUpdate({
              headers: {
                ...step.headers,
                [header]: `${type === "bearer" ? "Bearer " : ""}{{${variable}}}`,
              },
            });
            setVariable("");
          }}
        >
          Agregar credencial
        </Button>
      </fieldset>
    </details>
  );
}
