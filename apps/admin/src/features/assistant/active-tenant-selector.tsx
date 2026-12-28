import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AssistantActiveTenant } from "@/api/assistant-configuration-client";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useMessages } from "@/i18n/core";

const messages = {
  loadFailed: [
    "No se pudieron cargar los espacios de trabajo.",
    "Could not load workspaces.",
    "Não foi possível carregar os espaços de trabalho.",
  ],
  current: [
    "Espacio de trabajo activo",
    "Active workspace",
    "Espaço de trabalho ativo",
  ],
  choose: [
    "Elige un espacio de trabajo",
    "Choose a workspace",
    "Escolha um espaço de trabalho",
  ],
  saving: [
    "Guardando el espacio de trabajo",
    "Saving workspace",
    "Salvando espaço de trabalho",
  ],
  updateFailed: [
    "No se pudo cambiar el espacio de trabajo.",
    "Could not switch workspaces.",
    "Não foi possível mudar de espaço de trabalho.",
  ],
  retry: ["Reintentar", "Retry", "Tentar novamente"],
  retrying: ["Reintentando…", "Retrying…", "Tentando novamente…"],
} as const;

export type ActiveTenantClient = {
  activeTenant: () => Promise<AssistantActiveTenant>;
  setActiveTenant?: (tenantId: number) => Promise<AssistantActiveTenant>;
};

export function ActiveTenantSelector({
  client,
  onScope,
}: {
  client: ActiveTenantClient;
  onScope?: (id: number | null | undefined) => void;
}) {
  const t = useMessages(messages);
  const sessionGeneration = useSessionGeneration();
  const requestGeneration = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const mounted = useRef(false);
  const savingRef = useRef(false);
  const [state, setState] = useState<{
    sessionGeneration: number;
    value: AssistantActiveTenant;
  } | null>(null);
  const [loadError, setLoadError] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadActiveTenant = useCallback(async () => {
    if (savingRef.current) return;
    const request = ++requestGeneration.current;
    const isCurrent = () =>
      request === requestGeneration.current &&
      sessionGeneration === getSessionGeneration() &&
      clientRef.current === client &&
      mounted.current;
    setLoading(true);
    try {
      const next = await client.activeTenant();
      if (!isCurrent()) return;
      setState({ sessionGeneration, value: next });
      setLoadError(null);
    } catch {
      if (!isCurrent()) return;
      setLoadError(sessionGeneration);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [client, sessionGeneration]);

  const updateActive = (tenantId: number) => {
    if (client.setActiveTenant) return client.setActiveTenant(tenantId);
    return Promise.reject(new Error(t("updateFailed")));
  };

  useEffect(() => {
    mounted.current = true;
    savingRef.current = false;
    setState(null);
    setLoadError(null);
    setSaving(false);
    setError(null);
    void loadActiveTenant();
    return () => {
      mounted.current = false;
      requestGeneration.current++;
    };
  }, [loadActiveTenant]);

  useRealtimeRefresh({
    topics: ["account"],
    blocked: saving,
    refresh: loadActiveTenant,
  });

  const currentState =
    state?.sessionGeneration === sessionGeneration ? state.value : null;
  const tenants = currentState?.tenants ?? [];
  const activeTenantId = currentState?.activeTenantId;
  const readFailed = loadError === sessionGeneration;

  // An empty, verified account is distinct from an unresolved tenant.
  useEffect(() => {
    if (!onScope) return;
    if (
      !currentState ||
      !Array.isArray(currentState.tenants) ||
      readFailed ||
      saving
    )
      return onScope(undefined);
    const { activeTenantId, tenants } = currentState;
    if (activeTenantId == null && !tenants.length) return onScope(null);
    const id =
      activeTenantId ?? (tenants.length === 1 ? tenants[0].id : undefined);
    onScope(tenants.some((tenant) => tenant.id === id) ? id : undefined);
  }, [currentState, readFailed, saving, onScope]);

  if (currentState && tenants.length < 2) return null;
  if (!currentState) {
    if (!readFailed) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-3">
        <p className="text-xs text-destructive" role="alert">
          {t("loadFailed")}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadActiveTenant()}
        >
          {loading ? t("retrying") : t("retry")}
        </Button>
      </div>
    );
  }

  const selectTenant = async (tenantId: number) => {
    const scope = sessionGeneration;
    const isCurrent = () =>
      scope === getSessionGeneration() &&
      clientRef.current === client &&
      mounted.current;
    if (savingRef.current || !isCurrent()) return;
    requestGeneration.current++;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const next = await updateActive(tenantId);
      if (isCurrent()) setState({ sessionGeneration: scope, value: next });
    } catch (exception) {
      if (isCurrent())
        setError(
          exception instanceof Error ? exception.message : t("updateFailed"),
        );
    } finally {
      if (isCurrent()) {
        savingRef.current = false;
        setSaving(false);
        setLoading(false);
      }
    }
  };

  return (
    <div className="assistant-workspace-choice border-b bg-muted/30 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <label
          className="text-xs font-medium text-muted-foreground"
          htmlFor="assistant-active-tenant"
        >
          {t("current")}
        </label>
        <select
          id="assistant-active-tenant"
          className="border-input focus-visible:border-ring focus-visible:ring-ring/50 h-8 min-w-0 max-w-full flex-auto rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
          value={activeTenantId ?? ""}
          onChange={(event) => void selectTenant(Number(event.target.value))}
          disabled={saving}
        >
          <option value="" disabled>
            {t("choose")}
          </option>
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>
              {tenant.name}
            </option>
          ))}
        </select>
        {saving ? (
          <LoaderCircle
            className="size-4 animate-spin text-muted-foreground"
            aria-label={t("saving")}
          />
        ) : null}
      </div>
      {error ? (
        <p className="mt-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
