import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
import { useAppLocale, useMessages } from "@/i18n/core";
import { useOnlineStatus } from "@/offline/use-online-status";
import {
  disablePush,
  enablePush,
  matchesPushKey,
  pushKeyBytes,
  pushRegistration,
  pushSessionCurrent,
  pushStatus,
  pushSupport,
} from "./push-subscription";

const messages = {
  "Device notifications": [
    "Notificaciones del dispositivo",
    "Device notifications",
    "Notificações do dispositivo",
  ],
  Enable: ["Activar", "Enable", "Ativar"],
  Disable: ["Desactivar", "Disable", "Desativar"],
  Repair: ["Restablecer", "Reset", "Redefinir"],
  Retry: ["Reintentar", "Retry", "Tentar novamente"],
  "Loading device settings": [
    "Cargando ajustes del dispositivo",
    "Loading device settings",
    "Carregando ajustes do dispositivo",
  ],
  "Preparing notifications": [
    "Savia está preparando las notificaciones. Puedes seguir usando la aplicación.",
    "Savia is preparing notifications. You can keep using the app.",
    "O Savia está preparando as notificações. Você pode continuar usando o aplicativo.",
  ],
  "Install on the home screen to enable notifications.": [
    "Instala Savia en la pantalla de inicio para activar las notificaciones.",
    "Install Savia on the home screen to enable notifications.",
    "Instale o Savia na tela inicial para ativar as notificações.",
  ],
  "This browser does not support push notifications.": [
    "Este navegador no admite notificaciones push.",
    "This browser does not support push notifications.",
    "Este navegador não oferece suporte a notificações push.",
  ],
  "Connect to manage notifications on this device.": [
    "Conéctate para gestionar las notificaciones en este dispositivo.",
    "Connect to manage notifications on this device.",
    "Conecte-se para gerenciar as notificações neste dispositivo.",
  ],
  "Notifications are blocked in browser settings.": [
    "Las notificaciones están bloqueadas en los ajustes del navegador.",
    "Notifications are blocked in browser settings.",
    "As notificações estão bloqueadas nas configurações do navegador.",
  ],
  "Push notifications are unavailable.": [
    "Las notificaciones push no están disponibles.",
    "Push notifications are unavailable.",
    "As notificações push estão indisponíveis.",
  ],
  "Reset the previous device subscription before enabling notifications.": [
    "Restablece la suscripción anterior antes de activar las notificaciones.",
    "Reset the previous device subscription before enabling notifications.",
    "Redefina a assinatura anterior antes de ativar as notificações.",
  ],
  "Could not update device notifications. Try again.": [
    "No se pudieron actualizar las notificaciones del dispositivo. Reintenta.",
    "Could not update device notifications. Try again.",
    "Não foi possível atualizar as notificações do dispositivo. Tente novamente.",
  ],
  "Enabled on this device": [
    "Activas en este dispositivo",
    "Enabled on this device",
    "Ativas neste dispositivo",
  ],
  "Disabled on this device": [
    "Inactivas en este dispositivo",
    "Disabled on this device",
    "Inativas neste dispositivo",
  ],
} as const;

type DeviceState =
  | {
      kind:
        | "loading"
        | "preparing"
        | "unsupported"
        | "install"
        | "offline"
        | "unavailable"
        | "error";
    }
  | {
      kind: "ready";
      registration: ServiceWorkerRegistration;
      subscription: PushSubscription | null;
      key: string;
      subscribed: boolean;
      mismatch: boolean;
    };

export function PushDeviceControl() {
  const t = useMessages(messages);
  const locale = useAppLocale();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const online = useOnlineStatus();
  const [state, setState] = useState<DeviceState>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [resetNeeded, setResetNeeded] = useState(false);

  useEffect(() => {
    if (paused) {
      setBusy(false);
      setState({ kind: "loading" });
      return;
    }
    if (!online) {
      setState({ kind: "offline" });
      return;
    }
    const support = pushSupport();
    if (support !== "supported") {
      setState({ kind: support });
      return;
    }
    const controller = new AbortController();
    const current = () =>
      !controller.signal.aborted && pushSessionCurrent(generation);
    setState({ kind: "loading" });
    void (async () => {
      try {
        const registration = await pushRegistration(controller.signal, () => {
          if (current()) setState({ kind: "preparing" });
        });
        if (!current()) return;
        const subscription = await registration.pushManager.getSubscription();
        if (!current()) return;
        const status = await pushStatus(subscription?.endpoint);
        if (!current()) return;
        if (!status.available || !status.publicKey) {
          setState({ kind: "unavailable" });
          return;
        }
        pushKeyBytes(status.publicKey);
        setState({
          kind: "ready",
          registration,
          subscription,
          key: status.publicKey,
          subscribed: Boolean(subscription && status.subscribed),
          mismatch: Boolean(
            subscription && !matchesPushKey(subscription, status.publicKey),
          ),
        });
      } catch {
        if (current()) setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [generation, online, paused, revision]);

  const refresh = () => setRevision((value) => value + 1);
  const update = () => {
    if (
      state.kind !== "ready" ||
      busy ||
      !online ||
      !pushSessionCurrent(generation)
    )
      return;
    setBusy(true);
    setFailed(false);
    // Start the browser subscription in this click handler to retain user activation.
    const removing = Boolean(
      state.subscription &&
      (state.subscribed ||
        state.mismatch ||
        resetNeeded ||
        Notification.permission === "denied"),
    );
    const operation =
      removing && state.subscription
        ? disablePush(state.subscription, generation)
        : enablePush(
            state.registration,
            state.subscription,
            state.key,
            locale,
            generation,
          );
    const reusingSubscription = Boolean(
      state.subscription &&
      !state.subscribed &&
      !state.mismatch &&
      !resetNeeded &&
      Notification.permission !== "denied",
    );
    void operation
      .then(() => {
        if (removing && pushSessionCurrent(generation)) setResetNeeded(false);
      })
      .catch(() => {
        if (pushSessionCurrent(generation)) {
          setFailed(true);
          if (reusingSubscription) setResetNeeded(true);
        }
      })
      .finally(() => {
        if (!pushSessionCurrent(generation)) return;
        setBusy(false);
        refresh();
      });
  };

  if (paused) return null;
  let description: string;
  let action: string | undefined;
  if (state.kind === "ready") {
    const blocked = Notification.permission === "denied";
    description =
      state.mismatch || (resetNeeded && state.subscription)
        ? t(
            "Reset the previous device subscription before enabling notifications.",
          )
        : blocked
          ? t("Notifications are blocked in browser settings.")
          : t(
              state.subscribed
                ? "Enabled on this device"
                : "Disabled on this device",
            );
    action =
      state.mismatch || (resetNeeded && state.subscription)
        ? t("Repair")
        : state.subscribed || (blocked && state.subscription)
          ? t("Disable")
          : blocked
            ? undefined
            : t("Enable");
  } else {
    const descriptions = {
      loading: "Loading device settings",
      preparing: "Preparing notifications",
      unsupported: "This browser does not support push notifications.",
      install: "Install on the home screen to enable notifications.",
      offline: "Connect to manage notifications on this device.",
      unavailable: "Push notifications are unavailable.",
      error: "Could not update device notifications. Try again.",
    } as const;
    description = t(descriptions[state.kind]);
    if (state.kind === "error" || state.kind === "unavailable")
      action = t("Retry");
  }

  return (
    <section
      className="mb-4 border-y border-border/60 py-3"
      aria-label={t("Device notifications")}
    >
      <div className="flex min-h-11 items-center gap-3">
        <BellRing
          className="size-5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium">{t("Device notifications")}</h2>
          <p className="text-sm text-muted-foreground" role="status">
            {description}
          </p>
        </div>
        {action && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={busy}
            onClick={() => {
              if (state.kind === "ready") update();
              else {
                setFailed(false);
                refresh();
              }
            }}
          >
            {action}
          </Button>
        )}
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t("Could not update device notifications. Try again.")}
        </p>
      )}
    </section>
  );
}
