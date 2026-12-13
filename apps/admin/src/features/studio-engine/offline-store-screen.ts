import { useEffect, useState } from "react";
import { useOnlineStatus } from "@/offline/use-online-status";
import { getStudioRuntime } from "./runtime";
import { pluginApiFetch } from "./api";

const cacheName = "savia-offline-store-screens-v1";
const maxScreens = 16;

export async function clearOfflineStoreScreens() {
  await globalThis.caches?.delete(cacheName).catch(() => undefined);
}

export function useOfflineStoreScreen({
  enabled,
  object,
  version,
  shellUrl,
  frameId,
}: {
  enabled: boolean;
  object?: string;
  version?: string;
  shellUrl: string;
  frameId: string;
}) {
  const online = useOnlineStatus();
  const workspace = getStudioRuntime().localWorkspace;
  const available = Boolean(enabled && object && version && workspace);
  const offline = available && !online;
  const attempt = JSON.stringify([frameId, offline, workspace?.scope]);
  const [loaded, setLoaded] = useState<{
    attempt: string;
    html?: string | null;
  }>({ attempt });
  if (loaded.attempt !== attempt) setLoaded({ attempt });
  const html = loaded.attempt === attempt ? loaded.html : undefined;

  useEffect(() => {
    if (!available || !object || !version || !workspace) return;
    const request = new AbortController();
    const { signal } = request;
    const load = async () => {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(workspace.scope),
      );
      const scope = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const shell = new URL(shellUrl, window.location.origin);
      const screenKey = new URL(shell);
      screenKey.searchParams.delete("theme");
      const key = new URL("/__savia_offline_store__", window.location.origin);
      key.searchParams.set("scope", scope);
      key.searchParams.set("screen", screenKey.pathname + screenKey.search);
      key.searchParams.set("version", version);
      const cache = await caches.open(cacheName);
      if (offline) {
        if (!(await workspace.canOpenOfflineScreen(object))) return null;
        const saved = await cache.match(key.href);
        return saved?.text() ?? null;
      }
      shell.searchParams.set("offline", "1");
      shell.searchParams.set("version", version);
      const apiPath = shell.pathname.slice(
        (getStudioRuntime().apiBasePath ?? "").length,
      );
      try {
        const result = await pluginApiFetch<{ data?: { html?: unknown } }>(
          apiPath + shell.search,
          { signal, redirect: "error" },
        );
        const compiled = result.data?.html;
        if (typeof compiled === "string" && compiled && !signal.aborted) {
          await cache.put(key.href, new Response(compiled));
          const keys = await cache.keys();
          await Promise.all(
            keys
              .slice(0, Math.max(keys.length - maxScreens, 0))
              .map((key) => cache.delete(key)),
          );
        }
      } catch (cause) {
        const status = (cause as { status?: number } | null)?.status;
        if (!signal.aborted && status && status >= 400 && status < 500)
          await cache.delete(key.href);
      }
      return null;
    };
    void load()
      .catch(() => null)
      .then((html) => {
        if (offline && !signal.aborted) setLoaded({ attempt, html });
      });
    return () => request.abort();
  }, [attempt, available, object, offline, shellUrl, version, workspace]);

  return { offline, html };
}
