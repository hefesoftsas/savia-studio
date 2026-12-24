import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  Columns2,
  Download,
  FileCode2,
  Play,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { PluginProjectRevision } from "@savia/studio-shared/plugin-projects";
import { Button } from "@/components/ui/button";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { PluginRevisionComparison } from "./plugin-revision-comparison";
import { visualMessages } from "./plugin-visual-messages";
import { pluginIdeMessages } from "./plugin-ide-messages";
import { serializePluginProject, type IdeFiles } from "./plugin-ide-project";
import {
  applyDraftPatch,
  createDraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";
import { downloadJson } from "./plugin-project-download";
import type { HistoricalDraft, ProjectHistory } from "./plugin-project-session";
import {
  compareProjectFiles,
  type FileComparison,
} from "./plugin-project-review";

export function PluginRevisionPanel({
  service,
  files,
  locked,
  savedVersion,
  hasProposal,
  onPreview,
  onCompare,
  onRestore,
}: {
  service: ProjectHistory;
  files: IdeFiles;
  locked: boolean;
  savedVersion?: number;
  hasProposal: boolean;
  onPreview: (revision: HistoricalDraft) => void;
  onCompare: (change: FileComparison, version: number) => void;
  onRestore: (revision: HistoricalDraft) => Promise<void>;
}) {
  const t = useMessages(pluginIdeMessages);
  const visual = useMessages(visualMessages);
  const [comparing, setComparing] = useState(false);
  const locale = intlLocale(useAppLocale());
  const [rows, setRows] = useState<PluginProjectRevision[]>([]);
  const [nextBefore, setNext] = useState<number | null>(null);
  const [selected, setSelected] = useState<HistoricalDraft | null>(null);
  const [operationKind, setOperationKind] = useState<"list" | "read" | null>(
    null,
  );
  const reading = operationKind === "read";
  const loading = !!operationKind;
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const operation = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  const listPosition = useRef(0);
  const loaded = useRef<{ service: ProjectHistory; version?: number } | null>(
    null,
  );
  const comparison = useMemo(
    () => (selected ? compareProjectFiles(files, selected.files) : []),
    [files, selected],
  );
  const differs =
    !!selected &&
    Object.keys({ ...files, ...selected.files }).some(
      (key) =>
        files[key as keyof IdeFiles] !== selected.files[key as keyof IdeFiles],
    );

  async function run<T>(
    kind: "list" | "read",
    load: () => Promise<T>,
    accept: (value: T) => void,
  ) {
    const ticket = ++operation.current;
    setError("");
    setOperationKind(kind);
    try {
      const result = await load();
      if (ticket === operation.current) accept(result);
    } catch {
      if (ticket === operation.current) setError(t("revisionsFailed"));
    } finally {
      if (ticket === operation.current) setOperationKind(null);
    }
  }

  function list(before?: number) {
    return run(
      "list",
      () => service.list(before),
      (page) => {
        if (before === undefined) {
          loaded.current = { service, version: savedVersion };
          listPosition.current = 0;
        }
        setRows((current) =>
          before === undefined ? page.data : [...current, ...page.data],
        );
        setNext(page.nextBefore);
      },
    );
  }

  useEffect(() => {
    if (
      !selected &&
      !reading &&
      (loaded.current?.service !== service ||
        loaded.current.version !== savedVersion)
    )
      void list();
  }, [service, savedVersion, selected, reading]);
  // A save of proposal or chat metadata can advance the project version
  // during a detail request. Keep the user's selection across that save.
  useEffect(
    () => () => {
      operation.current++;
    },
    [service],
  );
  useLayoutEffect(() => {
    if (panel.current)
      panel.current.scrollTop = selected ? 0 : listPosition.current;
  }, [selected]);
  useEffect(() => setConfirming(false), [files, selected, hasProposal]);

  async function exportComparison(revision: HistoricalDraft, diff: boolean) {
    if (exporting || locked) return;
    setError("");
    setExporting(true);
    const name = "savia-plugin-v" + revision.version;
    try {
      if (!diff)
        return downloadJson(
          name + ".json",
          serializePluginProject(revision.files),
        );
      const patch = await createDraftPatch(revision.files, files);
      // Verify both fingerprints and all ranges before handing the patch to the author.
      await applyDraftPatch(revision.files, patch);
      downloadJson(name + "-to-draft.json", JSON.stringify(patch));
    } catch {
      setError(t("exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  async function restore(revision: HistoricalDraft) {
    setError("");
    try {
      await onRestore(revision);
      loaded.current = null;
      listPosition.current = 0;
      setSelected(null);
    } catch (reason) {
      setConfirming(false);
      setError(
        reason instanceof Error && "status" in reason && reason.status === 409
          ? t("restoreConflict")
          : t("restoreFailed"),
      );
    }
  }

  const date = (time: string) =>
    new Date(time).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const storage = (row: PluginProjectRevision) =>
    t(row.kind === "diff" ? "revisionDiff" : "revisionBase", {
      bytes: row.bytes.toLocaleString(locale),
    });
  const origin = (row: PluginProjectRevision) =>
    row.origin === "restore"
      ? t("revisionRestoredFrom", { version: row.restoredFrom ?? "" })
      : t(
          (
            {
              initial: "revisionInitial",
              edit: "revisionEdited",
              visual: "revisionVisual",
              runner: "revisionRunner",
              assistant: "revisionAssistant",
              import: "revisionImported",
            } as const
          )[row.origin],
        );
  return (
    <div ref={panel} className="plugin-revision-panel" aria-busy={loading}>
      <div className="plugin-ide-panel-title">
        {selected ? (
          <button
            type="button"
            onClick={() => {
              setError("");
              setSelected(null);
            }}
            disabled={locked}
          >
            <ChevronLeft />
            {t("allRevisions")}
          </button>
        ) : (
          <>
            <h3>{t("revisionHistory")}</h3>
            <button
              type="button"
              aria-label={t("refreshRevisions")}
              disabled={loading || locked}
              onClick={() => void list()}
            >
              <RefreshCw />
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="plugin-ide-error">
          {error}
        </p>
      )}
      {loading && (!rows.length || reading) && (
        <p role="status">{t("loadingRevision")}</p>
      )}
      {selected && comparing && (
        <PluginRevisionComparison
          selected={selected}
          files={files}
          rows={rows}
          service={service}
          onClose={() => setComparing(false)}
          loadMore={nextBefore !== null ? () => list(nextBefore) : undefined}
        />
      )}
      {selected ? (
        <div className="plugin-revision-details">
          <h4>{t("revisionNumber", { version: selected.version })}</h4>
          <p>
            {origin(selected)} · {storage(selected)}
          </p>
          <time dateTime={selected.createdAt}>{date(selected.createdAt)}</time>
          <Button
            type="button"
            size="sm"
            disabled={locked}
            variant="outline"
            onClick={() => onPreview(selected)}
          >
            <Play />
            {t("previewRevision")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked || loading}
            onClick={() => setComparing(true)}
          >
            <Columns2 />
            {visual("compareViews")}
          </Button>
          {!differs ? (
            <p>{t("sameRevision")}</p>
          ) : confirming ? (
            <div className="plugin-revision-confirm">
              <p>{t("restoreExplanation", { version: selected.version })}</p>
              {hasProposal && <p>{t("restoreClearsProposal")}</p>}
              <Button
                size="sm"
                type="button"
                disabled={locked}
                onClick={() => void restore(selected)}
              >
                {t("confirmRestore")}
              </Button>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                disabled={locked}
                onClick={() => setConfirming(false)}
              >
                {t("cancelRestore")}
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              type="button"
              disabled={locked}
              onClick={() => setConfirming(true)}
            >
              <RotateCcw />
              {t("restoreRevision")}
            </Button>
          )}
          {differs && (
            <>
              <details className="plugin-revision-export">
                <summary>{t("exportComparison")}</summary>
                <p>{t("comparisonHelp")}</p>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={locked || exporting}
                  onClick={() => void exportComparison(selected, false)}
                >
                  <Download />
                  {t("downloadBase")}
                </Button>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={locked || exporting}
                  onClick={() => void exportComparison(selected, true)}
                >
                  <Download />
                  {t("downloadChanges")}
                </Button>
              </details>
              <h4>{t("compareDraft")}</h4>
              {comparison.length === 0 && <p>{t("archiveDifference")}</p>}
              {comparison.map((change) => (
                <button
                  type="button"
                  className="plugin-ide-change-file"
                  key={change.file}
                  disabled={change.binary || locked}
                  title={change.file}
                  aria-label={`${change.file} ${t(change.binary ? "binaryChange" : "review")}`}
                  onClick={() => onCompare(change, selected.version)}
                >
                  <FileCode2 />
                  <span>{change.file}</span>
                  <span>{t(change.binary ? "binaryChange" : "review")}</span>
                </button>
              ))}
            </>
          )}
        </div>
      ) : (
        <>
          {!loading && !error && !rows.length && <p>{t("emptyRevisions")}</p>}
          <ol>
            {rows.map((row, index) => (
              <li key={row.version}>
                <button
                  type="button"
                  disabled={reading || locked}
                  onClick={() => {
                    listPosition.current = panel.current?.scrollTop ?? 0;
                    void run(
                      "read",
                      () => service.read(row.version),
                      setSelected,
                    );
                  }}
                >
                  <span>
                    <strong>
                      {t("revisionNumber", { version: row.version })}
                    </strong>
                    {index === 0 && <small>{t("mostRecent")}</small>}
                  </span>
                  <span>
                    {origin(row)} · {storage(row)}
                  </span>
                  <time dateTime={row.createdAt}>{date(row.createdAt)}</time>
                  {row.changedFiles.length > 0 && (
                    <span
                      className="plugin-revision-filename"
                      title={row.changedFiles.join("\n")}
                    >
                      {row.changedFiles[0].split("/").at(-1)}
                      {row.changedFiles.length > 1 &&
                        " +" + (row.changedFiles.length - 1)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
          {nextBefore !== null && (
            <button
              type="button"
              className="plugin-revision-more"
              disabled={loading || locked}
              onClick={() => void list(nextBefore)}
            >
              {t("loadRevisions")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
