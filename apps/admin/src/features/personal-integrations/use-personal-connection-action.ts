import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ApiClientError } from "@/api/api-client";
import type {
  PersonalIntegrationConnection,
  PersonalIntegrationConnectionStatus,
  PersonalIntegrationProviderId,
  PersonalIntegrationsClient,
} from "@/api/personal-integrations-client";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useMessages } from "@/i18n/core";
import { personalIntegrationsMessages } from "@/i18n/locales/integrations";
import {
  isReadAccessDenied,
  isReadAuthenticationRequired,
} from "@/queries/read-state";

export type PersonalNangoConnectFactory = () => {
  openConnectUI(options: {
    sessionToken: string;
    baseURL: string;
    apiURL: string;
    onEvent(event: unknown): void | Promise<void>;
  }): unknown;
};

type Action = {
  waitingForProvider?: boolean;
  handle?: unknown;
  timer?: ReturnType<typeof setTimeout>;
};

type Options = {
  client: Pick<
    PersonalIntegrationsClient,
    "complete" | "disconnect" | "createConnectSession"
  >;
  nangoFactory: PersonalNangoConnectFactory;
  enabled: boolean;
  onAccessDenied?(): void;
  onCommitted(
    provider: PersonalIntegrationProviderId,
    connection: PersonalIntegrationConnection | null,
  ): void;
};

function closeHandle(handle: unknown) {
  if (
    handle &&
    typeof handle === "object" &&
    "close" in handle &&
    typeof handle.close === "function"
  ) {
    // The SDK's close removes its iframe and message listener.
    try {
      handle.close();
    } catch {
      // Cleanup must not prevent releasing the action lock.
    }
  }
}

function eventType(event: unknown): string | undefined {
  if (!event || typeof event !== "object" || !("type" in event)) return;
  return typeof event.type === "string" ? event.type : undefined;
}

function connectionIdFromEvent(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return;
  const candidate = event as {
    connectionId?: unknown;
    payload?: { connectionId?: unknown };
  };
  const id = candidate.connectionId ?? candidate.payload?.connectionId;
  return typeof id === "string" && id.trim() ? id : undefined;
}

type Feedback = keyof typeof personalIntegrationsMessages;

export function usePersonalConnectionAction({
  client,
  enabled,
  nangoFactory,
  onAccessDenied,
  onCommitted,
}: Options) {
  const t = useMessages(personalIntegrationsMessages);
  const generation = useSessionGeneration();
  const [actionProvider, setActionProvider] =
    useState<PersonalIntegrationProviderId>();
  const [message, setMessage] = useState<Feedback>();
  const active = useRef<Action | null>(null);
  const ready = useRef(false);
  const signedOut = useRef<number | null>(null);
  const callbacks = useRef({ onCommitted, onAccessDenied });
  useLayoutEffect(() => {
    callbacks.current = { onCommitted, onAccessDenied };
  });

  const discard = useCallback(() => {
    const action = active.current;
    active.current = null;
    if (action?.timer) clearTimeout(action.timer);
    closeHandle(action?.handle);
  }, []);

  useLayoutEffect(() => {
    function reset() {
      discard();
      setActionProvider(undefined);
      setMessage(undefined);
    }
    const invalidate = (event: Event) => {
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason;
      signedOut.current =
        event.type === "savia:session-cleared" || reason === "logout"
          ? getSessionGeneration()
          : null;
      reset();
    };
    ready.current = enabled;
    reset();
    window.addEventListener("savia:principal-changed", invalidate);
    window.addEventListener("savia:session-cleared", invalidate);
    return () => {
      ready.current = false;
      discard();
      window.removeEventListener("savia:principal-changed", invalidate);
      window.removeEventListener("savia:session-cleared", invalidate);
    };
  }, [client, enabled, generation, discard]);

  async function begin(
    provider: PersonalIntegrationProviderId,
    status?: PersonalIntegrationConnectionStatus,
  ) {
    if (
      !ready.current ||
      active.current ||
      generation !== getSessionGeneration() ||
      signedOut.current === generation
    )
      return;
    // Acquire the lock before the first await, including a second click in
    // the same event loop turn. The action object also identifies late events.
    const action: Action = {};
    active.current = action;
    setActionProvider(provider);
    setMessage(undefined);
    const valid = () =>
      active.current === action && generation === getSessionGeneration();
    function finish(feedback: Feedback) {
      if (!valid()) return;
      discard();
      setActionProvider(undefined);
      setMessage(feedback);
    }
    function fail(error: unknown) {
      if (!valid()) return;
      if (isReadAccessDenied(error)) {
        finish(
          isReadAuthenticationRequired(error)
            ? "Vuelve a iniciar sesión para ver tus conexiones."
            : "No tienes permiso para gestionar esta conexión.",
        );
        callbacks.current.onAccessDenied?.();
        return;
      }
      finish(
        error instanceof ApiClientError &&
          error.status === 503 &&
          error.code === "MAINTENANCE"
          ? "Savia está en mantenimiento. Inténtalo de nuevo en unos minutos."
          : "Ocurrió un error inesperado al gestionar la integración.",
      );
    }
    function commit(connection: PersonalIntegrationConnection | null) {
      if (!valid()) return;
      finish(
        connection
          ? "La cuenta quedó conectada de forma segura."
          : "La cuenta quedó desconectada.",
      );
      callbacks.current.onCommitted(provider, connection);
    }
    async function onEvent(event: unknown) {
      if (!valid() || !action.waitingForProvider) return;
      const type = eventType(event);
      if (type === "close")
        return finish("La ventana de conexión se cerró sin cambios.");
      if (type === "error")
        return finish("No fue posible completar la autorización de la cuenta.");
      if (type !== "connect") return;
      // Ignore duplicate connect/close notifications during server confirmation.
      action.waitingForProvider = false;
      clearTimeout(action.timer);
      const id = connectionIdFromEvent(event);
      if (!id) return finish("Nango no informó una conexión válida.");
      try {
        commit(await client.complete(provider, id));
      } catch (error) {
        fail(error);
      }
    }
    try {
      if (status === "connected") {
        await client.disconnect(provider);
        commit(null);
        return;
      }
      const session = await client.createConnectSession(
        provider,
        status === "reconnect_required" || status === "failed",
      );
      if (!valid()) return;
      // HTTP requests already have an API deadline. Only an abandoned SDK
      // window needs its own expiry, driven by the issued session.
      const remaining = Date.parse(session.expiresAt) - Date.now();
      const expire = () =>
        finish("La autorización caducó. Vuelve a intentarlo.");
      if (remaining <= 0) return expire();
      action.waitingForProvider = true;
      action.timer = setTimeout(
        expire,
        Number.isFinite(remaining)
          ? Math.min(remaining, 2_147_483_647)
          : 10 * 60_000,
      );
      const handle = nangoFactory().openConnectUI({
        sessionToken: session.token,
        baseURL: session.connectUrl,
        apiURL: session.apiUrl,
        onEvent,
      });
      // A factory can emit a terminal event synchronously.
      if (valid()) action.handle = handle;
      else closeHandle(handle);
    } catch (error) {
      fail(error);
    }
  }

  return {
    actionProvider,
    feedback: message ? t(message) : null,
    succeeded:
      message === "La cuenta quedó conectada de forma segura." ||
      message === "La cuenta quedó desconectada.",
    begin,
  };
}
