import { useRealtimeQuery } from "@/realtime/use-realtime-query";
import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useState, type ElementType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSessionGeneration } from "@/auth/session-scope";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { readKey } from "@/queries/query-keys";
import {
  isReadAccessDenied,
  isReadAuthenticationRequired,
  isReadNotFound,
} from "@/queries/read-state";
import { ApiClientError } from "@/api/api-client";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import Nango from "@nangohq/frontend";
import GoogleCalendar from "@thesvg/react/google-calendar";
import GoogleDrive from "@thesvg/react/google-drive";
import Gmail from "@thesvg/react/gmail";
import MicrosoftOnedrive from "@thesvg/react/microsoft-onedrive";
import MicrosoftOutlook from "@thesvg/react/microsoft-outlook";
import Jira from "@thesvg/react/jira";
import Linear from "@thesvg/react/linear";
import Github from "@thesvg/react/github";
import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import Zoom from "@thesvg/react/zoom";
import Slack from "@thesvg/react/slack";
import MicrosoftTeams from "@thesvg/react/microsoft-teams";
import type { AppServices } from "@/app-services";
import type {
  PersonalIntegrationConnection,
  PersonalIntegrationProvider,
  PersonalIntegrationProviderId,
} from "@/api/personal-integrations-client";
import { CrmConnectionsPage } from "@/features/crm/crm-connections-page";
import { WhatsappConnectionsPage } from "@/features/whatsapp/whatsapp-connections-page";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { CompanionDownloads } from "./companion-downloads";
import { CompanionRunnerStatus } from "./companion-runner-status";
import { AiAssistantsConnect } from "./ai-assistants-connect";
import { VirtualEmployeesManagement } from "./virtual-employees-management";
import { useMessages } from "@/i18n/core";
import { personalIntegrationsMessages } from "@/i18n/locales/integrations";
import {
  IntegrationGroup,
  IntegrationGroupEmpty,
  IntegrationGroupsSkeleton,
  IntegrationProviderIcon,
  IntegrationProviderRow,
  IntegrationsPageHeader,
  IntegrationsPageShell,
  type IntegrationStatusTone,
} from "./integration-ui";

import {
  usePersonalConnectionAction,
  type PersonalNangoConnectFactory,
} from "./use-personal-connection-action";
export type { PersonalNangoConnectFactory } from "./use-personal-connection-action";

const browserNangoFactory: PersonalNangoConnectFactory = () => new Nango();

type ProviderRow = Pick<PersonalIntegrationProvider, "id" | "displayName"> &
  Partial<Pick<PersonalIntegrationProvider, "availability">>;

// A name lets us show a saved account even if the provider registry is offline.
const providerNames: ProviderRow[] = [
  { id: "zoom", displayName: "Zoom" },
  { id: "google_drive", displayName: "Google Drive" },
  { id: "gmail", displayName: "Gmail" },
  { id: "google_calendar", displayName: "Google Calendar" },
  { id: "outlook", displayName: "Outlook" },
  { id: "onedrive_personal", displayName: "OneDrive Personal" },
  { id: "onedrive_business", displayName: "OneDrive for Business" },
  { id: "jira", displayName: "Jira Cloud" },
  { id: "linear", displayName: "Linear" },
  { id: "github", displayName: "GitHub" },
  { id: "slack", displayName: "Slack" },
  { id: "microsoft_teams", displayName: "Microsoft Teams" },
];

function isMaintenance(error: unknown): error is ApiClientError {
  return (
    error instanceof ApiClientError &&
    error.status === 503 &&
    error.code === "MAINTENANCE"
  );
}

function integrationRetryDelay(attempt: number, error: Error) {
  if (isMaintenance(error)) {
    return error.retryAt === undefined
      ? 60_000
      : Math.max(0, error.retryAt - Date.now());
  }
  return Math.min(1000 * 2 ** attempt, 30_000);
}

function providerIcon(provider: PersonalIntegrationProviderId) {
  return {
    zoom: Zoom,
    google_drive: GoogleDrive,
    gmail: Gmail,
    google_calendar: GoogleCalendar,
    outlook: MicrosoftOutlook,
    onedrive_personal: MicrosoftOnedrive,
    onedrive_business: MicrosoftOnedrive,
    jira: Jira,
    linear: Linear,
    github: Github,
    slack: Slack,
    microsoft_teams: MicrosoftTeams,
  }[provider];
}

function providerHint(
  t: (
    key: keyof typeof personalIntegrationsMessages & string,
    params?: Record<string, string | number>,
  ) => string,
  provider: ProviderRow,
  connection: PersonalIntegrationConnection | undefined,
): string {
  if (!provider.availability && !connection) return "";
  if (
    provider.availability === "unavailable" &&
    (!connection || connection.status === "disconnected")
  ) {
    if (provider.id === "jira")
      return t(
        "Un administrador debe habilitar Jira en Nango. Después podrás conectar tu cuenta aquí.",
      );
    if (provider.id === "linear")
      return t(
        "Un administrador debe habilitar Linear en Nango. Después podrás conectar tu cuenta aquí.",
      );
    if (provider.id === "github")
      return t(
        "Un administrador debe habilitar GitHub en Nango. Después podrás conectar tu cuenta aquí.",
      );
    if (provider.id === "slack" || provider.id === "microsoft_teams")
      return t(
        "Un administrador debe habilitar %{provider} en Nango. Después podrás conectar tu cuenta aquí.",
        { provider: provider.displayName },
      );
    return "";
  }
  const collaborationDescription =
    provider.id === "slack"
      ? t("Comparte resúmenes de registros en canales de Slack.")
      : provider.id === "microsoft_teams"
        ? t("Comparte resúmenes de registros en canales de Microsoft Teams.")
        : undefined;
  const issueDescription =
    provider.id === "jira"
      ? t("Conecta Jira Cloud para previsualizar incidencias en Páginas.")
      : provider.id === "linear"
        ? t("Conecta Linear para previsualizar incidencias en Páginas.")
        : provider.id === "github"
          ? t(
              "Conecta GitHub para previsualizar incidencias y pull requests en Páginas.",
            )
          : undefined;
  if (connection?.status === "connected")
    return connection.externalAccountLabel
      ? `${t("Conectado como %{label}.", {
          label: connection.externalAccountLabel,
        })}${collaborationDescription ? ` ${collaborationDescription}` : ""}`
      : (collaborationDescription ??
          t("Conexión autorizada y lista para usarse."));
  if (connection?.status === "reconnect_required")
    return t("La sesión expiró. Vuelve a conectar para continuar usándola.");
  if (connection?.status === "failed")
    return t("La última sincronización falló. Intenta reconectar la cuenta.");
  if (connection?.status === "pending")
    return t("Finalizando la autorización en segundo plano…");
  return collaborationDescription ?? issueDescription ?? "";
}

function connectionStatusLabel(
  t: (key: keyof typeof personalIntegrationsMessages & string) => string,
  connection: PersonalIntegrationConnection,
): string {
  switch (connection.status) {
    case "connected":
      return t("Conectada");
    case "reconnect_required":
      return t("Reconectar");
    case "failed":
      return t("Falló");
    case "pending":
      return t("Pendiente");
    case "disconnected":
    default:
      return t("Desconectada");
  }
}

function providerStatusLabel(
  t: (key: keyof typeof personalIntegrationsMessages & string) => string,
  provider: ProviderRow,
  connection: PersonalIntegrationConnection | undefined,
): string | undefined {
  if (connection && connection.status !== "disconnected")
    return connectionStatusLabel(t, connection);
  if (provider.availability === "unavailable")
    return provider.id === "jira" ||
      provider.id === "linear" ||
      provider.id === "github" ||
      provider.id === "slack" ||
      provider.id === "microsoft_teams"
      ? t("Requiere configuración")
      : undefined;
  return undefined;
}

function connectionStatusTone(
  connection: PersonalIntegrationConnection,
): IntegrationStatusTone {
  switch (connection.status) {
    case "connected":
      return "success";
    case "reconnect_required":
    case "failed":
      return "warning";
    case "pending":
    case "disconnected":
    default:
      return "neutral";
  }
}

function actionLabel(
  t: (key: keyof typeof personalIntegrationsMessages & string) => string,
  provider: ProviderRow,
  connection: PersonalIntegrationConnection | undefined,
): string {
  if (
    provider.availability === "unavailable" ||
    (!provider.availability && !connection)
  )
    return t("No disponible");
  if (connection?.status === "connected") return t("Desconectar");
  if (
    connection?.status === "reconnect_required" ||
    connection?.status === "failed"
  )
    return t("Reconectar");
  if (connection?.status === "pending") return t("Reintentar");
  return t("Conectar");
}

export function PersonalIntegrationsPage({
  services,
  nangoFactory = browserNangoFactory,
}: {
  services: Pick<
    AppServices,
    | "personalIntegrations"
    | "authProvider"
    | "crm"
    | "dataProvider"
    | "virtualEmployees"
  > &
    Partial<Pick<AppServices, "apiClient">> &
    Partial<Pick<AppServices, "whatsapp">> & {
      assistantConfiguration?: AppServices["assistantConfiguration"];
    };
  nangoFactory?: PersonalNangoConnectFactory;
}) {
  const t = useMessages(personalIntegrationsMessages);
  const sections = [
    ["connections", t("Cuentas y Conexiones")],
    ["crm", t("CRM")],
    ["whatsapp", "WhatsApp"],
    ["virtual-employees", t("Empleados Virtuales (IA)")],
    ["ai-assistants", t("ChatGPT y Claude")],
    ["apps", t("Aplicaciones")],
  ] as const;
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab =
    sections.find(([id]) => id === searchParams.get("tab"))?.[0] ??
    "connections";
  const selectTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next);
  };
  const sessionGeneration = useSessionGeneration();
  const paused = useSessionReadsPaused();
  return (
    <IntegrationsPageShell>
      <IntegrationsPageHeader
        title={t("Integraciones")}
        description={t(
          "Conecta tus cuentas, servicios y configura los empleados virtuales de IA para Savia.",
        )}
      />

      <Tabs
        value={activeTab}
        onValueChange={selectTab}
        className="w-full space-y-6"
      >
        <label className="integrations-section-picker grid gap-2 text-sm font-medium md:hidden">
          {t("Sección")}
          <select
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-foreground"
            value={activeTab}
            onChange={(event) => selectTab(event.currentTarget.value)}
          >
            {sections.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <TabsList className="integrations-tabs mb-2 hidden w-full flex-wrap justify-start gap-1 group-data-[orientation=horizontal]/tabs:h-auto md:flex">
          {sections.map(([id, label]) => (
            <TabsTrigger key={id} className="h-auto min-h-9" value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="connections" className="space-y-6">
          {!paused && (
            <PersonalAccounts
              key={sessionGeneration}
              sessionGeneration={sessionGeneration}
              client={services.personalIntegrations}
              nangoFactory={nangoFactory}
            />
          )}
          <section
            className="rounded-xl border bg-card p-5 space-y-2"
            aria-label={t("Analítica y BI")}
          >
            <h2 className="font-semibold">{t("Analítica y BI")}</h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "Configura los conectores del espacio en Studio. Se requieren permisos de administración.",
              )}
            </p>
            <p className="text-sm">
              Power BI · Tableau · Looker Studio · Metabase · Apache Superset ·
              Grafana
            </p>
            <Link
              className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
              to={{
                pathname: "/plugins",
                search:
                  "?" +
                  new URLSearchParams({
                    ...Object.fromEntries(
                      [...searchParams].filter(
                        ([key]) => key === "tenantId" || key === "domain",
                      ),
                    ),
                    category: "bi",
                  }),
              }}
            >
              {t("Gestionar conexiones de BI")}
            </Link>
          </section>
          {services.apiClient ? (
            <CompanionRunnerStatus apiClient={services.apiClient} />
          ) : null}
        </TabsContent>

        <TabsContent value="apps" className="space-y-6">
          <CompanionDownloads />
        </TabsContent>

        <TabsContent value="crm" className="space-y-6">
          <CrmConnectionsPage embedded services={{ crm: services.crm }} />
        </TabsContent>

        <TabsContent value="whatsapp" className="space-y-6">
          {services.whatsapp ? (
            <WhatsappConnectionsPage
              embedded
              services={{
                whatsapp: services.whatsapp,
                apiClient: services.apiClient,
              }}
            />
          ) : (
            <IntegrationGroup title="WhatsApp">
              <IntegrationGroupEmpty
                message={t("WhatsApp no está disponible en este entorno.")}
              />
            </IntegrationGroup>
          )}
        </TabsContent>

        <TabsContent value="virtual-employees" className="space-y-6">
          <VirtualEmployeesManagement
            client={services.virtualEmployees}
            assistantConfigClient={services.assistantConfiguration}
          />
        </TabsContent>

        <TabsContent value="ai-assistants" className="space-y-6">
          <AiAssistantsConnect />
        </TabsContent>
      </Tabs>
    </IntegrationsPageShell>
  );
}

function PersonalAccounts({
  client,
  nangoFactory,
  sessionGeneration,
}: {
  client: AppServices["personalIntegrations"];
  nangoFactory: PersonalNangoConnectFactory;
  sessionGeneration: number;
}) {
  const t = useMessages(personalIntegrationsMessages);
  const queryClient = useQueryClient();
  const [onlyConnected, setOnlyConnected] = useState(false);
  const scope = {
    sessionGeneration,
    kind: "principal",
    id: "current",
  } as const;
  const providersKey = readKey(scope, "personal-integrations", {
    list: "providers",
  });
  const connectionsKey = readKey(scope, "personal-integrations", {
    list: "connections",
  });
  const meta = {
    discardGroupOnAccessDenied: `personal-integrations:${sessionGeneration}`,
  };
  const registry = useQuery({
    queryKey: providersKey,
    meta,
    retryDelay: integrationRetryDelay,
    queryFn: async ({ signal }) => {
      const result = await client.listProviders();
      signal.throwIfAborted();
      return result;
    },
  });
  const accounts = useQuery({
    queryKey: connectionsKey,
    refetchOnMount: "always",
    meta,
    retryDelay: integrationRetryDelay,
    queryFn: async ({ signal }) => {
      const result = await client.listConnections(true);
      signal.throwIfAborted();
      return result;
    },
  });
  const { reload: refresh } = useRealtimeQuery({
    topics: ["personal-integrations"],
    queryKeys: [providersKey, connectionsKey],
  });
  const accessDenied =
    isReadAccessDenied(registry.error) || isReadAccessDenied(accounts.error);
  const maintenance =
    !accessDenied &&
    (isMaintenance(registry.failureReason ?? registry.error) ||
      isMaintenance(accounts.failureReason ?? accounts.error));
  const fetching = registry.isFetching || accounts.isFetching;
  const hasData = registry.data !== undefined && accounts.data !== undefined;
  const failed = registry.isError || accounts.isError;
  const missingApi =
    isReadNotFound(registry.error) && isReadNotFound(accounts.error);
  const loading =
    !failed &&
    !maintenance &&
    ((registry.isPending && !accounts.data?.length) ||
      (accounts.isPending && !accounts.isFetched));
  function loadFeedback() {
    if (accessDenied)
      return isReadAuthenticationRequired(registry.error) ||
        isReadAuthenticationRequired(accounts.error)
        ? t("Vuelve a iniciar sesión para ver tus conexiones.")
        : t("No tienes permiso para ver estas conexiones.");
    if (maintenance)
      return fetching
        ? t(
            "Savia está en mantenimiento. Volveremos a consultar tus conexiones automáticamente.",
          )
        : t("Savia está en mantenimiento. Inténtalo de nuevo en unos minutos.");
    if (missingApi)
      return t(
        "La API que está en ejecución aún no incluye las integraciones personales. Reinicia Savia desde la versión actual.",
      );
    if (registry.isError && accounts.isSuccess && !accessDenied)
      return t("No pudimos comprobar qué servicios están disponibles.");
    if (failed) return t("No pudimos cargar el estado de las integraciones.");
  }
  const loadError = loadFeedback();
  const showLoadAlert = maintenance || accessDenied || (!hasData && failed);

  const retry = () => {
    if (registry.isError) void registry.refetch();
    if (accounts.isError) void accounts.refetch();
  };

  const { begin, feedback, succeeded, actionProvider } =
    usePersonalConnectionAction({
      client,
      nangoFactory,
      enabled: !accessDenied,
      onAccessDenied() {
        // A write may have narrower permissions than a read. Discard cached
        // account data and verify access independently, without replaying it.
        client.clearCache?.();
        for (const queryKey of [providersKey, connectionsKey])
          void queryClient.resetQueries({ queryKey, exact: true });
      },
      onCommitted(provider, connection) {
        // An older in-flight read must not undo a confirmed server write.
        void queryClient.cancelQueries({
          queryKey: connectionsKey,
          exact: true,
        });
        queryClient.setQueryData<PersonalIntegrationConnection[]>(
          connectionsKey,
          (previous) => {
            if (!previous) return;
            const others = previous.filter((row) => row.provider !== provider);
            return connection ? [connection, ...others] : others;
          },
        );
        void refresh();
      },
    });
  const alert = showLoadAlert ? loadError : feedback;
  const showSuccess = !showLoadAlert && succeeded;
  const FeedbackIcon = showSuccess ? CheckCircle2 : CircleAlert;
  const connectionsByProvider = new Map(
    accounts.data?.map((row) => [row.provider, row]),
  );
  // The catalog controls availability, never ownership. Retain known accounts
  // even if the current deployment returns only part of the catalog.
  const catalog = new Map(registry.data?.map((row) => [row.id, row]));
  const allProviders = providerNames.flatMap<ProviderRow>((provider) => {
    const listed = catalog.get(provider.id);
    if (listed) return [listed];
    if (missingApi) return [provider];
    if (!connectionsByProvider.has(provider.id)) return [];
    return [
      registry.data ? { ...provider, availability: "unavailable" } : provider,
    ];
  });
  const connectedProviders = allProviders.filter(
    (row) => connectionsByProvider.get(row.id)?.status === "connected",
  );
  const connectedCount = connectedProviders.length;
  useEffect(() => {
    if (!connectedCount) setOnlyConnected(false);
  }, [connectedCount]);
  const providers =
    onlyConnected && connectedCount ? connectedProviders : allProviders;
  const canManage = hasData && !failed && !maintenance && !fetching;
  const groups = [
    {
      id: "video-integrations",
      title: "Zoom",
      providers: providers.filter((provider) => provider.id === "zoom"),
    },
    {
      id: "google-integrations",
      title: "Google",
      providers: providers.filter(
        (provider) =>
          provider.id.startsWith("google") || provider.id === "gmail",
      ),
    },
    {
      id: "microsoft-integrations",
      title: "Microsoft",
      providers: providers.filter(
        (provider) =>
          provider.id === "outlook" || provider.id.startsWith("onedrive"),
      ),
    },
    {
      id: "issue-tracker-integrations",
      title: t("Gestión de incidencias"),
      providers: providers.filter(
        (provider) =>
          provider.id === "jira" ||
          provider.id === "linear" ||
          provider.id === "github",
      ),
    },
    {
      id: "collaboration-integrations",
      title: t("Colaboración"),
      providers: providers.filter(
        (provider) =>
          provider.id === "slack" || provider.id === "microsoft_teams",
      ),
    },
  ].filter((group) => group.providers.length > 0);

  return (
    <>
      {alert ? (
        <div
          className="integrations-feedback flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
          role={showSuccess ? "status" : "alert"}
          aria-label={alert}
        >
          <FeedbackIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-primary"
          />
          <p className="flex-1 leading-6">{alert}</p>
          {showLoadAlert && !accessDenied && !fetching ? (
            <Button
              size="sm"
              className="max-sm:h-11"
              variant="outline"
              onClick={retry}
            >
              {t("Reintentar")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {!loading && !showLoadAlert && loadError ? (
        <ReadRefreshStatus
          refreshing={fetching}
          error={loadError}
          onRetry={retry}
        />
      ) : null}
      {loading ? (
        <IntegrationGroupsSkeleton groups={3} />
      ) : accessDenied ? null : (
        <div className="integrations-groups">
          {(connectedCount > 0 || (hasData && !loadError)) && (
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
              {connectedCount > 0 ? (
                <div
                  role="group"
                  aria-label={t("Filtrar cuentas")}
                  className="inline-flex gap-1"
                >
                  <Button
                    type="button"
                    variant={onlyConnected ? "ghost" : "secondary"}
                    size="sm"
                    aria-pressed={!onlyConnected}
                    onClick={() => setOnlyConnected(false)}
                  >
                    {t("Todas")}
                  </Button>
                  <Button
                    type="button"
                    variant={onlyConnected ? "secondary" : "ghost"}
                    size="sm"
                    aria-pressed={onlyConnected}
                    onClick={() => setOnlyConnected(true)}
                  >
                    {t("Conectadas (%{count})", { count: connectedCount })}
                  </Button>
                </div>
              ) : accounts.data?.length === 0 ? (
                <p
                  role="status"
                  className="min-w-0 flex-1 text-sm text-muted-foreground"
                >
                  {providers.some(
                    (provider) => provider.availability === "enabled",
                  )
                    ? t(
                        "Aún no hay cuentas conectadas. Elige un servicio para empezar.",
                      )
                    : t("No hay cuentas disponibles para conectar.")}
                </p>
              ) : null}
              {hasData && !loadError ? (
                <Button
                  type="button"
                  className="ml-auto"
                  size="sm"
                  variant="ghost"
                  aria-label={t("Actualizar conexiones")}
                  title={t("Actualizar conexiones")}
                  disabled={fetching || !!actionProvider}
                  onClick={() => void refresh()}
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={
                      fetching
                        ? "animate-spin motion-reduce:animate-none"
                        : undefined
                    }
                  />
                  <span className="hidden sm:inline">
                    {t("Actualizar conexiones")}
                  </span>
                </Button>
              ) : null}
            </div>
          )}
          {groups.map((group) => (
            <IntegrationGroup
              key={group.id}
              title={group.title}
              headingId={group.id}
            >
              {group.providers.map((provider) => {
                const Icon = providerIcon(provider.id) as ElementType;
                const connection = connectionsByProvider.get(provider.id);
                const busy = actionProvider === provider.id;
                const enabled =
                  canManage &&
                  !actionProvider &&
                  provider.availability === "enabled";
                const unverified =
                  !accounts.data && provider.availability === "enabled";
                const connected = connection?.status === "connected";
                const statusLabel = providerStatusLabel(
                  t,
                  provider,
                  connection,
                );
                return (
                  <IntegrationProviderRow
                    key={provider.id}
                    name={provider.displayName}
                    hint={
                      unverified ? "" : providerHint(t, provider, connection)
                    }
                    statusLabel={statusLabel}
                    statusTone={
                      connection ? connectionStatusTone(connection) : "warning"
                    }
                    showStatus={!!statusLabel}
                    actionLabel={
                      unverified
                        ? t("Sin verificar")
                        : actionLabel(t, provider, connection)
                    }
                    actionVariant={connected ? "outline" : "default"}
                    busy={busy}
                    disabled={!enabled}
                    muted={!enabled}
                    confirmation={
                      connected
                        ? {
                            // Reauthorization can replace an account in place.
                            accountKey: JSON.stringify([
                              connection.id,
                              connection.updatedAt,
                              connection.externalAccountLabel,
                            ]),
                            title: t("¿Desconectar %{service}?", {
                              service: provider.displayName,
                            }),
                            description: connection.externalAccountLabel
                              ? t(
                                  "Savia dejará de tener acceso a %{account}. Podrás volver a conectar la cuenta.",
                                  { account: connection.externalAccountLabel },
                                )
                              : t(
                                  "Savia dejará de tener acceso a esta cuenta. Podrás volver a conectarla.",
                                ),
                            cancel: t("Cancelar"),
                          }
                        : undefined
                    }
                    onAction={() => {
                      if (enabled) begin(provider.id, connection?.status);
                    }}
                    icon={
                      <IntegrationProviderIcon
                        Icon={Icon}
                        displayName={provider.displayName}
                      />
                    }
                  />
                );
              })}
            </IntegrationGroup>
          ))}
        </div>
      )}
    </>
  );
}
