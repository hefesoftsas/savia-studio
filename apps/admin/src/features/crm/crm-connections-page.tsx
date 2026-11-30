import { useRealtimeQuery } from "@/realtime/use-realtime-query";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ElementType,
} from "react";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { readKey } from "@/queries/query-keys";
import { isReadAccessDenied } from "@/queries/read-state";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import Nango from "@nangohq/frontend";
import Hubspot from "@thesvg/react/hubspot";
import Pipedrive from "@thesvg/react/pipedrive";
import Salesforce from "@thesvg/react/salesforce";
import Zoho from "@thesvg/react/zoho";
import { CircleAlert, RotateCcw, Unplug } from "lucide-react";
import type { AppServices } from "@/app-services";
import type {
  CrmConnection,
  CrmProvider,
  CrmProviderId,
} from "@/api/crm-client";
import { Button } from "@/components/ui/button";
import {
  IntegrationGroup,
  IntegrationGroupEmpty,
  IntegrationProviderIcon,
  IntegrationProviderRow,
  IntegrationsPageHeader,
  IntegrationsPageShell,
  type IntegrationStatusTone,
} from "@/features/personal-integrations/integration-ui";
import { Skeleton } from "@/components/ui/skeleton";

type NangoConnectEvent = unknown;

export type NangoConnectFactory = () => {
  openConnectUI(options: {
    sessionToken: string;
    baseURL: string;
    apiURL: string;
    onEvent(event: NangoConnectEvent): void | Promise<void>;
  }): unknown;
};

const browserNangoFactory: NangoConnectFactory = () => new Nango();

function connectionIdFromEvent(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return undefined;
  const candidate = event as {
    connectionId?: unknown;
    payload?: { connectionId?: unknown };
  };
  if (typeof candidate.connectionId === "string") return candidate.connectionId;
  return typeof candidate.payload?.connectionId === "string"
    ? candidate.payload.connectionId
    : undefined;
}

function eventType(event: unknown): string | undefined {
  return event &&
    typeof event === "object" &&
    typeof (event as { type?: unknown }).type === "string"
    ? (event as { type: string }).type
    : undefined;
}

function providerIcon(provider: CrmProviderId) {
  return {
    hubspot: Hubspot,
    salesforce: Salesforce,
    zoho: Zoho,
    pipedrive: Pipedrive,
  }[provider];
}

function connectionStatusLabel(connection: CrmConnection): string {
  return {
    pending: "Pendiente",
    connected: "Conectado",
    reconnect_required: "Requiere reconexión",
    disconnected: "Desconectado",
    failed: "No se pudo conectar",
  }[connection.status];
}

function connectionStatusTone(
  connection: CrmConnection,
): IntegrationStatusTone {
  if (connection.status === "connected") return "success";
  if (
    connection.status === "reconnect_required" ||
    connection.status === "failed"
  )
    return "warning";
  return "neutral";
}

function providerHint(
  provider: CrmProvider,
  connection: CrmConnection | undefined,
): string {
  if (provider.connectionBlocked)
    return "Desconecta el CRM actual de la organización antes de conectar otro.";
  if (connection?.externalAccountLabel) return connection.externalAccountLabel;
  if (provider.availability === "coming_soon") return "Disponible próximamente";
  if (provider.availability !== "enabled") return "Configuración pendiente";
  return "Aún no has conectado una cuenta";
}

function feedbackFrom(exception: unknown): string {
  return exception instanceof Error
    ? exception.message
    : "No fue posible completar la operación de CRM.";
}

function actionLabel(
  provider: CrmProvider,
  connection: CrmConnection | undefined,
): string {
  if (provider.availability !== "enabled") return "No disponible";
  if (connection?.status === "connected") return "Desconectar";
  if (
    connection?.status === "reconnect_required" ||
    connection?.status === "failed"
  )
    return "Reconectar";
  return "Conectar";
}

function CrmIntegrationRows({
  providers,
  connectionsByProvider,
  busy,
  onAction,
  onDisconnect,
  onReconnect,
}: {
  onReconnect: (provider: CrmProvider, connection: CrmConnection) => void;
  onDisconnect: (provider: CrmProvider) => void;
  providers: CrmProvider[];
  connectionsByProvider: Map<CrmProviderId, CrmConnection>;
  busy: boolean;
  onAction: (
    provider: CrmProvider,
    connection: CrmConnection | undefined,
  ) => void;
}) {
  return providers.map((provider) => {
    const Icon = providerIcon(provider.id) as ElementType;
    const connection = connectionsByProvider.get(provider.id);
    const enabled = provider.availability === "enabled";
    const blocked = provider.connectionBlocked === true;
    const connected = connection?.status === "connected";
    const showStatus =
      !!connection &&
      (connected ||
        connection.status === "reconnect_required" ||
        connection.status === "failed" ||
        connection.status === "pending");
    return (
      <IntegrationProviderRow
        key={provider.id}
        name={provider.displayName}
        hint={providerHint(provider, connection)}
        statusLabel={connection ? connectionStatusLabel(connection) : undefined}
        statusTone={connection ? connectionStatusTone(connection) : "neutral"}
        showStatus={showStatus}
        actionLabel={actionLabel(provider, connection)}
        actionVariant={connected ? "outline" : "default"}
        busy={busy}
        disabled={!enabled || blocked}
        muted={!enabled || blocked}
        onAction={() => onAction(provider, connection)}
        secondaryAction={
          connected && connection ? (
            <Button
              size="sm"
              variant="outline"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              disabled={busy || !enabled || blocked}
              onClick={() => onReconnect(provider, connection)}
            >
              <RotateCcw aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Reconectar</span>
            </Button>
          ) : connection &&
            (connection.status === "pending" ||
              connection.status === "reconnect_required" ||
              connection.status === "failed") ? (
            <Button
              size="sm"
              variant="outline"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              disabled={busy || !enabled || blocked}
              onClick={() => onDisconnect(provider)}
            >
              <Unplug aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Desconectar</span>
            </Button>
          ) : undefined
        }
        icon={
          <IntegrationProviderIcon
            Icon={Icon}
            displayName={provider.displayName}
          />
        }
      />
    );
  });
}

export function CrmConnectionsPage({
  services,
  nangoFactory = browserNangoFactory,
  embedded = false,
}: {
  services: Pick<AppServices, "crm">;
  nangoFactory?: NangoConnectFactory;
  embedded?: boolean;
}) {
  const currentTenant = useCurrentTenant();
  const crm = services.crm;
  const sessionGeneration = useSessionGeneration();
  const scope = useMemo(() => {
    if (currentTenant.isPlatformAdmin)
      return { kind: "platform" as const, id: "platform" };
    if (currentTenant.id !== null)
      return { kind: "tenant" as const, id: String(currentTenant.id) };
    return { kind: "principal" as const, id: "current" };
  }, [currentTenant.id, currentTenant.isPlatformAdmin]);
  const queryKey = useMemo(
    () =>
      readKey({ sessionGeneration, ...scope }, "crm-connections", {
        tenantId: currentTenant.id,
        isPlatformAdmin: currentTenant.isPlatformAdmin,
      }),
    [currentTenant.id, currentTenant.isPlatformAdmin, scope, sessionGeneration],
  );
  const latestQueryKey = useRef<typeof queryKey | undefined>(undefined);
  useLayoutEffect(() => {
    latestQueryKey.current = queryKey;
    return () => {
      latestQueryKey.current = undefined;
    };
  }, [queryKey]);
  const [notice, setNotice] = useState<{
    queryKey: typeof queryKey;
    message: string | null;
  }>();
  const feedback = notice?.queryKey === queryKey ? notice.message : null;
  const [disconnectingScopes, setDisconnectingScopes] = useState(
    () => new Set<string>(),
  );
  // Keep one Nango authorization window active while disconnects remain scoped.
  const [authorizing, setAuthorizing] = useState(false);
  const actionScope = hashKey(queryKey);
  const busy = authorizing || disconnectingScopes.has(actionScope);
  const queryClient = useQueryClient();
  const tenantScopeReady =
    currentTenant.scopeStatus === undefined
      ? !currentTenant.isLoading
      : currentTenant.scopeStatus === "platform" ||
        currentTenant.scopeStatus === "resolved";
  const tenantScopeFailed =
    currentTenant.scopeStatus === "error" ||
    currentTenant.scopeStatus === "unavailable";
  const read = useQuery({
    queryKey,
    enabled: tenantScopeReady,
    queryFn: async ({ signal }) => {
      const tenantId = currentTenant.id ?? undefined;
      const [nextProviders, nextConnections] = await Promise.all([
        crm.listProviders(tenantId),
        crm.listConnections(tenantId),
      ]);
      if (signal.aborted)
        throw new DOMException("Read cancelled", "AbortError");
      return {
        providers: nextProviders ?? [],
        connections: nextConnections ?? [],
      };
    },
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey, exact: true });
  const loading =
    currentTenant.scopeStatus === "loading" ||
    (currentTenant.scopeStatus === undefined && currentTenant.isLoading) ||
    (tenantScopeReady && read.isPending && read.data === undefined);
  const accessDenied = isReadAccessDenied(read.error);
  const tenantDataIsCurrent =
    tenantScopeReady && read.data !== undefined && !accessDenied;
  const providersForCurrentTenant = accessDenied
    ? []
    : (read.data?.providers ?? []);
  const connectionsForCurrentTenant = accessDenied
    ? []
    : (read.data?.connections ?? []);
  const loadError = read.error ? feedbackFrom(read.error) : undefined;
  const scopeError = tenantScopeFailed
    ? (currentTenant.scopeError ?? "Unable to resolve the current tenant.")
    : undefined;
  const readFeedback =
    scopeError ?? (accessDenied ? loadError : (feedback ?? loadError));

  useRealtimeQuery({
    topics: ["integrations"],
    tenantId: currentTenant.isPlatformAdmin
      ? 0
      : (currentTenant.id ?? undefined),
    enabled: tenantScopeReady,
    queryKeys: [queryKey],
  });

  const connectionsByProvider = useMemo(
    () =>
      new Map(
        connectionsForCurrentTenant.map((connection) => [
          connection.provider,
          connection,
        ]),
      ),
    [connectionsForCurrentTenant],
  );

  function isCurrentView() {
    return (
      latestQueryKey.current === queryKey &&
      getSessionGeneration() === sessionGeneration
    );
  }

  function showFeedback(message: string | null) {
    if (isCurrentView()) setNotice({ queryKey, message });
  }

  function setDisconnecting(pending: boolean) {
    setDisconnectingScopes((previous) => {
      const next = new Set(previous);
      if (pending) next.add(actionScope);
      else next.delete(actionScope);
      return next;
    });
  }

  async function completeConnection(
    provider: CrmProviderId,
    connectionId: string,
  ) {
    try {
      await services.crm.complete(
        provider,
        connectionId,
        currentTenant.id ?? undefined,
      );
      showFeedback("La conexión CRM quedó validada.");
      await refresh();
    } catch (exception) {
      showFeedback(feedbackFrom(exception));
    } finally {
      setAuthorizing(false);
    }
  }

  async function beginConnection(
    provider: CrmProvider,
    connection: CrmConnection | undefined,
    reconnect = false,
  ) {
    if (
      provider.availability !== "enabled" ||
      provider.connectionBlocked === true ||
      busy
    )
      return;

    if (connection?.status === "connected" && !reconnect) {
      await disconnectConnection(provider);
      return;
    }

    setAuthorizing(true);
    showFeedback(null);
    try {
      const session = await services.crm.createConnectSession(
        provider.id,
        reconnect ||
          connection?.status === "reconnect_required" ||
          connection?.status === "failed",
        currentTenant.id ?? undefined,
      );
      if (!isCurrentView()) {
        setAuthorizing(false);
        return;
      }
      let terminalEventReceived = false;
      let authorizationErrorReceived = false;
      nangoFactory().openConnectUI({
        sessionToken: session.token,
        baseURL: session.connectUrl,
        apiURL: session.apiUrl,
        onEvent: (event) => {
          if (terminalEventReceived) return;
          const type = eventType(event);
          if (type !== "connect" && type !== "close" && type !== "error")
            return;
          if (getSessionGeneration() !== sessionGeneration) {
            terminalEventReceived = true;
            setAuthorizing(false);
            return;
          }
          if (type === "error") {
            // Nango leaves the window open so the user can retry or close it.
            authorizationErrorReceived = true;
            showFeedback("No fue posible completar la autorización del CRM.");
            return;
          }
          terminalEventReceived = true;
          if (type === "connect") {
            const connectionId = connectionIdFromEvent(event);
            if (!connectionId) {
              setAuthorizing(false);
              showFeedback("Nango no informó una conexión válida.");
              return;
            }
            void completeConnection(provider.id, connectionId);
            return;
          }
          setAuthorizing(false);
          if (!authorizationErrorReceived)
            showFeedback("La ventana de conexión se cerró sin cambios.");
        },
      });
    } catch (exception) {
      setAuthorizing(false);
      showFeedback(feedbackFrom(exception));
    }
  }

  async function disconnectConnection(provider: CrmProvider) {
    if (
      provider.availability !== "enabled" ||
      provider.connectionBlocked === true ||
      busy
    )
      return;
    setDisconnecting(true);
    try {
      await services.crm.disconnect(provider.id, currentTenant.id ?? undefined);
      showFeedback("La conexión CRM se desconectó.");
      await refresh();
    } catch (exception) {
      showFeedback(feedbackFrom(exception));
    } finally {
      setDisconnecting(false);
    }
  }

  const rows = (
    <CrmIntegrationRows
      providers={providersForCurrentTenant}
      connectionsByProvider={connectionsByProvider}
      busy={busy}
      onReconnect={(provider, connection) =>
        void beginConnection(provider, connection, true)
      }
      onDisconnect={(provider) => void disconnectConnection(provider)}
      onAction={(provider, connection) =>
        void beginConnection(provider, connection)
      }
    />
  );

  if (embedded) {
    return (
      <>
        {scopeError || feedback || (read.isError && !tenantDataIsCurrent) ? (
          <div
            className="integrations-feedback flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
            role={feedback ? "status" : "alert"}
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
            <p className="leading-6">{readFeedback}</p>
            {currentTenant.scopeStatus === "error" ? (
              <Button
                type="button"
                size="sm"
                variant="link"
                onClick={() => void currentTenant.retry?.()}
              >
                Reintentar
              </Button>
            ) : read.isError &&
              !tenantDataIsCurrent &&
              read.data === undefined &&
              !accessDenied ? (
              <Button
                type="button"
                size="sm"
                variant="link"
                onClick={() => void read.refetch()}
              >
                Reintentar
              </Button>
            ) : null}
          </div>
        ) : null}
        {tenantDataIsCurrent && !feedback ? (
          <ReadRefreshStatus
            refreshing={read.isFetching}
            error={read.isError ? loadError : undefined}
            onRetry={() => void read.refetch()}
          />
        ) : null}
        {loading ? (
          <IntegrationGroup title="CRM" headingId="crm-integrations-heading">
            {Array.from({ length: 4 }, (_, index) => (
              <li key={index} className="px-5 py-4">
                <Skeleton className="h-10 w-full" />
              </li>
            ))}
          </IntegrationGroup>
        ) : tenantDataIsCurrent ? (
          <IntegrationGroup title="CRM" headingId="crm-integrations-heading">
            {rows}
            {providersForCurrentTenant.length === 0 ? (
              <IntegrationGroupEmpty message="No hay integraciones CRM disponibles." />
            ) : null}
          </IntegrationGroup>
        ) : null}
      </>
    );
  }

  return (
    <IntegrationsPageShell>
      <IntegrationsPageHeader title="Conexiones CRM" />

      {scopeError || feedback || (read.isError && !tenantDataIsCurrent) ? (
        <div
          className="integrations-feedback flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
          role={feedback ? "status" : "alert"}
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
          <p className="leading-6">{readFeedback}</p>
          {currentTenant.scopeStatus === "error" ? (
            <Button
              type="button"
              size="sm"
              variant="link"
              onClick={() => void currentTenant.retry?.()}
            >
              Reintentar
            </Button>
          ) : read.isError &&
            !tenantDataIsCurrent &&
            read.data === undefined &&
            !accessDenied ? (
            <Button
              type="button"
              size="sm"
              variant="link"
              onClick={() => void read.refetch()}
            >
              Reintentar
            </Button>
          ) : null}
        </div>
      ) : null}
      {tenantDataIsCurrent && !feedback ? (
        <ReadRefreshStatus
          refreshing={read.isFetching}
          error={read.isError ? loadError : undefined}
          onRetry={() => void read.refetch()}
        />
      ) : null}

      {loading ? (
        <IntegrationGroup title="CRM">
          {Array.from({ length: 4 }, (_, index) => (
            <li key={index} className="px-5 py-4">
              <Skeleton className="h-10 w-full" />
            </li>
          ))}
        </IntegrationGroup>
      ) : tenantDataIsCurrent ? (
        <IntegrationGroup title="CRM">
          {rows}
          {providersForCurrentTenant.length === 0 ? (
            <IntegrationGroupEmpty message="No hay integraciones CRM disponibles." />
          ) : null}
        </IntegrationGroup>
      ) : null}
    </IntegrationsPageShell>
  );
}
