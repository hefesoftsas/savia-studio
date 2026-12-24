import { openPluginDocument } from "./plugin-document-preview";
import { VoiceRecorder } from "./voice-recorder";
import { PwaSplash } from "@/pwa/pwa-splash";
import { readPluginRoute, writePluginRoute } from "./plugin-route";
import type {
  PluginPanelContext,
  PluginPanelRequest,
  PluginPanelResult,
} from "@savia/studio-shared/plugin-panels";
import type { PluginScreenContext } from "@savia/studio-shared/plugin-screens";
import {
  createPluginPanelController,
  type ActivePluginPanel,
} from "./plugin-panel-controller";
import { PluginHostPanel } from "./plugin-host-panel";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createAssistantTaskRecord } from "../assistant/assistant-task-record";
import { pluginRecordFetch } from "./plugin-record-transport";
import { apiFetch, pluginApiFetch } from "./api";
import { getStudioRuntime } from "./runtime";
import { useOfflineStoreScreen } from "./offline-store-screen";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import {
  closePluginAssistantProvider,
  openPluginAssistantProvider,
  parsePluginAssistantOpenRequest,
  parsePluginAssistantResponse,
  type PluginAssistantRequest,
} from "@savia/studio-shared/plugin-assistant";

type PluginFrameRequest = {
  ns: "savia-plugin";
  type: "request" | "ready" | "error" | "prepared" | "resize";
  id: string;
  path: string;
  method?: string;
  body?: unknown;
  responseType?: string;
  idempotencyKey?: string;
  height?: number;
  panelId?: string;
  consistency?: string;
};

type PrefetchedSettings = {
  frameKey: string;
  sessionGeneration: number;
  promise: Promise<unknown>;
};

function safeErrorMetadata(error: unknown) {
  if (!(error instanceof Error)) return {};
  const value = error as {
    status?: unknown;
    code?: unknown;
    detail?: { error?: { fileId?: unknown }; fileId?: unknown };
  };
  const status =
    typeof value.status === "number" &&
    Number.isInteger(value.status) &&
    value.status >= 100 &&
    value.status <= 599
      ? value.status
      : undefined;
  const code =
    typeof value.code === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value.code)
      ? value.code
      : undefined;
  const fileId = value.detail?.error?.fileId ?? value.detail?.fileId;
  return {
    ...(typeof fileId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      fileId,
    )
      ? { errorFileId: fileId }
      : {}),
    ...(status === undefined ? {} : { errorStatus: status }),
    ...(code === undefined ? {} : { errorCode: code }),
  };
}

const THEME_VARIABLES = [
  "--background",
  "--foreground",
  "--card",
  "--border",
  "--input",
  "--muted",
  "--muted-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--accent",
  "--accent-foreground",
  "--card-foreground",
  "--radius",
  "--destructive",
  "--ring",
] as const;

function isAllowed(path: string): boolean {
  let decoded = path;
  try {
    for (let i = 0; i < 4; i++) decoded = decodeURIComponent(decoded);
  } catch {
    return false;
  }
  return (
    decoded.startsWith("/") &&
    !decoded.startsWith("//") &&
    !decoded.includes("..") &&
    !decoded.includes("\\") &&
    !/[\r\n]/.test(decoded)
  );
}

function containsBinaryPayload(
  value: unknown,
  seen = new WeakSet<object>(),
): boolean {
  if (value === null || typeof value !== "object") return false;
  if (
    (typeof Blob !== "undefined" && value instanceof Blob) ||
    (typeof FormData !== "undefined" && value instanceof FormData) ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  )
    return true;
  if (seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((child) =>
    containsBinaryPayload(child, seen),
  );
}

function isPluginFile(value: unknown): value is File {
  return typeof File !== "undefined" && value instanceof File;
}

function normalizeExternalNavigationUrl(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    const localHttp =
      url.protocol === "http:" &&
      url.origin === window.location.origin &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !localHttp) ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

function validAssistantRequest(
  value: unknown,
): value is PluginAssistantRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  if (request.method === "load") return Object.keys(request).length === 1;
  if (request.method === "generate-document")
    return (
      Object.keys(request).length === 2 &&
      typeof request.actionId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(request.actionId)
    );
  if (request.method === "open-source")
    return (
      Object.keys(request).length === 3 &&
      typeof request.messageId === "string" &&
      request.messageId.length > 0 &&
      request.messageId.length <= 256 &&
      typeof request.citationId === "string" &&
      request.citationId.length > 0 &&
      request.citationId.length <= 256
    );
  if (request.method === "send")
    return (
      Object.keys(request).every((key) =>
        [
          "method",
          "message",
          "idempotencyKey",
          "conversationId",
          "expectedRevision",
        ].includes(key),
      ) &&
      typeof request.message === "string" &&
      request.message.trim().length > 0 &&
      request.message.length <= 8_000 &&
      typeof request.idempotencyKey === "string" &&
      /^[A-Za-z0-9_-]{1,128}$/.test(request.idempotencyKey) &&
      (request.conversationId === undefined ||
        (typeof request.conversationId === "string" &&
          request.conversationId.length <= 256)) &&
      (request.expectedRevision === undefined ||
        (Number.isSafeInteger(request.expectedRevision) &&
          (request.expectedRevision as number) >= 0))
    );
  return (
    request.method === "poll" &&
    Object.keys(request).length === 2 &&
    typeof request.jobId === "string" &&
    request.jobId.length > 0 &&
    request.jobId.length <= 256
  );
}

/**
 * Ejecuta un plugin del store dentro de un iframe aislado
 * (`sandbox="allow-scripts"`, origen opaco). El plugin nunca toca la
 * red ni el almacenamiento: cada llamada `savia.*` llega por
 * `postMessage` y el host la reenvía a la API ya autorizada.
 */
export function CustomPluginFrame({
  pluginId,
  installationVersion,
  title,
  src,
  screen,
  hostPanel,
  siblingScreens,
  recordWorkspaceOwner,
  offlineScreen,
  panelBinding,
  heightClassName,
}: {
  pluginId: string;
  installationVersion?: string;
  title: string;
  src?: string;
  screen?:
    | { object: string; view: string; hasSettings?: boolean }
    | (PluginScreenContext & { hasSettings?: boolean });
  siblingScreens?: readonly string[];
  recordWorkspaceOwner?: string;
  offlineScreen?: boolean;
  heightClassName?: string;
  hostPanel?: {
    request: PluginPanelRequest;
    onFinish: (result: PluginPanelResult) => void;
  };
  panelBinding?: {
    context: PluginPanelContext | null;
    reusable?: boolean;
    onEvent: (message: Record<string, unknown>, frame: Window) => void;
    onFrame: (frame: Window | null, session: string) => void;
    onFailure: () => void;
    onRetry: (retry: () => void) => void;
    retryButtonRef?: RefObject<HTMLButtonElement | null>;
  };
}) {
  const t = useMessages(studioWorkspaceMessages);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const uiSession = useRef("");
  const revoked = useRef(false);
  const workspaceOwnerRef = useRef(recordWorkspaceOwner);
  workspaceOwnerRef.current = recordWorkspaceOwner;
  const panelBindingRef = useRef(panelBinding);
  panelBindingRef.current = panelBinding;
  const siblingScreensRef = useRef(siblingScreens);
  siblingScreensRef.current = siblingScreens;
  const controller = useRef(createPluginPanelController());
  const [panel, setPanel] = useState<ActivePluginPanel | null>(null);
  const [prepared, setPrepared] = useState(false);
  const [accessEnded, setAccessEnded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const retryAction = useRef<(() => void) | null>(null);
  const child = useRef<{ frame: Window; session: string } | null>(null);
  const assistantSession = useRef<string | null>(null);
  const assistantPanelId = useRef<string | null>(null);
  const closeAssistantSession = () => {
    if (!assistantSession.current) {
      assistantPanelId.current = null;
      return;
    }
    closePluginAssistantProvider(assistantSession.current);
    assistantSession.current = null;
    assistantPanelId.current = null;
  };
  function finishPanel(result: PluginPanelResult) {
    const active = controller.current.current;
    if (!active) return;
    frameRef.current?.contentWindow?.postMessage(
      {
        ns: "savia-plugin-ui",
        version: 1,
        type: "result",
        session: uiSession.current,
        id: active.requestId,
        result,
      },
      "*",
    );
    if (prepared)
      child.current?.frame.postMessage(
        {
          ns: "savia-plugin-ui",
          version: 1,
          type: "deactivate",
          session: child.current.session,
          panelId: active.id,
        },
        "*",
      );
    controller.current.dispose();
    retryAction.current = null;
    setPanel(null);
    setConfirming(false);
    if (!prepared) child.current = null;
    hostPanel?.onFinish(result);
  }
  function requestClose(discard = false) {
    const active = controller.current.current;
    if (!active || (active.phase === "active" && active.state.busy)) return;
    if (active.state.dirty && !discard) {
      setConfirming(true);
      return;
    }
    if (retryAction.current) {
      const retry = retryAction.current;
      retryAction.current = null;
      setConfirming(false);
      retry();
      return;
    }
    finishPanel({ status: "cancelled" });
  }
  function focusEditor(backwards = false) {
    if (retryButtonRef.current || !child.current) return false;
    child.current.frame.postMessage(
      {
        ns: "savia-plugin-ui",
        version: 1,
        type: "focus-editor",
        session: child.current.session,
        backwards,
      },
      "*",
    );
    return true;
  }

  const [hiddenLauncherFrame, setHiddenLauncherFrame] = useState<string | null>(
    null,
  );
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [readyFrame, setReadyFrame] = useState<string | null>(null);
  const [failedFrame, setFailedFrame] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [contentSize, setContentSize] = useState<{
    frameKey: string;
    height: number;
  } | null>(null);
  const fitContent =
    Boolean(screen) && !panelBinding && heightClassName === undefined;
  const frameHeightClass = heightClassName ?? (screen ? "" : "h-[480px]");
  const sessionGeneration = useRef(0);
  const prefetchedSettings = useRef<PrefetchedSettings | null>(null);
  const shellPath =
    src ??
    `${getStudioRuntime().apiBasePath ?? ""}/api/plugin-store/${encodeURIComponent(pluginId)}/shell`;
  const screenSearch = screen
    ? "kind" in screen
      ? new URLSearchParams({ route: screen.path })
      : new URLSearchParams({ screen: screen.object, view: screen.view })
    : undefined;
  const screenUrl = screenSearch
    ? `${shellPath}${shellPath.includes("?") ? "&" : "?"}${screenSearch}`
    : shellPath;
  const initialTheme = useMemo(
    () =>
      document.documentElement.classList.contains("dark") ? "dark" : "light",
    [screenUrl],
  );
  const shellUrl = `${screenUrl}${screenUrl.includes("?") ? "&" : "?"}theme=${initialTheme}${panelBinding ? `&panel=1${panelBinding.reusable ? "&standby=1" : ""}` : ""}`;
  const frameId = `${shellUrl}#${attempt}:${sessionRevision}:${installationVersion ?? ""}`;
  const offline = useOfflineStoreScreen({
    enabled:
      offlineScreen === true &&
      !hostPanel &&
      !panelBinding &&
      !src &&
      !accessEnded,
    object: screen?.object,
    version: installationVersion,
    shellUrl,
    frameId,
  });
  const cachedSource = offline.offline
    ? `${frameId}:offline:${offline.html ? "ready" : "pending"}`
    : frameId;
  const [frame, setFrame] = useState({ source: cachedSource, revision: 0 });
  // Keep an already running network shell alive across a temporary outage.
  // A cached document must always be replaced before enabling network access.
  const keepLive =
    offline.offline &&
    frame.source === frameId &&
    readyFrame === frameId + ":" + frame.revision &&
    offline.html !== null;
  const checkingAccess = keepLive && !offline.html;
  const useCache = offline.offline && !keepLive;
  const frameSource = useCache ? cachedSource : frameId;
  const offlineMode = useRef(offline.offline);
  useLayoutEffect(() => {
    offlineMode.current = offline.offline;
  }, [offline.offline]);
  if (frame.source !== frameSource) {
    // Returning to the same URL mounts a new iframe with its own readiness.
    setFrame({ source: frameSource, revision: frame.revision + 1 });
  }
  const frameKey = `${frameSource}:${frame.revision}`;
  useEffect(() => {
    const iframe = frameRef.current;
    if (!iframe || !fitContent || loadedUrl !== frameKey) return;
    // Report available space independently of the plugin's intrinsic height.
    function measure() {
      if (!iframe) return;
      const viewport = window.visualViewport;
      const top = iframe.getBoundingClientRect().top;
      const height = Math.floor(
        (viewport?.height ?? window.innerHeight) -
          Math.max(0, top - (viewport?.offsetTop ?? 0)) -
          16,
      );
      iframe.contentWindow?.postMessage(
        { ns: "savia-plugin", type: "viewport", height: Math.max(280, height) },
        "*",
      );
    }
    // The toolbar may wrap after React responds to a breakpoint change.
    let timer: number;
    function schedule() {
      measure();
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 250);
    }
    schedule();
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
    };
  }, [fitContent, loadedUrl, frameKey]);
  const settingsPath = `/extensions/${encodeURIComponent(pluginId)}/settings`;

  useEffect(() => {
    const invalidatePrefetch = (restartForNewIdentity: boolean) => {
      sessionGeneration.current += 1;
      prefetchedSettings.current = null;
      if (restartForNewIdentity) setSessionRevision(sessionGeneration.current);
    };
    const onSessionCleared = () => {
      revoked.current = true;
      closeAssistantSession();
      setAccessEnded(true);
      invalidatePrefetch(false);
      controller.current.dispose();
      retryAction.current = null;
      child.current = null;
      setConfirming(false);
      setPanel(null);
      setPrepared(false);
      frameRef.current?.contentWindow?.postMessage(
        {
          ns: "savia-plugin-ui",
          version: 1,
          type: "dispose",
          session: uiSession.current,
        },
        "*",
      );
      uiSession.current = "";
    };
    const onPrincipalChanged = () => {
      revoked.current = false;
      closeAssistantSession();
      setAccessEnded(false);
      invalidatePrefetch(true);
    };
    window.addEventListener("savia:session-cleared", onSessionCleared);
    window.addEventListener("savia:principal-changed", onPrincipalChanged);
    return () => {
      closeAssistantSession();
      window.removeEventListener("savia:session-cleared", onSessionCleared);
      window.removeEventListener("savia:principal-changed", onPrincipalChanged);
    };
  }, []);

  // Named routes can mount before the installation catalog arrives. Only
  // prefetch once their owner declares settings. Explicit reads still work.
  // Widgets never prefetch package settings.
  useEffect(() => {
    if (
      !screen ||
      ("kind" in screen
        ? screen.hasSettings !== true
        : screen.hasSettings === false) ||
      panelBinding?.reusable ||
      offline.offline
    ) {
      prefetchedSettings.current = null;
      return;
    }
    const request: PrefetchedSettings = {
      frameKey,
      sessionGeneration: sessionGeneration.current,
      promise: pluginApiFetch<unknown>(`/api${settingsPath}`, {
        method: "GET",
      }),
    };
    prefetchedSettings.current = request;
    // The frame may not call settings.get, but a prefetch failure must not be
    // reported as an unhandled rejection. The original promise stays awaitable.
    void request.promise.catch(() => undefined);
    return () => {
      if (prefetchedSettings.current === request)
        prefetchedSettings.current = null;
    };
  }, [
    frameKey,
    screen?.object,
    screen && ("view" in screen ? screen.view : screen.path),
    screen?.hasSettings,
    sessionRevision,
    settingsPath,
  ]);

  useEffect(() => {
    if (hostPanel || readyFrame === frameKey) return;
    const timeout = window.setTimeout(() => setFailedFrame(frameKey), 30_000);
    return () => window.clearTimeout(timeout);
  }, [frameKey, readyFrame, hostPanel]);

  useEffect(() => {
    if (failedFrame === frameKey) panelBindingRef.current?.onFailure();
  }, [failedFrame, frameKey]);

  useEffect(() => {
    let handshakeNonce = "";
    let lastRouteState: string | undefined;
    function sendRoute() {
      if (revoked.current || !screen || panelBindingRef.current) return;
      const state = readPluginRoute(window.location.href, pluginId);
      const serialized = JSON.stringify(state);
      if (serialized === lastRouteState) return;
      lastRouteState = serialized;
      frameRef.current?.contentWindow?.postMessage(
        {
          ns: "savia-plugin",
          type: "route-changed",
          state,
        },
        "*",
      );
    }
    function sendTheme() {
      const host = getComputedStyle(document.documentElement);
      frameRef.current?.contentWindow?.postMessage(
        {
          ns: "savia-plugin",
          type: "theme",
          vars: Object.fromEntries(
            THEME_VARIABLES.map((name) => [
              name,
              host.getPropertyValue(name).trim(),
            ]),
          ),
          dark: document.documentElement.classList.contains("dark"),
        },
        "*",
      );
    }
    let stopPreview: (() => void) | undefined;
    async function onMessage(event: MessageEvent) {
      if (revoked.current || event.source !== frameRef.current?.contentWindow)
        return;
      const ui = event.data;
      if (ui?.ns === "savia-office-read-v1" && event.origin === "null" && event.ports[0]) {
        const source = event.source;
        const cancel = openPluginDocument(event.ports[0], () =>
          !revoked.current && !!source && source === frameRef.current?.contentWindow
        );
        if (cancel) {
          stopPreview?.();
          stopPreview = cancel;
        }
        return;
      }
      if (
        pluginId === "procurement.licitaciones" &&
        ui?.ns === "savia-secop-portal-v1" &&
        location.origin === "http://127.0.0.1:15174" &&
        event.origin === "null" &&
        event.ports[0]
      ) {
        const port = event.ports[0];
        try {
          const response = await fetch("http://127.0.0.1:15187/lookup", {
            method: "POST",
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(5000),
            headers: {
              "Content-Type": "application/json",
              "X-Savia-Portal": "1",
            },
            body: JSON.stringify({
              id: ui.id,
              reference: ui.reference,
              url: ui.url,
            }),
          });
          if (!response.ok) throw Error();
          if (!revoked.current) port.postMessage(await response.json());
        } catch {
          port.postMessage({ state: "offline" });
        } finally {
          port.close();
        }
        return;
      }

      if (ui?.ns === "savia-plugin-ui" && ui.version === 1) {
        const frame = frameRef.current!.contentWindow!;
        const binding = panelBindingRef.current;
        if (
          ui.type === "hello" &&
          typeof ui.nonce === "string" &&
          ui.nonce.length <= 128
        ) {
          if (handshakeNonce && handshakeNonce !== ui.nonce) return;
          if (!handshakeNonce) uiSession.current = crypto.randomUUID();
          handshakeNonce = ui.nonce;
          binding?.onFrame(frame, uiSession.current);
          frame.postMessage(
            {
              ns: "savia-plugin-ui",
              version: 1,
              type: "init",
              nonce: ui.nonce,
              session: uiSession.current,
              panel: binding?.reusable ? null : (binding?.context ?? null),
            },
            "*",
          );
          if (binding?.reusable && binding.context)
            frame.postMessage(
              {
                ns: "savia-plugin-ui",
                version: 1,
                type: "activate",
                session: uiSession.current,
                panel: binding.context,
              },
              "*",
            );
          return;
        }
        if (!uiSession.current || ui.session !== uiSession.current) return;
        if (binding) {
          if (binding.context && ui.panelId === binding.context.panelId)
            binding.onEvent(ui, frame);
          return;
        }
        if (ui.type === "prepare") {
          setPrepared(true);
          return;
        }
        if (ui.type === "open" && typeof ui.id === "string") {
          const active = controller.current.open(ui.id, ui.request);
          if (active) setPanel({ ...active });
          else
            frame.postMessage(
              {
                ns: "savia-plugin-ui",
                version: 1,
                type: "result",
                session: uiSession.current,
                id: ui.id,
                error: "Panel unavailable.",
              },
              "*",
            );
        }
        return;
      }
      const message = event.data as Partial<PluginFrameRequest>;
      if (!message || message.ns !== "savia-plugin") return;
      if (message.type === "resize") {
        if (
          fitContent &&
          typeof message.height === "number" &&
          Number.isFinite(message.height) &&
          message.height > 0
        ) {
          setContentSize({
            frameKey,
            height: Math.min(100_000, Math.ceil(message.height)),
          });
        }
        return;
      }
      const assistantPath = `/extensions/${encodeURIComponent(pluginId)}/assistant/open`;
      if (
        message.path === `/extensions/${encodeURIComponent(pluginId)}/route`
      ) {
        if (message.type !== "request" || typeof message.id !== "string")
          return;
        const frame = frameRef.current?.contentWindow;
        const reply = (ok: boolean, data?: unknown, error?: string) =>
          frame?.postMessage(
            {
              ns: "savia-plugin",
              type: "response",
              id: message.id,
              panelId: message.panelId,
              ok,
              ...(ok ? { data } : { error }),
            },
            "*",
          );
        if (!screen || panelBindingRef.current) {
          reply(
            false,
            undefined,
            "URL state is only available to the active plugin screen.",
          );
          return;
        }
        try {
          if (message.method === "GET") {
            reply(true, readPluginRoute(window.location.href, pluginId));
          } else if (message.method === "PUT" || message.method === "POST") {
            const body = message.body as {
              state?: unknown;
              replace?: unknown;
              object?: unknown;
              workspace?: unknown;
              recordId?: unknown;
            } | null;
            let screenObject: string | undefined;
            let destination = pluginId;
            let state = body?.state;
            if (message.method === "POST" && body?.workspace !== undefined) {
              // Only the host can resolve the readable owner of this collection.
              // Do not transfer arbitrary route state to another extension.
              if (
                !("kind" in screen) ||
                !screen.object ||
                !workspaceOwnerRef.current ||
                body.workspace !== workspaceOwnerRef.current ||
                navigator.userActivation?.isActive !== true ||
                typeof body.recordId !== "string" ||
                !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(
                  body.recordId,
                ) ||
                Object.keys(body).length !== 2
              ) {
                reply(false, undefined, "Record workspace unavailable.");
                return;
              }
              destination = workspaceOwnerRef.current;
              screenObject = screen.object;
              state = { recordId: body.recordId };
            } else if (message.method === "POST") {
              if (
                typeof body?.object !== "string" ||
                !siblingScreensRef.current?.includes(body.object)
              ) {
                reply(false, undefined, "Plugin screen unavailable.");
                return;
              }
              screenObject = body.object;
            }
            const next = writePluginRoute(
              window.location.href,
              destination,
              state,
              screenObject,
            );
            if (next.href !== window.location.href) {
              const navigate = getStudioRuntime().navigate;
              if (navigate) {
                const route = next.hash.startsWith("#/")
                  ? new URL(next.hash.slice(1), next.origin)
                  : next;
                navigate(route.search.slice(1), body?.replace === true);
              } else {
                window.history[
                  body?.replace === true ? "replaceState" : "pushState"
                ](window.history.state, "", next.href);
                window.dispatchEvent(new PopStateEvent("popstate"));
              }
            }
            sendRoute();
            reply(true, null);
          } else reply(false, undefined, "Unsupported plugin route method.");
        } catch {
          reply(false, undefined, "Invalid plugin URL state.");
        }
        return;
      }
      const closePath = `/extensions/${encodeURIComponent(pluginId)}/assistant/close`;
      const launcherPath = `/extensions/${encodeURIComponent(pluginId)}/assistant/launcher`;
      if (
        message.path === assistantPath ||
        message.path === closePath ||
        message.path === launcherPath
      ) {
        if (message.type !== "request" || typeof message.id !== "string")
          return;
        const binding = panelBindingRef.current;
        if (
          binding?.reusable &&
          (!binding.context || message.panelId !== binding.context.panelId)
        )
          return;
        const frame = frameRef.current?.contentWindow;
        const reply = (ok: boolean, data?: unknown, error?: string) => {
          if (frame !== frameRef.current?.contentWindow) return;
          frame?.postMessage(
            {
              ns: "savia-plugin",
              type: "response",
              id: message.id,
              panelId: message.panelId,
              ok,
              ...(ok ? { data } : { error }),
            },
            "*",
          );
        };
        if (message.method !== "POST") {
          reply(false, undefined, "Opening the assistant requires POST.");
          return;
        }
        if (message.path === launcherPath) {
          const visible = (message.body as { visible?: unknown } | null)
            ?.visible;
          if (!screen || binding || typeof visible !== "boolean") {
            reply(
              false,
              undefined,
              "Expected a screen and boolean visibility.",
            );
            return;
          }
          setHiddenLauncherFrame(visible ? null : frameKey);
          reply(true, null);
          return;
        }
        if (message.path === closePath) {
          closeAssistantSession();
          reply(true, null);
          return;
        }
        const launch = parsePluginAssistantOpenRequest(message.body);
        if (!launch) {
          reply(false, undefined, "Invalid assistant request.");
          return;
        }
        const sessionId = crypto.randomUUID();
        const boundFrame = frame;
        const boundSession = uiSession.current;
        const boundGeneration = sessionGeneration.current;
        const boundPanelId = binding?.context?.panelId ?? null;
        closeAssistantSession();
        assistantSession.current = sessionId;
        assistantPanelId.current = boundPanelId;
        const assertActive = () => {
          if (
            revoked.current ||
            !boundFrame ||
            boundFrame !== frameRef.current?.contentWindow ||
            boundSession !== uiSession.current ||
            boundGeneration !== sessionGeneration.current ||
            (panelBindingRef.current?.context?.panelId ?? null) !==
              boundPanelId ||
            assistantSession.current !== sessionId
          )
            throw new Error("The plugin assistant session has ended.");
        };
        // Record chat history belongs only to this frame and panel lifetime.
        const recordChat = launch.context.conversationMode === "record";
        let history: {
          role: "user" | "assistant";
          text: string;
          id: string;
        }[] = [];
        openPluginAssistantProvider({
          ...launch,
          sessionId,
          ...(launch.taskCollection
            ? {
                createTask: async (
                  draft: import("@savia/studio-shared/plugin-assistant").PluginAssistantTaskDraft,
                ) => {
                  assertActive();
                  return createAssistantTaskRecord(
                    {
                      collection: launch.taskCollection!,
                      pluginId,
                      context: launch.context,
                      sourceUrl: window.location.href,
                      request: async <T,>(
                        path: string,
                        method = "GET",
                        data?: unknown,
                      ) => {
                        assertActive();
                        const result = await pluginRecordFetch<T>(
                          "/api" + path,
                          {
                            method,
                            ...(data === undefined
                              ? {}
                              : { body: JSON.stringify(data) }),
                          },
                        );
                        assertActive();
                        return result;
                      },
                    },
                    draft,
                  );
                },
              }
            : {}),
          close: () => {
            if (assistantSession.current === sessionId) {
              assistantSession.current = null;
              assistantPanelId.current = null;
            }
            closePluginAssistantProvider(sessionId);
          },
          invoke: async (request: PluginAssistantRequest) => {
            if (
              revoked.current ||
              !boundFrame ||
              boundFrame !== frameRef.current?.contentWindow ||
              boundSession !== uiSession.current ||
              boundGeneration !== sessionGeneration.current ||
              (panelBindingRef.current?.context?.panelId ?? null) !==
                boundPanelId ||
              assistantSession.current !== sessionId
            )
              throw new Error("The plugin assistant session has ended.");
            if (!validAssistantRequest(request))
              throw new Error("Invalid assistant operation.");
            const response = await pluginRecordFetch<unknown>(
              `/api/extensions/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(launch.actionId)}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ...(launch.connectionId
                    ? { connectionId: launch.connectionId }
                    : {}),
                  input: {
                    context: launch.context,
                    request,
                    ...(recordChat ? { history } : {}),
                  },
                }),
              },
            );
            if (
              revoked.current ||
              boundFrame !== frameRef.current?.contentWindow ||
              boundSession !== uiSession.current ||
              boundGeneration !== sessionGeneration.current ||
              (panelBindingRef.current?.context?.panelId ?? null) !==
                boundPanelId ||
              assistantSession.current !== sessionId
            )
              throw new Error("The plugin assistant session has ended.");
            const action =
              typeof response === "object" &&
              response !== null &&
              "data" in response
                ? (response as { data?: { output?: unknown } }).data
                : response;
            const output =
              typeof action === "object" &&
              action !== null &&
              "output" in action
                ? (action as { output: unknown }).output
                : action;
            const parsed = parsePluginAssistantResponse(output);
            if (!parsed)
              throw new Error(
                "The assistant provider returned an invalid response.",
              );
            if (recordChat) {
              history = parsed.messages
                .slice(-12)
                .map(({ id, role, text }) => ({ id, role, text }));
            }
            return parsed;
          },
        });
        reply(true, null);
        return;
      }
      if (
        panelBindingRef.current?.reusable &&
        message.type !== "prepared" &&
        !(message.type === "error" && message.panelId === undefined) &&
        (!panelBindingRef.current.context ||
          message.panelId !== panelBindingRef.current.context.panelId)
      )
        return;
      if (message.type === "prepared") {
        if (panelBindingRef.current?.reusable) {
          setReadyFrame(frameKey);
          setLoadedUrl(frameKey);
          setFailedFrame(null);
          sendTheme();
        }
        return;
      }
      if (message.type === "ready") {
        setLoadedUrl(frameKey);
        setReadyFrame(frameKey);
        setFailedFrame(null);
        sendTheme();
        return;
      }
      if (message.type === "error") {
        setFailedFrame(frameKey);
        return;
      }
      if (message.type !== "request" || typeof message.id !== "string") return;
      if (offlineMode.current) {
        const source = frameRef.current?.contentWindow;
        const workspace = getStudioRuntime().localWorkspace;
        const respond = (result: {
          ok: boolean;
          data?: unknown;
          error?: string;
          errorCode?: string;
          errorStatus?: number;
        }) => {
          if (revoked.current || source !== frameRef.current?.contentWindow)
            return;
          source?.postMessage(
            { ns: "savia-plugin", type: "response", id: message.id, ...result },
            "*",
          );
        };
        if (
          !workspace ||
          message.method !== "GET" ||
          message.consistency !== "local-first" ||
          typeof message.path !== "string" ||
          !/^\/records\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?(?:\?[^#]*)?$/.test(
            message.path,
          )
        ) {
          respond({
            ok: false,
            error: t("Connect to use this plugin action."),
            errorCode: "network_error",
          });
          return;
        }
        try {
          const data = await apiFetch(
            "/api" + message.path,
            { method: "GET" },
            workspace.offlineScreenTransport,
          );
          respond({ ok: true, data });
        } catch (cause) {
          respond({
            ok: false,
            error:
              cause instanceof Error
                ? cause.message
                : t("Connect to use this plugin action."),
            ...safeErrorMetadata(cause),
          });
        }
        return;
      }
      if (message.path === "/navigation/external") {
        const frame = frameRef.current?.contentWindow;
        const respond = (ok: boolean, error?: string) => {
          if (frame !== frameRef.current?.contentWindow) return;
          frame?.postMessage(
            {
              ns: "savia-plugin",
              type: "response",
              id: message.id,
              panelId: message.panelId,
              ok,
              ...(ok ? { data: null } : { error }),
            },
            "*",
          );
        };
        if (message.method !== "POST") {
          respond(false, "External navigation requires the POST method.");
          return;
        }
        const body = message.body as { url?: unknown } | undefined;
        const url = normalizeExternalNavigationUrl(body?.url);
        if (!url) {
          respond(
            false,
            "Only valid HTTPS or same-origin local development URLs can be opened.",
          );
          return;
        }
        if (navigator.userActivation?.isActive !== true) {
          respond(
            false,
            "External navigation requires an active user gesture.",
          );
          return;
        }
        try {
          window.open(url, "_blank", "noopener,noreferrer");
          respond(true);
        } catch {
          respond(false, "The browser could not open the external URL.");
        }
        return;
      }
      if (typeof message.path !== "string" || !isAllowed(message.path)) {
        frameRef.current?.contentWindow?.postMessage(
          {
            ns: "savia-plugin",
            type: "response",
            id: message.id,
            panelId: message.panelId,
            ok: false,
            error: "Ruta no permitida para este plugin.",
          },
          "*",
        );
        return;
      }
      const source = frameRef.current?.contentWindow;
      const method = message.method ?? "GET";
      const normalizedMethod = method.toUpperCase();
      const uploadCollectionPath = /^\/files\/[^/?#]+\/[^/?#]+$/.test(
        message.path,
      );
      const updateRecordPath = /^\/records\/[^/?#]+\/[^/?#]+$/.test(
        message.path,
      );
      const downloadFilePath = /^\/file\/[^/?#]+\/download$/.test(message.path);
      const requestGeneration = sessionGeneration.current;
      const isSettingsRead =
        message.path === settingsPath && method.toUpperCase() === "GET";
      if (message.path === settingsPath && method.toUpperCase() !== "GET")
        prefetchedSettings.current = null;
      const prefetched = prefetchedSettings.current;
      const reusableSettings =
        isSettingsRead &&
        prefetched?.frameKey === frameKey &&
        prefetched.sessionGeneration === requestGeneration
          ? prefetched.promise
          : null;
      if (reusableSettings) prefetchedSettings.current = null;
      try {
        let data: unknown;
        const key = message.idempotencyKey;
        if (
          key !== undefined &&
          (typeof key !== "string" ||
            !/^[a-zA-Z0-9_-]{16,128}$/.test(key) ||
            normalizedMethod !== "POST" ||
            message.consistency !== undefined ||
            message.body === undefined ||
            !/^\/records\/[A-Za-z0-9_-]+$/.test(message.path))
        )
          throw new Error("Invalid record creation key.");
        if (message.responseType !== undefined && !downloadFilePath) {
          throw new Error("Binary responses are restricted to file downloads.");
        }
        if (downloadFilePath) {
          if (
            normalizedMethod !== "GET" ||
            message.responseType !== "blob" ||
            message.body !== undefined
          )
            throw new Error("Invalid file download request.");
          data = await pluginApiFetch<Blob>("/api" + message.path, {
            method: "GET",
            responseType: "blob",
          });
        } else if (
          updateRecordPath &&
          normalizedMethod === "PATCH" &&
          containsBinaryPayload(message.body)
        ) {
          const body = message.body as {
            file?: unknown;
            field?: unknown;
            record?: unknown;
          } | null;
          if (
            !body ||
            Object.keys(body).length !== 3 ||
            !isPluginFile(body.file) ||
            typeof body.field !== "string" ||
            !body.record ||
            typeof body.record !== "object" ||
            Array.isArray(body.record) ||
            containsBinaryPayload(body.record)
          )
            throw new Error(
              "An attachment update requires a field, a File, and record changes.",
            );
          const form = new FormData();
          form.set("file", body.file);
          form.set("field", body.field);
          form.set("record", JSON.stringify(body.record));
          data = await pluginApiFetch<unknown>("/api" + message.path, {
            method: "PATCH",
            body: form,
          });
        } else if (uploadCollectionPath && normalizedMethod === "POST") {
          const body = message.body;
          const keys =
            body && typeof body === "object" && !Array.isArray(body)
              ? Object.keys(body)
              : [];
          const file =
            body && typeof body === "object" && "file" in body
              ? (body as { file?: unknown }).file
              : undefined;
          if (keys.length !== 1 || keys[0] !== "file" || !isPluginFile(file))
            throw new Error("File uploads require exactly one browser File.");
          const form = new FormData();
          form.set("file", file);
          data = await pluginApiFetch<unknown>("/api" + message.path, {
            method: "POST",
            body: form,
          });
        } else {
          if (containsBinaryPayload(message.body))
            throw new Error(
              "Binary request bodies are restricted to file uploads.",
            );
          if (downloadFilePath || message.responseType !== undefined)
            throw new Error("Invalid binary file request.");
          data = await (reusableSettings ??
            pluginRecordFetch<unknown>(
              "/api" + message.path,
              message.body === undefined
                ? { method }
                : {
                    method,
                    body: JSON.stringify(message.body),
                    ...(key ? { headers: { "Idempotency-Key": key } } : {}),
                  },
              message.consistency,
            ));
        }
        // A previous frame must never deliver a pending response to its replacement.
        if (source !== frameRef.current?.contentWindow) return;
        if (
          panelBindingRef.current?.reusable &&
          message.panelId !== panelBindingRef.current.context?.panelId
        )
          return;
        if (requestGeneration !== sessionGeneration.current) {
          frameRef.current?.contentWindow?.postMessage(
            {
              ns: "savia-plugin",
              type: "response",
              id: message.id,
              panelId: message.panelId,
              ok: false,
              error: "La sesión cambió durante la solicitud.",
            },
            "*",
          );
          return;
        }
        frameRef.current?.contentWindow?.postMessage(
          {
            ns: "savia-plugin",
            type: "response",
            id: message.id,
            panelId: message.panelId,
            ok: true,
            data,
          },
          "*",
        );
      } catch (error) {
        if (source !== frameRef.current?.contentWindow) return;
        if (
          panelBindingRef.current?.reusable &&
          message.panelId !== panelBindingRef.current.context?.panelId
        )
          return;
        frameRef.current?.contentWindow?.postMessage(
          {
            ns: "savia-plugin",
            type: "response",
            id: message.id,
            panelId: message.panelId,
            ok: false,
            error: error instanceof Error ? error.message : "Error del host.",
            ...safeErrorMetadata(error),
          },
          "*",
        );
      }
    }
    window.addEventListener("message", onMessage);
    window.addEventListener("popstate", sendRoute);
    window.addEventListener("hashchange", sendRoute);
    const observer = new MutationObserver(sendTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-color-theme"],
    });
    return () => {
      closeAssistantSession();
      frameRef.current?.contentWindow?.postMessage(
        {
          ns: "savia-plugin-ui",
          version: 1,
          type: "dispose",
          session: uiSession.current,
        },
        "*",
      );
      uiSession.current = "";
      controller.current.dispose();
      retryAction.current = null;
      child.current = null;
      setConfirming(false);
      setPanel(null);
      setPrepared(false);
      stopPreview?.();
      window.removeEventListener("message", onMessage);
      window.removeEventListener("popstate", sendRoute);
      window.removeEventListener("hashchange", sendRoute);
      observer.disconnect();
    };
  }, [frameKey, fitContent]);

  const hostRequest = hostPanel?.request;
  useEffect(() => {
    if (!hostRequest || revoked.current) return;
    const active = controller.current.open(crypto.randomUUID(), hostRequest);
    if (active) setPanel({ ...active });
  }, [hostRequest, frameKey]);

  useEffect(() => {
    if (!panelBinding?.reusable || !uiSession.current) return;
    const context = panelBinding.context;
    if (context)
      frameRef.current?.contentWindow?.postMessage(
        {
          ns: "savia-plugin-ui",
          version: 1,
          type: "activate",
          session: uiSession.current,
          panel: context,
        },
        "*",
      );
  }, [panelBinding?.context?.panelId, frameKey]);

  useEffect(() => {
    const panelId = panelBinding?.context?.panelId ?? null;
    return () => {
      if (
        assistantPanelId.current !== null &&
        assistantPanelId.current === panelId
      )
        closeAssistantSession();
    };
  }, [panelBinding?.context?.panelId]);

  useEffect(() => {
    if (panelBinding) return;
    const workspace = getStudioRuntime().localWorkspace;
    if (!workspace) return;
    let subscribed = true;
    let revision = 0;
    let recordsChanged = false;
    let lastStatus = "";
    const publish = (changed: boolean) => {
      recordsChanged ||= changed;
      const expected = ++revision;
      void workspace.store
        .status()
        .then((status) => {
          if (!subscribed || expected !== revision || revoked.current) return;
          const summary = {
            pending: status.pending,
            conflicts: status.conflicts,
            errors: status.errors,
          };
          const signature = JSON.stringify(summary);
          if (recordsChanged || signature !== lastStatus) {
            lastStatus = signature;
            recordsChanged = false;
            frameRef.current?.contentWindow?.postMessage(
              { ns: "savia-plugin", type: "records-changed", status: summary },
              "*",
            );
          }
        })
        .catch(() => undefined);
    };
    const unsubscribe = workspace.store.subscribeQueryChanges((change) => {
      if (change.authorizationError) {
        revoked.current = true;
        setAccessEnded(true);
        controller.current.dispose();
        setPanel(null);
        setPrepared(false);
        frameRef.current?.contentWindow?.postMessage(
          {
            ns: "savia-plugin-ui",
            version: 1,
            session: uiSession.current,
            type: "dispose",
          },
          "*",
        );
        return;
      }
      if (change.changed.size || change.metadataChanged) publish(true);
    });
    const unsubscribeStatus = workspace.store.subscribe(() => publish(false));
    return () => {
      subscribed = false;
      unsubscribe();
      unsubscribeStatus();
    };
  }, [frameKey, readyFrame]);

  const frameChromeClass = screen
    ? "bg-background"
    : "rounded-md border bg-background";

  return accessEnded ? (
    <div role="alert" className="rounded-md border p-6 text-sm">
      {t("Plugin session ended. Reload to reconnect.")}
    </div>
  ) : (
    <>
      {!hostPanel && (
        <div
          className={`relative w-full overflow-hidden ${frameChromeClass} ${frameHeightClass}`}
        >
          {failedFrame === frameKey ||
          (offline.offline && offline.html === null) ? (
            <div
              role="alert"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center"
            >
              <p>
                {t(
                  offline.offline
                    ? "Open this screen online before using it offline."
                    : "Plugin could not be loaded.",
                )}
              </p>
              <Button
                ref={panelBinding?.retryButtonRef}
                variant="outline"
                onClick={() => {
                  const retry = () => setAttempt((value) => value + 1);
                  if (panelBinding) panelBinding.onRetry(retry);
                  else retry();
                }}
              >
                {t("Reintentar")}
              </Button>
            </div>
          ) : checkingAccess || readyFrame !== frameKey ? (
            <div className="absolute inset-0 z-10 bg-background">
              <PwaSplash
                contained
                message={t("Cargando…")}
                recoverOnTimeout={false}
              />
            </div>
          ) : null}
          {screen && !panelBinding && !checkingAccess && readyFrame === frameKey && failedFrame !== frameKey && (
            <VoiceRecorder key={"voice:" + frameKey} frame={frameRef} title={title}
              direct={pluginId === "custom.laborapp-contact" && screen.object === "laborapp_contacts"} />
          )}
          <iframe
            data-savia-plugin=""
            key={frameKey}
            data-hide-assistant-launcher={
              screen &&
              !panelBinding &&
              hiddenLauncherFrame === frameKey &&
              failedFrame !== frameKey
                ? ""
                : undefined
            }
            ref={frameRef}
            inert={checkingAccess}
            src={useCache ? undefined : shellUrl}
            srcDoc={useCache ? (offline.html ?? undefined) : undefined}
            sandbox="allow-scripts allow-downloads"
            title={title}
            onLoad={() => setLoadedUrl(frameKey)}
            onError={() => setFailedFrame(frameKey)}
            tabIndex={failedFrame === frameKey ? -1 : undefined}
            style={
              fitContent
                ? {
                    height:
                      readyFrame === frameKey &&
                      contentSize?.frameKey === frameKey
                        ? contentSize.height
                        : 512,
                  }
                : undefined
            }
            className={`block h-full w-full border-0 ${!checkingAccess && loadedUrl === frameKey ? "" : "invisible"}`}
          />
        </div>
      )}
      {(panel || prepared) && !panelBinding && (
        <PluginHostPanel
          open={!!panel}
          retained={prepared}
          title={panel?.request.title ?? title}
          presentation={panel?.request.presentation}
          busy={panel?.phase === "active" && panel.state.busy}
          confirming={confirming}
          closeRef={closeRef}
          onClose={() => requestClose()}
          onDiscard={() => requestClose(true)}
          onKeep={() => {
            retryAction.current = null;
            setConfirming(false);
          }}
          onFocusEditor={focusEditor}
        >
          <CustomPluginFrame
            pluginId={pluginId}
            installationVersion={installationVersion}
            title={
              panel?.request.title ?? t("Editor de %{value}", { value: title })
            }
            src={src}
            screen={screen}
            heightClassName="h-full border-0 rounded-none"
            panelBinding={{
              context: panel
                ? { panelId: panel.id, request: panel.request }
                : null,
              reusable: prepared,
              onFrame: (frame, session) => {
                child.current = frame ? { frame, session } : null;
              },
              onFailure: () => {
                const active = controller.current.current;
                if (active) {
                  controller.current.update({ ...active.state, busy: false });
                  setPanel({ ...active });
                }
              },
              onRetry: (retry) => {
                const active = controller.current.current;
                if (!active || (active.phase === "active" && active.state.busy))
                  return;
                const retryEditor = () => {
                  closeRef.current?.focus();
                  retry();
                };
                if (active.state.dirty) {
                  retryAction.current = retryEditor;
                  setConfirming(true);
                } else retryEditor();
              },
              retryButtonRef,
              onEvent: (message) => {
                const active = controller.current.current;
                if (!active || message.panelId !== active.id) return;
                if (message.type === "state") {
                  controller.current.update(message.state);
                  setPanel({ ...active });
                }
                if (message.type === "close") requestClose();
                if (message.type === "focus-host") closeRef.current?.focus();
                if (message.type !== "complete") return;
                const result = message.result as PluginPanelResult | undefined;
                if (
                  result?.status === "applied" &&
                  active.request.params.data !== undefined &&
                  typeof result.data === "string" &&
                  result.data.length <= 2048
                ) {
                  finishPanel({ status: "applied", data: result.data });
                }
                if (result?.status === "saved")
                  finishPanel({
                    status: "saved",
                    ...(result.persistence === "local"
                      ? { persistence: "local", mutationId: result.mutationId }
                      : result.persistence === "server"
                        ? { persistence: "server" }
                        : {}),
                  });
              },
            }}
          />
        </PluginHostPanel>
      )}
    </>
  );
}
