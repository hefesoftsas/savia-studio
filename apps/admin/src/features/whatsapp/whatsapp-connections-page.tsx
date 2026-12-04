import { TenantScopeBoundary } from "@/features/tenants/tenant-scope-boundary";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import {
  useCurrentTenant,
  type CurrentTenantInfo,
} from "@/features/tenants/use-current-tenant";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { TENANT_SLUG_HEADER } from "@savia/tenant-host";
import { useSessionGeneration } from "@/auth/session-scope";
import { readKey } from "@/queries/query-keys";
import Nango from "@nangohq/frontend";
import Whatsapp from "@thesvg/react/whatsapp";
import {
  Bot,
  CircleAlert,
  FlaskConical,
  ListChecks,
  Plug,
  RotateCcw,
  Send,
} from "lucide-react";
import type { AppServices } from "@/app-services";
import {
  WhatsappClient,
  type WhatsappConnection,
  type WhatsappProvider,
} from "@/api/whatsapp-client";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n/core";
import { personalIntegrationsMessages } from "@/i18n/locales/integrations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isReadAccessDenied } from "@/queries/read-state";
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
import { WhatsappAssistantSettings } from "./whatsapp-assistant-settings";
import { WhatsappChannelSettings } from "./whatsapp-channel-settings";
import { WhatsappNativeSettings } from "./whatsapp-native-settings";

type NangoConnectEvent = unknown;

export type WhatsappNangoConnectFactory = () => {
  openConnectUI(options: {
    sessionToken: string;
    baseURL: string;
    apiURL: string;
    onEvent(event: NangoConnectEvent): void | Promise<void>;
  }): unknown;
};

const browserNangoFactory: WhatsappNangoConnectFactory = () => new Nango();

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

function connectionStatusLabel(connection: WhatsappConnection): string {
  return {
    pending: "Pendiente",
    connected: "Conectado",
    reconnect_required: "Requiere reconexión",
    disconnected: "Desconectado",
    failed: "No se pudo conectar",
  }[connection.status];
}

function connectionStatusTone(
  connection: WhatsappConnection,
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
  provider: WhatsappProvider,
  connection: WhatsappConnection | undefined,
): string {
  if (connection?.displayPhoneNumber)
    return connection.externalAccountLabel
      ? `${connection.displayPhoneNumber} · ${connection.externalAccountLabel}`
      : connection.displayPhoneNumber;
  if (connection) return "Vincula el número de WhatsApp Business abajo.";
  if (provider.availability !== "enabled") return "Configuración pendiente";
  return "Conecta tu cuenta de WhatsApp Business";
}

function feedbackFrom(exception: unknown): string {
  return exception instanceof Error
    ? exception.message
    : "No fue posible completar la operación de WhatsApp.";
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

type WhatsappPageProps = {
  services: Pick<AppServices, "whatsapp"> &
    Partial<Pick<AppServices, "apiClient">>;
  nangoFactory?: WhatsappNangoConnectFactory;
  embedded?: boolean;
};

export function WhatsappConnectionsPage(props: WhatsappPageProps) {
  const tenant = useCurrentTenant();
  if (
    tenant.scopeStatus === "platform" &&
    tenant.isPlatformAdmin &&
    props.services.apiClient
  ) {
    return (
      <PlatformWhatsappConnections
        {...props}
        apiClient={props.services.apiClient}
        tenant={tenant}
      />
    );
  }
  return <TenantWhatsappConnections {...props} currentTenant={tenant} />;
}

function PlatformWhatsappConnections({
  apiClient,
  tenant,
  ...props
}: WhatsappPageProps & {
  apiClient: AppServices["apiClient"];
  tenant: CurrentTenantInfo;
}) {
  const t = useMessages(personalIntegrationsMessages);
  const [params, setParams] = useSearchParams();
  const sessionGeneration = useSessionGeneration();
  const workspaces = useQuery({
    queryKey: readKey(
      { sessionGeneration, kind: "platform", id: window.location.hostname },
      "whatsapp-workspaces",
    ),
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<{
        data: Array<{
          id: number;
          idSlug: string;
          name: string;
          kind: string;
          isActive: boolean;
        }>;
      }>("/v1/tenants", { signal });
      return data.filter(
        (workspace) => workspace.kind === "commercial" && workspace.isActive,
      );
    },
  });
  const selected = workspaces.data?.find(
    (workspace) => workspace.idSlug === params.get("workspace"),
  );
  const scopedServices = useMemo(
    () =>
      selected
        ? {
            whatsapp: new WhatsappClient(
              apiClient.withHeader(TENANT_SLUG_HEADER, selected.idSlug),
            ),
          }
        : null,
    [apiClient, selected],
  );
  if (!isLoopbackHostname(window.location.hostname)) {
    return (
      <TenantWhatsappConnections {...props} currentTenant={tenant} />
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="whatsapp-workspace">{t("Espacio de trabajo")}</label>
        <select
          id="whatsapp-workspace"
          className="border-input bg-background h-9 rounded-md border px-2 text-sm"
          disabled={workspaces.isPending || !workspaces.data?.length}
          value={selected?.idSlug ?? ""}
          onChange={(event) => {
            const next = new URLSearchParams(params);
            if (event.target.value) next.set("workspace", event.target.value);
            else next.delete("workspace");
            setParams(next, { replace: true });
          }}
        >
          <option value="">{t("Selecciona un espacio de trabajo")}</option>
          {workspaces.data?.map((workspace) => (
            <option key={workspace.id} value={workspace.idSlug}>
              {workspace.name}
            </option>
          ))}
        </select>
        {workspaces.isError ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => void workspaces.refetch()}
          >
            {t("Reintentar")}
          </Button>
        ) : null}
      </div>
      {selected && scopedServices ? (
        <TenantWhatsappConnections
          key={selected.id}
          {...props}
          services={scopedServices}
          currentTenant={{
            ...tenant,
            id: selected.id,
            scopeStatus: "resolved",
          }}
        />
      ) : null}
    </>
  );
}

function TenantWhatsappConnections({
  services,
  currentTenant,
  nangoFactory = browserNangoFactory,
  embedded = false,
}: WhatsappPageProps & { currentTenant: CurrentTenantInfo }) {
  const t = useMessages(personalIntegrationsMessages);
  const [provider, setProvider] = useState<WhatsappProvider | null>(null);
  const [connection, setConnection] = useState<WhatsappConnection | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [readFailure, setReadFailure] = useState<{
    tenantId: number | null;
    message: string;
    blocksContent: boolean;
  }>();
  const [loadedTenantId, setLoadedTenantId] = useState<number | null>();
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [displayPhoneNumber, setDisplayPhoneNumber] = useState("");
  const [wabaId, setWabaId] = useState("");
  const [testTo, setTestTo] = useState("");
  const [testText, setTestText] = useState("");
  const [section, setSection] = useState("conexion");
  const refreshRequestId = useRef(0);
  const actionFeedbackVersion = useRef(0);
  const latestTenant = useRef(currentTenant);
  latestTenant.current = currentTenant;
  const scopeReady =
    currentTenant.scopeStatus === undefined
      ? !currentTenant.isLoading
      : currentTenant.scopeStatus === "platform" ||
        currentTenant.scopeStatus === "resolved";

  async function refresh({ preserveDrafts = false } = {}) {
    if (latestTenant.current.id !== currentTenant.id) return;
    if (
      !scopeReady ||
      latestTenant.current.isLoading ||
      (latestTenant.current.scopeStatus !== undefined &&
        latestTenant.current.scopeStatus !== "platform" &&
        latestTenant.current.scopeStatus !== "resolved")
    ) {
      setLoading(true);
      setProvider(null);
      setConnection(null);
      setLoadedTenantId(undefined);
      return;
    }

    const requestId = ++refreshRequestId.current;
    const requestFeedbackVersion = actionFeedbackVersion.current;
    const requestTenantId = currentTenant.id;
    const keepVisible = loadedTenantId === requestTenantId;
    setLoading(true);
    if (!preserveDrafts) setFeedback(null);
    try {
      const [nextProviders, nextConnections] = await Promise.all([
        services.whatsapp.listProviders(requestTenantId ?? undefined),
        services.whatsapp.listConnections(requestTenantId ?? undefined),
      ]);
      if (
        requestId !== refreshRequestId.current ||
        requestTenantId !== latestTenant.current.id
      )
        return;
      setProvider(nextProviders[0] ?? null);
      const next = nextConnections[0] ?? null;
      setConnection(next);
      const keepEditedNumber = preserveDrafts && keepVisible;
      setPhoneNumberId((value) =>
        keepEditedNumber && value !== (connection?.phoneNumberId ?? "")
          ? value
          : (next?.phoneNumberId ?? ""),
      );
      setDisplayPhoneNumber((value) =>
        keepEditedNumber && value !== (connection?.displayPhoneNumber ?? "")
          ? value
          : (next?.displayPhoneNumber ?? ""),
      );
      setWabaId((value) =>
        keepEditedNumber && value !== (connection?.wabaId ?? "")
          ? value
          : (next?.wabaId ?? ""),
      );
      setLoadedTenantId(requestTenantId);
      setReadFailure(undefined);
    } catch (exception) {
      if (
        requestId !== refreshRequestId.current ||
        requestTenantId !== latestTenant.current.id
      )
        return;
      const blocksContent = !keepVisible || isReadAccessDenied(exception);
      if (blocksContent) {
        setProvider(null);
        setConnection(null);
        setLoadedTenantId(undefined);
      }
      if (
        blocksContent ||
        requestFeedbackVersion === actionFeedbackVersion.current
      )
        setReadFailure({
          tenantId: requestTenantId,
          message: feedbackFrom(exception),
          blocksContent,
        });
    } finally {
      if (
        requestId === refreshRequestId.current &&
        requestTenantId === latestTenant.current.id
      )
        setLoading(false);
    }
  }

  useEffect(() => {
    if (!scopeReady) {
      refreshRequestId.current += 1;
      setLoading(true);
      setProvider(null);
      setConnection(null);
      setLoadedTenantId(undefined);
      setReadFailure(undefined);
      return;
    }
    void refresh();
    return () => {
      refreshRequestId.current += 1;
    };
  }, [
    services.whatsapp,
    currentTenant.id,
    currentTenant.isLoading,
    scopeReady,
  ]);

  useRealtimeRefresh({
    topics: ["integrations"],
    tenantId: currentTenant.isPlatformAdmin
      ? 0
      : (currentTenant.id ?? undefined),
    enabled: scopeReady,
    refresh: () => refresh({ preserveDrafts: true }),
  });

  const tenantDataIsCurrent = scopeReady && loadedTenantId === currentTenant.id;
  const refreshError =
    readFailure?.tenantId === currentTenant.id
      ? readFailure.message
      : undefined;
  const initialReadFailed = !tenantDataIsCurrent && refreshError !== undefined;
  const enabled = provider?.availability === "enabled";
  const connected = connection?.status === "connected";
  const canConfigureAssistant =
    enabled && tenantDataIsCurrent && currentTenant.id !== null;
  const canConfigureChannel =
    canConfigureAssistant && typeof services.whatsapp.getChannel === "function";
  const showAdvanced =
    enabled && connected && tenantDataIsCurrent && currentTenant.id !== null;

  useEffect(() => {
    if (!canConfigureAssistant && section !== "conexion") {
      setSection("conexion");
    } else if (section === "menu" && !canConfigureChannel) {
      setSection("asistente");
    } else if (section === "avanzado" && !showAdvanced) {
      setSection("conexion");
    }
  }, [canConfigureAssistant, canConfigureChannel, showAdvanced, section]);

  function showActionFeedback(message: string | null) {
    if (currentTenant.id !== latestTenant.current.id) return;
    actionFeedbackVersion.current += 1;
    setReadFailure((failure) => (failure?.blocksContent ? failure : undefined));
    setFeedback(message);
  }

  async function completeConnection(nangoConnectionId: string) {
    const requestTenantId = currentTenant.id;
    try {
      await services.whatsapp.complete(nangoConnectionId, {
        ...(requestTenantId !== null ? { agencyId: requestTenantId } : {}),
        ...(phoneNumberId.trim()
          ? { phoneNumberId: phoneNumberId.trim() }
          : {}),
        ...(displayPhoneNumber.trim()
          ? { displayPhoneNumber: displayPhoneNumber.trim() }
          : {}),
        ...(wabaId.trim() ? { wabaId: wabaId.trim() } : {}),
      });
      if (latestTenant.current.id === requestTenantId)
        showActionFeedback("La conexión de WhatsApp quedó validada.");
      await refresh();
    } catch (exception) {
      if (latestTenant.current.id === requestTenantId)
        showActionFeedback(feedbackFrom(exception));
    } finally {
      setBusy(false);
    }
  }

  async function beginConnection(reconnect = false) {
    if (!enabled || busy) return;
    showActionFeedback(null);
    if (connected && !reconnect) {
      setBusy(true);
      try {
        await services.whatsapp.disconnect(currentTenant.id ?? undefined);
        showActionFeedback("La conexión de WhatsApp se desconectó.");
        await refresh();
      } catch (exception) {
        showActionFeedback(feedbackFrom(exception));
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const session = await services.whatsapp.createConnectSession(
        reconnect ||
          connection?.status === "reconnect_required" ||
          connection?.status === "failed",
        currentTenant.id ?? undefined,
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
              setBusy(false);
              showActionFeedback(
                "No se recibió una conexión válida. Intenta conectar de nuevo.",
              );
              return;
            }
            void completeConnection(connectionId);
            return;
          }
          if (type === "close") {
            if (terminalEventReceived) return;
            setBusy(false);
            showActionFeedback("La ventana de conexión se cerró sin cambios.");
            return;
          }
          if (type === "error") {
            terminalEventReceived = true;
            setBusy(false);
            showActionFeedback("No fue posible completar la autorización.");
          }
        },
      });
    } catch (exception) {
      setBusy(false);
      showActionFeedback(feedbackFrom(exception));
    }
  }

  async function saveNumber() {
    if (!enabled || busy || !phoneNumberId.trim()) return;
    showActionFeedback(null);
    setBusy(true);
    try {
      await services.whatsapp.updateNumber({
        ...(currentTenant.id !== null ? { agencyId: currentTenant.id } : {}),
        phoneNumberId: phoneNumberId.trim(),
        ...(displayPhoneNumber.trim()
          ? { displayPhoneNumber: displayPhoneNumber.trim() }
          : {}),
        ...(wabaId.trim() ? { wabaId: wabaId.trim() } : {}),
      });
      showActionFeedback("El número de WhatsApp quedó vinculado y validado.");
      await refresh();
    } catch (exception) {
      showActionFeedback(feedbackFrom(exception));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (!enabled || busy || currentTenant.id === null) return;
    showActionFeedback(null);
    if (!testTo.trim() || !testText.trim()) {
      showActionFeedback("Indica el destino y el texto del mensaje de prueba.");
      return;
    }
    setBusy(true);
    try {
      const result = await services.whatsapp.testSend({
        agencyId: currentTenant.id,
        to: testTo.trim(),
        text: testText.trim(),
      });
      showActionFeedback(`Mensaje de prueba aceptado (${result.messageId}).`);
    } catch (exception) {
      showActionFeedback(feedbackFrom(exception));
    } finally {
      setBusy(false);
    }
  }

  const actionLabel = !enabled
    ? "No disponible"
    : connected
      ? "Desconectar"
      : connection?.status === "reconnect_required" ||
          connection?.status === "failed"
        ? "Reconectar"
        : "Conectar";

  const connectionGroup = (
    <IntegrationGroup
      title="WhatsApp"
      help="Conecta tu cuenta de WhatsApp Business para activar el asistente y el menú. Las credenciales se gestionan de forma segura."
    >
      {!tenantDataIsCurrent ? (
        <li className="px-5 py-4">
          <Skeleton className="h-10 w-full" />
        </li>
      ) : !provider ? (
        <IntegrationGroupEmpty
          message={t("WhatsApp no está disponible en este entorno.")}
        />
      ) : (
        <>
          <IntegrationProviderRow
            name={provider.displayName}
            hint={providerHint(provider, connection ?? undefined)}
            statusLabel={
              connection ? connectionStatusLabel(connection) : undefined
            }
            statusTone={
              connection ? connectionStatusTone(connection) : "neutral"
            }
            showStatus={!!connection}
            actionLabel={actionLabel}
            actionVariant={connected ? "outline" : "default"}
            busy={busy}
            disabled={!enabled}
            muted={!enabled}
            onAction={() => void beginConnection()}
            secondaryAction={
              connected && connection ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                  disabled={busy || !enabled}
                  onClick={() => void beginConnection(true)}
                >
                  <RotateCcw aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">Reconectar</span>
                </Button>
              ) : undefined
            }
            icon={
              <IntegrationProviderIcon Icon={Whatsapp} displayName="WhatsApp" />
            }
          />
          {provider.availability !== "enabled" ? (
            <IntegrationGroupEmpty message="Un administrador debe habilitar la integración de WhatsApp Business. Después podrás conectar tu cuenta aquí." />
          ) : null}
        </>
      )}
    </IntegrationGroup>
  );

  const numberGroup = (
    <IntegrationGroup
      title="Número de WhatsApp"
      help="Vincula el número que usarán los mensajes. Los identificadores del número y de la cuenta de WhatsApp Business (WABA) están en la configuración de Meta. Savia valida el número antes de vincularlo."
    >
      <li className="space-y-4 px-5 py-5 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Phone number ID</span>
            <Input
              value={phoneNumberId}
              onChange={(event) => setPhoneNumberId(event.target.value)}
              placeholder="123456789012345"
              inputMode="numeric"
              disabled={busy}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Número visible</span>
            <Input
              value={displayPhoneNumber}
              onChange={(event) => setDisplayPhoneNumber(event.target.value)}
              placeholder="+573001234567"
              disabled={busy}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">WABA ID</span>
            <Input
              value={wabaId}
              onChange={(event) => setWabaId(event.target.value)}
              placeholder="987654321098765"
              inputMode="numeric"
              disabled={busy}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={busy || !phoneNumberId.trim()}
            onClick={() => void saveNumber()}
          >
            Vincular número
          </Button>
        </div>
      </li>
    </IntegrationGroup>
  );

  const testGroup = (
    <IntegrationGroup
      title="Probar envío"
      description="Envía un mensaje de prueba dentro de la ventana de 24 horas del contacto."
    >
      <li className="space-y-4 px-5 py-5 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Destino</span>
            <Input
              value={testTo}
              onChange={(event) => setTestTo(event.target.value)}
              placeholder="+573001234567"
              disabled={busy || !connection?.phoneNumberId}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Texto</span>
            <Input
              value={testText}
              onChange={(event) => setTestText(event.target.value)}
              placeholder="Hola desde Savia"
              maxLength={1000}
              disabled={busy || !connection?.phoneNumberId}
            />
          </label>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !connection?.phoneNumberId}
          onClick={() => void sendTest()}
        >
          <Send aria-hidden="true" />
          Enviar prueba
        </Button>
        {!connection?.phoneNumberId ? (
          <p className="text-xs leading-5 text-muted-foreground">
            Vincula primero el número para habilitar el envío.
          </p>
        ) : null}
      </li>
    </IntegrationGroup>
  );

  const content = (
    <>
      <ReadRefreshStatus
        refreshing={loading && (tenantDataIsCurrent || initialReadFailed)}
        error={refreshError}
        onRetry={() => void refresh({ preserveDrafts: true })}
      />
      {tenantDataIsCurrent && feedback ? (
        <div
          className="integrations-feedback flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
          role="status"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
          <p className="leading-6">{feedback}</p>
        </div>
      ) : null}

      {initialReadFailed ? null : !canConfigureAssistant ? (
        <div className="space-y-4">{connectionGroup}</div>
      ) : (
        <Tabs
          value={section}
          onValueChange={setSection}
          orientation="vertical"
          className="w-full flex-col gap-4 sm:flex-row sm:items-start sm:gap-6"
        >
          <TabsList
            aria-label="Configuración de WhatsApp"
            className="w-full gap-1 p-1 sm:w-48 sm:shrink-0"
          >
            <TabsTrigger value="conexion" className="min-h-11 gap-2 px-3">
              <Plug aria-hidden="true" />
              Conexión
            </TabsTrigger>
            <TabsTrigger value="asistente" className="min-h-11 gap-2 px-3">
              <Bot aria-hidden="true" />
              Asistente IA
            </TabsTrigger>
            {canConfigureChannel ? (
              <TabsTrigger value="menu" className="min-h-11 gap-2 px-3">
                <ListChecks aria-hidden="true" />
                Menú y equipo
              </TabsTrigger>
            ) : null}
            {showAdvanced ? (
              <TabsTrigger value="avanzado" className="min-h-11 gap-2 px-3">
                <FlaskConical aria-hidden="true" />
                Avanzado
              </TabsTrigger>
            ) : null}
          </TabsList>

          {/* Keep drafts mounted while excluding inactive forms from view and focus. */}
          <TabsContent
            value="conexion"
            forceMount
            hidden={section !== "conexion"}
            className="min-w-0 space-y-4 data-[state=inactive]:hidden"
          >
            {connectionGroup}
            {showAdvanced ? (
              <>
                {numberGroup}
                {testGroup}
              </>
            ) : (
              <IntegrationGroup
                title="Número y pruebas"
                description="Disponible cuando la conexión esté activa."
              >
                <IntegrationGroupEmpty message="Conecta WhatsApp para vincular el número y enviar pruebas." />
              </IntegrationGroup>
            )}
          </TabsContent>

          <TabsContent
            value="asistente"
            forceMount
            hidden={section !== "asistente"}
            className="min-w-0 space-y-4 data-[state=inactive]:hidden"
          >
            {currentTenant.id !== null ? (
              <WhatsappAssistantSettings
                key={currentTenant.id}
                services={services}
                tenantId={currentTenant.id}
                connected={connected}
              />
            ) : null}
          </TabsContent>

          {canConfigureChannel && currentTenant.id !== null ? (
            <TabsContent
              value="menu"
              forceMount
              hidden={section !== "menu"}
              className="min-w-0 space-y-4 data-[state=inactive]:hidden"
            >
              <WhatsappChannelSettings
                key={`channel-${currentTenant.id}`}
                whatsapp={services.whatsapp}
                tenantId={currentTenant.id}
              />
            </TabsContent>
          ) : null}

          {showAdvanced && currentTenant.id !== null ? (
            <TabsContent
              value="avanzado"
              forceMount
              hidden={section !== "avanzado"}
              className="min-w-0 space-y-4 data-[state=inactive]:hidden"
            >
              <WhatsappNativeSettings
                key={`native-${currentTenant.id}`}
                services={services}
                tenantId={currentTenant.id}
              />
            </TabsContent>
          ) : null}
        </Tabs>
      )}
    </>
  );

  if (!scopeReady)
    return (
      <TenantScopeBoundary
        status={currentTenant.scopeStatus ?? "loading"}
        retry={currentTenant.retry}
      >
        <span />
      </TenantScopeBoundary>
    );
  if (embedded) {
    return <>{content}</>;
  }

  return (
    <IntegrationsPageShell>
      <IntegrationsPageHeader title="WhatsApp" />
      {content}
    </IntegrationsPageShell>
  );
}
