import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import type { ApiClient } from "@/api/api-client";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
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
const pollIntervalMs = 15_000;
const aiModel = "Muse Spark 1.3 Contributor";

type RunnerPresence = {
  connected: boolean;
  lastSeenAt: string | null;
  capabilities: string[];
};
type RunnerState =
  | { status: "loading" | "failed" | "unsupported" }
  | { status: "ready"; presence: RunnerPresence };
type RunnerApi = Pick<ApiClient, "get"> &
  Partial<Pick<ApiClient, "post" | "delete">>;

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

  useEffect(() => {
    setCredentialDialog(false);
    setIssuedToken(undefined);
    setCopied(false);
    setCredentialError(false);
  }, [sessionGeneration]);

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
                {t("Modelo de IA: %{value}", { value: t(aiModel) })}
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
    </IntegrationGroup>
  );
}
