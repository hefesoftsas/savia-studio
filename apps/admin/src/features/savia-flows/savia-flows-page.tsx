import { saviaFlowsFramePath } from "./native-link";
import { attachDashboardFrame } from "./dashboard-frame";
import { useCanAccess } from "ra-core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { AppServices } from "@/app-services";
import { RouteLoading } from "@/components/admin/route-loading";
import { useMessages } from "@/i18n/core";
import { defaultAppLocale, isAppLocale } from "@/i18n/app-locale";
import { flowsHostMessages } from "@/i18n/locales/flows-host";
import {
  listStudioTenants,
  selectStudioTenant,
  type StudioTenant,
} from "@/features/studio/studio-tenants";
import {
  createSaviaFlowsHostBridge,
  saviaFlowsGateState,
  type FlowsTheme,
} from "./bridge";
import { isSaviaFlowsDisabled } from "./availability";
import { CollectionOutboxDiagnostics } from "./collection-outbox-diagnostics";

const forwardedTokens = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--border",
  "--input",
  "--ring",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-ring",
];

export function readSaviaFlowsTheme(): FlowsTheme {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const locale = root.lang.split("-")[0];
  return {
    locale: isAppLocale(locale) ? locale : defaultAppLocale,
    mode: root.classList.contains("dark") ? "dark" : "light",
    colorTheme: root.dataset.colorTheme ?? "emerald",
    variables: Object.fromEntries(
      forwardedTokens
        .map((token) => [token, style.getPropertyValue(token).trim()])
        .filter(([, value]) => value),
    ),
  };
}

export const saviaFlowsFrameKey = (tenantId: number) => `tenant-${tenantId}`;

export function SaviaFlowsPage({ services }: { services: AppServices }) {
  const t = useMessages(flowsHostMessages);
  if (isSaviaFlowsDisabled())
    return (
      <p className="p-6" role="status">
        {t("Savia Flows is disabled in this environment.")}
      </p>
    );
  return <SaviaFlowsEditor services={services} />;
}

function SaviaFlowsEditor({ services }: { services: AppServices }) {
  const t = useMessages(flowsHostMessages);
  const { canAccess, isPending } = useCanAccess({
    resource: "savia-flows",
    action: "list",
  });
  const [params, setParams] = useSearchParams();
  const [tenants, setTenants] = useState<StudioTenant[]>([]);
  const [loadedTenantId, setLoadedTenantId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const bridge = useRef<
    ReturnType<typeof createSaviaFlowsHostBridge> | undefined
  >(undefined);

  useEffect(() => {
    if (isPending || !canAccess) return;
    let active = true;
    void listStudioTenants(services)
      .then((items) => {
        if (active) {
          setTenants(items);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : t("Could not load tenants."),
          );
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [isPending, canAccess, services, t]);

  const requested = params.get("tenantId");
  const selectedId =
    requested && /^\d+$/.test(requested) ? Number(requested) : undefined;
  const selected =
    selectStudioTenant(tenants, selectedId) ??
    (tenants.length === 1 ? tenants[0] : undefined);
  useEffect(() => {
    if (!selected || params.get("tenantId") === String(selected.tenantId))
      return;
    const next = new URLSearchParams(params);
    next.delete("workflowId");
    next.set("tenantId", String(selected.tenantId));
    setParams(next, { replace: true });
  }, [selected, params, setParams]);

  useEffect(() => {
    if (!selected) return;
    const update = () => bridge.current?.setTheme(readSaviaFlowsTheme());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-color-theme", "lang"],
    });
    update();
    return () => observer.disconnect();
  }, [selected?.tenantId]);

  const tenantLabel = selected?.label ?? "";
  const frameReady = selected?.tenantId === loadedTenantId;
  const gate = saviaFlowsGateState({
    isPending,
    canAccess: Boolean(canAccess),
    loading,
  });
  const title = t("Savia Flows editor");
  const framePath = selected
    ? saviaFlowsFramePath(selected.tenantId, params)
    : "/flows-ui/";
  useLayoutEffect(() => {
    setLoadedTenantId(null);
    if (gate !== "ready" || error || !selected || !frame.current) return;
    const detach = attachDashboardFrame(
      frame.current,
      selected,
      services.apiClient,
      title,
      readSaviaFlowsTheme,
      (next) => {
        bridge.current = next;
        setLoadedTenantId(selected.tenantId);
      },
      framePath,
    );
    return () => {
      bridge.current = undefined;
      detach();
    };
  }, [gate, error, selected, services.apiClient, title, framePath]);
  if (gate === "loading")
    return <RouteLoading variant="screens" label={t("Loading Savia Flows…")} />;
  if (gate === "denied")
    return (
      <p className="p-6" role="alert">
        {t("Savia Flows is available to active tenant members.")}
      </p>
    );
  if (error)
    return (
      <p className="p-6" role="alert">
        {t("Could not load tenants.")} {error}
      </p>
    );
  if (!tenants.length)
    return (
      <p className="p-6" role="status">
        {t("Choose an active tenant to use Savia Flows.")}
      </p>
    );

  return (
    <main className="flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground">
      <header className="flows-workspace-heading flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-card px-5 py-3">
        <div className="min-w-0 wrap-anywhere">
          <h1 className="text-lg font-semibold">Savia Flows</h1>
          <p className="text-xs text-muted-foreground">{tenantLabel}</p>
        </div>
        {tenants.length > 1 ? (
          <label className="flex min-w-0 max-w-full items-center gap-2 text-sm">
            <span>{t("Tenant")}</span>
            <select
              aria-label={t("Tenant")}
              className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2"
              value={selected ? String(selected.tenantId) : ""}
              onChange={(event) => {
                const next = new URLSearchParams(params);
                next.delete("workflowId");
                next.set("tenantId", event.target.value);
                setParams(next);
              }}
            >
              <option value="" disabled>
                {t("Select a tenant")}
              </option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.tenantId}>
                  {tenant.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </header>
      {selected && (
        <CollectionOutboxDiagnostics
          tenantId={selected.tenantId}
          client={services.apiClient}
          authSession={services.authSession}
        />
      )}
      {selected ? (
        <div
          key={saviaFlowsFrameKey(selected.tenantId)}
          ref={frame}
          className="relative flex min-h-0 flex-1"
          aria-busy={!frameReady}
        >
          {!frameReady && (
            <div
              className="absolute inset-0 z-10 grid place-items-center bg-background"
              role="status"
              aria-live="polite"
            >
              <span className="text-sm text-muted-foreground">
                {t("Loading Savia Flows…")}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="grid min-h-96 flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
          {t("Select a tenant to open its Savia Flows workspace.")}
        </div>
      )}
    </main>
  );
}
