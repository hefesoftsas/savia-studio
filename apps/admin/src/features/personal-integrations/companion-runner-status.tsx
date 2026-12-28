import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import type { ApiClient } from "@/api/api-client";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { companionRunnerStatusMessages } from "./companion-runner-status-messages";
import { IntegrationGroup } from "./integration-ui";

const statusPath = "/v1/companion/runner/status";
const credentialPath = "/v1/companion/runner/credential";
const linuxCredentialsPath = "/v1/companion/runner/linux-credentials";
const pollIntervalMs = 15_000;

type RunnerPresence = {
  connected: boolean;
  lastSeenAt: string | null;
  capabilities: string[];
  credentialRenewal?: CredentialRenewal;
};
type CredentialRenewal = {
  state: "available" | "pending" | "enabled";
  expiresAt: string;
  code?: string;
};
type RunnerState =
  | { status: "loading" | "failed" | "unsupported" }
  | { status: "ready"; presence: RunnerPresence };
type RunnerApi = Pick<ApiClient, "get"> &
  Partial<Pick<ApiClient, "post" | "delete">>;
type LinuxCredential = {
  id: string;
  name: string;
  expiresAt: string;
  createdAt: string;
};

function validPresence(value: unknown): value is RunnerPresence {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RunnerPresence>;
  return (
    typeof candidate.connected === "boolean" &&
    (candidate.lastSeenAt === null ||
      (typeof candidate.lastSeenAt === "string" &&
        Number.isFinite(Date.parse(candidate.lastSeenAt)))) &&
    Array.isArray(candidate.capabilities) &&
    candidate.capabilities.every((capability) => typeof capability === "string")
  );
}

function unsupportedEndpoint(error: unknown) {
  return error instanceof ApiClientError && [404, 405].includes(error.status);
}

// Older hosts may omit renewal support. Never offer an action without a valid code.
function readRenewal(value: unknown): CredentialRenewal | undefined {
  if (!value || typeof value !== "object") return undefined;
  const renewal = value as Partial<CredentialRenewal>;
  if (
    !["available", "pending", "enabled"].includes(renewal.state ?? "") ||
    typeof renewal.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(renewal.expiresAt)) ||
    (renewal.state !== "available" &&
      (typeof renewal.code !== "string" ||
        !/^[0-9a-f]{16}$/.test(renewal.code)))
  ) {
    return undefined;
  }
  return renewal as CredentialRenewal;
}

export function CompanionRunnerStatus({ apiClient }: { apiClient: RunnerApi }) {
  const t = useMessages(companionRunnerStatusMessages);
  const locale = useAppLocale();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<RunnerState>({ status: "loading" });
  const sessionGeneration = useSessionGeneration();
  const [credentialDialog, setCredentialDialog] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string>();
  const [working, setWorking] = useState(false);
  const [credentialError, setCredentialError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [linuxDialog, setLinuxDialog] = useState(false);
  const [linuxCredentials, setLinuxCredentials] = useState<LinuxCredential[]>(
    [],
  );
  const [linuxName, setLinuxName] = useState("");
  const [linuxToken, setLinuxToken] = useState<string>();
  const [linuxTokenId, setLinuxTokenId] = useState<string>();
  const [linuxLoading, setLinuxLoading] = useState(false);
  const [linuxWorking, setLinuxWorking] = useState(false);
  const [linuxError, setLinuxError] = useState(false);
  const [linuxDuplicate, setLinuxDuplicate] = useState(false);
  const [renewalWorking, setRenewalWorking] = useState(false);
  const [renewalError, setRenewalError] = useState(false);

  useEffect(() => {
    setCredentialDialog(false);
    setIssuedToken(undefined);
    setCopied(false);
    setCredentialError(false);
    setLinuxDialog(false);
    setLinuxToken(undefined);
    setLinuxTokenId(undefined);
    setLinuxName("");
    setLinuxCredentials([]);
    setLinuxError(false);
    setLinuxDuplicate(false);
    setRenewalWorking(false);
    setRenewalError(false);
  }, [sessionGeneration]);

  const changeRenewal = async (
    renewal: CredentialRenewal,
    enabled: boolean,
  ) => {
    if (!apiClient.post || !renewal.code || renewalWorking) return;
    const generation = getSessionGeneration();
    setRenewalWorking(true);
    setRenewalError(false);
    try {
      await apiClient.post("/v1/companion/runner/credential/renewal", {
        enabled,
        code: renewal.code,
      });
      if (generation === getSessionGeneration())
        setAttempt((value) => value + 1);
    } catch {
      if (generation === getSessionGeneration()) {
        setRenewalError(true);
        // Refresh the pairing state after a conflict or an expired request.
        setAttempt((value) => value + 1);
      }
    } finally {
      if (generation === getSessionGeneration()) setRenewalWorking(false);
    }
  };

  const loadLinuxCredentials = async () => {
    const generation = getSessionGeneration();
    setLinuxLoading(true);
    setLinuxError(false);
    try {
      const response = await apiClient.get<{ data: LinuxCredential[] }>(
        linuxCredentialsPath,
      );
      if (generation === getSessionGeneration())
        setLinuxCredentials(response.data);
    } catch {
      if (generation === getSessionGeneration()) setLinuxError(true);
    } finally {
      if (generation === getSessionGeneration()) setLinuxLoading(false);
    }
  };

  const createLinuxCredential = async () => {
    if (!apiClient.post || linuxLoading || !linuxName.trim()) return;
    const generation = getSessionGeneration();
    setLinuxWorking(true);
    setLinuxError(false);
    setLinuxDuplicate(false);
    try {
      const issued = await apiClient.post<LinuxCredential & { token: string }>(
        linuxCredentialsPath,
        { name: linuxName.trim() },
      );
      if (generation !== getSessionGeneration()) return;
      const { token, ...device } = issued;
      setLinuxCredentials((current) => [device, ...current]);
      setLinuxToken(token);
      setLinuxTokenId(issued.id);
      setLinuxName("");
    } catch (error) {
      if (generation === getSessionGeneration()) {
        if (error instanceof ApiClientError && error.status === 409)
          setLinuxDuplicate(true);
        else setLinuxError(true);
      }
    } finally {
      setLinuxWorking(false);
    }
  };

  const revokeLinuxCredential = async (credential: LinuxCredential) => {
    if (!apiClient.delete) return;
    const confirmed = window.confirm(
      t("¿Revocar la credencial de Linux de %{value}?", {
        value: credential.name,
      }),
    );
    if (!confirmed) return;
    const generation = getSessionGeneration();
    setLinuxWorking(true);
    setLinuxError(false);
    try {
      await apiClient.delete(
        `${linuxCredentialsPath}/${encodeURIComponent(credential.id)}`,
      );
      if (generation !== getSessionGeneration()) return;
      setLinuxCredentials((current) =>
        current.filter(({ id }) => id !== credential.id),
      );
      if (linuxTokenId === credential.id) {
        setLinuxToken(undefined);
        setLinuxTokenId(undefined);
      }
    } catch {
      if (generation === getSessionGeneration()) setLinuxError(true);
    } finally {
      setLinuxWorking(false);
    }
  };

  const changeCredential = async (action: "create" | "revoke") => {
    const generation = getSessionGeneration();
    setWorking(true);
    setCredentialError(false);
    try {
      if (action === "create" && apiClient.post) {
        const result = await apiClient.post<{ token: string }>(credentialPath);
        if (generation !== getSessionGeneration()) return;
        setIssuedToken(result.token);
      } else if (action === "revoke" && apiClient.delete) {
        await apiClient.delete(credentialPath);
        if (generation !== getSessionGeneration()) return;
        setIssuedToken(undefined);
        setCredentialDialog(false);
        setAttempt((value) => value + 1);
      }
    } catch {
      if (generation === getSessionGeneration()) setCredentialError(true);
    } finally {
      setWorking(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let stopPolling = false;
    setState({ status: "loading" });

    const load = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const presence = await apiClient.get<unknown>(statusPath, {
          signal: controller.signal,
        });
        if (!validPresence(presence)) throw new Error("Invalid Runner status");
        if (active) setState({ status: "ready", presence });
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (unsupportedEndpoint(error)) {
          stopPolling = true;
          setState({ status: "unsupported" });
        } else setState({ status: "failed" });
      } finally {
        inFlight = false;
        if (active && !stopPolling) {
          timeout = setTimeout(() => void load(), pollIntervalMs);
        }
      }
    };

    const unsubscribe = () => {
      active = false;
      if (timeout) clearTimeout(timeout);
      controller.abort();
    };
    void load();
    return unsubscribe;
  }, [apiClient, attempt, sessionGeneration]);

  const presence = state.status === "ready" ? state.presence : undefined;
  const renewal = readRenewal(presence?.credentialRenewal);
  const connected = presence?.connected ?? false;
  const hasAi =
    presence?.connected === true && presence.capabilities.includes("savia-ai");
  const canReadPdf =
    connected && presence?.capabilities.includes("savia-ai-documents");
  const canReadWhatsappPdf =
    connected && presence?.capabilities.includes("savia-ai-whatsapp-pdf");
  const canReadOffice =
    connected && presence?.capabilities.includes("savia-ai-office-documents");
  const canTranscribe =
    connected && presence?.capabilities.includes("savia-ai-transcription");
  const canReadImages =
    connected && presence?.capabilities.includes("savia-ai-vision");
  const lastSeenAt = presence?.lastSeenAt
    ? new Intl.DateTimeFormat(intlLocale(locale), {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(presence.lastSeenAt))
    : undefined;

  return (
    <IntegrationGroup
      title={t("Savia Companion")}
      headingId="savia-companion-runner"
    >
      <li className="integrations-row integrations-row--static">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
            <Monitor aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-medium">{t("Companion Runner")}</h3>
            {state.status === "loading" ? (
              <p role="status" className="mt-1 text-sm text-muted-foreground">
                {t("Cargando estado del Runner…")}
              </p>
            ) : null}
            {state.status === "unsupported" ? (
              <p role="status" className="mt-1 text-sm text-muted-foreground">
                {t("Estado del Runner no disponible.")}
              </p>
            ) : null}
            {state.status === "failed" ? (
              <p role="alert" className="mt-1 text-sm text-destructive">
                {t("No pudimos consultar el estado del Runner.")}
              </p>
            ) : null}
            {presence && !connected && lastSeenAt ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Última conexión: %{value}", { value: lastSeenAt })}
              </p>
            ) : null}
            {hasAi ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Los modelos se seleccionan en Savia Companion.")}
              </p>
            ) : null}
            {canReadPdf ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Análisis de PDF disponible")}
              </p>
            ) : null}
            {canReadWhatsappPdf ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Análisis de PDF de WhatsApp disponible")}
              </p>
            ) : null}
            {canReadOffice ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Análisis de Word y Excel disponible")}
              </p>
            ) : null}
            {canTranscribe ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Transcripción de audio disponible")}
              </p>
            ) : null}
            {canReadImages ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Análisis de imágenes disponible")}
              </p>
            ) : null}
          </div>
        </div>
        <div className="integrations-row__actions flex shrink-0 items-center gap-2">
          {presence && apiClient.post && apiClient.delete ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCredentialDialog(true)}
            >
              {t("Clave del Runner")}
            </Button>
          ) : null}
          {apiClient.post && apiClient.delete ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setLinuxDialog(true);
                setLinuxToken(undefined);
                setLinuxTokenId(undefined);
                setLinuxName("");
                void loadLinuxCredentials();
              }}
            >
              {t("Dispositivos Linux")}
            </Button>
          ) : null}
          {presence ? (
            <Badge variant={connected ? "outline" : "secondary"}>
              {connected ? t("Conectado") : t("Desconectado")}
            </Badge>
          ) : null}
          {state.status === "failed" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {t("Reintentar")}
            </Button>
          ) : null}
        </div>
      </li>
      {renewal && apiClient.post ? (
        <li className="integrations-row integrations-row--static">
          <section
            className="space-y-2"
            aria-label={t("Renovación de la clave del Runner")}
          >
            <h3 className="text-sm font-medium">
              {t("Renovación de la clave del Runner")}
            </h3>
            {renewal.state === "available" ? (
              <p className="text-sm text-muted-foreground">
                {t(
                  "Para activar la renovación automática, solicítala en Companion, en Runner → Inicio y conexión.",
                )}
              </p>
            ) : renewal.state === "pending" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {t(
                    "Antes de aprobar, comprueba que este código coincide con el que aparece en Companion en tu ordenador.",
                  )}
                </p>
                <p className="font-mono text-sm font-medium">{renewal.code}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={renewalWorking}
                    onClick={() => void changeRenewal(renewal, true)}
                  >
                    {t("Aprobar renovación")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={renewalWorking}
                    onClick={() => void changeRenewal(renewal, false)}
                  >
                    {t("Cancelar solicitud")}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("Renovación automática activada.")}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={renewalWorking}
                  onClick={() => void changeRenewal(renewal, false)}
                >
                  {t("Desactivar renovación")}
                </Button>
              </>
            )}
          </section>
        </li>
      ) : null}
      {renewalError ? (
        <li className="integrations-row integrations-row--static">
          <p role="alert" className="text-sm text-destructive">
            {t(
              "No pudimos actualizar la renovación. Comprueba el estado y vuelve a intentarlo.",
            )}
          </p>
        </li>
      ) : null}
      <Dialog
        open={credentialDialog}
        onOpenChange={(open) => {
          if (working) return;
          setCredentialDialog(open);
          if (!open) {
            setIssuedToken(undefined);
            setCopied(false);
            setCredentialError(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Clave del Runner")}</DialogTitle>
            <DialogDescription>
              {t(
                "Usa esta clave en la pestaña Runner de Companion. Una clave nueva reemplaza la anterior.",
              )}
            </DialogDescription>
          </DialogHeader>
          {credentialError && (
            <p role="alert" className="text-sm text-destructive">
              {t("No pudimos completar la operación con la clave.")}
            </p>
          )}
          {issuedToken ? (
            <DialogFooter>
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issuedToken);
                    setCopied(true);
                    setCredentialError(false);
                  } catch {
                    setCredentialError(true);
                  }
                }}
              >
                {t(copied ? "Clave copiada" : "Copiar clave")}
              </Button>
            </DialogFooter>
          ) : (
            <DialogFooter>
              <Button
                variant="outline"
                disabled={working}
                onClick={() => void changeCredential("revoke")}
              >
                {t("Revocar clave")}
              </Button>
              <Button
                disabled={working}
                onClick={() => void changeCredential("create")}
              >
                {t("Generar clave")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={linuxDialog}
        onOpenChange={(open) => {
          if (linuxWorking) return;
          setLinuxDialog(open);
          if (!open) {
            setLinuxToken(undefined);
            setLinuxTokenId(undefined);
            setLinuxName("");
            setLinuxError(false);
            setLinuxDuplicate(false);
          }
        }}
      >
        <DialogContent closeDisabled={linuxWorking}>
          <DialogHeader>
            <DialogTitle>{t("Dispositivos Linux")}</DialogTitle>
            <DialogDescription>
              {t(
                "Crea una credencial independiente para cada dispositivo Linux. El secreto solo se muestra una vez.",
              )}
            </DialogDescription>
          </DialogHeader>
          {linuxError ? (
            <p role="alert" className="text-sm text-destructive">
              {t(
                "No pudimos completar la operación con las credenciales de Linux.",
              )}
            </p>
          ) : null}
          {linuxDuplicate ? (
            <p role="alert" className="text-sm text-destructive">
              {t("Ya existe una credencial con ese nombre.")}
            </p>
          ) : null}
          {linuxToken ? (
            <section className="space-y-2" aria-live="polite">
              <p className="text-sm font-medium">
                {t("Guarda esta clave ahora")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("La clave de %{value} no volverá a mostrarse.", {
                  value:
                    linuxCredentials.find(({ id }) => id === linuxTokenId)
                      ?.name ?? "Linux",
                })}
              </p>
              <Input
                aria-label={t("Clave emitida")}
                readOnly
                value={linuxToken}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(linuxToken);
                  } catch {
                    setLinuxError(true);
                  }
                }}
              >
                {t("Copiar clave")}
              </Button>
            </section>
          ) : (
            <>
              <form
                className="flex items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void createLinuxCredential();
                }}
              >
                <label className="min-w-0 flex-1 space-y-1 text-sm font-medium">
                  {t("Nombre del dispositivo")}
                  <Input
                    autoComplete="off"
                    maxLength={80}
                    value={linuxName}
                    onChange={(event) => {
                      setLinuxName(event.target.value);
                      setLinuxDuplicate(false);
                    }}
                    disabled={linuxWorking}
                    required
                  />
                </label>
                <Button
                  type="submit"
                  disabled={linuxLoading || linuxWorking || !linuxName.trim()}
                >
                  {t("Crear credencial")}
                </Button>
              </form>
              <section
                className="space-y-2"
                aria-label={t("Credenciales activas")}
              >
                <h3 className="text-sm font-medium">
                  {t("Credenciales activas")}
                </h3>
                {linuxLoading ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    {t("Cargando credenciales…")}
                  </p>
                ) : null}
                {!linuxLoading && linuxCredentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("Aún no hay dispositivos Linux registrados.")}
                  </p>
                ) : null}
                {linuxCredentials.map((credential) => (
                  <div
                    key={credential.id}
                    className="flex items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {credential.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t("Vence: %{value}", {
                          value: new Intl.DateTimeFormat(intlLocale(locale), {
                            dateStyle: "medium",
                          }).format(new Date(credential.expiresAt)),
                        })}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={linuxWorking}
                      onClick={() => void revokeLinuxCredential(credential)}
                    >
                      {t("Revocar")}
                    </Button>
                  </div>
                ))}
              </section>
            </>
          )}
        </DialogContent>
      </Dialog>
    </IntegrationGroup>
  );
}
