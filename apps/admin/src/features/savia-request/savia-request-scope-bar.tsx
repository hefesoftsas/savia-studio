import { Building2 } from "lucide-react";
import { useSaviaRequestWorkspace } from "./savia-request-provider";
import {
  scopeLabel as labelForScope,
  useTenantOptions,
} from "./savia-request-scope";

export function SaviaRequestScopeBar() {
  const {
    scope,
    scopeLabel,
    canOverrideScope,
    scopeOptions,
    isPlatformAdmin,
    applyScopeOverride,
    busy,
  } = useSaviaRequestWorkspace();
  const tenants = useTenantOptions(canOverrideScope && isPlatformAdmin);

  return (
    <div
      className="flex flex-wrap items-center gap-2 py-1 text-xs text-muted-foreground"
      role="status"
    >
      <Building2 className="size-4 text-primary" aria-hidden="true" />
      {!canOverrideScope && (
        <span className="min-w-0 break-words text-sm font-medium text-foreground">
          {scopeLabel}
        </span>
      )}
      {canOverrideScope && !isPlatformAdmin ? (
        <label className="ml-auto flex min-w-0 max-w-full items-center gap-2">
          <span className="sr-only">Espacio de trabajo</span>
          <select
            className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm max-sm:h-11"
            disabled={busy}
            onChange={(event) => applyScopeOverride(event.target.value || null)}
            value={scope ?? ""}
          >
            <option value="" disabled>
              Elige un espacio de trabajo
            </option>
            {scopeOptions.map((option) => (
              <option key={option} value={option}>
                {labelForScope(option)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {canOverrideScope && isPlatformAdmin ? (
        <label className="ml-auto flex min-w-0 max-w-full items-center gap-2">
          <span className="sr-only">Espacio de trabajo</span>
          <select
            className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm max-sm:h-11"
            disabled={busy || tenants.status === "loading"}
            onChange={(event) => applyScopeOverride(event.target.value || null)}
            value={scope ?? ""}
          >
            <option value="" disabled>
              {tenants.status === "loading"
                ? "Cargando espacios…"
                : "Elige un espacio de trabajo"}
            </option>
            {tenants.options.map((option) => (
              <option key={option.scope} value={option.scope}>
                {option.name} (#{option.id})
              </option>
            ))}
            {scope &&
            !tenants.options.some((option) => option.scope === scope) ? (
              <option key={scope} value={scope}>
                {scopeLabel}
              </option>
            ) : null}
          </select>
        </label>
      ) : null}
    </div>
  );
}
