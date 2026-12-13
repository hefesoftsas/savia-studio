import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtimeTopics, type RealtimeChangeEvent } from "./use-realtime";
import { useSessionGeneration } from "@/auth/session-scope";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { realtimeMessages } from "@/i18n/locales/realtime-messages";

/** Coalesce hints and preserve editable state until the user explicitly reloads. */
export function useRealtimeRefresh({
  topics,
  tenantId,
  enabled = true,
  blocked = false,
  refreshScope,
  waitForRoute,
  refreshOnInitialConnect = false,
  refresh,
  accepts,
}: {
  topics: string[];
  tenantId?: number;
  enabled?: boolean;
  waitForRoute?: boolean;
  blocked?: boolean;
  /** Stable key or object identifying the displayed data within a room. */
  refreshScope?: string | object;
  /** Catch up cache-first opening reads without refreshing every global listener. */
  refreshOnInitialConnect?: boolean;
  refresh: () => void | Promise<unknown>;
  accepts?: (event: RealtimeChangeEvent) => boolean;
}) {
  const sessionGeneration = useSessionGeneration();
  const [changed, setChanged] = useState(false);
  const latest = useRef({ blocked, refresh, accepts });
  latest.current = { blocked, refresh, accepts };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scope = `${enabled}:${tenantId ?? "self"}:${[...topics].sort().join(",")}`;
  const generation = useRef(0);
  const connected = useRef(false);
  const inFlight = useRef<{
    generation: number;
    promise: Promise<boolean>;
  } | null>(null);
  const followUp = useRef<number | undefined>(undefined);
  const wasBlocked = useRef(blocked);
  useEffect(() => {
    generation.current++;
    connected.current = false;
    followUp.current = undefined;
    wasBlocked.current = latest.current.blocked;
    setChanged(false);
    return () => {
      generation.current++;
      clearTimeout(timer.current);
    };
  }, [scope, refreshScope, sessionGeneration]);
  const reload = useCallback(async function reload() {
    clearTimeout(timer.current);
    const token = generation.current;
    if (inFlight.current?.generation === token) {
      followUp.current = token;
      return inFlight.current.promise;
    }
    const task = { generation: token, promise: Promise.resolve(false) };
    inFlight.current = task;
    task.promise = (async () => {
      try {
        await latest.current.refresh();
        if (token !== generation.current) return false;
        setChanged(false);
        return true;
      } catch {
        if (token === generation.current) setChanged(true);
        return false;
      } finally {
        if (inFlight.current === task) inFlight.current = null;
        if (followUp.current === token && token === generation.current) {
          followUp.current = undefined;
          if (latest.current.blocked) setChanged(true);
          else await reload();
        }
      }
    })();
    return task.promise;
  }, []);
  useEffect(() => {
    const released = wasBlocked.current && !blocked;
    wasBlocked.current = blocked;
    if (released && changed && enabled) void reload();
  }, [blocked, changed, enabled, reload]);
  const schedule = () => {
    if (!enabled) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (latest.current.blocked) setChanged(true);
      else void reload();
    }, 200);
  };
  const { status } = useRealtimeTopics({
    topics,
    tenantId,
    enabled,
    waitForRoute,
    onConnected: (reason) => {
      const reconnect = reason ? reason === "recovered" : connected.current;
      connected.current = true;
      // Fresh opening reads need no global account/identity refresh burst.
      // Cache-first consumers can request catch-up, while an initial
      // acknowledgement must not mark editable drafts stale.
      if (
        reconnect ||
        (reason !== "subscription-change" &&
          refreshOnInitialConnect &&
          !latest.current.blocked)
      )
        schedule();
    },
    onEvent: (event) => {
      if (!latest.current.accepts || latest.current.accepts(event)) schedule();
    },
  });
  return { changed, reload, status, schedule };
}

export function RemoteChangesNotice({
  changed,
  reload,
  disabled = false,
}: {
  changed: boolean;
  reload: () => void | Promise<unknown>;
  disabled?: boolean;
}) {
  const t = useMessages(realtimeMessages);
  const [reloading, setReloading] = useState(false);
  const reloadingRef = useRef(false);
  if (!changed) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 border-b py-3 text-sm"
    >
      <p>
        {t("Changes arrived from another session. Your edits are preserved.")}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || reloading}
        aria-busy={reloading}
        onClick={async () => {
          if (disabled || reloadingRef.current) return;
          reloadingRef.current = true;
          setReloading(true);
          try {
            await reload();
          } finally {
            reloadingRef.current = false;
            setReloading(false);
          }
        }}
      >
        {t(reloading ? "Reloading…" : "Reload and discard draft")}
      </Button>
    </div>
  );
}
