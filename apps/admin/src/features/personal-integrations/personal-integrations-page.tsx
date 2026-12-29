import { useRealtimeQuery } from "@/realtime/use-realtime-query";
import { Link, useSearchParams } from "react-router-dom";
import { useMemo, useState, type ElementType } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSessionGeneration } from "@/auth/session-scope";
import { readKey } from "@/queries/query-keys";
import { isReadAccessDenied, isReadNotFound } from "@/queries/read-state";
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
import { CircleAlert } from "lucide-react";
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

type NangoConnectEvent = unknown;

export type PersonalNangoConnectFactory = () => {
  openConnectUI(options: {
    sessionToken: string;
    baseURL: string;
    apiURL: string;
    onEvent(event: NangoConnectEvent): void | Promise<void>;
  }): unknown;
};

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

function eventType(event: unknown): string | undefined {
  return event &&
    typeof event === "object" &&
    typeof (event as { type?: unknown }).type === "string"
    ? (event as { type: string }).type
    : undefined;
}

function connectionIdFromEvent(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return undefined;
  const candidate = event as {
    connectionId?: unknown;
    payload?: { connectionId?: unknown };
  };
  return typeof candidate.connectionId === "string"
    ? candidate.connectionId
    : typeof candidate.payload?.connectionId === "string"
      ? (candidate.payload.connectionId as string)
      : undefined;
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
  if (provider.availability === "unavailable") {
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
          issueDescription ??
          t("Conexión autorizada y lista para usarse."));
  if (connection?.status === "reconnect_required")
    return t("La sesión expiró. Vuelve a conectar para continuar usándola.");
  if (connection?.status === "failed")
    return t("La última sincronización falló. Intenta reconectar la cuenta.");
  if (connection?.status === "pending")
    return t("Finalizando la autorización en segundo plano…");
  return (
    collaborationDescription ??
    issueDescription ??
    t("Requiere tu autorización antes de que Savia pueda interactuar con ella.")
  );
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
  if (provider.availability === "unavailable")
    return provider.id === "jira" ||
      provider.id === "linear" ||
      provider.id === "github" ||
      provider.id === "slack" ||
      provider.id === "microsoft_teams"
      ? t("Requiere configuración")
      : undefined;
  return connection ? connectionStatusLabel(t, connection) : undefined;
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

function feedbackFrom(
  t: (key: keyof typeof personalIntegrationsMessages & string) => string,
  error: unknown,
): string {
  if (isMaintenance(error))
    return t(
      "Savia está en mantenimiento. Inténtalo de nuevo en unos minutos.",
    );
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message);
  }
  return t("Ocurrió un error inesperado al gestionar la integración.");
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
  const [actionProvider, setActionProvider] =
    useState<PersonalIntegrationProviderId>();
  const [feedback, setFeedback] = useState<string | null>(null);
  const sessionGeneration = useSessionGeneration();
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
      const result = await services.personalIntegrations.listProviders();
      signal.throwIfAborted();
      return result;
    },
  });
  const accounts = useQuery({
    queryKey: connectionsKey,
    meta,
    retryDelay: integrationRetryDelay,
    queryFn: async ({ signal }) => {
      const result = await services.personalIntegrations.listConnections(true);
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
  const alert = showLoadAlert ? loadError : feedback;
  const retry = () => {
    if (registry.isError) void registry.refetch();
    if (accounts.isError) void accounts.refetch();
  };

  const connectionsByProvider = useMemo(
    () =>
      new Map(
        accounts.data?.map((connection) => [connection.provider, connection]),
      ),
    [accounts.data],
  );
  const providers: ProviderRow[] =
    registry.data ??
    (missingApi
      ? providerNames
      : providerNames.filter(({ id }) => connectionsByProvider.has(id)));
  const canManage = hasData && !failed && !maintenance;

  async function complete(
    provider: PersonalIntegrationProviderId,
    connectionId: string,
  ) {
    try {
      await services.personalIntegrations.complete(provider, connectionId);
      setFeedback(t("La cuenta quedó conectada de forma segura."));
      await refresh();
    } catch (error) {
      setFeedback(feedbackFrom(t, error));
    } finally {
      setActionProvider(undefined);
    }
  }

  async function begin(
    provider: ProviderRow,
    connection: PersonalIntegrationConnection | undefined,
  ) {
    if (!canManage || provider.availability !== "enabled") return;
    setActionProvider(provider.id);
    setFeedback(null);
    if (connection?.status === "connected") {
      try {
        await services.personalIntegrations.disconnect(provider.id);
        setFeedback(t("La cuenta quedó desconectada."));
        await refresh();
      } catch (error) {
        setFeedback(feedbackFrom(t, error));
      } finally {
        setActionProvider(undefined);
      }
      return;
    }
    try {
      const session = await services.personalIntegrations.createConnectSession(
        provider.id,
        connection?.status === "reconnect_required" ||
          connection?.status === "failed",
      );
      let terminalEventReceived = false;
      nangoFactory().openConnectUI({
        sessionToken: session.token,
        baseURL: session.connectUrl,
        apiURL: session.apiUrl,
        onEvent: (event) => {
          const type = eventType(event);
          if (type === "connect") {
            terminalEventReceived = true;
            const connectionId = connectionIdFromEvent(event);
            if (!connectionId) {
              setFeedback(t("Nango no informó una conexión válida."));
              setActionProvider(undefined);
              return;
            }
            void complete(provider.id, connectionId);
          }
          if (type === "close" && !terminalEventReceived) {
            setFeedback(t("La ventana de conexión se cerró sin cambios."));
            setActionProvider(undefined);
          }
          if (type === "error") {
            terminalEventReceived = true;
            setFeedback(
              t("No fue posible completar la autorización de la cuenta."),
            );
            setActionProvider(undefined);
          }
        },
      });
    } catch (error) {
      setFeedback(feedbackFrom(t, error));
      setActionProvider(undefined);
    }
  }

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
          {alert ? (
            <div
              className="integrations-feedback flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
              role="alert"
              aria-label={alert}
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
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

          {!loading && !showLoadAlert ? (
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
              {!groups.length && hasData && !loadError && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t("No hay cuentas disponibles para conectar.")}
                </p>
              )}
              {canManage &&
                accounts.data?.length === 0 &&
                providers.some(
                  (provider) => provider.availability === "enabled",
                ) && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t(
                      "Aún no hay cuentas conectadas. Elige un servicio para empezar.",
                    )}
                  </p>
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
                      canManage && provider.availability === "enabled";
                    const unverified =
                      !accounts.data && provider.availability === "enabled";
                    const connected = connection?.status === "connected";
                    const showStatus =
                      provider.availability === "unavailable" &&
                      (provider.id === "jira" ||
                        provider.id === "linear" ||
                        provider.id === "github" ||
                        provider.id === "slack" ||
                        provider.id === "microsoft_teams")
                        ? true
                        : !!connection &&
                          (connected ||
                            connection.status === "reconnect_required" ||
                            connection.status === "failed" ||
                            connection.status === "pending");
                    return (
                      <IntegrationProviderRow
                        key={provider.id}
                        name={provider.displayName}
                        hint={
                          unverified
                            ? ""
                            : providerHint(t, provider, connection)
                        }
                        statusLabel={providerStatusLabel(
                          t,
                          provider,
                          connection,
                        )}
                        statusTone={
                          provider.availability === "unavailable"
                            ? "warning"
                            : connection
                              ? connectionStatusTone(connection)
                              : "neutral"
                        }
                        showStatus={showStatus}
                        actionLabel={
                          unverified
                            ? t("Sin verificar")
                            : actionLabel(t, provider, connection)
                        }
                        actionVariant={connected ? "outline" : "default"}
                        busy={busy}
                        disabled={!enabled}
                        muted={!enabled}
                        onAction={() => void begin(provider, connection)}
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
