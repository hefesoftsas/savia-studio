import { useEffect, useRef, useState, type FormEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { apiOrigin, native } from "./client";
import {
  createRunnerDiagnostic,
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

const DEFAULT_RUNNER_ORIGIN =
  import.meta.env.VITE_SAVIA_RUNNER_ORIGIN ||
  "https://savia-preview.hefesoft.com";
const POLL_INTERVAL_MS = 10_000;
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);
  const cycleInFlight = useRef(false);

  const revision = useRef(0);
  const resetConnection = () => {
    revision.current++;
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
      setJobs(result.data);
      onWorkspace(
        result.sections === undefined
          ? null
          : { origin: nextOrigin, sections: result.sections },
      );
    } catch (error) {
      if (request === revision.current && apply()) {
        setJobs([]);
        onWorkspace({ origin: nextOrigin, sections: [] });
      }
      throw error;
    }
  };

  // Refresh navigation independently of job duration, even when processing is stopped.
  useEffect(() => {
    if (!connected || busy) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        await loadJobs(origin, token, () => active);
        if (active && !running) setError("");
      } catch {
        if (active) setError(t("Runner polling failed"));
      } finally {
        pending = false;
      }
    };
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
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
      await loadJobs(safeOrigin, token);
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

  const queueDiagnostic = async () => {
    if (!connected || busy || !isTauri()) return;
    setBusy(true);
    setError("");
    try {
      await createRunnerDiagnostic(origin, token);
      await loadJobs();
    } catch {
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
        );

        if (!cancelled) setError("");
      } catch {
        if (!cancelled) setError(t("Runner polling failed"));
      } finally {
        cycleInFlight.current = false;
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
          {running ? t("Runner active") : t("Runner stopped")}
        </span>
      </header>
      {connected && !connectionOpen ? (
        <div className="runner-connection-summary">
          <div className="runner-connection-copy">
            <strong>{t("Connected")}</strong>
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
          <button
            className="runner-primary"
            type="submit"
            disabled={busy || running || !token.trim()}
          >
            {connected ? t("Runner reconnect") : t("Runner connect")}
          </button>
        </form>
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
            disabled={!isTauri()}
            onClick={() => setRunning(!running)}
          >
            {running ? t("Stop Runner") : t("Start Runner")}
          </button>
          <button
            className="runner-secondary"
            type="button"
            disabled={busy || !isTauri()}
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
          {jobs.length === 0 ? (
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
      <p className="attribution-line">{t("Attribution")}</p>
    </section>
  );
}
