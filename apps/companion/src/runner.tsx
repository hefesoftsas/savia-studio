import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { apiOrigin, native } from "./client";
import {
  createRunnerDiagnostic,
  resumeRunnerDiagnostic,
  listRunnerJobs,
  runnerWebOrigin,
  processNextRegisteredRunnerJob,
  type RunnerRenewal,
  type RunnerWorkspace,
} from "./runner-api";
import { desktopTasks } from "./runner-desktop";
import {
  defaultModels,
  readRunnerModels,
  type RunnerModels,
} from "./runner-models";
import {
  activityRows,
  inventoryRows,
  recordActivity,
  type Activity,
  type ActivityEvent,
  type ActivityRow,
} from "./runner-activity";
import { ActionIcon } from "./action-icon";
import { HelpTooltip } from "./help-tooltip";
import { ActivityList, AgentStatus, ModelPicker } from "./runner-view";
import { translate, type Locale, type MessageKey } from "./i18n";
import {
  appendRunnerHealthEvent,
  serializeRunnerHealthHistory,
  type RunnerHealthKind,
  type RunnerHealthEvent,
} from "./runner-health";

const FORWARDED_ORIGINS = {
  api: import.meta.env.VITE_SAVIA_RUNNER_ORIGIN,
  web: import.meta.env.VITE_SAVIA_RUNNER_WEB_ORIGIN,
};
const DEFAULT_RUNNER_ORIGIN: string =
  FORWARDED_ORIGINS.api || "https://savia-preview.hefesoft.com";
const POLL_INTERVAL_MS = 10_000;
const RENEWAL_RETRY_MS = 60_000;
type SavedRunnerKey = {
  origin: string;
  token: string;
  resume?: boolean;
  models?: RunnerModels;
  renewalCode?: string;
  renewalPending?: boolean;
};
// An OS keychain dialog can outlive the window that requested it. Never let a
// delayed read overwrite a connection the user has since entered manually.
async function readRunnerKey(origin: string | null) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      native<SavedRunnerKey | null>("runner_credential_load", { origin }),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error("Keychain read timed out")),
          30000,
        );
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export function RunnerPanel({
  locale,
  models,
  setModels,
  hidden,
  workspace,
  onWorkspace,
  onWorking,
}: {
  locale: Locale;
  models: RunnerModels;
  setModels: (models: RunnerModels) => void;
  hidden: boolean;
  workspace: RunnerWorkspace | null;
  onWorkspace: (workspace: RunnerWorkspace | null) => void;
  onWorking: (working: boolean) => void;
}) {
  const t = (key: MessageKey) => translate(locale, key);
  const [origin, setOrigin] = useState(DEFAULT_RUNNER_ORIGIN);
  const [token, setToken] = useState("");
  const [jobs, setJobs] = useState<ActivityRow[]>([]);
  const [connected, setConnected] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(true);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(isTauri);
  const [remember, setRemember] = useState(false);
  const [savedOrigin, setSavedOrigin] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [offline, setOffline] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string>();
  const [renewal, setRenewal] = useState<RunnerRenewal>();
  const [localCode, setLocalCode] = useState<string>();
  const [renewalError, setRenewalError] = useState(false);
  const [verification, setVerification] = useState(0);
  const staged = useRef<{ code?: string; pending?: boolean }>({});
  const renewalLock = useRef(false);
  const retryAt = useRef(0);
  const verifyImmediately = useRef(false);
  const rememberStaging = (key?: SavedRunnerKey) => {
    staged.current = { code: key?.renewalCode, pending: key?.renewalPending };
    setLocalCode(key?.renewalCode);
  };
  const [resume, setResume] = useState(false);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelSaveFailed, setModelSaveFailed] = useState(false);
  const [history, setHistory] = useState<Activity[]>([]);
  const [lastChecked, setLastChecked] = useState<number>();
  const [aiReady, setAiReady] = useState<boolean>();
  const [claimPending, setClaimPending] = useState(false);
  const session = useRef(0);
  const current = history.find((item) => item.endedAt === undefined);
  const stopping = !running && claimPending;
  const working = Boolean(current);
  useEffect(() => {
    onWorking(working);
  }, [working, onWorking]);
  const [healthHistory, setHealthHistory] = useState<RunnerHealthEvent[]>([]);
  const [healthCopyState, setHealthCopyState] = useState<
    "idle" | "copying" | "copied" | "failed"
  >("idle");
  const [login, setLogin] = useState<boolean>();
  const [loginError, setLoginError] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const mac = isTauri() && navigator.platform.startsWith("Mac");
  const reachable = useRef(false);
  const healthStatus = useRef<"unknown" | "online" | "offline" | "rejected">(
    "unknown",
  );
  const noteHealth = (kind: RunnerHealthKind) =>
    setHealthHistory((history) => appendRunnerHealthEvent(history, kind));
  const copyHealthHistory = async () => {
    setHealthCopyState("copying");
    try {
      await navigator.clipboard.writeText(
        serializeRunnerHealthHistory(healthHistory),
      );
      setHealthCopyState("copied");
    } catch {
      setHealthCopyState("failed");
    }
  };
  useEffect(() => {
    if (!mac) return;
    let active = true;
    void native<boolean>("runner_login", { enabled: null })
      .then((value) => {
        if (active) setLogin(value);
      })
      .catch(() => {
        if (active) setLoginError(true);
      });
    return () => {
      active = false;
    };
  }, [mac]);

  const toggleLogin = async () => {
    setLoginBusy(true);
    try {
      setLogin(await native<boolean>("runner_login", { enabled: !login }));
      setLoginError(false);
    } catch {
      setLoginError(true);
    } finally {
      setLoginBusy(false);
    }
  };
  const changeModels = async (next: RunnerModels) => {
    if (busy || modelSaving || renewalLock.current) return;
    setModelSaveFailed(false);
    if (connected && savedOrigin === origin) {
      setBusy(true);
      setModelSaving(true);
      try {
        await native("runner_credential_save", {
          origin,
          token: token.trim(),
          resume,
          models: next,
        });
      } catch {
        setModelSaveFailed(true);
        return;
      } finally {
        setBusy(false);
        setModelSaving(false);
      }
    }
    setModels(next);
  };

  const toggleResume = async () => {
    if (
      busy ||
      offline ||
      !connected ||
      savedOrigin !== origin ||
      renewalLock.current
    )
      return;
    setBusy(true);
    try {
      await native("runner_credential_save", {
        origin,
        token: token.trim(),
        resume: !resume,
        models,
      });
      setResume(!resume);
      setStorageError(false);
    } catch {
      setStorageError(true);
    } finally {
      setBusy(false);
    }
  };
  const [error, setError] = useState<MessageKey | null>(null);
  const cycleInFlight = useRef(false);

  const revision = useRef(0);
  const resetConnection = (resetModels = true) => {
    revision.current++;
    session.current++;
    setHistory([]);
    setLastChecked(undefined);
    setAiReady(undefined);
    setClaimPending(false);
    setModelSaveFailed(false);
    if (resetModels) setModels(defaultModels);
    setExpiresAt(undefined);
    setRenewal(undefined);
    rememberStaging();
    setRenewalError(false);
    verifyImmediately.current = false;
    retryAt.current = 0;
    setResume(false);
    reachable.current = false;
    healthStatus.current = "unknown";
    setOffline(false);
    setConnected(false);
    setJobs([]);
    onWorkspace(null);
  };
  // After a successful or uncertain activation, authenticate the inventory
  // before the polling loop may claim another job.
  const verifyKey = (saved?: SavedRunnerKey) => {
    revision.current++;
    if (saved) {
      rememberStaging(saved);
      setToken(saved.token);
      setRenewal(undefined);
      setExpiresAt(undefined);
      setRenewalError(false);
      retryAt.current = 0;
    }
    reachable.current = false;
    setOffline(true);
    verifyImmediately.current = true;
    setVerification((value) => value + 1);
  };
  const loadJobs = async (
    nextOrigin = origin,
    nextToken = token,
    apply = () => true,
  ) => {
    const request = ++revision.current;
    try {
      const result = await listRunnerJobs(nextOrigin, nextToken);
      if (request !== revision.current || !apply()) return;
      const previousStatus = healthStatus.current;
      healthStatus.current = "online";
      if (previousStatus === "offline") noteHealth("recovered");
      else if (previousStatus === "unknown") noteHealth("connected");
      reachable.current = true;
      setOffline(false);
      setJobs(inventoryRows(result.data));
      setExpiresAt(result.credentialExpiresAt);
      setRenewal(result.credentialRenewal);
      if (result.credentialRenewal?.state === "available")
        setRenewalError(false);
      onWorkspace(
        result.sections === undefined
          ? null
          : { origin: nextOrigin, sections: result.sections },
      );
      return true;
    } catch (error) {
      if (request === revision.current && apply()) {
        if (error === "RUNNER_CREDENTIAL_REJECTED") {
          // A lost response can leave the server one key ahead of the
          // keychain. Only a locally staged rotation may be recovered.
          if (staged.current.pending && staged.current.code) {
            const owner = session.current;
            renewalLock.current = true;
            reachable.current = false;
            setBusy(true);
            try {
              const recovered = await native<SavedRunnerKey | null>(
                "runner_credential_renewal",
                {
                  origin: nextOrigin,
                  token: nextToken.trim(),
                  action: "recover",
                  code: staged.current.code,
                },
              );
              if (session.current !== owner || request !== revision.current)
                return;
              if (recovered) {
                if (
                  recovered.origin !== nextOrigin ||
                  !recovered.token ||
                  recovered.token === nextToken.trim()
                )
                  throw new Error("Invalid Runner recovery");
                verifyKey(recovered);
                return;
              }
            } catch {
              if (session.current === owner && request === revision.current) {
                setOffline(true);
                setRenewalError(true);
              }
              return;
            } finally {
              renewalLock.current = false;
              setBusy(false);
            }
          }
          healthStatus.current = "rejected";
          noteHealth("credential_rejected");
          resetConnection();
          setRunning(false);
          setConnectionOpen(true);
          setToken("");
          setError("Runner key rejected");
          return false;
        }
        if (healthStatus.current !== "offline") noteHealth("offline");
        healthStatus.current = "offline";
        reachable.current = false;
        setOffline(true);
        setJobs([]);
        onWorkspace({ origin: nextOrigin, sections: [] });
      }
      throw error;
    }
  };

  // A stored key is only paired with the canonical origin read from the
  // keychain. Never reuse it when the user edits the address.
  const restore = async (requested: string | null, active: () => boolean) => {
    setBusy(true);
    setStorageError(false);
    try {
      const saved = await readRunnerKey(requested);
      if (!active()) return;
      if (!saved) {
        if (requested) setError("No saved Runner key");
        return;
      }
      const server = apiOrigin(saved.origin);
      if (
        server !== saved.origin ||
        (requested && server !== requested) ||
        !saved.token
      )
        throw new Error("Invalid stored Runner connection");
      setModels(readRunnerModels(saved.models));
      setOrigin(server);
      setSavedOrigin(server);
      rememberStaging(saved);
      setRemember(true);
      setToken(saved.token);
      setResume(saved.resume === true);
      // Only a cold launch may start polling for work. A manual lookup never does.
      if (requested === null && saved.resume === true) setRunning(true);
      setConnected(true);
      setOffline(true);
      setConnectionOpen(false);
      setError(null);
      // A temporary outage must not discard the key. The inventory poll
      // retries only the read, never a diagnostic submission.
      await loadJobs(server, saved.token, active).catch(() => {});
    } catch {
      if (active()) setStorageError(true);
    } finally {
      if (active()) setBusy(false);
    }
  };
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void restore(null, () => active);
    return () => {
      active = false;
    };
  }, []);

  const disconnect = () => {
    setToken("");
    setSavedOrigin("");
    setRemember(false);
    setConnectionOpen(true);
    setStorageError(false);
    setError(null);
    resetConnection();
  };

  const forget = async () => {
    if (busy || running || !savedOrigin || renewalLock.current) return;
    setBusy(true);
    try {
      await native("runner_credential_clear", { origin: savedOrigin });
      disconnect();
    } catch {
      setStorageError(true);
    } finally {
      setBusy(false);
    }
  };

  // Subscribe before painting the connection state so immediate online/focus
  // events after restoration cannot be missed. Keep refreshing while stopped.
  useLayoutEffect(() => {
    if (!connected || busy) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || renewalLock.current) return;
      pending = true;
      try {
        const loaded = await loadJobs(origin, token, () => active);
        if (loaded && active && !running) setError(null);
      } catch {
        if (active) setError("Runner polling failed");
      } finally {
        pending = false;
      }
    };
    if (verifyImmediately.current) {
      verifyImmediately.current = false;
      void refresh();
    }
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [connected, busy, origin, token, running, verification]);

  const connect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || running || renewalLock.current) return;
    setBusy(true);
    setError(null);
    setJobs([]);
    try {
      const safeOrigin = apiOrigin(origin);
      if (!(await loadJobs(safeOrigin, token))) return;
      setStorageError(false);
      setSavedOrigin("");
      setResume(false);
      if (remember && isTauri()) {
        try {
          await native("runner_credential_save", {
            origin: safeOrigin,
            token: token.trim(),
            resume: false,
            models,
            replace: true,
          });
          setSavedOrigin(safeOrigin);
          // Reconnecting with the same saved key preserves a previous pairing.
          if (safeOrigin !== savedOrigin || !staged.current.code) {
            const stored = await readRunnerKey(safeOrigin);
            if (stored?.origin === safeOrigin && stored.token === token.trim())
              rememberStaging(stored);
          }
        } catch {
          setStorageError(true);
        }
      }
      setOrigin(safeOrigin);
      setConnected(true);
      setConnectionOpen(false);
    } catch {
      resetConnection(false);
      setError("Runner connection failed");
    } finally {
      setBusy(false);
    }
  };

  const requestRenewal = async () => {
    if (
      busy ||
      offline ||
      !connected ||
      !renewal ||
      savedOrigin !== origin ||
      renewalLock.current
    )
      return;
    renewalLock.current = true;
    revision.current++;
    setBusy(true);
    setRenewalError(false);
    try {
      const proposed = await native<SavedRunnerKey | null>(
        "runner_credential_renewal",
        {
          origin,
          token: token.trim(),
          action: "request",
        },
      );
      if (
        !proposed ||
        proposed.origin !== origin ||
        proposed.token !== token.trim() ||
        !proposed.renewalCode
      )
        throw new Error("Invalid Runner proposal");
      rememberStaging(proposed);
      setRenewal({
        state: "pending",
        expiresAt: renewal.expiresAt,
        code: proposed.renewalCode,
      });
    } catch {
      setRenewalError(true);
    } finally {
      renewalLock.current = false;
      setBusy(false);
    }
  };

  const queueDiagnostic = async (resumeId?: string) => {
    if (!connected || busy || !isTauri()) return;
    setBusy(true);
    setError(null);
    try {
      if (resumeId) {
        await resumeRunnerDiagnostic(origin, token, resumeId);
        setHistory((previous) =>
          previous.filter((item) => item.id !== resumeId),
        );
      } else await createRunnerDiagnostic(origin, token);
      await loadJobs();
    } catch {
      noteHealth("request_failed");
      setError("Runner request failed");
    } finally {
      setBusy(false);
    }
  };

  // Check the local profile without claiming work. The provider key never
  // crosses the native boundary, even when the connection is restored.
  useEffect(() => {
    if (
      !isTauri() ||
      !connected ||
      running ||
      hidden ||
      connectionOpen ||
      offline
    )
      return;
    let active = true;
    const refreshProfile = async () => {
      const ready = await native<boolean>("runner_ai_ready").catch(() => false);
      if (active) setAiReady(ready === true);
    };
    void refreshProfile();
    window.addEventListener("focus", refreshProfile);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshProfile);
    };
  }, [connected, running, hidden, connectionOpen, offline]);

  const getModels = useEffectEvent(() => models);
  const savingModels = useEffectEvent(() => modelSaving);
  // Run between leases, including on startup and after reconnecting. Only the
  // server decides when the window opens. A local clock cannot promote a key.
  const rotateIfDue = useEffectEvent(async () => {
    if (
      busy ||
      renewalLock.current ||
      savedOrigin !== origin ||
      renewal?.state !== "enabled" ||
      !renewal.due ||
      renewal.code !== staged.current.code ||
      Date.now() < retryAt.current
    )
      return false;
    renewalLock.current = true;
    revision.current++;
    reachable.current = false;
    setBusy(true);
    staged.current.pending = true;
    try {
      const saved = await native<SavedRunnerKey | null>(
        "runner_credential_renewal",
        {
          origin,
          token: token.trim(),
          action: "rotate",
          code: renewal.code,
        },
      );
      if (
        !saved ||
        saved.origin !== origin ||
        !saved.token ||
        saved.token === token.trim() ||
        !saved.renewalCode
      )
        throw new Error("Invalid Runner rotation");
      verifyKey(saved);
    } catch {
      retryAt.current = Date.now() + RENEWAL_RETRY_MS;
      setRenewalError(true);
      verifyKey();
    } finally {
      renewalLock.current = false;
      setBusy(false);
    }
    return true;
  });
  useEffect(() => {
    if (!running || !connected || offline) return;
    let cancelled = false;
    let timer: number | undefined;
    const owner = session.current;
    const report = (event: ActivityEvent) => {
      if (session.current !== owner) return;
      const at = Date.now();
      setHistory((previous) => recordActivity(previous, event, at));
    };
    const cycle = async () => {
      if (cancelled) return;
      if (
        cycleInFlight.current ||
        !reachable.current ||
        savingModels() ||
        renewalLock.current
      ) {
        timer = window.setTimeout(
          cycle,
          !reachable.current ? POLL_INTERVAL_MS : 250,
        );
        return;
      }
      cycleInFlight.current = true;
      let claimed = false;
      try {
        if ((await rotateIfDue()) || cancelled || !reachable.current) return;
        const ready = await native<boolean>("runner_ai_ready").catch(
          () => false,
        );
        if (cancelled || !reachable.current || savingModels()) return;
        setAiReady(ready === true);
        setClaimPending(true);
        claimed = await processNextRegisteredRunnerJob(
          origin,
          token,
          desktopTasks(
            ready === true,
            mac,
            () => {
              if (session.current !== owner)
                throw new Error("Runner connection changed");
              return getModels();
            },
            report,
          ),
          undefined,
          (state) => {
            if (session.current === owner) noteHealth(state);
          },
          report,
        );
        if (session.current === owner) {
          setError(null);
          setLastChecked(Date.now());
        }
      } catch {
        if (session.current === owner) {
          noteHealth("request_failed");
          setError("Runner polling failed");
        }
      } finally {
        cycleInFlight.current = false;
        if (session.current === owner) setClaimPending(false);
        // A follow-up tool call can be queued as soon as a response arrives.
        if (!cancelled)
          timer = window.setTimeout(cycle, claimed ? 1000 : POLL_INTERVAL_MS);
      }
    };
    void cycle();
    return () => {
      // Stop new claims, but keep observing an already leased task through
      // delivery. Changing credentials invalidates that session's callbacks.
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [running, connected, offline, origin, token, mac]);

  const saved = Boolean(savedOrigin && origin === savedOrigin);
  const summary = connected && !connectionOpen;
  const paired =
    saved && renewal?.state === "enabled" && renewal.code === localCode;
  const openConnections = () => {
    try {
      void native("open_savia", {
        origin: runnerWebOrigin(apiOrigin(origin), FORWARDED_ORIGINS),
        section: "my-integrations",
      }).catch(() => setError("Runner link failed"));
    } catch {
      setError("Runner link failed");
    }
  };
  const rows = activityRows(history, jobs);
  const canQueue =
    isTauri() &&
    !busy &&
    !stopping &&
    !offline &&
    !current &&
    !rows.some((item) => item.state === "running" || item.state === "queued");
  const showOptions = summary || saved || (mac && login !== undefined);
  const modelPicker = (
    <ModelPicker
      locale={locale}
      models={models}
      saved={saved && connected}
      saving={modelSaving}
      working={Boolean(current)}
      disabled={busy || stopping || (connected && connectionOpen)}
      onChange={(next) => void changeModels(next)}
    />
  );
  return (
    <main className="runner-panel" hidden={hidden} aria-label={t("Runner")}>
      {summary && (
        <div className="runner-connection-summary">
          <span
            className={`connection-state${!offline ? " is-connected" : ""}`}
          >
            <i aria-hidden="true" />
            <span>{t(offline ? "Runner offline" : "Connected")}</span>
          </span>
          <span className="runner-host" title={origin}>
            {new URL(origin).host}
          </span>
          <button
            className="runner-change"
            type="button"
            disabled={running || stopping || busy}
            aria-label={t("Change runner connection")}
            title={t(
              running || stopping
                ? "Runner change hint"
                : "Change runner connection",
            )}
            onClick={() => setConnectionOpen(true)}
          >
            {t("Runner change")}
          </button>
        </div>
      )}
      <AgentStatus
        locale={locale}
        current={current}
        connected={summary}
        running={running}
        offline={offline}
        stopping={stopping}
        lastChecked={lastChecked}
      />
      {!summary ? (
        <form
          className="runner-connection"
          onSubmit={(event) => void connect(event)}
        >
          <label>
            {t("Runner API address")}
            <input
              type="url"
              value={origin}
              required
              disabled={busy || running}
              onChange={(event) => {
                setToken("");
                setRemember(false);
                setError(null);
                setStorageError(false);
                setOrigin(event.target.value);
                resetConnection();
              }}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="url"
            />
          </label>
          <div className="runner-key">
            <div className="runner-section-title">
              <label htmlFor="runner-token">{t("Runner access token")}</label>
              {isTauri() && (
                <button
                  type="button"
                  className="runner-get-key text-button"
                  disabled={!origin || busy}
                  onClick={openConnections}
                >
                  {t("Runner open connections")}
                  <ActionIcon kind="external" />
                </button>
              )}
            </div>
            <input
              id="runner-token"
              type="password"
              value={token}
              required
              disabled={busy || running}
              onChange={(event) => {
                setToken(event.target.value);
                setError(null);
                resetConnection(connected);
              }}
              autoComplete="off"
              placeholder={t("Runner key placeholder")}
            />
          </div>
          {isTauri() && (
            <label className="runner-remember">
              <input
                type="checkbox"
                checked={remember}
                disabled={busy || running || (remember && saved)}
                onChange={(event) => setRemember(event.target.checked)}
              />
              {t("Remember Runner key")}
            </label>
          )}
          <button
            className="runner-primary"
            type="submit"
            disabled={busy || running || !token.trim()}
          >
            {t(
              busy
                ? "Runner connecting"
                : connected
                  ? "Runner reconnect"
                  : "Runner connect",
            )}
          </button>
          {isTauri() && !token && (
            <button
              type="button"
              className="runner-change runner-restore"
              disabled={busy || running || !origin}
              onClick={() => {
                try {
                  void restore(apiOrigin(origin), () => true);
                } catch {
                  setError("Runner connection failed");
                }
              }}
            >
              <ActionIcon kind="key" />
              {t("Use saved Runner key")}
            </button>
          )}
          {connected && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setConnectionOpen(false)}
            >
              {t("Cancel editing")}
            </button>
          )}
        </form>
      ) : (
        <div className="runner-actions">
          <button
            className={running ? "runner-secondary" : "runner-primary"}
            type="button"
            disabled={!isTauri() || stopping || (!running && (busy || offline))}
            onClick={() => {
              if (!running) setLastChecked(undefined);
              setRunning(!running);
            }}
          >
            <ActionIcon kind={running ? "stop" : "play"} />
            {t(
              stopping
                ? "Runner stopping"
                : running
                  ? "Stop Runner"
                  : "Start Runner",
            )}
          </button>
          <button
            className="runner-test runner-secondary"
            type="button"
            title={t("Queue diagnostic")}
            aria-label={t("Queue diagnostic")}
            disabled={!canQueue}
            onClick={() => void queueDiagnostic()}
          >
            <ActionIcon kind="activity" />
            {t("Diagnostic job")}
          </button>
        </div>
      )}
      {!isTauri() && <p className="runner-hint">{t("Runner desktop only")}</p>}
      {summary && aiReady === false && (
        <div className="runner-warning">
          <span role="status">{t("Runner missing credentials")}</span>{" "}
          <HelpTooltip label={t("More information")}>
            {t("Runner profile guidance")}
          </HelpTooltip>
        </div>
      )}
      {summary &&
        expiresAt &&
        (!paired || !running || offline || renewalError) &&
        Date.parse(expiresAt) - Date.now() <= 7 * 86400000 && (
          <p role="status" className="runner-expiration runner-warning">
            {t("Runner key expires")}{" "}
            <time dateTime={expiresAt}>
              {new Date(expiresAt).toLocaleString(locale)}
            </time>
          </p>
        )}
      {summary && renewalError && (
        <p className="runner-warning" role="alert">
          {t(
            paired || staged.current.pending
              ? "Runner renewal retry"
              : "Runner renewal request failed",
          )}
        </p>
      )}
      {loginError && (
        <p role="alert" className="notice is-error">
          {t("Login item failed")}
        </p>
      )}
      {storageError && (
        <p className="notice is-error" role="alert">
          {t("Runner storage failed")}
        </p>
      )}
      {error && (
        <p className="notice is-error" role="alert">
          {t(error)}
        </p>
      )}
      {modelPicker}
      {modelSaveFailed && (
        <p className="notice is-error" role="alert">
          {t("Runner model save failed")}
        </p>
      )}
      {summary && (
        <ActivityList
          locale={locale}
          rows={rows}
          offline={offline}
          canResume={canQueue}
          onResume={(id) => void queueDiagnostic(id)}
        />
      )}
      {connected &&
        workspace &&
        workspace.origin === origin &&
        workspace.sections.length > 0 && (
          <nav className="runner-sections" aria-label={t("Workspace sections")}>
            {workspace.sections.map((section) => (
              <a
                key={section}
                href={
                  runnerWebOrigin(origin, FORWARDED_ORIGINS) +
                  "/#/" +
                  section +
                  (section === "companion-recordings" ? "?tab=sessions" : "")
                }
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  if (!isTauri()) return;
                  event.preventDefault();
                  void native<void>("open_savia", {
                    origin: runnerWebOrigin(origin, FORWARDED_ORIGINS),
                    section,
                  }).catch(() => setError("Runner link failed"));
                }}
              >
                {t(section)} <ActionIcon kind="external" />
              </a>
            ))}
          </nav>
        )}
      {showOptions && (
        <details className="runner-disclosure runner-options">
          <summary>
            <ActionIcon kind="chevron" />
            {t("Runner launch settings")}
          </summary>
          {summary && saved && (
            <label className="runner-remember runner-option">
              <input
                type="checkbox"
                checked={resume}
                disabled={busy || offline}
                onChange={() => void toggleResume()}
              />
              {t("Resume on launch")}
            </label>
          )}
          {mac && login !== undefined && (
            <label className="runner-remember runner-option">
              <input
                type="checkbox"
                checked={login}
                disabled={loginBusy}
                onChange={() => void toggleLogin()}
              />
              {t("Open at login")}
            </label>
          )}
          {summary && saved && renewal && (
            <div className="runner-renewal">
              {paired ? (
                <>
                  <strong>{t("Runner renewal enabled")}</strong>
                  <p>{t("Runner renewal timing")}</p>
                  <p>
                    {t("Runner key expires")}{" "}
                    <time dateTime={renewal.expiresAt}>
                      {new Date(renewal.expiresAt).toLocaleString(locale)}
                    </time>
                  </p>
                </>
              ) : renewal.state === "pending" && renewal.code === localCode ? (
                <>
                  <p>{t("Runner renewal pending")}</p>
                  <code>{localCode}</code>
                </>
              ) : renewal.state !== "available" ? (
                <p>{t("Runner renewal mismatch")}</p>
              ) : null}
              {(renewal.state === "available" ||
                (renewal.state === "pending" && !localCode)) && (
                <button
                  type="button"
                  className="runner-change runner-request-renewal"
                  disabled={busy || offline}
                  onClick={() => void requestRenewal()}
                >
                  <ActionIcon kind="key" />
                  {t("Runner request renewal")}
                </button>
              )}
              {renewal.state !== "available" && (
                <button
                  type="button"
                  className="runner-change"
                  onClick={openConnections}
                >
                  {t("Runner manage renewal")} <ActionIcon kind="external" />
                </button>
              )}
            </div>
          )}
          {summary && !saved && (
            <button
              className="runner-change runner-disconnect"
              type="button"
              disabled={busy || running || stopping}
              onClick={disconnect}
            >
              {t("Runner disconnect")}
            </button>
          )}
          {saved && (
            <button
              className="runner-change runner-forget"
              type="button"
              disabled={busy || running || stopping}
              onClick={() => void forget()}
            >
              {t("Forget Runner key")}
            </button>
          )}
        </details>
      )}
      {healthHistory.length > 0 && (
        <details className="runner-disclosure runner-health">
          <summary>
            <ActionIcon kind="chevron" />
            {t("Runner health history")}
          </summary>
          <ul>
            {healthHistory.map((event, index) => (
              <li key={`${event.kind}-${event.at}-${index}`}>
                <span>{t(`Runner health ${event.kind}`)}</span>
                <time dateTime={new Date(event.at).toISOString()}>
                  {new Date(event.at).toLocaleString(locale, {
                    timeStyle: "medium",
                  })}
                </time>
              </li>
            ))}
          </ul>
          <button
            className="runner-change"
            type="button"
            disabled={healthCopyState === "copying"}
            onClick={() => void copyHealthHistory()}
          >
            <ActionIcon kind="copy" />
            {t(
              healthCopyState === "copying"
                ? "Copying Runner health history…"
                : "Copy Runner health history",
            )}
          </button>
          {healthCopyState === "copied" && (
            <p role="status" className="runner-hint">
              {t("Runner health history copied")}
            </p>
          )}
          {healthCopyState === "failed" && (
            <p role="alert" className="notice is-error">
              {t("Runner health history copy failed")}
            </p>
          )}
        </details>
      )}
      <p className="attribution-line">{t("Attribution")}</p>
    </main>
  );
}
