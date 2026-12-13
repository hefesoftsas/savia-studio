import type { ApiClient } from "@/api/api-client";
import { STUDIO_TENANTS_CHANGED } from "@/api/tenant-workspaces-client";
import { getSessionGeneration } from "@/auth/session-scope";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import type { StudioTenant } from "@/features/studio/studio-tenants";
import {
  createSaviaFlowsHostBridge,
  flowsApiPath,
  type FlowsTheme,
} from "./bridge";

type FrameContainer = HTMLElement & {
  moveBefore?: (node: Node, reference: Node | null) => void;
};
type Bridge = ReturnType<typeof createSaviaFlowsHostBridge>;
type Entry = {
  frame: HTMLIFrameElement;
  tenant: StudioTenant;
  generation: number;
  api: ApiClient;
  bridge: Bridge;
  expires: number;
  release: () => void;
};
let saved: Entry | undefined;

function discard() {
  if (!saved) return;
  const entry = saved;
  saved = undefined;
  entry.release();
  entry.bridge.dispose();
  entry.frame.remove();
}

function onDashboard(frame: HTMLIFrameElement, tenant: StudioTenant) {
  try {
    const location = frame.contentWindow?.location;
    if (!location || location.origin !== window.location.origin) return false;
    return (
      decodeURIComponent(location.pathname) ===
      `/flows-ui/org/tenant:${tenant.tenantId}/dashboard`
    );
  } catch {
    return false;
  }
}

// Start only after the host has authorized this tenant. The new frame
// must still request its own identity over the validated bridge channel.
function startFrameReads(api: ApiClient, tenantId: number) {
  if (
    getSessionReadsPaused() ||
    navigator.onLine === false ||
    (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection?.saveData
  )
    return;
  const generation = getSessionGeneration();
  const path = flowsApiPath("/auth/user", tenantId);
  const dashboard = flowsApiPath(`/tenant:${tenantId}/dashboard`, tenantId);
  const controller = new AbortController();
  const { signal } = controller;
  const expires = performance.now() + 5000;
  let result: Response | undefined;
  let stats: Promise<Response> | undefined;
  let consumedUser = false;
  const current = () =>
    !signal.aborted &&
    generation === getSessionGeneration() &&
    !getSessionReadsPaused() &&
    performance.now() < expires;
  const discard = () => {
    result = stats = undefined;
    controller.abort();
  };
  const timer = window.setTimeout(discard, 5000);
  signal.addEventListener("abort", () => window.clearTimeout(timer), {
    once: true,
  });
  for (const event of [
    "pagehide",
    "savia:principal-changed",
    "savia:identity-changed",
    "savia:active-tenant-changed",
    "savia:session-cleared",
    STUDIO_TENANTS_CHANGED,
  ])
    window.addEventListener(event, discard, { signal });
  const statsController = new AbortController();
  const cancelStats = () => statsController.abort();
  signal.addEventListener("abort", cancelStats, { once: true });
  const userController = new AbortController();
  const cancelUser = () => userController.abort();
  signal.addEventListener("abort", cancelUser, { once: true });
  const read = (url: string, signal: AbortSignal) =>
    api.requestResponse(url, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: new Headers({ "content-type": "application/json" }),
    });
  const usable = (response: Response) =>
    current() &&
    response.status === 200 &&
    response.headers.get("content-type")?.split(";")[0].trim() ===
      "application/json";
  void read(path, userController.signal)
    .then(async (response) => {
      if (!usable(response)) return discard();
      result = response;
      // Only warm the dashboard for the identity confirmed by this API.
      // The bridge must also consume that exact user before receiving stats.
      const { user } = await response.clone().json();
      if (
        !current() ||
        !user?.sub ||
        !user.name ||
        user.organization?.id !== `tenant:${tenantId}`
      )
        return;
      stats = read(dashboard, statsController.signal);
      // A failure before handoff is a miss. After handoff the bridge
      // handles HTTP errors and cancellation like a normal live GET.
      void stats.then(
        (response) => {
          if (!usable(response)) stats = undefined;
        },
        () => {
          stats = undefined;
        },
      );
    })
    .catch(discard);
  return {
    discard,
    take(requestPath: string, requestSignal: AbortSignal) {
      if (current() && requestPath === path && result) {
        const user = result;
        result = undefined;
        signal.removeEventListener("abort", cancelUser);
        requestSignal.addEventListener("abort", cancelUser, { once: true });
        consumedUser = true;
        return user;
      }
      const value =
        current() && consumedUser && requestPath === dashboard
          ? stats
          : undefined;
      if (value) {
        signal.removeEventListener("abort", cancelStats);
        requestSignal.addEventListener("abort", cancelStats, { once: true });
      }
      discard();
      return value;
    },
  };
}

// moveBefore preserves the iframe browsing context. Reparenting with append
// reloads the document, so browsers without this API use a normal cold mount.
export function attachDashboardFrame(
  container: FrameContainer,
  tenant: StudioTenant,
  api: ApiClient,
  title: string,
  theme: () => FlowsTheme,
  ready: (bridge: Bridge) => void,
  framePath = "/flows-ui/",
) {
  const generation = getSessionGeneration();
  let frame: HTMLIFrameElement | undefined;
  let bridge: Bridge | undefined;
  if (saved) {
    // Tenant object identity changes when the authorized catalog is refreshed.
    if (
      framePath === "/flows-ui/" &&
      saved.tenant === tenant &&
      saved.api === api &&
      saved.generation === generation &&
      !getSessionReadsPaused() &&
      saved.expires > performance.now() &&
      saved.frame.isConnected &&
      onDashboard(saved.frame, tenant) &&
      typeof container.moveBefore === "function"
    ) {
      try {
        container.moveBefore(saved.frame, null);
        frame = saved.frame;
        bridge = saved.bridge;
        saved.release();
        saved = undefined;
      } catch {
        discard();
      }
    } else discard();
  }
  const child = frame ?? document.createElement("iframe");
  child.title = title;
  let initial =
    frame || framePath !== "/flows-ui/"
      ? undefined
      : startFrameReads(api, tenant.tenantId);
  const loaded = () => {
    if (bridge) {
      initial?.discard();
      initial = undefined;
      bridge.dispose();
    }
    bridge = createSaviaFlowsHostBridge({
      frame: child,
      startup: initial,
      api,
      tenantId: tenant.tenantId,
      origin: window.location.origin,
      theme: theme(),
    });
    bridge.start();
    ready(bridge);
  };
  child.addEventListener("load", loaded);
  if (bridge) {
    bridge.resume();
    bridge.setTheme(theme());
    ready(bridge);
  } else {
    child.className = "absolute inset-0 size-full border-0 bg-background";
    child.src = framePath;
    container.prepend(child);
  }
  return () => {
    initial?.discard();
    child.removeEventListener("load", loaded);
    const slot = document.querySelector<FrameContainer>(
      "[data-flows-dashboard-cache]",
    );
    if (
      slot &&
      typeof slot.moveBefore === "function" &&
      child.isConnected &&
      generation === getSessionGeneration() &&
      !getSessionReadsPaused() &&
      onDashboard(child, tenant) &&
      bridge?.pauseIfIdle()
    ) {
      discard();
      try {
        slot.moveBefore(child, null);
        const timeout = window.setTimeout(discard, 15000);
        const events = [
          "savia:principal-changed",
          "savia:active-tenant-changed",
          STUDIO_TENANTS_CHANGED,
        ];
        for (const event of events) window.addEventListener(event, discard);
        child.addEventListener("load", discard);
        saved = {
          frame: child,
          tenant,
          generation,
          api,
          bridge,
          expires: performance.now() + 15000,
          release() {
            window.clearTimeout(timeout);
            for (const event of events)
              window.removeEventListener(event, discard);
            child.removeEventListener("load", discard);
          },
        };
        return;
      } catch {
        // The layout may already have disconnected during logout.
      }
    }
    bridge?.dispose();
    child.remove();
  };
}
