import type { RequestStep } from "./types";

const durations = new Map([
  [60, "1 minuto"],
  [300, "5 minutos"],
  [900, "15 minutos"],
  [3600, "1 hora"],
  [21600, "6 horas"],
  [86400, "1 día"],
  [604800, "7 días"],
]);

export function CacheEditor({
  step,
  auth,
  working,
  onUpdate,
}: {
  step: RequestStep;
  auth: boolean;
  working: boolean;
  onUpdate(patch: Partial<RequestStep>): void;
}) {
  const eligible = !auth && ["GET", "HEAD"].includes(step.method);
  const cache = step.cache ?? {
    enabled: false,
    scope: "tenant",
    ttlSeconds: 300,
  };
  const update = (patch: Partial<typeof cache>) =>
    onUpdate({ cache: { ...cache, ...patch } });
  return (
    <fieldset
      className="space-y-3 rounded-md border p-4 text-sm"
      disabled={working}
    >
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          checked={cache.enabled}
          disabled={!eligible && !cache.enabled}
          onChange={(event) =>
            update({
              enabled: event.target.checked,
              scope: event.target.checked ? "tenant" : cache.scope,
            })
          }
        />
        Reutilizar respuestas en caché
      </label>
      <p className="text-muted-foreground">
        {auth
          ? "Los flows de autenticación omiten la caché."
          : !eligible
            ? "Solo disponible para GET y HEAD."
            : "Solo se reutilizan respuestas válidas en ejecuciones reales. Las simulaciones omiten la caché."}
      </p>
      {eligible && cache.enabled && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 font-medium">
              Alcance de la caché
              <select
                className="h-9 rounded-md border bg-background px-2"
                value={cache.scope}
                onChange={(e) =>
                  update({
                    scope: e.target.value === "public" ? "public" : "tenant",
                  })
                }
              >
                <option value="tenant">Solo este tenant</option>
                <option value="public">Público entre tenants</option>
                {cache.scope === "connection" && (
                  <option disabled value="connection">
                    Conexión no disponible
                  </option>
                )}
              </select>
            </label>
            <label className="grid gap-1.5 font-medium">
              Vigencia
              <select
                className="h-9 rounded-md border bg-background px-2"
                value={cache.ttlSeconds}
                onChange={(e) => update({ ttlSeconds: Number(e.target.value) })}
              >
                {!durations.has(cache.ttlSeconds) && (
                  <option value={cache.ttlSeconds}>
                    {cache.ttlSeconds} segundos
                  </option>
                )}
                {Array.from(durations, ([seconds, name]) => (
                  <option key={seconds} value={seconds}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {cache.scope === "public" && (
            <p
              className="rounded-md bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300"
              role="alert"
            >
              Otros tenants podrán reutilizar esta respuesta. Usa este alcance
              solo para datos públicos sin información personal ni credenciales.
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
