import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Code2, Eye, X } from "lucide-react";
import { useAppLocale, useMessages } from "@/i18n/core";
import type { PluginProjectRevision } from "@savia/studio-shared/plugin-projects";
import type { HistoricalDraft, ProjectHistory } from "./plugin-project-session";
import { compilePluginProject, type IdeFiles } from "./plugin-ide-project";
import { readPluginIdeTheme } from "./plugin-ide-theme";
import { createPluginPreviewDocument } from "./plugin-ide-preview";
import {
  PreviewViewport,
  PreviewSizePicker,
  type PreviewWidth,
} from "./plugin-preview-viewport";
import { compareProjectFiles } from "./plugin-project-review";
import { PluginDiffEditor } from "./plugin-diff-editor";
import { pluginIdeMessages } from "./plugin-ide-messages";
import "./plugin-revision-comparison.css";
import { visualMessages } from "./plugin-visual-messages";

function RevisionFrame({
  files,
  label,
  width,
}: {
  files: IdeFiles;
  label: string;
  width: PreviewWidth;
}) {
  const t = useMessages(visualMessages);
  const locale = useAppLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    let active = true;
    const session = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      if (active) setStatus("error");
    }, 30000);
    function receive(event: MessageEvent) {
      if (
        !active ||
        !event.source ||
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null" ||
        event.data?.session !== session ||
        event.data.type !== "savia-plugin-ide"
      )
        return;
      const kind = event.data.kind;
      if (kind !== "ready" && kind !== "error") return;
      window.clearTimeout(timer);
      setStatus((current) => (current === "error" ? current : kind));
    }
    window.addEventListener("message", receive);
    setStatus("loading");
    setHtml("");
    void compilePluginProject(files)
      .then(({ entryJs, fixtures, store }) => {
        if (!active) return;
        const theme = readPluginIdeTheme(document.documentElement);
        setHtml(
          createPluginPreviewDocument(
            entryJs,
            fixtures,
            store,
            session,
            locale,
            theme,
          ),
        );
      })
      .catch(() => {
        if (active) setStatus("error");
        window.clearTimeout(timer);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, [files, locale]);

  return (
    <section className="plugin-revision-side" aria-label={label}>
      <h4>{label}</h4>
      {status !== "ready" && (
        <p role="status">
          {t(status === "error" ? "compareFailed" : "compareLoading")}
        </p>
      )}
      {html && status !== "error" && (
        <PreviewViewport width={width}>
          <iframe
            ref={frame}
            title={label}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={html}
          />
        </PreviewViewport>
      )}
    </section>
  );
}

// Both views use the same two immutable snapshots. Nothing in this dialog can
// apply an edit, satisfy a verification gate or change the revision to restore.
export function PluginRevisionComparison({
  selected,
  files,
  rows,
  service,
  loadMore,
  onClose,
}: {
  selected: HistoricalDraft;
  files: IdeFiles;
  rows: PluginProjectRevision[];
  service: ProjectHistory;
  loadMore?: () => Promise<void>;
  onClose(): void;
}) {
  const t = useMessages(visualMessages);
  const ide = useMessages(pluginIdeMessages);
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [other, setOther] = useState<HistoricalDraft | null>(null);
  const [width, setWidth] = useState<PreviewWidth>(0);
  const [code, setCode] = useState(false);
  const [path, setPath] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const outstanding = useRef(0);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      outstanding.current++;
      element.close();
    };
  }, []);
  const right = other?.files ?? files;
  const changes = useMemo(
    () => compareProjectFiles(selected.files, right),
    [selected, right],
  );
  const current =
    changes.find((change) => change.file === path) ??
    changes.find((change) => !change.binary);
  const leftTitle = ide("revisionNumber", { version: selected.version });
  const rightTitle = other
    ? ide("revisionNumber", { version: other.version })
    : t("draft");

  async function choose(value: string) {
    const request = ++outstanding.current;
    setFailed(false);
    setLoading(true);
    try {
      if (value === "more") {
        await loadMore?.();
      } else {
        const result =
          value === "draft" ? null : await service.read(Number(value));
        if (request !== outstanding.current) return;
        setOther(result);
        setPath("");
      }
    } catch {
      if (request === outstanding.current) setFailed(true);
    } finally {
      if (request === outstanding.current) setLoading(false);
    }
  }
  return (
    <dialog
      className="plugin-revision-comparison"
      ref={dialog}
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h3 id={title}>{t("compareViews")}</h3>
        <button
          type="button"
          aria-label={t("closeCompare")}
          title={t("closeCompare")}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      <div className="plugin-comparison-toolbar">
        <span>{leftTitle}</span>
        <label>
          {t("compareTo")}
          <select
            value={other?.version ?? "draft"}
            aria-label={t("compareTo")}
            disabled={loading}
            onChange={(event) => void choose(event.target.value)}
          >
            <option value="draft">{t("draft")}</option>
            {rows
              .filter((row) => row.version !== selected.version)
              .map((row) => (
                <option key={row.version} value={row.version}>
                  {ide("revisionNumber", { version: row.version })}
                </option>
              ))}
            {loadMore && <option value="more">{ide("loadRevisions")}</option>}
          </select>
        </label>
        <div className="plugin-comparison-tabs">
          <button
            type="button"
            aria-pressed={!code}
            onClick={() => setCode(false)}
          >
            <Eye />
            {t("visual")}
          </button>
          <button
            type="button"
            aria-pressed={code}
            onClick={() => setCode(true)}
          >
            <Code2 />
            {t("viewCode")} ({changes.length})
          </button>
        </div>
        {!code && <PreviewSizePicker width={width} onChange={setWidth} />}
      </div>
      {loading && <p role="status">{ide("loadingRevision")}</p>}
      {failed && <p role="alert">{ide("revisionsFailed")}</p>}
      {code ? (
        <>
          {changes.length ? (
            <div className="plugin-comparison-files">
              {changes.map((change) => (
                <button
                  key={change.file}
                  type="button"
                  title={change.file}
                  disabled={change.binary}
                  aria-pressed={change.file === current?.file}
                  onClick={() => setPath(change.file)}
                >
                  {change.file}
                  {change.binary && " · " + ide("binaryChange")}
                </button>
              ))}
            </div>
          ) : (
            <p>{t("compareEqual")}</p>
          )}
          {current && !current.binary && (
            <div className="plugin-comparison-code">
              <PluginDiffEditor
                filename={current.file}
                original={current.original}
                modified={current.modified}
                originalLabel={leftTitle}
                modifiedLabel={rightTitle}
              />
            </div>
          )}
        </>
      ) : (
        <div className="plugin-comparison-views">
          <RevisionFrame
            files={selected.files}
            label={leftTitle}
            width={width}
          />
          <RevisionFrame
            key={other?.version ?? "draft"}
            files={right}
            label={rightTitle}
            width={width}
          />
        </div>
      )}
    </dialog>
  );
}
