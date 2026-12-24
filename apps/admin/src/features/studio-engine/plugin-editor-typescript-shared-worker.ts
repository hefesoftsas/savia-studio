import { loadMonaco, type MonacoModule } from "./monaco";
import { pluginIdeDeclarations } from "./plugin-ide-declarations";

type CompleteRequest = {
  id: number;
  files: Readonly<Record<string, string>>;
  path: string;
  offset: number;
};

type WorkerResponse =
  | {
      id: number;
      entries: {
        name: string;
        kind: string;
        insertText?: string;
        sortText: string;
      }[];
    }
  | { id: number; error: string };

function normalizePath(path: string) {
  const segments: string[] = [];
  for (const segment of path.replaceAll("\\", "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  if (segments[0] === "workspace") segments.shift();
  return `/workspace/${segments.join("/")}`;
}

function languageFor(path: string) {
  // Standalone Monaco activates these two language IDs. The TypeScript
  // worker reads the original URI extension to parse JSX and TSX.
  return /\.jsx?$/i.test(path) ? "javascript" : "typescript";
}

type MonacoModel = ReturnType<MonacoModule["editor"]["createModel"]>;

/**
 * Serves the same small request/response contract as a Worker while reusing
 * Monaco's already-built TypeScript worker. The plugin editor and normal
 * Monaco editors therefore share one TypeScript runtime bundle.
 */
export default class PluginEditorTypeScriptSharedWorker extends EventTarget {
  private alive = true;
  private modelMap = new Map<string, MonacoModel>();
  private setup?: Promise<MonacoModule>;
  private ambient: { dispose(): void }[] = [];

  postMessage(request: CompleteRequest) {
    if (!this.alive) return;
    void this.complete(request).then((response) => {
      if (this.alive)
        this.dispatchEvent(new MessageEvent("message", { data: response }));
    });
  }

  terminate() {
    this.alive = false;
    for (const library of this.ambient) library.dispose();
    this.ambient = [];
    for (const model of this.modelMap.values()) model.dispose();
    this.modelMap.clear();
  }

  private monaco() {
    this.setup ??= loadMonaco().then((monaco) => {
      // The iframe may have closed while the editor chunks were loading.
      if (!this.alive) return monaco;
      const compilerOptions = {
        target: monaco.languages.typescript.ScriptTarget.Latest,
        module: monaco.languages.typescript.ModuleKind.ESNext,
        moduleResolution:
          monaco.languages.typescript.ModuleResolutionKind.NodeJs,
        jsx: monaco.languages.typescript.JsxEmit.React,
        allowJs: true,
        noEmit: true,
        strict: true,
      };
      monaco.languages.typescript.typescriptDefaults.setCompilerOptions(
        compilerOptions,
      );
      monaco.languages.typescript.javascriptDefaults.setCompilerOptions(
        compilerOptions,
      );
      this.ambient = [
        monaco.languages.typescript.typescriptDefaults.addExtraLib(
          pluginIdeDeclarations,
          "file:///workspace/savia-globals.d.ts",
        ),
        monaco.languages.typescript.javascriptDefaults.addExtraLib(
          pluginIdeDeclarations,
          "file:///workspace/savia-globals.d.ts",
        ),
      ];
      return monaco;
    });
    return this.setup;
  }

  private async complete(request: CompleteRequest): Promise<WorkerResponse> {
    try {
      const monaco = await this.monaco();
      if (!this.alive) return { id: request.id, entries: [] };

      const next = new Map<string, { path: string; source: string }>();
      for (const [path, source] of Object.entries(request.files)) {
        if (/\.(?:tsx?|jsx?)$/i.test(path)) {
          const normalized = normalizePath(path);
          next.set(normalized, { path, source });
        }
      }
      for (const [uri, model] of this.modelMap) {
        if (next.has(uri)) continue;
        model.dispose();
        this.modelMap.delete(uri);
      }
      for (const [uri, file] of next) {
        const language = languageFor(file.path);
        const existing = this.modelMap.get(uri);
        if (existing) {
          if (existing.getValue() !== file.source)
            existing.setValue(file.source);
          if (existing.getLanguageId() !== language)
            monaco.editor.setModelLanguage(existing, language);
        } else {
          const model = monaco.editor.createModel(
            file.source,
            language,
            monaco.Uri.parse(`file://${uri}`),
          );
          this.modelMap.set(uri, model);
        }
      }

      const target = normalizePath(request.path);
      const model = this.modelMap.get(target);
      if (!model) return { id: request.id, entries: [] };
      const uris = [...this.modelMap.keys()].map((path) =>
        monaco.Uri.parse(`file://${path}`),
      );
      const javascript = model.getLanguageId() === "javascript";
      const getWorker = javascript
        ? monaco.languages.typescript.getJavaScriptWorker
        : monaco.languages.typescript.getTypeScriptWorker;
      const factory = await getWorker().catch(async (error: unknown) => {
        // On a cold start Monaco's onLanguage callback can finish registering
        // the imported mode just after the first lookup. Yield once for it.
        if (
          error !==
          (javascript ? "JavaScript" : "TypeScript") + " not registered!"
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!this.alive) throw error;
        return getWorker();
      });
      if (!this.alive) return { id: request.id, entries: [] };
      const worker = await factory(...uris);
      const completions = await worker.getCompletionsAtPosition(
        model.uri.toString(),
        Math.max(0, Math.min(request.offset, model.getValueLength())),
      );
      return {
        id: request.id,
        entries: (completions?.entries ?? []).map((entry: any) => ({
          name: entry.name,
          kind: entry.kind,
          ...(typeof entry.insertText === "string"
            ? { insertText: entry.insertText }
            : {}),
          sortText: entry.sortText ?? entry.name,
        })),
      };
    } catch (error) {
      return {
        id: request.id,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
