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
import { pluginAuthoringResultSchema } from "@savia/studio-shared/plugin-authoring";
import "./plugin-ide.css";

import type { ProjectDraft } from "./plugin-project-session";

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  usage?: { input: number; output: number };
};
type Proposal = { message: string; files: IdeFiles };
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
type Preview = {
  document: string;
  session: string;
  snapshot: string;
  entryJs: string;
  state: "loading" | "ready" | "error";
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
  initialEditorExtensions?: string[];
  onDraftChange?: (draft: ProjectDraft) => void;
  canPublishShared?: boolean;
  onClose: () => void | Promise<void>;
  onPublished: () => void | Promise<unknown>;
}) {
  const t = useMessages(pluginIdeMessages);
  const vscodeT = useMessages(pluginVscodeGuideMessages);
  const panelId = useId();
  const [wide, setWide] = useState(false);
  const [pane, setPane] = useState<
    "files" | "search" | "extensions" | "chat" | "code" | "preview"
  >("code");
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [chatOpen, setChatOpen] = useState(false);
  const [fileFilter, setFileFilter] = useState("");
  const [sidebarView, setSidebarView] = useState<
    "files" | "search" | "extensions"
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
  const [reviewFile, setReviewFile] = useState<keyof IdeFiles | null>(null);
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
  const [provider, setProvider] = useState<"openrouter" | "companion-runner">(
    "openrouter",
  );
  const [history, setHistory] = useState<ChatMessage[]>(initialHistory ?? []);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [undo, setUndo] = useState<IdeFiles | null>(null);
  const [busy, setBusy] = useState<
    "compile" | "publish" | "activate" | "import" | "close" | null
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
  const locked = generating || !!busy;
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
  const [preview, setPreview] = useState<Preview | null>(null);
  const currentPreview = useRef(preview);
  function updatePreview(next: Preview | null) {
    currentPreview.current = next;
    setPreview(next);
  }
  const previewTimeoutText = t("timeout");
  const previewTimeoutMessage = useRef(previewTimeoutText);
  previewTimeoutMessage.current = previewTimeoutText;
  const previewCompilation = useRef<{ revision: string } | null>(null);
  const [published, setPublished] = useState<{
    id: string;
    version: string;
    snapshot: string;
    destination: "tenant" | "shared";
    activated: boolean;
  } | null>(null);
  useEffect(() => {
    draftCallback.current?.({
      files,
      editorExtensions,
      installedEditorExtensions:
        extensionRollback.current?.draftReferences ?? installedEditorExtensions,
      history: history.slice(-10).map((item) => ({
        role: item.role,
        content: item.content.slice(0, 4000),
      })),
    });
  }, [files, history, editorExtensions, installedEditorExtensions]);
  const extensionSessionActive = useRef(true);
  const latestExtensionDraft = useRef<ProjectDraft>({
    files,
    editorExtensions,
    history,
  });
  latestExtensionDraft.current = {
    files,
    editorExtensions,
    history: history.slice(-10).map((item) => ({
      role: item.role,
      content: item.content.slice(0, 4000),
    })),
  };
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
      files,
      editorExtensions,
      installedEditorExtensions: next,
      history: history.slice(-10).map((item) => ({
        role: item.role,
        content: item.content.slice(0, 4000),
      })),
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
      snapshot !== savedSnapshot.current &&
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
  useEffect(() => {
    if (!surface.current) return;
    const update = () =>
      setWide(surface.current!.getBoundingClientRect().width >= 600);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(surface.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = conversation.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [history, generating, proposal, chatError, streamingMessage, queue]);
  function openFile(name: string) {
    setSearchSelection(null);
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
    setReviewFile(null);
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
    };
  }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (
        !draftCallback.current &&
        currentSnapshot.current !== savedSnapshot.current
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);
  useLayoutEffect(() => {
    if (!preview) return;
    const session = preview.session;
    const timer = window.setTimeout(() => {
      const current = currentPreview.current;
      if (current?.session !== session || current.state !== "loading") return;
      updatePreview(null);
      setError(previewTimeoutMessage.current);
    }, 15000);
    const receive = (event: MessageEvent) => {
      const current = currentPreview.current;
      if (
        current?.session !== session ||
        event.source !== frame.current?.contentWindow ||
        event.data?.type !== "savia-plugin-ide" ||
        event.data.session !== session
      )
        return;
      const { kind, message: detail } = event.data;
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
    };
  }, [preview?.session]);

  function stopPreview() {
    if (previewCompilation.current) {
      previewCompilation.current = null;
      setBusy((current) => (current === "compile" ? null : current));
      setPane((current) => (current === "preview" ? "code" : current));
    }
    updatePreview(null);
  }

  function replaceFiles(next: IdeFiles) {
    stopPreview();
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
    setReviewFile(null);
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
  async function generate(input = prompt) {
    const requestPrompt = input.trim();
    if (!requestPrompt || busy || originalArchive) return;
    if (generating) {
      if (enqueuePrompt(requestPrompt) && input === prompt) setPrompt("");
      return;
    }
    if (input === prompt) setPrompt("");
    await runGeneration(requestPrompt);
  }
  async function runGeneration(
    requestPrompt: string,
    context?: { history: ChatMessage[]; files: IdeFiles },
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
    const baseFiles = context?.files ?? proposal?.files ?? files;
    const { "original-source.json": originalSource, ...authoringFiles } =
      baseFiles;
    setLastPrompt(requestPrompt);
    setChatError("");
    setHistory(
      [...priorHistory, { role: "user", content: requestPrompt }].slice(
        -10,
      ) as ChatMessage[],
    );
    setReviewFile(null);
    setGenerating(true);
    setStreamingMessage("");
    setLiveUsage(null);
    setEstimatedInput(
      Math.ceil(
        (requestPrompt.length + JSON.stringify(authoringFiles).length) / 4,
      ),
    );
    setError("");
    let streamedText = "";
    let usage: { input: number; output: number } | null = null;
    let succeeded = false;
    let successfulContext: { history: ChatMessage[]; files: IdeFiles } | null =
      null;
    try {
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
              files: authoringFiles,
              history: priorHistory.slice(-10).map((item) => ({
                role: item.role,
                content: item.content.slice(0, 4000),
              })),
              diagnostics: [error, ...logs]
                .filter(Boolean)
                .join("\n")
                .slice(-8000),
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
      const proposedFiles = {
        ...pluginAuthoringResultSchema.parse(result).files,
        ...(originalSource ? { "original-source.json": originalSource } : {}),
      };
      setProposal({ message: result.message, files: proposedFiles });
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
      successfulContext = { history: nextHistory, files: proposedFiles };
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
      PLUGIN_AUTHORING_TIMEOUT: "generationTimeout",
      PLUGIN_AUTHORING_INVALID_OUTPUT: "generationInvalid",
      PLUGIN_AUTHORING_PROVIDER_AUTH_FAILED: "generationAuth",
      PLUGIN_AUTHORING_RATE_LIMITED: "generationQuota",
      PLUGIN_AUTHORING_PROVIDER_REQUEST_REJECTED: "generationRejected",
      PLUGIN_AUTHORING_NOT_CONFIGURED: "generationNotConfigured",
      PLUGIN_AUTHORING_METADATA_UNAVAILABLE: "generationMetadataUnavailable",
      PLUGIN_AUTHORING_UNAVAILABLE: "generationUnavailable",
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
  async function runPreview() {
    setPane("preview");
    if (busy || previewCompilation.current) return;
    const attempt = { revision: snapshot };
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
      const compiled = await compilePluginProject(files);
      if (!isCurrent()) return;
      const session = crypto.randomUUID();
      updatePreview({
        document: createPluginPreviewDocument(
          compiled.entryJs,
          compiled.fixtures,
          compiled.store,
          session,
          locale,
          readPluginIdeTheme(surface.current ?? document.documentElement),
        ),
        session,
        snapshot: attempt.revision,
        entryJs: compiled.entryJs,
        state: "loading",
      });
    } catch (reason) {
      if (isCurrent()) setError(message(reason));
    } finally {
      if (active.current && previewCompilation.current === attempt) {
        previewCompilation.current = null;
        setBusy(null);
      }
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
    if (locked || preview?.state !== "ready" || preview.snapshot !== snapshot)
      return;
    const revision = snapshot;
    setBusy("publish");
    setError("");
    try {
      const artifact = await packagePluginProject(files);
      if (!active.current) return;
      if (
        currentSnapshot.current !== revision ||
        artifact.entryJs !== preview.entryJs ||
        currentPreview.current?.session !== preview.session ||
        currentPreview.current?.state !== "ready"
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
      const url = URL.createObjectURL(
        new Blob([serializePluginProject(files)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "savia-plugin-project.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  const changedFiles = proposal
    ? (Object.keys(files) as (keyof IdeFiles)[]).filter(
        (name) => files[name] !== proposal.files[name],
      )
    : [];
  const canPublish =
    !locked &&
    preview?.state === "ready" &&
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
            disabled={!!busy && !compiling}
            aria-label={t(compiling ? "stop" : "run")}
            onClick={compiling ? stopPreview : () => void runPreview()}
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
          {t("files")}
        </button>
        <button
          type="button"
          title={t("searchShortcut")}
          aria-pressed={
            wide ? explorerOpen && sidebarView === "search" : pane === "search"
          }
          onClick={openSearch}
        >
          <Search />
          {t("search")}
        </button>
        <button
          type="button"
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
          {t("editorExtensions")}
        </button>
        <button
          type="button"
          aria-pressed={pane === "code"}
          onClick={() => {
            setPane("code");
            setReviewFile(null);
          }}
        >
          <Code2 />
          {t("codeTab")}
        </button>
        <button
          type="button"
          aria-pressed={pane === "preview"}
          onClick={() => setPane("preview")}
        >
          <Eye />
          {t("preview")}
        </button>
        <button
          type="button"
          className="plugin-ide-chat-toggle"
          aria-pressed={wide ? chatOpen : pane === "chat"}
          onClick={() => (wide ? setChatOpen(!chatOpen) : setPane("chat"))}
        >
          <MessageSquare />
          {t("chatTab")}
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
                : pane === "files" || pane === "search" || pane === "extensions"
            }
          >
            <aside
              className="plugin-ide-explorer"
              aria-label={t(
                sidebarView === "extensions"
                  ? "editorExtensions"
                  : sidebarView === "search"
                    ? "search"
                    : "files",
              )}
            >
              {sidebarView === "extensions" ? (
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
                {reviewFile && proposal && (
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
                  selectedOriginal
                    ? `${panelId}-src/${selectedOriginal}`
                    : `${panelId}-${reviewFile ? "review" : selected}`
                }
                className="plugin-ide-code"
                hidden={pane === "preview"}
                aria-label={t("codeTab")}
              >
                <div className="plugin-ide-breadcrumb">
                  <span>{projectName}</span>
                  <span>/</span>
                  <span title={selectedOriginal ?? reviewFile ?? selected}>
                    {selectedOriginal ?? reviewFile ?? selected}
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
                  {selectedOriginal && <span>{t("originalSource")}</span>}
                  {reviewFile && <span>{t("proposed")}</span>}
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
                  {reviewFile && proposal && (
                    <PluginDiffEditor
                      key={reviewFile}
                      original={files[reviewFile] ?? ""}
                      modified={proposal.files[reviewFile] ?? ""}
                      filename={reviewFile}
                      originalLabel={t("currentCode")}
                      modifiedLabel={t("proposedCode")}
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
                {preview ? (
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
                ) : (
                  <div className="plugin-ide-preview-empty">
                    <Play />
                    <h3>{t("previewTitle")}</h3>
                    <p>{t(compiling ? "compiling" : "empty")}</p>
                    {!compiling && (
                      <Button
                        variant="outline"
                        disabled={!!busy}
                        onClick={() => void runPreview()}
                      >
                        {t("tryPreview")}
                      </Button>
                    )}
                  </div>
                )}
                <details className="plugin-ide-console" open={logs.length > 0}>
                  <summary>
                    {t("console")} ({logs.length}){" "}
                    <span>{preview?.state === "ready" ? t("ready") : ""}</span>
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
                <span>{t("aiModel")}</span>
              </h3>
              <div
                ref={conversation}
                className="plugin-ide-conversation"
                role="log"
                aria-label={t("conversation")}
                aria-live="polite"
                aria-busy={generating}
              >
                {!history.length && (
                  <div className="plugin-ide-chat-welcome">
                    <h4>{t("welcome")}</h4>
                    <p>
                      {t(originalArchive ? "sourceChatHint" : "welcomeHint")}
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
                    {changedFiles.map((name) => (
                      <button
                        className="plugin-ide-change-file"
                        key={name}
                        onClick={() => {
                          setReviewFile(name);
                          setSelectedOriginal(null);
                          setPane("code");
                        }}
                      >
                        <FileCode2 />
                        <span>{name}</span>
                        <span>{t("review")}</span>
                      </button>
                    ))}
                    <div className="plugin-ide-proposal-actions">
                      <Button
                        size="sm"
                        disabled={locked || !changedFiles.length}
                        onClick={() => {
                          setUndo(files);
                          replaceFiles(proposal.files);
                          setPane("code");
                        }}
                      >
                        {t("apply")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={locked}
                        onClick={() => {
                          setProposal(null);
                          setReviewFile(null);
                        }}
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
                  <Textarea
                    id="plugin-ide-prompt"
                    value={prompt}
                    maxLength={8000}
                    rows={3}
                    disabled={!!busy || !!originalArchive}
                    placeholder={
                      generating ? t("queuePlaceholder") : t("placeholder")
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
                    <span>
                      <Files />
                      {t("projectContext")}
                    </span>
                    <label className="inline-flex items-center gap-2 text-xs">
                      <span className="sr-only">{t("aiProvider")}</span>
                      <select
                        className="min-w-0 rounded-md border border-input bg-background px-2 py-1 text-foreground"
                        value={provider}
                        disabled={generating || !!busy}
                        onChange={(event) =>
                          setProvider(
                            event.target.value === "companion-runner"
                              ? "companion-runner"
                              : "openrouter",
                          )
                        }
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
                      disabled={!!busy || !!originalArchive || !prompt.trim()}
                      aria-label={generating ? t("queueSend") : t("send")}
                      title={generating ? t("queueSend") : undefined}
                    >
                      <ArrowUp />
                    </Button>
                  </div>
                </form>
                <p className="plugin-ide-hint">{t("aiHint")}</p>
              </div>
            </aside>
          </Allotment.Pane>
        </Allotment>
      </div>
      <footer className="plugin-ide-statusbar">
        <span role="status">{saveStatus ?? t("draft")}</span>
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
              replaceFiles(undo);
              setUndo(null);
            }}
          >
            <Undo2 />
            {t("undo")}
          </button>
        )}
      </footer>
    </section>
  );
}
