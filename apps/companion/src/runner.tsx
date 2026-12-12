import {
  useEffect,
  useLayoutEffect,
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
  type RunnerJob,
  type RunnerWorkspace,
  type RunnerResult,
} from "./runner-api";
import {
  documentAnalysisTask,
  hostedRunnerTasks,
  officeDocumentAnalysisTask,
  transcriptionTask,
  convertedTranscriptionTask,
  chatTask,
  visionTask,
  whatsappPdfAnalysisTask,
} from "./hosted-runner-tasks";
import { translate, type Locale, type MessageKey } from "./i18n";
import {
  appendRunnerHealthEvent,
  serializeRunnerHealthHistory,
  type RunnerHealthKind,
  type RunnerHealthEvent,
} from "./runner-health";

const DEFAULT_RUNNER_ORIGIN =
  import.meta.env.VITE_SAVIA_RUNNER_ORIGIN ||
  "https://savia-preview.hefesoft.com";
const POLL_INTERVAL_MS = 10_000;
// An OS keychain dialog can outlive the window that requested it. Never let a
// delayed read overwrite a connection the user has since entered manually.
async function readRunnerKey(origin: string | null) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      native<{ origin: string; token: string; resume?: boolean } | null>(
        "runner_credential_load",
        { origin },
      ),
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

const diagnosticTask = {
  capability: "diagnostic",
  run: () => native<RunnerResult>("runner_metadata"),
};
const registeredTasks = { ...hostedRunnerTasks, diagnostic: diagnosticTask };
function diagnosticDetails(result: unknown) {
  if (!result || typeof result !== "object") return null;
  if (
    !("platform" in result) ||
    typeof result.platform !== "string" ||
    !("arch" in result) ||
    typeof result.arch !== "string" ||
    !("version" in result) ||
    typeof result.version !== "string"
  )
    return null;
  return [result.platform, result.arch, result.version].join(" · ");
}

const jobLabels: Readonly<Record<string, MessageKey>> = {
  diagnostic: "Diagnostic job",
  "savia.ai.chat": "Runner chat job",
  "savia.ai.vision": "Runner vision job",
  "savia.ai.document": "Runner document job",
  "savia.ai.whatsapp-pdf": "Runner WhatsApp PDF job",
  "savia.ai.office-document": "Runner document job",
  "savia.ai.transcription": "Runner transcription job",
  "savia.ai.transcription-converted": "Runner transcription job",
};

export function RunnerPanel({
  locale,
  hidden,
  workspace,
  onWorkspace,
}: {
  locale: Locale;
  hidden: boolean;
  workspace: RunnerWorkspace | null;
  onWorkspace: (workspace: RunnerWorkspace | null) => void;
}) {
  const t = (key: MessageKey) => translate(locale, key);
  const [origin, setOrigin] = useState(DEFAULT_RUNNER_ORIGIN);
  const [token, setToken] = useState("");
  const [jobs, setJobs] = useState<RunnerJob[]>([]);
  const [connected, setConnected] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(true);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(isTauri);
  const [remember, setRemember] = useState(false);
  const [savedOrigin, setSavedOrigin] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [offline, setOffline] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string>();
  const [resume, setResume] = useState(false);
  const [activity, setActivity] = useState<
    "processing" | "delivering" | "retrying"
  >();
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
  const toggleResume = async () => {
    if (busy || offline || !connected || savedOrigin !== origin) return;
    setBusy(true);
    try {
      await native("runner_credential_save", {
        origin,
        token: token.trim(),
        resume: !resume,
      });
      setResume(!resume);
      setStorageError(false);
    } catch {
      setStorageError(true);
    } finally {
      setBusy(false);
    }
  };
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);
  const cycleInFlight = useRef(false);

  const revision = useRef(0);
  const resetConnection = () => {
    revision.current++;
    setExpiresAt(undefined);
    setResume(false);
    reachable.current = false;
    healthStatus.current = "unknown";
    setOffline(false);
    setConnected(false);
    setJobs([]);
    onWorkspace(null);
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
      setJobs(result.data);
      setExpiresAt(result.credentialExpiresAt);
      onWorkspace(
        result.sections === undefined
          ? null
          : { origin: nextOrigin, sections: result.sections },
      );
      return true;
    } catch (error) {
      if (request === revision.current && apply()) {
        if (error === "RUNNER_CREDENTIAL_REJECTED") {
          healthStatus.current = "rejected";
          noteHealth("credential_rejected");
          resetConnection();
          setRunning(false);
          setConnectionOpen(true);
          setToken("");
          setError(t("Runner key rejected"));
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
        if (requested) setError(t("No saved Runner key"));
        return;
      }
      const server = apiOrigin(saved.origin);
      if (
        server !== saved.origin ||
        (requested && server !== requested) ||
        !saved.token
      )
        throw new Error("Invalid stored Runner connection");
      setOrigin(server);
      setSavedOrigin(server);
      setRemember(true);
      setToken(saved.token);
      setResume(saved.resume === true);
      // Only a cold launch may start polling for work. A manual lookup never does.
      if (requested === null && saved.resume === true) setRunning(true);
      setConnected(true);
      setOffline(true);
      setConnectionOpen(false);
      setError("");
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

  const forget = async () => {
    if (busy || running || !savedOrigin) return;
    setBusy(true);
    try {
      await native("runner_credential_clear", { origin: savedOrigin });
      setToken("");
      setSavedOrigin("");
      setRemember(false);
      setConnectionOpen(true);
      setStorageError(false);
      setError("");
      resetConnection();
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
      if (pending) return;
      pending = true;
      try {
        const loaded = await loadJobs(origin, token, () => active);
        if (loaded && active && !running) setError("");
      } catch {
        if (active) setError(t("Runner polling failed"));
      } finally {
        pending = false;
      }
    };
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [connected, busy, origin, token, running, locale]);

  const connect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || running) return;
    setBusy(true);
    setError("");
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
          });
          setSavedOrigin(safeOrigin);
        } catch {
          setStorageError(true);
        }
      }
      setOrigin(safeOrigin);
      setConnected(true);
      setConnectionOpen(false);
    } catch {
      resetConnection();
      setError(t("Runner connection failed"));
    } finally {
      setBusy(false);
    }
  };

  const queueDiagnostic = async (resumeId?: string) => {
    if (!connected || busy || !isTauri()) return;
    setBusy(true);
    setError("");
    try {
      if (resumeId) await resumeRunnerDiagnostic(origin, token, resumeId);
      else await createRunnerDiagnostic(origin, token);
      await loadJobs();
    } catch {
      noteHealth("request_failed");
      setError(t("Runner request failed"));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!running || !connected) return;
    let cancelled = false;
    let aiReady = false;
    let readinessPending = false;
    const onMac = navigator.platform.startsWith("Mac");
    const refreshReadiness = () => {
      if (readinessPending) return;
      readinessPending = true;
      void native<boolean>("runner_ai_ready")
        .catch(() => false)
        .then((ready) => {
          aiReady = ready;
        })
        .finally(() => {
          readinessPending = false;
        });
    };
    const cycle = async () => {
      if (cancelled) return;
      if (!reachable.current) {
        timer.current = window.setTimeout(() => void cycle(), POLL_INTERVAL_MS);
        return;
      }
      if (cycleInFlight.current) {
        timer.current = window.setTimeout(() => void cycle(), 250);
        return;
      }
      cycleInFlight.current = true;
      try {
        refreshReadiness();
        await processNextRegisteredRunnerJob(
          origin,
          token,
          aiReady
            ? {
                ...registeredTasks,
                "savia.ai.chat": chatTask,
                "savia.ai.vision": visionTask,
                "savia.ai.document": documentAnalysisTask,
                "savia.ai.whatsapp-pdf": whatsappPdfAnalysisTask,
                "savia.ai.office-document": officeDocumentAnalysisTask,
                "savia.ai.transcription": transcriptionTask,
                ...(onMac
                  ? {
                      "savia.ai.transcription-converted":
                        convertedTranscriptionTask,
                    }
                  : {}),
              }
            : registeredTasks,
          undefined,
          (state) => {
            if (!cancelled) {
              setActivity(state);
              noteHealth(state);
            }
          },
        );

        if (!cancelled) setError("");
      } catch {
        if (!cancelled) {
          noteHealth("request_failed");
          setError(t("Runner polling failed"));
        }
      } finally {
        cycleInFlight.current = false;
        if (!cancelled) setActivity(undefined);
        if (!cancelled)
          timer.current = window.setTimeout(
            () => void cycle(),
            POLL_INTERVAL_MS,
          );
      }
    };
    void cycle();
    return () => {
      cancelled = true;
      setActivity(undefined);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    };
  }, [running, connected, origin, token, locale]);

  return (
    <section className="runner-panel" hidden={hidden} aria-label={t("Runner")}>
      <header className="runner-panel__heading">
        <h2>{t("Runner")}</h2>
        <span
          className={`runner-state${running ? " is-running" : ""}`}
          role="status"
        >
          <i aria-hidden="true" />{" "}
          {!running
            ? t("Runner stopped")
            : offline
              ? t("Runner reconnecting")
              : activity
                ? t(activity)
                : t("Runner active")}
        </span>
      </header>
      {connected && !connectionOpen ? (
        <div className="runner-connection-summary">
          <div className="runner-connection-copy">
            <strong>{t(offline ? "Runner reconnecting" : "Connected")}</strong>
            <span>{new URL(origin).host}</span>
          </div>
          <button
            className="runner-change"
            type="button"
            disabled={running || busy}
            aria-label={t("Change runner connection")}
            onClick={() => setConnectionOpen(true)}
          >
            {t("Runner change")}
          </button>
        </div>
      ) : (
        <form
          className="runner-connection"
          onSubmit={(event) => void connect(event)}
        >
          <p className="runner-credential-note">
            {t("Runner credentials separate")}
          </p>
          <label>
            {t("Runner API address")}
            <input
              type="url"
              value={origin}
              disabled={busy || running}
              onChange={(event) => {
                setToken("");
                setRemember(false);
                setError("");
                setStorageError(false);
                setOrigin(event.target.value);
                resetConnection();
              }}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="url"
            />
          </label>
          <label>
            {t("Runner access token")}
            <input
              type="password"
              value={token}
              disabled={busy || running}
              onChange={(event) => {
                setToken(event.target.value);
                resetConnection();
              }}
              autoComplete="off"
            />
          </label>
          {isTauri() && (
            <>
              <label className="runner-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  disabled={
                    busy || running || (remember && savedOrigin === origin)
                  }
                  onChange={(event) => setRemember(event.target.checked)}
                />
                {t("Remember Runner key")}
              </label>
              {!token && (
                <button
                  type="button"
                  className="runner-change runner-restore"
                  disabled={busy || running || !origin}
                  onClick={() => {
                    try {
                      void restore(apiOrigin(origin), () => true);
                    } catch {
                      setError(t("Runner connection failed"));
                    }
                  }}
                >
                  {t("Use saved Runner key")}
                </button>
              )}
            </>
          )}
          <button
            className="runner-primary"
            type="submit"
            disabled={busy || running || !token.trim()}
          >
            {connected ? t("Runner reconnect") : t("Runner connect")}
          </button>
        </form>
      )}
      {savedOrigin && origin === savedOrigin && (
        <button
          className="runner-change runner-forget"
          type="button"
          disabled={busy || running}
          onClick={() => void forget()}
        >
          {t("Forget Runner key")}
        </button>
      )}
      {connected &&
        !connectionOpen &&
        expiresAt &&
        Date.parse(expiresAt) - Date.now() <= 7 * 86400000 && (
          <p role="status" className="runner-expiration">
            {t("Runner key expires")}{" "}
            <time dateTime={expiresAt}>
              {new Date(expiresAt).toLocaleString(locale)}
            </time>
          </p>
        )}
      {connected && !connectionOpen && savedOrigin === origin && (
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
      {connected &&
        workspace &&
        workspace.origin === origin &&
        workspace.sections.length > 0 && (
          <nav className="runner-sections" aria-label={t("Workspace sections")}>
            {workspace.sections.map((section) => (
              <a
                key={section}
                href={
                  runnerWebOrigin(origin) +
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
                    origin: runnerWebOrigin(origin),
                    section,
                  }).catch(() => setError(t("Runner request failed")));
                }}
              >
                {t(section)} <span aria-hidden="true">↗</span>
              </a>
            ))}
          </nav>
        )}
      {connected && (
        <div className="runner-actions">
          <button
            className={running ? "runner-secondary" : "runner-primary"}
            type="button"
            disabled={!isTauri() || (!running && (busy || offline))}
            onClick={() => setRunning(!running)}
          >
            {running ? t("Stop Runner") : t("Start Runner")}
          </button>
          <button
            className="runner-secondary"
            type="button"
            disabled={busy || offline || !isTauri()}
            onClick={() => void queueDiagnostic()}
          >
            {t("Queue diagnostic")}
          </button>
        </div>
      )}
      {!isTauri() && <p className="runner-hint">{t("Runner desktop only")}</p>}
      {error && (
        <p className="notice is-error" role="alert">
          {error}
        </p>
      )}
      {(connected || jobs.length > 0) && (
        <div className="runner-jobs">
          <h3>{t("Recent runner jobs")}</h3>
          {offline ? (
            <p className="runner-empty">{t("Runner reconnecting")}</p>
          ) : jobs.length === 0 ? (
            <p className="runner-empty">{t("No runner jobs")}</p>
          ) : (
            <ul>
              {jobs.slice(0, 10).map((job) => (
                <li key={job.id}>
                  <span className="runner-job-name">
                    {Object.hasOwn(jobLabels, job.kind)
                      ? t(jobLabels[job.kind])
                      : job.kind}
                  </span>
                  <span
                    className={`runner-job-state runner-job-state--${job.state}`}
                  >
                    {t(`Runner job ${job.state}` as MessageKey)}
                  </span>
                  {job.kind === "diagnostic" &&
                    job.state === "interrupted" &&
                    job.canResume && (
                      <button
                        className="runner-change"
                        type="button"
                        disabled={
                          !isTauri() ||
                          busy ||
                          offline ||
                          jobs.some(
                            (item) =>
                              item.state === "running" ||
                              item.state === "queued",
                          )
                        }
                        onClick={() => void queueDiagnostic(job.id)}
                      >
                        {t("Resume diagnostic")}
                      </button>
                    )}
                  <time dateTime={job.createdAt}>
                    {new Date(job.createdAt).toLocaleString(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                  {job.kind === "diagnostic" &&
                    diagnosticDetails(job.result) && (
                      <small>{diagnosticDetails(job.result)}</small>
                    )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {healthHistory.length > 0 && (
        <div className="runner-jobs runner-health">
          <h3>{t("Runner health history")}</h3>
          <button
            className="runner-change"
            type="button"
            disabled={healthCopyState === "copying"}
            onClick={() => void copyHealthHistory()}
          >
            {t(
              healthCopyState === "copying"
                ? "Copying Runner health history…"
                : "Copy Runner health history",
            )}
          </button>
          {healthCopyState === "copied" && (
            <p role="status" className="runner-empty">
              {t("Runner health history copied")}
            </p>
          )}
          {healthCopyState === "failed" && (
            <p role="alert" className="notice is-error">
              {t("Runner health history copy failed")}
            </p>
          )}
          <ul>
            {healthHistory.map((event, index) => (
              <li key={`${event.kind}-${event.at}-${index}`}>
                <span className="runner-job-name">
                  {t(`Runner health ${event.kind}` as MessageKey)}
                </span>
                <time dateTime={new Date(event.at).toISOString()}>
                  {new Date(event.at).toLocaleString(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="attribution-line">{t("Attribution")}</p>
    </section>
  );
}
