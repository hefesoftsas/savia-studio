import {
  PLUGIN_PROJECT_MAX_BYTES,
  pluginOriginalSourceFilesSchema,
} from "@savia/studio-shared/plugin-projects";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useState,
  useMemo,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  History,
  Files,
  Blocks,
  Search,
  Check,
  Bot,
  ArrowUp,
  LoaderCircle,
  X,
  FileCode2,
  Download,
  MoreHorizontal,
  MessageSquare,
  MousePointer2,
  Code2,
  Eye,
  Play,
  Square,
  Undo2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { Allotment } from "allotment";
import "allotment/dist/style.css";
import { AssistantMarkdown } from "@/features/assistant/assistant-response-ui";
import { PluginProjectSearchPanel } from "./plugin-project-search-panel";
import type { PluginProjectSearchMatch } from "./plugin-project-search";
import { PluginFileTree } from "./plugin-file-tree";
import { PluginDiffEditor } from "./plugin-diff-editor";
import { Textarea } from "@/components/ui/textarea";
import { useAppLocale, useMessages } from "@/i18n/core";
import { useAppServices } from "@/features/assistant/assistant-context";
import { pluginApi } from "./api";
import { ApiClientError } from "@/api/api-client";
import {
  readAuthoringStream,
  requestPluginAuthoring,
  type AuthoringStreamEvent,
} from "./plugin-authoring-request";
import { MonacoCodeEditor } from "./monaco-code-editor";
import { pluginIdeMessages } from "./plugin-ide-messages";
import { pluginVscodeGuideMessages } from "./plugin-vscode-guide-messages";
import { pluginIdeDeclarations } from "./plugin-ide-declarations";
import {
  compilePluginProject,
  createPluginProject,
  packagePluginProject,
  parsePluginProject,
  serializePluginProject,
  type IdeFiles,
} from "./plugin-ide-project";
import { readPluginIdeTheme, observePluginIdeTheme } from "./plugin-ide-theme";
import { createPluginPreviewDocument } from "./plugin-ide-preview";
import {
  pluginAuthoringResultSchema,
  pluginRunnerEditSchema,
  type PluginRunnerEdit,
} from "@savia/studio-shared/plugin-authoring";
import {
  advanceVerification,
  failedPreviewDiagnostic,
  PluginVerification,
  previewPassed,
  type PreviewHealth,
} from "./plugin-ide-verification";
import {
  PluginVisualInspector,
  type VisualPreparation,
} from "./plugin-visual-inspector";
import {
  PreviewSizePicker,
  PreviewViewport,
  type PreviewWidth,
} from "./plugin-preview-viewport";
import { visualMessages } from "./plugin-visual-messages";
import { withVisualInspector } from "./plugin-visual-preview";
import { inspectVisualSource, type VisualTarget } from "./plugin-visual-source";
import "./plugin-ide.css";
import "./plugin-visual.css";

import { createDraftPatch } from "@savia/studio-shared/plugin-draft-diff";
import { downloadJson } from "./plugin-project-download";
import { PluginRevisionPanel } from "./plugin-revision-panel";
import {
  authoringContext,
  compareProjectFiles,
  mergeAuthoringResult,
  type FileComparison,
} from "./plugin-project-review";
import type {
  ProjectDraft,
  ProjectHistory,
  ProjectProvider,
  HistoricalDraft,
  PendingProposal,
  RevisionSource,
} from "./plugin-project-session";

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  usage?: { input: number; output: number };
};
type Proposal = Omit<PendingProposal, "patch"> & {
  files: IdeFiles;
  patch?: PendingProposal["patch"];
};
type ExtensionTransition = {
  draftReferences: ProjectEditorExtensionReference[];
  pending: Set<string>;
  next: ProjectEditorExtensionReference[];
  applied: boolean;
  settled: Promise<void>;
  cancelReason?: Error;
  resolve(): void;
  reject(error: Error): void;
};
type PreviewTarget = "draft" | "proposal" | number;
type Inspection = {
  source: IdeFiles;
  targets: VisualTarget[];
  previous: Proposal | null;
  base: Proposal | null;
  initialIndex?: number;
};
type RunnerFocus = {
  source: IdeFiles;
  file: string;
  selection?: PluginRunnerEdit["selection"];
  diagnostic?: string;
  testTargets?: PluginRunnerEdit["testTargets"];
};
type Preview = PreviewHealth & {
  target: PreviewTarget;
  source: IdeFiles;
  document: string;
  session: string;
  snapshot: string;
  entryJs: string;
  inspection?: Inspection;
  testTargets?: PluginRunnerEdit["testTargets"];
};

import { PluginEditorExtensionsPanel } from "./plugin-editor-extensions-panel";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import { getStudioRuntime } from "./runtime";
import { PluginEditorExtensionClient } from "./plugin-editor-extension-client";
import type { ProjectEditorExtensionReference } from "@savia/studio-shared/plugin-editor-extensions";
import { resolvePluginEditorRuntimeUrl } from "./plugin-editor-session";
import { PluginVscodeEditor } from "./plugin-vscode-editor";

export default function PluginIde({
  tenantId,
  projectId = "draft",
  initialInstalledEditorExtensions = [],
  onInstalledExtensionsChange,
  onRemoveInstalledEditorExtension,
  onClose,
  onPublished,
  initialFiles,
  initialHistory,
  initialProvider,
  initialProposal,
  revisions,
  savedVersion,
  saveFailed,
  onPersistDraft,
  initialEditorExtensions = [],
  onDraftChange,
  canPublishShared = false,
  saveStatus,
  backLabel,
}: {
  tenantId: number;
  projectId?: string;
  initialInstalledEditorExtensions?: ProjectEditorExtensionReference[];
  onInstalledExtensionsChange?: (draft: ProjectDraft) => Promise<void>;
  onRemoveInstalledEditorExtension?: (
    installationId: string,
    onRemoved: () => void,
  ) => Promise<void>;
  saveStatus?: ReactNode;
  backLabel?: string;
  initialFiles?: IdeFiles;
  initialHistory?: ChatMessage[];
  initialProvider?: ProjectProvider;
  initialProposal?: PendingProposal & { files: IdeFiles };
  revisions?: ProjectHistory;
  savedVersion?: number;
  saveFailed?: boolean;
  onPersistDraft?: (draft: ProjectDraft) => Promise<void>;
  initialEditorExtensions?: string[];
  onDraftChange?: (draft: ProjectDraft) => void;
  canPublishShared?: boolean;
  onClose: () => void | Promise<void>;
  onPublished: () => void | Promise<unknown>;
}) {
  const t = useMessages(pluginIdeMessages);
  const visualT = useMessages(visualMessages);
  const vscodeT = useMessages(pluginVscodeGuideMessages);
  const panelId = useId();
  const [wide, setWide] = useState(false);
  const startsInChat =
    initialProvider === "companion-runner" || !!initialProposal;
  const [pane, setPane] = useState<
    "files" | "search" | "extensions" | "history" | "chat" | "code" | "preview"
  >(startsInChat ? "chat" : "code");
  const [explorerOpen, setExplorerOpen] = useState(!startsInChat);
  const [chatOpen, setChatOpen] = useState(startsInChat);
  const [fileFilter, setFileFilter] = useState("");
  const [sidebarView, setSidebarView] = useState<
    "files" | "search" | "extensions" | "history"
  >("files");
  const [editorExtensions, setEditorExtensions] = useState(
    initialEditorExtensions,
  );
  const [extensionsStarted, setExtensionsStarted] = useState(
    initialEditorExtensions.length > 0 ||
      initialInstalledEditorExtensions.length > 0,
  );
  const [installedEditorExtensions, setInstalledEditorExtensions] = useState(
    initialInstalledEditorExtensions,
  );
  const [activationErrors, setActivationErrors] = useState<
    Record<string, string>
  >({});
  const extensionRollback = useRef<ExtensionTransition | null>(null);
  const runtimeAvailable = !!resolvePluginEditorRuntimeUrl(
    import.meta.env.VITE_PLUGIN_EDITOR_RUNTIME_URL,
    location.origin,
  );
  const [formatRequest, setFormatRequest] = useState(0);
  const [editorError, setEditorError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchSelection, setSearchSelection] =
    useState<PluginProjectSearchMatch | null>(null);
  const [comparison, setComparison] = useState<
    (FileComparison & { version?: number }) | null
  >(null);
  const reviewFile = comparison?.file;
  const [visitedFiles, setVisitedFiles] = useState<(keyof IdeFiles)[]>([
    "entry.tsx",
  ]);
  const [chatError, setChatError] = useState("");
  const [lastPrompt, setLastPrompt] = useState("");
  const conversation = useRef<HTMLDivElement>(null);
  const locale = useAppLocale();
  const { apiClient } = useAppServices();
  const extensionClient = useMemo(
    () =>
      new PluginEditorExtensionClient(
        getStudioRuntime().pluginTransport ??
          createEmbeddedTransport(
            apiClient,
            getStudioRuntime().apiBasePath ?? `/v1/studio/${tenantId}`,
          ),
      ),
    [apiClient, tenantId],
  );
  const [files, setFiles] = useState<IdeFiles>(
    () => initialFiles ?? createPluginProject(),
  );
  const [destination, setDestination] = useState<"tenant" | "shared">("tenant");
  const draftCallback = useRef(onDraftChange);
  draftCallback.current = onDraftChange;
  const [selected, setSelected] = useState<keyof IdeFiles>("entry.tsx");
  const originalArchive = files["original-source.json"];
  const originalFiles = useMemo(
    () =>
      originalArchive
        ? pluginOriginalSourceFilesSchema.parse(JSON.parse(originalArchive))
        : {},
    [originalArchive],
  );
  const searchableFiles = useMemo(
    () => ({
      ...Object.fromEntries(
        Object.entries(files).filter(
          ([name]) =>
            name !== "original-source.json" &&
            !(originalArchive && name === "entry.tsx"),
        ),
      ),
      ...Object.fromEntries(
        Object.entries(originalFiles).map(([name, text]) => [
          `src/${name}`,
          text,
        ]),
      ),
    }),
    [files, originalArchive, originalFiles],
  );
  const editorFiles = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(searchableFiles).filter(
          ([name]) => !/\.(?:png|webp|jpg|jpeg|gif|b64|base64)$/i.test(name),
        ),
      ),
    [searchableFiles],
  );
  const [selectedOriginal, setSelectedOriginal] = useState<string | null>(
    () =>
      Object.keys(originalFiles).find((name) =>
        /(?:^|\/)entry\.(?:tsx|jsx|js)$/.test(name),
      ) ??
      Object.keys(originalFiles)[0] ??
      null,
  );
  const [openFiles, setOpenFiles] = useState<string[]>(() => [
    selectedOriginal ? `src/${selectedOriginal}` : "entry.tsx",
  ]);
  const activeFile = selectedOriginal ? `src/${selectedOriginal}` : selected;
  const [visitedOriginal, setVisitedOriginal] = useState<string[]>(() =>
    selectedOriginal ? [selectedOriginal] : [],
  );
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState<ProjectProvider>(
    initialProvider ?? "openrouter",
  );
  const runner = provider === "companion-runner";
  const [runnerAvailable, setRunnerAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    setRunnerAvailable(null);
    if (
      !runner ||
      (!chatOpen && pane !== "chat") ||
      typeof apiClient.get !== "function"
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const state = await apiClient.get<{
          connected: boolean;
          capabilities: string[];
        }>("/v1/companion/runner/status", { signal: controller.signal });
        if (!controller.signal.aborted)
          setRunnerAvailable(
            state.connected === true &&
              Array.isArray(state.capabilities) &&
              state.capabilities.includes("savia-ai"),
          );
      } catch {
        if (!controller.signal.aborted) setRunnerAvailable(null);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(check, 30000);
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [apiClient, runner, chatOpen, pane === "chat"]);
  const [history, setHistory] = useState<ChatMessage[]>(initialHistory ?? []);
  const [proposal, setProposal] = useState<Proposal | null>(
    initialProposal ?? null,
  );
  const [runnerFocus, setRunnerFocus] = useState<RunnerFocus | null>(null);
  const [visualStatus, setVisualStatus] = useState<VisualPreparation>(null);
  const visualPreparing = visualStatus !== null;
  const focus =
    runner && runnerFocus?.source === (proposal?.files ?? files)
      ? runnerFocus
      : null;
  const composer = useRef<HTMLTextAreaElement>(null);
  const [undo, setUndo] = useState<{ files: IdeFiles; visual: boolean } | null>(
    null,
  );
  const [busy, setBusy] = useState<
    "compile" | "publish" | "activate" | "import" | "close" | "commit" | null
  >(null);
  const [generating, setGenerating] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState("");
  const [liveUsage, setLiveUsage] = useState<{
    input: number;
    output: number;
  } | null>(null);
  const [estimatedInput, setEstimatedInput] = useState(0);

  function formatTokens(value: number): string {
    const amount = Math.max(0, Math.round(value));
    if (amount < 1000) return String(amount);
    if (amount < 10000)
      return `${(amount / 1000).toFixed(1).replace(/\.0$/, "")}k`;
    return `${Math.round(amount / 1000)}k`;
  }
  const [queue, setQueue] = useState<string[]>([]);
  const queueRef = useRef<string[]>([]);
  const [generationSeconds, setGenerationSeconds] = useState(0);
  const locked = generating || !!busy || visualPreparing;
  useEffect(() => {
    if (!generating) return;
    const started = Date.now();
    setGenerationSeconds(0);
    const timer = window.setInterval(
      () => setGenerationSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [generating]);
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [viewport, setViewport] = useState<PreviewWidth>(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const currentPreview = useRef(preview);
  function updatePreview(next: Preview | null) {
    if (next?.session !== currentPreview.current?.session)
      setVisualStatus(null);
    currentPreview.current = next;
    setPreview(next);
  }
  const previewTimeoutText = t("timeout");
  const previewTimeoutMessage = useRef(previewTimeoutText);
  previewTimeoutMessage.current = previewTimeoutText;
  const previewCompilation = useRef<{
    revision: string;
    abort: AbortController;
  } | null>(null);
  const [published, setPublished] = useState<{
    id: string;
    version: string;
    snapshot: string;
    destination: "tenant" | "shared";
    activated: boolean;
  } | null>(null);
  function editorDraft(
    messages: ChatMessage[] = history,
    candidate: Proposal | null = proposal,
  ): ProjectDraft {
    return {
      files,
      provider,
      pendingProposal: candidate?.patch
        ? {
            message: candidate.message,
            provider: candidate.provider,
            ...(candidate.visual ? { visual: true as const } : {}),
            patch: candidate.patch,
          }
        : null,
      editorExtensions,
      installedEditorExtensions:
        extensionRollback.current?.draftReferences ?? installedEditorExtensions,
      history: messages.slice(-10).map(({ role, content }) => ({
        role,
        content: content.slice(0, 4000),
      })),
    };
  }
  useEffect(() => {
    draftCallback.current?.(editorDraft());
  }, [
    files,
    history,
    provider,
    proposal,
    editorExtensions,
    installedEditorExtensions,
  ]);
  const extensionSessionActive = useRef(true);
  const latestExtensionDraft = useRef<ProjectDraft>(editorDraft());
  latestExtensionDraft.current = editorDraft();
  useEffect(() => {
    extensionSessionActive.current = true;
    return () => {
      extensionSessionActive.current = false;
      extensionRollback.current?.reject(new Error("Editor session ended."));
    };
  }, []);
  async function changeInstalledExtensions(
    next: ProjectEditorExtensionReference[],
  ) {
    if (extensionRollback.current)
      throw new Error("An extension change is already in progress.");
    if (!onInstalledExtensionsChange)
      throw new Error("Project persistence is unavailable.");
    const previous = installedEditorExtensions;
    const draft: ProjectDraft = {
      ...editorDraft(),
      installedEditorExtensions: next,
    };
    // Set the transition before persistence so concurrent actions cannot replace it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveApplied!: () => void;
    let rejectApplied!: (error: Error) => void;
    let markSettled!: () => void;
    const applied = new Promise<void>((resolve, reject) => {
      resolveApplied = resolve;
      rejectApplied = reject;
    });
    const settled = new Promise<void>((resolve) => {
      markSettled = resolve;
    });
    const transition: ExtensionTransition = {
      draftReferences: next,
      next,
      applied: false,
      settled,
      pending: new Set(
        next
          .filter(
            (ref) =>
              !previous.some(
                (old) =>
                  old.installationId === ref.installationId &&
                  old.sha256 === ref.sha256,
              ),
          )
          .map((ref) => ref.installationId),
      ),
      resolve: resolveApplied,
      reject: rejectApplied,
    };
    extensionRollback.current = transition;
    // Avoid an unhandled rejection while the backend save is pending.
    void applied.catch(() => {});
    try {
      await onInstalledExtensionsChange(draft);
      if (!extensionSessionActive.current)
        throw new Error("Editor session ended.");
      if (transition.cancelReason) throw transition.cancelReason;
      timer = setTimeout(
        () =>
          transition.reject(new Error("Extension synchronization timed out.")),
        120000,
      );
      setInstalledEditorExtensions(next);
      setExtensionsStarted(true);
      await applied;
    } catch (error) {
      if (extensionSessionActive.current) {
        transition.draftReferences = previous;
        setInstalledEditorExtensions(previous);
        try {
          await onInstalledExtensionsChange({
            ...latestExtensionDraft.current,
            installedEditorExtensions: previous,
          });
        } catch (restoreError) {
          throw new AggregateError(
            [error, restoreError],
            `${message(error)} ${t("extensionRestoreSaveFailed")}`,
          );
        }
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      extensionRollback.current = null;
      markSettled();
    }
  }
  function finishExtensionTransition() {
    const transition = extensionRollback.current;
    if (transition?.applied && !transition.pending.size) transition.resolve();
  }

  const snapshot = JSON.stringify(files);
  const savedSnapshot = useRef(snapshot);
  async function closeProject() {
    if (
      !onDraftChange &&
      (snapshot !== savedSnapshot.current || proposal?.visual) &&
      !window.confirm(t("discardConfirm"))
    )
      return;
    const transition = extensionRollback.current;
    if (transition?.cancelReason) return;
    setBusy("close");
    try {
      if (transition) {
        transition.cancelReason = new Error(
          t("extensionChangeCancelledOnClose"),
        );
        transition.reject(transition.cancelReason);
        await transition.settled;
      }
      if (extensionSessionActive.current) await onClose();
    } catch (error) {
      if (extensionSessionActive.current) setError(message(error));
    } finally {
      if (extensionSessionActive.current) setBusy(null);
    }
  }
  const currentSnapshot = useRef(snapshot);
  currentSnapshot.current = snapshot;
  const surface = useRef<HTMLElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const checkFrame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    // Three panes need at least 160 + 280 + 270px for a usable preview.
    const update = () => {
      if (surface.current === element)
        setWide(element.getBoundingClientRect().width >= 720);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = conversation.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [history, generating, proposal, chatError, streamingMessage, queue]);
  function openFile(name: string) {
    setSearchSelection(null);
    setRunnerFocus(null);
    const sourcePath = name.startsWith("src/") ? name.slice(4) : null;
    const original =
      sourcePath !== null && Object.hasOwn(originalFiles, sourcePath);
    if (!original && !Object.hasOwn(files, name)) return;
    setSelectedOriginal(original ? sourcePath : null);
    if (!original) setSelected(name as keyof IdeFiles);
    setOpenFiles((current) =>
      current.includes(name) ? current : [...current, name],
    );
    if (original) {
      setVisitedOriginal((current) =>
        current.includes(sourcePath!) ? current : [...current, sourcePath!],
      );
    } else {
      const projectFile = name as keyof IdeFiles;
      setVisitedFiles((current) =>
        current.includes(projectFile) ? current : [...current, projectFile],
      );
    }
    setComparison(null);
    setPane("code");
  }
  function openHistory() {
    setSidebarView("history");
    setExplorerOpen(true);
    if (!wide) setPane("history");
    // A failed save still permits reading and comparing prior versions.
    if (!saveFailed) void revisions?.flush().catch(() => {});
  }
  function openChat() {
    setChatOpen(true);
    if (!wide) setPane("chat");
  }
  function openComparison(change: FileComparison, version?: number) {
    setComparison({ ...change, version });
    setPane("code");
  }
  function openSearch() {
    requestAnimationFrame(() => searchInput.current?.focus());
    setSidebarView("search");
    setExplorerOpen(true);
    if (!wide) setPane("search");
  }
  function openSearchMatch(match: PluginProjectSearchMatch) {
    openFile(match.path);
    setSearchSelection({ ...match });
  }
  function closeFile(name: string) {
    const next = openFiles.filter((file) => file !== name);
    if (!next.length) return;
    setOpenFiles(next);
    if (activeFile === name) openFile(next.at(-1)!);
  }

  useEffect(() => {
    if (!surface.current || !preview) return;
    return observePluginIdeTheme(surface.current, (theme) => {
      frame.current?.contentWindow?.postMessage(
        { type: "savia-plugin-ide-theme", session: preview.session, theme },
        "*",
      );
    });
  }, [preview?.session]);
  const importInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const active = useRef(true);
  const operation = useRef(0);
  const message = (reason: unknown) =>
    reason instanceof Error ? reason.message : t("failed");

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      operation.current++;
      controller.current?.abort();
      previewCompilation.current?.abort.abort();
    };
  }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (
        visualPreparing ||
        (!draftCallback.current &&
          (currentSnapshot.current !== savedSnapshot.current ||
            proposal?.visual))
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [visualPreparing, proposal?.visual]);
  useLayoutEffect(() => {
    if (!preview) return;
    const session = preview.session;
    const timer = window.setTimeout(() => {
      const current = currentPreview.current;
      if (current?.session !== session || current.state !== "loading") return;
      updatePreview(null);
      setError(previewTimeoutMessage.current);
    }, 15000);
    const checksTimer =
      preview.verification &&
      window.setTimeout(() => {
        const current = currentPreview.current;
        if (
          current?.session !== session ||
          current.verification?.state !== "running"
        )
          return;
        updatePreview({
          ...current,
          verification: {
            ...current.verification,
            state: "failed",
            timedOut: true,
            document: "",
          },
        });
      }, 20000);
    const receive = (event: MessageEvent) => {
      const current = currentPreview.current;
      if (current?.session !== session) return;
      const checks = current.verification;
      if (
        checks &&
        event.origin === "null" &&
        event.source &&
        event.source === checkFrame.current?.contentWindow
      ) {
        const next = advanceVerification(checks, event.data);
        if (next !== checks) {
          if (next.state !== "running") window.clearTimeout(checksTimer);
          updatePreview({ ...current, verification: next });
        }
        return;
      }
      if (
        event.origin !== "null" ||
        !event.source ||
        event.source !== frame.current?.contentWindow ||
        event.data?.type !== "savia-plugin-ide" ||
        event.data.session !== session
      )
        return;
      const { kind, message: detail } = event.data;
      if (
        kind === "targets" &&
        !current.inspection &&
        typeof current.target !== "number"
      ) {
        const ids = event.data.targets;
        if (!Array.isArray(ids) || ids.length > 100) return;
        const inventory = pluginRunnerEditSchema.safeParse({
          path: "entry.tsx",
          generateChecks: true,
          testTargets: ids,
        });
        if (inventory.success)
          updatePreview({
            ...current,
            testTargets: inventory.data.testTargets,
          });
        return;
      }
      if (kind === "ready" && current.state === "loading") {
        window.clearTimeout(timer);
        updatePreview({ ...current, state: "ready" });
      }
      if (kind === "error") {
        window.clearTimeout(timer);
        updatePreview({ ...current, state: "error" });
        if (typeof detail === "string") setError(detail.slice(0, 4000));
      }
      if ((kind === "log" || kind === "error") && typeof detail === "string")
        setLogs((value) => [...value.slice(-49), detail.slice(0, 2000)]);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      window.clearTimeout(timer);
      window.clearTimeout(checksTimer);
    };
  }, [preview?.session]);

  function stopPreview() {
    setVisualStatus(null);
    if (previewCompilation.current) {
      previewCompilation.current.abort.abort();
      previewCompilation.current = null;
      setBusy((current) => (current === "compile" ? null : current));
      setPane((current) => (current === "preview" ? "code" : current));
    }
    updatePreview(null);
  }

  function replaceFiles(next: IdeFiles) {
    stopPreview();
    setRunnerFocus(null);
    if (next["original-source.json"] !== files["original-source.json"]) {
      const names = next["original-source.json"]
        ? Object.keys(
            pluginOriginalSourceFilesSchema.parse(
              JSON.parse(next["original-source.json"]),
            ),
          )
        : [];
      const entry =
        names.find((name) => /(?:^|\/)entry\.(?:tsx|jsx|js)$/.test(name)) ??
        names[0] ??
        null;
      setSelectedOriginal((current) =>
        current && names.includes(current) ? current : entry,
      );
      setVisitedOriginal((current) =>
        Array.from(
          new Set([
            ...current.filter((name) => names.includes(name)),
            ...(entry ? [entry] : []),
          ]),
        ),
      );
      setOpenFiles((current) => {
        const retained = current.filter(
          (name) =>
            (name.startsWith("src/") && names.includes(name.slice(4))) ||
            (Object.hasOwn(next, name) &&
              name !== "original-source.json" &&
              !(entry && name === "entry.tsx")),
        );
        const active =
          selectedOriginal && names.includes(selectedOriginal)
            ? `src/${selectedOriginal}`
            : entry
              ? `src/${entry}`
              : selected;
        return retained.includes(active) ? retained : [...retained, active];
      });
    }
    setFiles(next);
    setError("");
    setLogs([]);
    setProposal(null);
    setComparison(null);
  }
  function enqueuePrompt(requestPrompt: string): boolean {
    if (
      queueRef.current.length >= 5 ||
      queueRef.current.includes(requestPrompt)
    )
      return false;
    queueRef.current = [...queueRef.current, requestPrompt];
    setQueue(queueRef.current);
    return true;
  }
  function shiftQueue(): string | undefined {
    const next = queueRef.current[0];
    if (next === undefined) return undefined;
    queueRef.current = queueRef.current.slice(1);
    setQueue(queueRef.current);
    return next;
  }
  function removeQueued(index: number) {
    queueRef.current = queueRef.current.filter((_, item) => item !== index);
    setQueue(queueRef.current);
  }
  const canPrompt =
    !visualPreparing &&
    (!originalArchive ||
      (runner &&
        (!!focus ||
          (!!selectedOriginal && !/\.(png|webp)$/.test(selectedOriginal)))));
  async function generate(input = prompt) {
    const requestPrompt = input.trim();
    if (!requestPrompt || busy || !canPrompt) return;
    if (generating) {
      if (enqueuePrompt(requestPrompt) && input === prompt) setPrompt("");
      return;
    }
    if (input === prompt) setPrompt("");
    await runGeneration(requestPrompt);
  }
  async function runGeneration(
    requestPrompt: string,
    context?: { history: ChatMessage[]; proposal: Proposal },
  ) {
    const requestId = ++operation.current;
    const abort = new AbortController();
    controller.current = abort;
    const priorHistory =
      context?.history ??
      (history.at(-1)?.role === "user" &&
      history.at(-1)?.content === requestPrompt
        ? history.slice(0, -1)
        : history);
    const previousProposal = context?.proposal ?? proposal;
    const baseFiles = previousProposal?.files ?? files;
    const requestFocus = focus?.source === baseFiles ? focus : null;
    const input = authoringContext(
      baseFiles,
      requestFocus?.file.startsWith("src/")
        ? requestFocus.file.slice(4)
        : selectedOriginal,
      runner,
      !!requestFocus ||
        !!previousProposal ||
        priorHistory.some((item) => item.role === "assistant"),
      requestFocus?.testTargets
        ? { generateChecks: true, testTargets: requestFocus.testTargets }
        : requestFocus?.diagnostic
          ? { repairPreview: true }
          : requestFocus?.selection
            ? { selection: requestFocus.selection }
            : undefined,
    );
    setLastPrompt(requestPrompt);
    if (!input) {
      setPrompt(requestPrompt);
      setChatError(t(runner ? "runnerLimit" : "authoringLimit"));
      setGenerating(false);
      return;
    }
    const requestHistory: ChatMessage[] = [
      ...priorHistory,
      { role: "user" as const, content: requestPrompt },
    ].slice(-10);
    setChatError("");
    setHistory(requestHistory);
    setComparison(null);
    setGenerating(true);
    setStreamingMessage("");
    setLiveUsage(null);
    setEstimatedInput(
      Math.ceil(
        (requestPrompt.length + JSON.stringify(input.files).length) / 4,
      ),
    );
    setError("");
    let streamedText = "";
    let usage: { input: number; output: number } | null = null;
    let succeeded = false;
    let successfulContext: {
      history: ChatMessage[];
      proposal: Proposal;
    } | null = null;
    try {
      if (onPersistDraft) {
        await onPersistDraft(editorDraft(requestHistory, previousProposal));
        if (!active.current || operation.current !== requestId) return;
        if (currentSnapshot.current !== snapshot) throw new Error(t("stale"));
      }
      const result = await requestPluginAuthoring(async (signal) => {
        const response = await apiClient.requestResponse(
          "/api/assistant/plugin-authoring/stream",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              tenantId,
              ...(provider === "companion-runner" ? { provider } : {}),
              prompt: requestPrompt,
              ...input,
              history: priorHistory.slice(-10).map((item) => ({
                role: item.role,
                content: item.content.slice(0, 4000),
              })),
              diagnostics: requestFocus
                ? (requestFocus.diagnostic ?? "")
                : [error, ...logs].filter(Boolean).join("\n").slice(-8000),
            }),
            signal,
          },
        );
        if (!response.ok) {
          const envelope = (await response.json().catch(() => null)) as {
            error?: { code?: string; message?: string };
          } | null;
          throw new ApiClientError(
            response.status,
            envelope?.error?.code ?? `HTTP_${response.status}`,
            envelope?.error?.message ?? response.statusText ?? "Request failed",
            envelope,
          );
        }
        // Boxed so closure assignments stay visible to the type checker.
        const outcome: {
          current: {
            message: string;
            files: Record<string, string>;
          } | null;
        } = { current: null };
        await readAuthoringStream(
          response,
          signal,
          (event: AuthoringStreamEvent) => {
            if (operation.current !== requestId || !active.current) return;
            if (event.type === "message") {
              streamedText += event.delta;
              setStreamingMessage(streamedText);
            } else if (event.type === "usage") {
              usage = { input: event.input, output: event.output };
              setLiveUsage(usage);
            } else if (event.type === "result") {
              outcome.current = {
                message: event.message,
                files: event.files,
              };
            } else if (event.type === "error") {
              throw new ApiClientError(
                event.code === "PLUGIN_AUTHORING_TIMEOUT" ? 504 : 502,
                event.code ?? "PLUGIN_AUTHORING_UNAVAILABLE",
                event.message,
                event.details
                  ? { error: { details: event.details } }
                  : undefined,
              );
            }
          },
        );
        if (!outcome.current) throw new Error(t("failed"));
        return outcome.current;
      }, abort);
      if (!active.current || operation.current !== requestId) return;
      if (currentSnapshot.current !== snapshot) throw new Error(t("stale"));
      // Treat the response as data, including when returned by a proxy.
      const parsed = pluginAuthoringResultSchema.parse(result);
      if (
        input.runnerEdit?.repairPreview &&
        parsed.files["preview.json"] !== baseFiles["preview.json"]
      )
        throw new Error(visualT("testsChanged"));
      const proposedFiles = mergeAuthoringResult(
        baseFiles,
        parsed.files,
        input.runnerEdit?.path,
        input.runnerEdit?.generateChecks,
        input.runnerEdit?.testTargets,
      );
      // The Runner only sees the selected module of a retained project.
      // Its result must compile against the actual graph before it can be applied.
      const compiled = runner
        ? await compilePluginProject(proposedFiles)
        : undefined;
      const patch = onPersistDraft
        ? await createDraftPatch(files, proposedFiles)
        : undefined;
      if (!active.current || operation.current !== requestId) return;
      if (currentSnapshot.current !== snapshot) throw new Error(t("stale"));
      const candidate: Proposal = {
        message: parsed.message,
        files: proposedFiles,
        provider,
        patch,
      };
      setProposal(candidate);
      setRunnerFocus(null);
      const nextHistory = [
        ...priorHistory,
        { role: "user" as const, content: requestPrompt },
        {
          role: "assistant" as const,
          content: result.message,
          ...(usage ? { usage } : {}),
        },
      ].slice(-10) as ChatMessage[];
      setHistory(nextHistory);
      if (onPersistDraft) {
        await onPersistDraft(editorDraft(nextHistory, candidate));
        if (!active.current || operation.current !== requestId) return;
        if (currentSnapshot.current !== snapshot) throw new Error(t("stale"));
      }
      if (compiled && !queueRef.current.length) {
        stopPreview();
        displayPreview(compiled, proposedFiles, "proposal");
      } else if (currentPreview.current?.target === "proposal") stopPreview();
      successfulContext = { history: nextHistory, proposal: candidate };
      setStreamingMessage("");
      setLiveUsage(null);
      succeeded = true;
    } catch (reason) {
      if (
        active.current &&
        operation.current === requestId &&
        (!abort.signal.aborted || (reason as Error)?.name === "TimeoutError")
      ) {
        setChatError(
          (reason as Error)?.name === "TimeoutError"
            ? t("generationTimeout")
            : authoringError(reason),
        );
        setStreamingMessage("");
        setLiveUsage(null);
      }
    } finally {
      if (active.current && operation.current === requestId) {
        // Drain one queued follow-up per successful generation, keeping the
        // pending indicator across the chain instead of flashing it.
        const next = succeeded ? shiftQueue() : undefined;
        if (!next) setGenerating(false);
        if (next) void runGeneration(next, successfulContext ?? undefined);
      }
    }
  }
  function authoringError(reason: unknown): string {
    if (!(reason instanceof ApiClientError)) return message(reason);
    const keys = {
      PLUGIN_AUTHORING_RUNNER_LIMIT: "runnerLimit",
      PLUGIN_AUTHORING_TIMEOUT: "generationTimeout",
      PLUGIN_AUTHORING_INVALID_OUTPUT: "generationInvalid",
      PLUGIN_AUTHORING_PROVIDER_AUTH_FAILED: "generationAuth",
      PLUGIN_AUTHORING_RATE_LIMITED: "generationQuota",
      PLUGIN_AUTHORING_PROVIDER_REQUEST_REJECTED: "generationRejected",
      PLUGIN_AUTHORING_NOT_CONFIGURED: "generationNotConfigured",
      PLUGIN_AUTHORING_METADATA_UNAVAILABLE: "generationMetadataUnavailable",
      PLUGIN_AUTHORING_UNAVAILABLE: runner
        ? "runnerOffline"
        : "generationUnavailable",
    } as const;
    const key = keys[reason.code as keyof typeof keys];
    const summary = key ? t(key) : message(reason);
    const envelope = reason.details as
      { error?: { details?: unknown } } | undefined;
    const issues = envelope?.error?.details;
    if (!Array.isArray(issues)) return summary;
    const details = issues.slice(0, 12).flatMap((issue) => {
      if (
        !issue ||
        typeof issue !== "object" ||
        ![
          "entry.tsx",
          "savia-extension.json",
          "store.json",
          "preview.json",
        ].includes(issue.file) ||
        typeof issue.path !== "string" ||
        typeof issue.message !== "string"
      )
        return [];
      return [
        `${issue.file}${issue.path ? ` (${issue.path.slice(0, 160)})` : ""}: ${issue.message.slice(0, 240)}`,
      ];
    });
    return [summary, ...details].join("\n");
  }
  function displayPreview(
    compiled: Awaited<ReturnType<typeof compilePluginProject>>,
    source: IdeFiles,
    target: PreviewTarget,
    inspection?: Inspection,
    keepPane = false,
  ) {
    const session = crypto.randomUUID();
    const theme = readPluginIdeTheme(
      surface.current ?? document.documentElement,
    );
    const html = createPluginPreviewDocument(
      compiled.entryJs,
      compiled.fixtures,
      compiled.store,
      session,
      locale,
      theme,
      !inspection && typeof target !== "number"
        ? { reportTargets: true }
        : undefined,
    );
    const tests =
      !inspection && compiled.fixtures.checks?.length
        ? compiled.fixtures.checks
        : undefined;
    const checkSession = crypto.randomUUID();
    if (!keepPane) setPane("preview");
    setLogs([]);
    setError("");
    updatePreview({
      document: inspection
        ? withVisualInspector(html, inspection.targets)
        : html,
      inspection,
      verification: tests
        ? {
            session: checkSession,
            document: createPluginPreviewDocument(
              compiled.entryJs,
              compiled.fixtures,
              compiled.store,
              checkSession,
              locale,
              theme,
              { runChecks: true },
            ),
            tests,
            completed: 0,
            state: "running",
          }
        : undefined,
      session,
      target,
      source,
      snapshot: JSON.stringify(source),
      entryJs: compiled.entryJs,
      state: "loading",
    });
  }
  async function runPreview(
    source: IdeFiles = files,
    target: PreviewTarget = "draft",
    visual = false,
    keepPane = false,
    continuation?: Pick<Inspection, "previous" | "base" | "initialIndex">,
  ) {
    if (
      busy ||
      (visualPreparing && !continuation) ||
      previewCompilation.current ||
      (visual && generating)
    )
      return;
    if (!keepPane) setPane("preview");
    const attempt = { revision: snapshot, abort: new AbortController() };
    previewCompilation.current = attempt;
    const isCurrent = () =>
      active.current &&
      previewCompilation.current === attempt &&
      currentSnapshot.current === attempt.revision;
    setBusy("compile");
    setError("");
    setLogs([]);
    updatePreview(null);
    try {
      const marked = visual
        ? await inspectVisualSource(source, attempt.abort.signal)
        : undefined;
      if (!isCurrent()) return;
      const compiled = await compilePluginProject(marked?.files ?? source);
      if (!isCurrent()) return;
      if (marked) {
        setChatOpen(false);
        setExplorerOpen(false);
        setRunnerFocus(null);
      }
      displayPreview(
        compiled,
        source,
        target,
        marked
          ? {
              source,
              targets: marked.targets,
              ...(continuation ?? { previous: proposal, base: proposal }),
            }
          : undefined,
        keepPane,
      );
    } catch (reason) {
      if (isCurrent())
        setError(visual ? visualT("unavailable") : message(reason));
    } finally {
      if (active.current && previewCompilation.current === attempt) {
        previewCompilation.current = null;
        setBusy(null);
      }
    }
  }
  function editVisually() {
    if (preview?.inspection) {
      setPane("preview");
      return;
    }
    if (typeof preview?.target === "number" && pane === "preview") return;
    void runPreview(
      proposal?.files ?? files,
      proposal ? "proposal" : "draft",
      true,
    );
  }
  function tryLatest() {
    if (proposal && wide) setChatOpen(true);
    void runPreview(proposal?.files ?? files, proposal ? "proposal" : "draft");
  }
  function resizePreview(width: PreviewWidth) {
    if (!preview || locked) return;
    setViewport(width);
    // Picking a size must not discard unsaved inspector changes. Clean runs
    // get a new verification session at the selected logical width.
    if (!preview.inspection) void runPreview(preview.source, preview.target);
  }
  function requestRunner(
    target?: VisualTarget,
    diagnostic?: string,
    testTargets?: PluginRunnerEdit["testTargets"],
  ) {
    if (locked) return;
    const source = proposal?.files ?? files;
    // A check can fail while the active tab is preview.json or a binary asset.
    // Retained projects must still send a source module, never their compiled entry.
    const modules = Object.keys(editorFiles).filter((name) =>
      name.startsWith("src/"),
    );
    const owned = modules.filter(
      (name) =>
        !/^src\/packages\/(plugin-ui|plugin-sdk|studio-shared)\//.test(name),
    );
    const file =
      target?.file ??
      changedFiles.find((change) => owned.includes(change.file))?.file ??
      (owned.includes(activeFile) ? activeFile : undefined) ??
      owned.find((name) => /\/entry\.[jt]sx?$/.test(name)) ??
      (originalArchive ? (owned[0] ?? modules[0]) : "entry.tsx");
    if (!file) {
      setChatError(t("chooseSource"));
      openChat();
      return;
    }
    if (file !== activeFile) openFile(file);
    setProvider("companion-runner");
    setRunnerFocus({
      source,
      file,
      ...(target
        ? {
            selection: {
              tag: target.tag,
              line: target.line,
              ...(target.property ? { property: target.property } : {}),
            },
          }
        : {}),
      diagnostic,
      testTargets,
    });
    if (testTargets && !prompt.trim()) setPrompt(visualT("generatePrompt"));
    if (diagnostic && !prompt.trim()) setPrompt(visualT("repairPrompt"));
    setChatError("");
    if (preview?.inspection) {
      if (wide) setPane("preview");
      void runPreview(source, proposal ? "proposal" : "draft", false, true);
    }
    openChat();
  }
  useEffect(() => {
    if (focus && !busy) composer.current?.focus();
  }, [focus, busy]);
  function discardProposal() {
    if (
      currentPreview.current?.target === "proposal" ||
      currentPreview.current?.inspection
    )
      stopPreview();
    setRunnerFocus(null);
    setProposal(null);
    setComparison(null);
  }
  async function commitFiles(next: IdeFiles, source: RevisionSource) {
    if (locked) throw new Error(t("stale"));
    setBusy("commit");
    try {
      if (revisions) await revisions.commit(files, next, source);
      if (!active.current) return;
      if (currentSnapshot.current !== snapshot) throw new Error(t("stale"));
      const accepting =
        "revisionOrigin" in source && source.revisionOrigin !== "import";
      const tested = currentPreview.current;
      setUndo(
        accepting
          ? { files, visual: source.revisionOrigin === "visual" }
          : null,
      );
      replaceFiles(next);
      setPublished(null);
      setChatError("");
      if (
        accepting &&
        tested?.target === "proposal" &&
        !tested.inspection &&
        previewPassed(tested) &&
        tested.snapshot === JSON.stringify(next)
      ) {
        updatePreview({ ...tested, target: "draft" });
        setPane("preview");
      } else setPane("code");
    } finally {
      if (active.current) setBusy(null);
    }
  }
  async function restoreRevision(saved: HistoricalDraft) {
    await commitFiles(saved.files, { restoreVersion: saved.version });
  }
  async function applyProposal() {
    if (!proposal || locked || !proposalCanApply) return;
    try {
      await commitFiles(proposal.files, {
        revisionOrigin: proposal.visual
          ? "visual"
          : proposal.provider === "companion-runner"
            ? "runner"
            : "assistant",
      });
    } catch (reason) {
      if (active.current)
        setError(
          reason instanceof Error && "status" in reason && reason.status === 409
            ? t("restoreConflict")
            : t("commitFailed"),
        );
    }
  }
  async function installPublished(release: { id: string; version: string }) {
    await pluginApi(
      `/extensions/${encodeURIComponent(release.id)}/install`,
      "POST",
      { version: release.version },
    );
    if (!active.current) return;
    setPublished((current) =>
      current?.id === release.id && current.version === release.version
        ? { ...current, activated: true }
        : current,
    );
  }
  async function activatePublished() {
    if (
      locked ||
      !published ||
      published.destination !== "tenant" ||
      published.activated
    )
      return;
    setBusy("activate");
    setError("");
    try {
      await installPublished(published);
      if (active.current) await onPublished();
    } catch (reason) {
      if (active.current) setError(message(reason));
    } finally {
      if (active.current) setBusy(null);
    }
  }
  async function publish(activate = destination === "tenant") {
    if (!canPublish || !preview) return;
    const revision = snapshot;
    setBusy("publish");
    setError("");
    try {
      if (revisions) await revisions.flush();
      if (!active.current || currentSnapshot.current !== revision) return;
      const artifact = await packagePluginProject(files);
      if (!active.current) return;
      if (
        currentSnapshot.current !== revision ||
        artifact.entryJs !== preview.entryJs ||
        currentPreview.current?.session !== preview.session ||
        currentPreview.current?.inspection ||
        !previewPassed(currentPreview.current)
      )
        throw new Error(t("stale"));
      const form = new FormData();
      form.set(
        "file",
        new File(
          [artifact.blob],
          `${artifact.manifest.id}-${artifact.manifest.version}.zip`,
          { type: "application/zip" },
        ),
      );
      const response = await pluginApi<{
        data: { id: string; version: string };
      }>(
        destination === "shared"
          ? "/plugin-store/registry/publish"
          : "/plugin-store/upload",
        "POST",
        form,
      );
      if (!active.current) return;
      setPublished({
        ...response.data,
        snapshot: revision,
        destination,
        activated: false,
      });
      if (activate && destination === "tenant") {
        try {
          await installPublished(response.data);
        } catch (reason) {
          if (active.current) setError(message(reason));
        }
      }
      if (!active.current) return;
      // Keep the publication receipt even when activation or catalog refresh fails.
      await onPublished();
    } catch (reason) {
      if (active.current) setError(message(reason));
    } finally {
      if (active.current) setBusy(null);
    }
  }
  function exportProject() {
    try {
      downloadJson("savia-plugin-project.json", serializePluginProject(files));
      savedSnapshot.current = snapshot;
    } catch (reason) {
      setError(message(reason));
    }
  }
  async function importProject(file?: File) {
    if (!file || locked) return;
    setBusy("import");
    try {
      if (file.size > PLUGIN_PROJECT_MAX_BYTES) throw new Error(t("tooLarge"));
      const next = parsePluginProject(await file.text());
      if (!active.current || !window.confirm(t("importConfirm"))) return;
      if (revisions)
        await revisions.commit(files, next, { revisionOrigin: "import" });
      if (!active.current) return;
      replaceFiles(next);
      setHistory([]);
      setUndo(null);
      setPublished(null);
      savedSnapshot.current = JSON.stringify(next);
    } catch (reason) {
      setError(message(reason));
    } finally {
      if (active.current) setBusy(null);
      if (importInput.current) importInput.current.value = "";
    }
  }
  let projectName = "my-plugin";
  try {
    const manifest = JSON.parse(files["savia-extension.json"]);
    const label = manifest.label ?? manifest.id;
    if (typeof label === "string" && label.trim()) projectName = label;
  } catch {
    /* Keep the workspace usable while JSON is edited. */
  }
  const changedFiles = useMemo(
    () => (proposal ? compareProjectFiles(files, proposal.files) : []),
    [files, proposal],
  );
  const proposalDiff = useMemo(
    () => (proposal?.patch ? JSON.stringify(proposal.patch) : undefined),
    [proposal?.patch],
  );
  const proposalBytes = useMemo(
    () => (proposalDiff ? new TextEncoder().encode(proposalDiff).length : 0),
    [proposalDiff],
  );
  const proposalCanApply =
    !!proposal &&
    !!changedFiles.length &&
    !preview?.inspection &&
    ((!proposal.visual && proposal.provider !== "companion-runner") ||
      (preview?.target === "proposal" &&
        preview.snapshot === JSON.stringify(proposal.files) &&
        previewPassed(preview)));
  const historical = typeof preview?.target === "number";
  const canPublish =
    !locked &&
    !saveFailed &&
    !proposal &&
    !(pane === "code" && comparison?.version !== undefined) &&
    preview?.target === "draft" &&
    !preview.inspection &&
    previewPassed(preview) &&
    preview.snapshot === snapshot &&
    (published?.snapshot !== snapshot || published.destination !== destination);
  const compiling = busy === "compile";
  return (
    <section
      ref={surface}
      className="plugin-ide"
      aria-label={t("title")}
      onKeyDownCapture={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.shiftKey &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          event.stopPropagation();
          openSearch();
        }
      }}
    >
      <header className="plugin-ide-header">
        <div className="plugin-ide-heading">
          <Button
            variant="ghost"
            size="icon"
            aria-label={backLabel ?? t("back")}
            disabled={locked}
            onClick={() => void closeProject()}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
          <h2>
            <span className="plugin-ide-title-full">{t("title")}</span>
            <span className="plugin-ide-title-short">{t("shortTitle")}</span>
          </h2>
          <span className="plugin-ide-project-name" title={projectName}>
            {projectName}
          </span>
        </div>
        <div className="plugin-ide-actions">
          <Button
            variant="outline"
            size="sm"
            disabled={visualPreparing || (!!busy && !compiling)}
            aria-label={t(compiling ? "stop" : "run")}
            onClick={compiling ? stopPreview : tryLatest}
          >
            {compiling ? (
              <Square aria-hidden="true" />
            ) : (
              <Play aria-hidden="true" />
            )}
            {t(compiling ? "stop" : "tryPreview")}
          </Button>
          <Button
            size="sm"
            disabled={!canPublish}
            aria-label={t(
              busy === "publish"
                ? "publishing"
                : destination === "tenant"
                  ? "publishAndActivate"
                  : "publish",
            )}
            title={!canPublish ? t("previewBeforePublish") : undefined}
            onClick={() => void publish()}
          >
            <Upload aria-hidden="true" />
            {t(
              busy === "publish"
                ? "publishing"
                : destination === "tenant"
                  ? "publishAndActivateShort"
                  : "publishShort",
            )}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("projectOptions")}
                disabled={locked}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <a
                  href={`#/plugins?tenantId=${tenantId}&help=vscode`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Code2 aria-hidden="true" />
                  {vscodeT("title")}
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {destination === "tenant" && (
                <DropdownMenuItem
                  disabled={!canPublish}
                  onSelect={() => void publish(false)}
                >
                  <Upload aria-hidden="true" />
                  {t("publishOnly")}
                </DropdownMenuItem>
              )}
              {preview && (
                <DropdownMenuItem onSelect={stopPreview}>
                  <Square aria-hidden="true" />
                  {t("stop")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={exportProject}>
                <Download aria-hidden="true" />
                {t("export")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => importInput.current?.click()}>
                <Upload aria-hidden="true" />
                {t("import")}
              </DropdownMenuItem>
              {canPublishShared && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup
                    aria-label={t("destination")}
                    value={destination}
                    onValueChange={(value) =>
                      setDestination(value as "tenant" | "shared")
                    }
                  >
                    <DropdownMenuRadioItem value="tenant">
                      {t("tenantStore")}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="shared">
                      {t("sharedStore")}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={importInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label={t("import")}
            onChange={(event) => void importProject(event.target.files?.[0])}
          />
        </div>
      </header>
      <nav className="plugin-ide-navigation" aria-label={t("workspaceViews")}>
        <button
          type="button"
          aria-label={t("files")}
          title={t("files")}
          aria-pressed={
            wide ? explorerOpen && sidebarView === "files" : pane === "files"
          }
          onClick={() => {
            setSidebarView("files");
            if (wide) setExplorerOpen(sidebarView !== "files" || !explorerOpen);
            else setPane("files");
          }}
        >
          <Files />
          <span>{t("files")}</span>
        </button>
        <button
          type="button"
          aria-label={t("search")}
          title={t("searchShortcut")}
          aria-pressed={
            wide ? explorerOpen && sidebarView === "search" : pane === "search"
          }
          onClick={openSearch}
        >
          <Search />
          <span>{t("search")}</span>
        </button>
        <button
          type="button"
          aria-label={t("editorExtensions")}
          title={t("editorExtensions")}
          aria-pressed={
            wide
              ? explorerOpen && sidebarView === "extensions"
              : pane === "extensions"
          }
          onClick={() => {
            setSidebarView("extensions");
            setExplorerOpen(true);
            if (!wide) setPane("extensions");
          }}
        >
          <Blocks />
          <span>{t("editorExtensions")}</span>
        </button>
        <button
          type="button"
          aria-label={t("codeTab")}
          title={t("codeTab")}
          aria-pressed={pane === "code"}
          onClick={() => {
            setPane("code");
            setComparison(null);
          }}
        >
          <Code2 />
          <span>{t("codeTab")}</span>
        </button>
        <button
          type="button"
          aria-label={t("preview")}
          title={t("preview")}
          aria-pressed={pane === "preview" && !preview?.inspection}
          disabled={!!preview?.inspection && locked}
          onClick={() =>
            preview?.inspection ? tryLatest() : setPane("preview")
          }
        >
          <Eye />
          <span>{t("preview")}</span>
        </button>
        <button
          type="button"
          aria-label={visualT("edit")}
          title={
            historical && pane === "preview"
              ? visualT("readOnlyHistory")
              : visualT("edit")
          }
          aria-pressed={pane === "preview" && !!preview?.inspection}
          disabled={!!busy || generating || (historical && pane === "preview")}
          onClick={editVisually}
        >
          <MousePointer2 />
          <span>{visualT("visual")}</span>
        </button>
        {revisions && (
          <button
            type="button"
            aria-label={t("revisionHistory")}
            title={t("revisionHistory")}
            aria-pressed={
              wide
                ? explorerOpen && sidebarView === "history"
                : pane === "history"
            }
            onClick={() => {
              if (wide && explorerOpen && sidebarView === "history")
                setExplorerOpen(false);
              else openHistory();
            }}
          >
            <History />
            <span>{t("revisionHistory")}</span>
          </button>
        )}
        <button
          type="button"
          aria-label={t("chatTab")}
          title={t("chatTab")}
          className="plugin-ide-chat-toggle"
          aria-pressed={wide ? chatOpen : pane === "chat"}
          onClick={() => (wide ? setChatOpen(!chatOpen) : setPane("chat"))}
        >
          <MessageSquare />
          <span>{t("chatTab")}</span>
        </button>
      </nav>
      {error && (
        <p className="plugin-ide-notice plugin-ide-error" role="alert">
          {error}
        </p>
      )}
      {published && (
        <div className="plugin-ide-notice" role="status">
          <Check />
          <span>
            {t(
              published.destination === "shared"
                ? "sharedPublished"
                : published.activated
                  ? "publishedActive"
                  : "published",
            )}
            : {published.id} · {published.version}. {t("versionHint")}
          </span>
          {published.destination === "tenant" && !published.activated && (
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => void activatePublished()}
            >
              {t(busy === "activate" ? "activating" : "activateVersion")}
            </Button>
          )}
        </div>
      )}
      <div className="plugin-ide-workbench">
        <Allotment defaultSizes={[220, 640, 300]}>
          <Allotment.Pane
            preferredSize={220}
            minSize={wide ? 160 : 0}
            maxSize={wide ? 360 : Infinity}
            visible={
              wide
                ? explorerOpen
                : pane === "files" ||
                  pane === "search" ||
                  pane === "extensions" ||
                  pane === "history"
            }
          >
            <aside
              className="plugin-ide-explorer"
              aria-label={t(
                sidebarView === "history"
                  ? "revisionHistory"
                  : sidebarView === "extensions"
                    ? "editorExtensions"
                    : sidebarView === "search"
                      ? "search"
                      : "files",
              )}
            >
              {sidebarView === "history" && revisions ? (
                <PluginRevisionPanel
                  service={revisions}
                  files={files}
                  locked={locked}
                  savedVersion={savedVersion}
                  hasProposal={!!proposal}
                  onPreview={(row) => void runPreview(row.files, row.version)}
                  onCompare={openComparison}
                  onRestore={restoreRevision}
                />
              ) : sidebarView === "extensions" ? (
                <PluginEditorExtensionsPanel
                  client={extensionClient}
                  runtimeAvailable={runtimeAvailable}
                  installedReferences={installedEditorExtensions}
                  onInstalledChange={(next) => changeInstalledExtensions(next)}
                  onRemoveFromProject={
                    onRemoveInstalledEditorExtension &&
                    ((installationId, onRemoved) =>
                      onRemoveInstalledEditorExtension(installationId, () => {
                        if (!extensionSessionActive.current) return;
                        setInstalledEditorExtensions((current) =>
                          current.filter(
                            (ref) => ref.installationId !== installationId,
                          ),
                        );
                        onRemoved();
                      }))
                  }
                  activationErrors={activationErrors}
                  enabled={editorExtensions}
                  disabled={locked}
                  error={editorError}
                  onChange={(next) => {
                    setEditorExtensions(next);
                    if (next.length) setExtensionsStarted(true);
                  }}
                />
              ) : sidebarView === "search" ? (
                <PluginProjectSearchPanel
                  inputRef={searchInput}
                  files={searchableFiles}
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  onSelect={openSearchMatch}
                  labels={{
                    search: t("searchCode"),
                    placeholder: t("searchPlaceholder"),
                    noResults: t("searchNoResults"),
                    resultCount: (count) => t("searchResultCount", { count }),
                    truncated: t("searchTruncated"),
                  }}
                />
              ) : (
                <>
                  <h3 className="plugin-ide-panel-title">{t("explorer")}</h3>
                  <input
                    type="search"
                    className="plugin-ide-file-filter"
                    aria-label={t("filterFiles")}
                    placeholder={t("filterFiles")}
                    value={fileFilter}
                    onChange={(event) => setFileFilter(event.target.value)}
                  />
                  <PluginFileTree
                    names={[
                      ...Object.keys(files).filter(
                        (name) =>
                          name !== "original-source.json" &&
                          !(originalArchive && name === "entry.tsx"),
                      ),
                      ...Object.keys(originalFiles).map(
                        (name) => `src/${name}`,
                      ),
                    ].filter((name) =>
                      name
                        .toLowerCase()
                        .includes(fileFilter.trim().toLowerCase()),
                    )}
                    selected={activeFile}
                    projectName={projectName}
                    label={t("files")}
                    onSelect={openFile}
                    filterActive={!!fileFilter.trim()}
                  />
                </>
              )}
            </aside>
          </Allotment.Pane>
          <Allotment.Pane
            minSize={wide ? 280 : 0}
            visible={wide || pane === "code" || pane === "preview"}
          >
            <div className="plugin-ide-editor-area">
              <div
                className="plugin-ide-editor-tabs"
                role="tablist"
                aria-label={t("openFiles")}
                onKeyDown={(event) => {
                  if (
                    (event.target as HTMLElement).getAttribute("role") !== "tab"
                  )
                    return;
                  const tabs = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      '[role="tab"]',
                    ),
                  );
                  const index = tabs.indexOf(event.target as HTMLButtonElement);
                  const next =
                    event.key === "ArrowRight"
                      ? (index + 1) % tabs.length
                      : event.key === "ArrowLeft"
                        ? (index + tabs.length - 1) % tabs.length
                        : event.key === "Home"
                          ? 0
                          : event.key === "End"
                            ? tabs.length - 1
                            : -1;
                  if (next >= 0) {
                    event.preventDefault();
                    tabs[next].focus();
                    tabs[next].click();
                  }
                }}
              >
                {openFiles.map((name) => (
                  <div
                    role="presentation"
                    className="plugin-ide-editor-tab"
                    data-active={
                      pane !== "preview" && activeFile === name && !reviewFile
                    }
                    key={name}
                  >
                    <button
                      role="tab"
                      aria-label={name}
                      title={name}
                      id={`${panelId}-${name}`}
                      aria-controls={`${panelId}-code`}
                      tabIndex={
                        pane !== "preview" && activeFile === name && !reviewFile
                          ? 0
                          : -1
                      }
                      aria-selected={
                        pane !== "preview" && activeFile === name && !reviewFile
                      }
                      onClick={() => openFile(name)}
                    >
                      <FileCode2 />
                      {name.split("/").at(-1)}
                    </button>
                    {openFiles.length > 1 && (
                      <button
                        className="plugin-ide-close-tab"
                        aria-label={`${t("closeFile")} ${name}`}
                        onClick={() => closeFile(name)}
                      >
                        <X />
                      </button>
                    )}
                  </div>
                ))}
                {comparison && (
                  <button
                    role="tab"
                    className="plugin-ide-special-tab"
                    id={`${panelId}-review`}
                    aria-controls={`${panelId}-code`}
                    tabIndex={pane !== "preview" ? 0 : -1}
                    aria-selected={pane !== "preview"}
                    onClick={() => setPane("code")}
                  >
                    {t("review")} · {reviewFile}
                  </button>
                )}
                <button
                  role="tab"
                  className="plugin-ide-special-tab"
                  id={`${panelId}-preview-tab`}
                  aria-controls={`${panelId}-preview`}
                  tabIndex={pane === "preview" ? 0 : -1}
                  aria-selected={pane === "preview"}
                  onClick={() => setPane("preview")}
                >
                  <Eye />
                  {t("preview")}
                </button>
              </div>
              <section
                id={`${panelId}-code`}
                role="tabpanel"
                aria-labelledby={
                  reviewFile
                    ? `${panelId}-review`
                    : selectedOriginal
                      ? `${panelId}-src/${selectedOriginal}`
                      : `${panelId}-${selected}`
                }
                className="plugin-ide-code"
                hidden={pane === "preview"}
                aria-label={t("codeTab")}
              >
                <div className="plugin-ide-breadcrumb">
                  <span>{projectName}</span>
                  <span>/</span>
                  <span title={reviewFile ?? selectedOriginal ?? selected}>
                    {reviewFile ?? selectedOriginal ?? selected}
                  </span>
                  {(editorExtensions.includes("savia.formatter") ||
                    installedEditorExtensions.length > 0) && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => setFormatRequest((value) => value + 1)}
                    >
                      {t("formatDocument")}
                    </button>
                  )}
                  {selectedOriginal && !reviewFile && (
                    <span>{t("originalSource")}</span>
                  )}
                  {comparison && (
                    <span>
                      {comparison.version
                        ? t("revisionNumber", { version: comparison.version })
                        : t("proposed")}
                    </span>
                  )}
                </div>
                <div className="plugin-ide-editors">
                  {extensionsStarted && (
                    <PluginVscodeEditor
                      projectId={projectId}
                      installedExtensions={installedEditorExtensions}
                      extensionSource={extensionClient}
                      onExtensionStatus={(id, error) => {
                        setActivationErrors((current) => {
                          const next = { ...current };
                          if (error) next[id] = error;
                          else delete next[id];
                          return next;
                        });
                        const transition = extensionRollback.current;
                        if (transition?.pending.has(id)) {
                          transition.pending.delete(id);
                          if (error) transition.reject(new Error(error));
                          else finishExtensionTransition();
                        }
                      }}
                      onExtensionsApplied={(references, error) => {
                        const transition = extensionRollback.current;
                        if (
                          !transition ||
                          JSON.stringify(references) !==
                            JSON.stringify(transition.next)
                        )
                          return;
                        if (error) transition.reject(new Error(error));
                        else {
                          transition.applied = true;
                          finishExtensionTransition();
                        }
                      }}
                      files={editorFiles}
                      activeFile={activeFile}
                      formatRequest={formatRequest}
                      extensions={editorExtensions}
                      hidden={!!reviewFile}
                      readOnly={
                        locked ||
                        !!reviewFile ||
                        (!!originalArchive && activeFile === "entry.tsx") ||
                        /\.(?:png|webp)$/.test(activeFile)
                      }
                      selection={
                        searchSelection?.path === activeFile
                          ? searchSelection
                          : undefined
                      }
                      onSearch={openSearch}
                      onError={setEditorError}
                      fetchCompletion={async (prefix, suffix, signal) => {
                        try {
                          const result = await apiClient.post<{
                            completion: string;
                          }>(
                            "/api/assistant/plugin-completion",
                            {
                              tenantId,
                              ...(provider === "companion-runner"
                                ? { provider }
                                : {}),
                              filename: "entry.tsx",
                              prefix,
                              suffix,
                            },
                            { signal },
                          );
                          return result.completion?.trim()
                            ? result.completion
                            : null;
                        } catch {
                          return null;
                        }
                      }}
                      onChange={(path, value) => {
                        setUndo(null);
                        if (path.startsWith("src/") && originalArchive) {
                          replaceFiles({
                            ...files,
                            "original-source.json": JSON.stringify({
                              ...originalFiles,
                              [path.slice(4)]: value,
                            }),
                          });
                        } else if (Object.hasOwn(files, path)) {
                          replaceFiles({ ...files, [path]: value });
                        }
                      }}
                    />
                  )}
                  {!extensionsStarted && (
                    <>
                      {visitedFiles
                        .filter(
                          (name) => !originalArchive || name !== "entry.tsx",
                        )
                        .map((name) => (
                          <div
                            className="plugin-ide-editor-document"
                            key={name}
                            hidden={
                              selected !== name ||
                              !!reviewFile ||
                              !!selectedOriginal
                            }
                          >
                            <MonacoCodeEditor
                              value={files[name] ?? ""}
                              onChange={(value) => {
                                setUndo(null);
                                replaceFiles({ ...files, [name]: value });
                              }}
                              language={
                                name === "entry.tsx" ? "typescript" : "json"
                              }
                              ariaLabel={name}
                              selection={
                                searchSelection?.path === name
                                  ? searchSelection
                                  : undefined
                              }
                              inlineCompletion={
                                name === "entry.tsx"
                                  ? {
                                      filename: "entry.tsx",
                                      fetchCompletion: async (
                                        prefix,
                                        suffix,
                                        signal,
                                      ) => {
                                        try {
                                          const result = await apiClient.post<{
                                            completion: string;
                                          }>(
                                            "/api/assistant/plugin-completion",
                                            {
                                              tenantId,
                                              ...(provider ===
                                              "companion-runner"
                                                ? { provider }
                                                : {}),
                                              filename: "entry.tsx",
                                              prefix,
                                              suffix,
                                            },
                                            { signal },
                                          );
                                          return result.completion?.trim()
                                            ? result.completion
                                            : null;
                                        } catch {
                                          // Inline completions are best-effort.
                                          return null;
                                        }
                                      },
                                    }
                                  : undefined
                              }
                              readOnly={
                                locked ||
                                (!!originalArchive && name === "entry.tsx")
                              }
                              contextDeclarations={pluginIdeDeclarations}
                              height={520}
                            />
                          </div>
                        ))}
                      {visitedOriginal
                        .filter((name) => Object.hasOwn(originalFiles, name))
                        .map((name) => (
                          <div
                            key={name}
                            className="plugin-ide-editor-document"
                            hidden={name !== selectedOriginal || !!reviewFile}
                          >
                            <MonacoCodeEditor
                              value={originalFiles[name] ?? ""}
                              onChange={(value) => {
                                setUndo(null);
                                replaceFiles({
                                  ...files,
                                  "original-source.json": JSON.stringify({
                                    ...originalFiles,
                                    [name]: value,
                                  }),
                                });
                              }}
                              language={
                                name.endsWith(".css")
                                  ? "css"
                                  : name.endsWith(".json")
                                    ? "json"
                                    : name.endsWith(".svg")
                                      ? "html"
                                      : /\.(?:js|jsx)$/.test(name)
                                        ? "javascript"
                                        : "typescript"
                              }
                              ariaLabel={name}
                              selection={
                                searchSelection?.path === `src/${name}`
                                  ? searchSelection
                                  : undefined
                              }
                              readOnly={locked || /\.(?:png|webp)$/.test(name)}
                              contextDeclarations={pluginIdeDeclarations}
                              semanticValidation={false}
                              height={520}
                            />
                          </div>
                        ))}
                    </>
                  )}
                  {comparison && (
                    <PluginDiffEditor
                      key={comparison.file}
                      original={comparison.original}
                      modified={comparison.modified}
                      filename={comparison.file}
                      originalLabel={t("currentCode")}
                      modifiedLabel={
                        comparison.version
                          ? t("revisionNumber", { version: comparison.version })
                          : t("proposedCode")
                      }
                    />
                  )}
                </div>
              </section>
              <section
                id={`${panelId}-preview`}
                role="tabpanel"
                aria-labelledby={`${panelId}-preview-tab`}
                className="plugin-ide-preview"
                hidden={pane !== "preview"}
                aria-label={t("preview")}
              >
                {preview?.inspection && (
                  <div className="plugin-ide-preview-target plugin-visual-mode">
                    <span>
                      {visualT(
                        preview.inspection.previous
                          ? "editingProposal"
                          : "editingDraft",
                      )}
                    </span>
                    <PreviewSizePicker
                      width={viewport}
                      onChange={resizePreview}
                      disabled={locked}
                    />
                    <button type="button" disabled={locked} onClick={tryLatest}>
                      <X />
                      {visualT("exit")}
                    </button>
                  </div>
                )}
                {preview &&
                  !preview.inspection &&
                  preview.target !== "draft" && (
                    <div className="plugin-ide-preview-target">
                      <span>
                        {preview.target === "proposal"
                          ? t("testingProposal")
                          : t("testingRevision", { version: preview.target })}
                      </span>
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => void runPreview()}
                      >
                        {t("previewDraft")}
                      </button>
                      {preview.target === "proposal" &&
                        (!wide || !chatOpen) && (
                          <button
                            type="button"
                            disabled={locked || !proposalCanApply}
                            onClick={() => void applyProposal()}
                          >
                            {visualT("applyPreview")}
                          </button>
                        )}
                      {(!wide ||
                        (preview.target === "proposal"
                          ? !chatOpen
                          : !explorerOpen || sidebarView !== "history")) && (
                        <button
                          type="button"
                          onClick={
                            preview.target === "proposal"
                              ? openChat
                              : openHistory
                          }
                        >
                          {t(
                            preview.target === "proposal"
                              ? "seeProposal"
                              : "backToHistory",
                          )}
                        </button>
                      )}
                    </div>
                  )}
                {preview && !preview.inspection && (
                  <div className="plugin-ide-preview-tools">
                    {historical ? (
                      <span>{visualT("readOnlyHistory")}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={editVisually}
                      >
                        <MousePointer2 />
                        {visualT(proposal ? "editProposal" : "pick")}
                      </button>
                    )}
                    <PreviewSizePicker
                      width={viewport}
                      onChange={resizePreview}
                      disabled={locked}
                    />
                    <PluginVerification
                      key={preview.session}
                      preview={preview}
                      locked={locked}
                      onRun={() =>
                        void runPreview(preview.source, preview.target)
                      }
                      onGenerate={
                        historical ||
                        preview.source !== (proposal?.files ?? files)
                          ? undefined
                          : preview.testTargets?.length
                            ? () =>
                                requestRunner(
                                  undefined,
                                  undefined,
                                  preview.testTargets,
                                )
                            : null
                      }
                      onRepair={
                        !historical &&
                        preview.source === (proposal?.files ?? files)
                          ? () =>
                              requestRunner(
                                undefined,
                                failedPreviewDiagnostic(preview),
                              )
                          : undefined
                      }
                      onOpenTests={
                        historical
                          ? undefined
                          : () => {
                              const testChanges =
                                preview.target === "proposal" &&
                                changedFiles.find(
                                  (change) => change.file === "preview.json",
                                );
                              if (testChanges) openComparison(testChanges);
                              else openFile("preview.json");
                            }
                      }
                    />
                  </div>
                )}
                {preview ? (
                  <div className="plugin-ide-preview-stage">
                    <PreviewViewport width={viewport}>
                      <iframe
                        ref={frame}
                        key={preview.session}
                        title={t("frame")}
                        sandbox="allow-scripts"
                        referrerPolicy="no-referrer"
                        onLoad={() =>
                          frame.current?.contentWindow?.postMessage(
                            {
                              type: "savia-plugin-ide-theme",
                              session: preview.session,
                              theme: readPluginIdeTheme(
                                surface.current ?? document.documentElement,
                              ),
                            },
                            "*",
                          )
                        }
                        srcDoc={preview.document}
                        className="plugin-ide-frame"
                      />
                    </PreviewViewport>
                    {preview.inspection && (
                      <PluginVisualInspector
                        key={"inspector-" + preview.session}
                        frame={frame}
                        session={preview.session}
                        draft={files}
                        source={preview.inspection.source}
                        targets={preview.inspection.targets}
                        ready={preview.state === "ready"}
                        locked={!!busy || generating}
                        preparing={visualStatus}
                        onPreparing={setVisualStatus}
                        layoutChanged={
                          preview.inspection.initialIndex !== undefined
                        }
                        initialIndex={preview.inspection.initialIndex}
                        onReset={() => {
                          if (
                            currentPreview.current?.session !==
                              preview.session ||
                            !preview.inspection
                          )
                            return;
                          const { previous } = preview.inspection;
                          setProposal(previous);
                          setVisualStatus(null);
                          void runPreview(
                            previous?.files ?? files,
                            previous ? "proposal" : "draft",
                            true,
                            false,
                            { previous, base: previous },
                          );
                        }}
                        onStage={(candidate, nextIndex) => {
                          if (
                            currentPreview.current?.session !==
                              preview.session ||
                            !preview.inspection
                          )
                            return;
                          setRunnerFocus(null);
                          setComparison(null);
                          const next: Proposal | null = !candidate
                            ? preview.inspection.base
                            : candidate.patch.edits.length
                              ? {
                                  message: visualT("pending"),
                                  visual: true,
                                  provider,
                                  ...candidate,
                                }
                              : null;
                          setProposal(next);
                          // Structural edits invalidate all source offsets. Re-inspect the
                          // cumulative proposal, retaining the pre-session discard point.
                          if (nextIndex !== undefined) {
                            void runPreview(
                              next?.files ?? files,
                              next ? "proposal" : "draft",
                              true,
                              false,
                              {
                                previous: preview.inspection.previous,
                                base: next,
                                initialIndex: nextIndex,
                              },
                            );
                          }
                        }}
                        onTry={tryLatest}
                        onAsk={(target) => requestRunner(target)}
                        onSource={(target) => {
                          const path = target?.file ?? activeFile;
                          const changed = changedFiles.find(
                            (change) => change.file === path,
                          );
                          if (changed) openComparison(changed);
                          else if (target)
                            openSearchMatch({
                              path,
                              lineNumber: target.line,
                              column: 1,
                              endColumn: 1,
                              lineText: "",
                            });
                          else openFile(path);
                        }}
                      />
                    )}
                  </div>
                ) : (
                  <div className="plugin-ide-preview-empty">
                    <Play />
                    <h3>{t("previewTitle")}</h3>
                    <p>{t(compiling ? "compiling" : "empty")}</p>
                    {!compiling && (
                      <Button
                        variant="outline"
                        disabled={!!busy || visualPreparing}
                        onClick={tryLatest}
                      >
                        {t("tryPreview")}
                      </Button>
                    )}
                  </div>
                )}
                <details className="plugin-ide-console" open={logs.length > 0}>
                  <summary>
                    {t("console")} ({logs.length}){" "}
                    <span>
                      {previewPassed(preview) && !preview?.inspection
                        ? t("ready")
                        : ""}
                    </span>
                  </summary>
                  <pre>{logs.join("\n") || t("noLogs")}</pre>
                </details>
              </section>
            </div>
          </Allotment.Pane>
          <Allotment.Pane
            preferredSize={320}
            minSize={wide ? 270 : 0}
            maxSize={wide ? 560 : Infinity}
            visible={wide ? chatOpen : pane === "chat"}
          >
            <aside className="plugin-ide-chat" aria-label={t("chat")}>
              <h3 className="plugin-ide-panel-title">
                <Bot />
                {t("chat")}
                <span role="status">
                  {runner
                    ? runnerAvailable === true
                      ? t("runnerReady")
                      : runnerAvailable === false
                        ? t("runnerNotDetected")
                        : t("runnerLabel")
                    : t("aiModel")}
                </span>
              </h3>
              <div
                ref={conversation}
                className="plugin-ide-conversation"
                role="log"
                aria-label={t("conversation")}
                aria-live="polite"
                aria-busy={generating}
              >
                {!history.length && !proposal && !focus && (
                  <div className="plugin-ide-chat-welcome">
                    <h4>{t("welcome")}</h4>
                    <p>
                      {t(
                        originalArchive
                          ? runner
                            ? "sourceRunnerHint"
                            : "sourceChatHint"
                          : runner
                            ? "runnerWelcome"
                            : "welcomeHint",
                      )}
                    </p>
                    {!originalArchive && (
                      <div className="plugin-ide-suggestions">
                        {["suggestTasks", "suggestDashboard"].map((key) => (
                          <button
                            key={key}
                            onClick={() => {
                              setPrompt(t(key as "suggestTasks"));
                              document
                                .getElementById("plugin-ide-prompt")
                                ?.focus();
                            }}
                          >
                            {t(key as "suggestTasks")}
                            <ArrowUp />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {history.map((item, index) => (
                  <article
                    key={index}
                    className={`plugin-ide-message plugin-ide-message-${item.role}`}
                  >
                    <span className="plugin-ide-message-author">
                      {item.role === "user" ? t("you") : t("assistant")}
                    </span>
                    {item.role === "assistant" ? (
                      <AssistantMarkdown text={item.content} />
                    ) : (
                      <p>{item.content}</p>
                    )}
                    {item.role === "assistant" && item.usage && (
                      <p
                        className="plugin-ide-usage"
                        title={t("tokenUsage")}
                        aria-label={t("tokenUsage")}
                      >
                        <span aria-hidden="true">
                          ↑{formatTokens(item.usage.input)}
                        </span>{" "}
                        <span aria-hidden="true">
                          ↓{formatTokens(item.usage.output)}
                        </span>
                      </p>
                    )}
                  </article>
                ))}
                {queue.map((item, index) => (
                  <article
                    key={`queued-${index}`}
                    className="plugin-ide-message plugin-ide-message-user"
                  >
                    <span className="plugin-ide-message-author">
                      {t("you")} · {t("queued")}
                    </span>
                    <p>{item}</p>
                    <button
                      type="button"
                      className="plugin-ide-queue-remove"
                      aria-label={`${t("removeQueued")} ${item.slice(0, 80)}`}
                      onClick={() => removeQueued(index)}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </article>
                ))}
                {generating && !!streamingMessage && (
                  <article className="plugin-ide-message plugin-ide-message-assistant">
                    <span className="plugin-ide-message-author">
                      {t("assistant")}
                    </span>
                    <AssistantMarkdown text={streamingMessage} />
                  </article>
                )}
                {generating && (
                  <p className="plugin-ide-generating" role="status">
                    <LoaderCircle />
                    {t("generating")}
                    <span aria-hidden="true">
                      {t("elapsedSeconds", { seconds: generationSeconds })}
                    </span>
                    <span
                      className="plugin-ide-usage"
                      title={t("tokenUsage")}
                      aria-label={t("tokenUsage")}
                    >
                      {liveUsage ? (
                        <>
                          <span aria-hidden="true">
                            ↑{formatTokens(liveUsage.input)}
                          </span>{" "}
                          <span aria-hidden="true">
                            ↓{formatTokens(liveUsage.output)}
                          </span>
                        </>
                      ) : (
                        <span aria-hidden="true">
                          ↑~{formatTokens(estimatedInput)}
                        </span>
                      )}
                    </span>
                  </p>
                )}
                {chatError && (
                  <div className="plugin-ide-chat-error" role="alert">
                    <p style={{ whiteSpace: "pre-line" }}>{chatError}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={locked}
                      onClick={() => void generate(lastPrompt)}
                    >
                      {t("retry")}
                    </Button>
                  </div>
                )}
                {proposal && (
                  <section
                    className="plugin-ide-proposal"
                    aria-label={t("proposed")}
                  >
                    <h4>
                      {t("proposed")} <span>{changedFiles.length}</span>
                    </h4>
                    {proposal.visual && (
                      <p className="plugin-visual-origin">
                        {visualT("pending")}
                      </p>
                    )}
                    {!changedFiles.length ? (
                      <p className="plugin-visual-origin">
                        {visualT("noChanges")}
                      </p>
                    ) : (
                      proposalDiff && (
                        <div className="plugin-visual-origin plugin-visual-actions">
                          <span>
                            {visualT("diffSize", {
                              bytes: proposalBytes.toLocaleString(locale),
                            })}
                          </span>
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => {
                              try {
                                downloadJson(
                                  "savia-plugin-diff.json",
                                  proposalDiff,
                                );
                              } catch (reason) {
                                setError(message(reason));
                              }
                            }}
                          >
                            <Download />
                            {visualT("download")}
                          </button>
                        </div>
                      )
                    )}
                    {changedFiles.map((change) => (
                      <button
                        className="plugin-ide-change-file"
                        key={change.file}
                        title={change.file}
                        aria-label={`${change.file} ${t(change.binary ? "binaryChange" : "review")}`}
                        disabled={change.binary}
                        onClick={() => openComparison(change)}
                      >
                        <FileCode2 />
                        <span>{change.file}</span>
                        <span>
                          {t(change.binary ? "binaryChange" : "review")}
                        </span>
                      </button>
                    ))}
                    {!proposalCanApply && changedFiles.length > 0 && (
                      <p className="plugin-visual-origin">
                        {visualT("checkRequired")}
                      </p>
                    )}
                    <div className="plugin-ide-proposal-actions">
                      <Button
                        size="sm"
                        disabled={locked || !proposalCanApply}
                        onClick={() => void applyProposal()}
                      >
                        {t("apply")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={locked || !changedFiles.length}
                        onClick={() =>
                          void runPreview(proposal.files, "proposal")
                        }
                      >
                        <Play />
                        {t("previewProposal")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={locked}
                        onClick={discardProposal}
                      >
                        {t("discard")}
                      </Button>
                    </div>
                  </section>
                )}
              </div>
              <div className="plugin-ide-compose-area">
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void generate();
                  }}
                  className="plugin-ide-prompt"
                >
                  <label htmlFor="plugin-ide-prompt" className="sr-only">
                    {t("prompt")}
                  </label>
                  {focus && (
                    <div className="plugin-visual-focus">
                      <span title={focus.file}>
                        {focus.testTargets
                          ? visualT("generateFocus")
                          : focus.diagnostic
                            ? visualT("checksFailed")
                            : visualT("focus")}{" "}
                        · {focus.file.split("/").at(-1)}
                        {focus.selection &&
                          " · " +
                            (focus.selection.property ?? focus.selection.tag) +
                            " L" +
                            focus.selection.line}
                      </span>
                      <button
                        type="button"
                        aria-label={visualT("removeFocus")}
                        disabled={locked}
                        onClick={() => setRunnerFocus(null)}
                      >
                        <X />
                      </button>
                    </div>
                  )}
                  <Textarea
                    ref={composer}
                    id="plugin-ide-prompt"
                    value={prompt}
                    maxLength={8000}
                    rows={3}
                    disabled={!!busy || !canPrompt}
                    placeholder={
                      generating
                        ? t("queuePlaceholder")
                        : focus?.selection
                          ? visualT("focusedPrompt")
                          : t("placeholder")
                    }
                    onChange={(event) => setPrompt(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void generate();
                      }
                    }}
                  />
                  <div className="plugin-ide-compose-tools">
                    <span title={selectedOriginal ?? t("projectContext")}>
                      <Files />
                      {originalArchive && runner
                        ? (selectedOriginal?.split("/").at(-1) ??
                          t("chooseSource"))
                        : t("projectContext")}
                    </span>
                    <label className="inline-flex items-center gap-2 text-xs">
                      <span className="sr-only">{t("aiProvider")}</span>
                      <select
                        className="min-w-0 rounded-md border border-input bg-background px-2 py-1 text-foreground"
                        value={provider}
                        disabled={generating || !!busy}
                        onChange={(event) => {
                          setRunnerFocus(null);
                          setProvider(
                            event.target.value === "companion-runner"
                              ? "companion-runner"
                              : "openrouter",
                          );
                        }}
                      >
                        <option value="openrouter">
                          {t("aiProviderOpenRouter")}
                        </option>
                        <option value="companion-runner">
                          {t("aiProviderCompanion")}
                        </option>
                      </select>
                    </label>
                    {generating && (
                      <Button
                        type="button"
                        size="icon"
                        variant="outline"
                        aria-label={t("cancel")}
                        onClick={() => {
                          operation.current++;
                          controller.current?.abort();
                          setStreamingMessage("");
                          setLiveUsage(null);
                          setPrompt(lastPrompt);
                          const next = shiftQueue();
                          setGenerating(Boolean(next));
                          if (next) void runGeneration(next);
                        }}
                      >
                        <Square />
                      </Button>
                    )}
                    <Button
                      type="submit"
                      size="icon"
                      disabled={!!busy || !canPrompt || !prompt.trim()}
                      aria-label={generating ? t("queueSend") : t("send")}
                      title={generating ? t("queueSend") : undefined}
                    >
                      <ArrowUp />
                    </Button>
                  </div>
                </form>
                <p className="plugin-ide-hint">
                  {proposal?.visual && !focus
                    ? visualT("proposalHint")
                    : t(
                        runner && runnerAvailable === false
                          ? "runnerOffline"
                          : originalArchive && history.length
                            ? !runner
                              ? "sourceChatHint"
                              : canPrompt
                                ? "sourceRunnerHint"
                                : "chooseSource"
                            : "aiHint",
                      )}
                </p>
              </div>
            </aside>
          </Allotment.Pane>
        </Allotment>
        {preview?.verification?.state === "running" && (
          <iframe
            ref={checkFrame}
            key={preview.verification.session}
            title={visualT("checkingFrame")}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            aria-hidden="true"
            inert
            tabIndex={-1}
            className="plugin-ide-check-frame"
            style={viewport ? { width: viewport, maxWidth: "none" } : undefined}
            srcDoc={preview.verification.document}
          />
        )}
      </div>
      <footer className="plugin-ide-statusbar">
        <span role="status">
          {visualStatus
            ? visualT(visualStatus === "staging" ? "staging" : "reviewText")
            : (saveStatus ?? t("draft"))}
        </span>
        <span>
          {(selectedOriginal ?? selected).endsWith(".json")
            ? t("jsonLanguage")
            : (selectedOriginal ?? selected).endsWith(".css")
              ? t("cssLanguage")
              : (selectedOriginal ?? selected).endsWith(".svg")
                ? t("svgLanguage")
                : /\.(?:js|jsx)$/.test(selectedOriginal ?? selected)
                  ? t("javascriptLanguage")
                  : (selectedOriginal ?? selected).endsWith(".ts")
                    ? t("typescriptSourceLanguage")
                    : t("typescriptLanguage")}
        </span>
        {undo && (
          <button
            disabled={locked}
            onClick={() => {
              replaceFiles(undo.files);
              setUndo(null);
            }}
          >
            <Undo2 />
            {undo.visual ? visualT("undo") : t("undo")}
          </button>
        )}
      </footer>
    </section>
  );
}
