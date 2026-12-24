import { afterEach, expect, it, vi } from "vitest";
import PluginEditorTypeScriptSharedWorker from "../plugin-editor-typescript-shared-worker";

const mocks = vi.hoisted(() => {
  const models = new Map<string, ModelFixture>();
  const syncedUris: string[][] = [];
  const completions = vi.fn(async () => ({
    entries: [
      {
        name: "render",
        kind: "method",
        insertText: "render($0)",
        sortText: "0",
      },
    ],
  }));
  const worker = { getCompletionsAtPosition: completions };
  const getWorker = vi.fn(
    async () =>
      async (...uris: { toString(): string }[]) => {
        syncedUris.push(uris.map((uri) => uri.toString()));
        return worker;
      },
  );
  class ModelFixture {
    disposed = false;
    language: string;
    source: string;
    constructor(
      public uri: { toString(): string },
      source: string,
      language: string,
    ) {
      this.source = source;
      this.language = language;
      models.set(uri.toString(), this);
    }
    getValue = () => this.source;
    getValueLength = () => this.source.length;
    getLanguageId = () => this.language;
    setValue = (source: string) => {
      this.source = source;
    };
    dispose = () => {
      this.disposed = true;
      models.delete(this.uri.toString());
    };
  }
  const addExtraLib = vi.fn(() => ({ dispose: vi.fn() }));
  const monaco = {
    editor: {
      createModel: (
        source: string,
        language: string,
        uri: { toString(): string },
      ) => new ModelFixture(uri, source, language),
      setModelLanguage: (model: ModelFixture, language: string) => {
        model.language = language;
      },
    },
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    languages: {
      typescript: {
        ScriptTarget: { Latest: 99 },
        ModuleKind: { ESNext: 99 },
        ModuleResolutionKind: { NodeJs: 2 },
        JsxEmit: { React: 2 },
        typescriptDefaults: {
          setCompilerOptions: vi.fn(),
          addExtraLib,
        },
        javascriptDefaults: {
          setCompilerOptions: vi.fn(),
          addExtraLib,
        },
        getTypeScriptWorker: vi.fn(getWorker),
        getJavaScriptWorker: vi.fn(getWorker),
      },
    },
  };
  const loadMonaco = vi.fn(async () => monaco);
  return {
    addExtraLib,
    completions,
    languages: monaco.languages.typescript,
    loadMonaco,
    models,
    syncedUris,
  };
});

vi.mock("../monaco", () => ({ loadMonaco: mocks.loadMonaco }));

afterEach(() => {
  for (const model of mocks.models.values()) model.dispose();
  mocks.models.clear();
  mocks.syncedUris.length = 0;
  vi.clearAllMocks();
});

it("uses Monaco's shared TypeScript worker with ambient and current project files", async () => {
  const worker = new PluginEditorTypeScriptSharedWorker();
  const message = new Promise<MessageEvent>((resolve) =>
    worker.addEventListener("message", (event) =>
      resolve(event as MessageEvent),
    ),
  );
  worker.postMessage({
    id: 1,
    files: {
      "main.tsx": "const app = createRoot(document.body);\napp.",
      "shared.ts": "export const enabled = true;",
    },
    path: "main.tsx",
    offset: 44,
  });

  await expect(message).resolves.toMatchObject({
    data: {
      id: 1,
      entries: [
        {
          name: "render",
          kind: "method",
          insertText: "render($0)",
          sortText: "0",
        },
      ],
    },
  });
  expect(mocks.loadMonaco).toHaveBeenCalledTimes(1);
  expect(mocks.addExtraLib).toHaveBeenCalledWith(
    expect.stringContaining("declare const React"),
    "file:///workspace/savia-globals.d.ts",
  );
  expect(mocks.syncedUris).toEqual([
    ["file:///workspace/main.tsx", "file:///workspace/shared.ts"],
  ]);
  expect(mocks.completions).toHaveBeenCalledWith(
    "file:///workspace/main.tsx",
    43,
  );

  worker.terminate();
});

it.each([
  ["tsx", "typescript", "getTypeScriptWorker"],
  ["jsx", "javascript", "getJavaScriptWorker"],
] as const)(
  "activates Monaco's language service for a lone .%s file",
  async (extension, language, factory) => {
    const worker = new PluginEditorTypeScriptSharedWorker();
    const path = `entry.${extension}`;
    const source = "const item = { label: <div /> }; item.";
    mocks.languages[factory].mockRejectedValueOnce(
      language === "javascript"
        ? "JavaScript not registered!"
        : "TypeScript not registered!",
    );
    const message = new Promise<void>((resolve) =>
      worker.addEventListener("message", () => resolve(), { once: true }),
    );
    worker.postMessage({
      id: 1,
      files: { [path]: source },
      path,
      offset: source.length,
    });
    await message;
    const uri = `file:///workspace/${path}`;
    expect(mocks.models.get(uri)?.getLanguageId()).toBe(language);
    expect(mocks.languages[factory]).toHaveBeenCalledTimes(2);
    expect(mocks.completions).toHaveBeenCalledWith(uri, source.length);
    worker.terminate();
  },
);

it("reports worker startup errors without repeating the request", async () => {
  const worker = new PluginEditorTypeScriptSharedWorker();
  mocks.languages.getTypeScriptWorker.mockRejectedValueOnce(
    new Error("Worker blocked"),
  );
  const message = new Promise<Event>((resolve) =>
    worker.addEventListener("message", resolve, { once: true }),
  );
  worker.postMessage({
    id: 1,
    files: { "entry.ts": "item." },
    path: "entry.ts",
    offset: 5,
  });
  await expect(message).resolves.toMatchObject({
    data: { id: 1, error: "Worker blocked" },
  });
  expect(mocks.languages.getTypeScriptWorker).toHaveBeenCalledOnce();
  expect(mocks.completions).not.toHaveBeenCalled();
  worker.terminate();
});

it("updates and disposes workspace models as files change", async () => {
  const worker = new PluginEditorTypeScriptSharedWorker();
  const waitForMessage = () =>
    new Promise<void>((resolve) =>
      worker.addEventListener("message", () => resolve(), { once: true }),
    );
  const first = waitForMessage();
  worker.postMessage({
    id: 1,
    files: { "main.ts": "const value = 1;", "old.ts": "export {};" },
    path: "main.ts",
    offset: 0,
  });
  await first;
  const old = mocks.models.get("file:///workspace/old.ts");
  expect(old?.disposed).toBe(false);

  const next = waitForMessage();
  worker.postMessage({
    id: 2,
    files: { "main.ts": "const value = 2;" },
    path: "main.ts",
    offset: 0,
  });
  await next;
  expect(old?.disposed).toBe(true);
  expect(mocks.models.get("file:///workspace/main.ts")?.getValue()).toBe(
    "const value = 2;",
  );

  worker.terminate();
  expect(mocks.models.size).toBe(0);
});

it("does not register declarations after the editor has closed during startup", async () => {
  const worker = new PluginEditorTypeScriptSharedWorker();
  const message = vi.fn();
  worker.addEventListener("message", message);
  const request = {
    id: 1,
    files: { "draft.ts": "const draft = 42;" },
    path: "draft.ts",
    offset: 0,
  };
  worker.postMessage(request);
  worker.terminate();
  worker.postMessage(request);
  await mocks.loadMonaco.mock.results[0].value;
  await Promise.resolve();
  expect(mocks.loadMonaco).toHaveBeenCalledOnce();
  expect(mocks.addExtraLib).not.toHaveBeenCalled();
  expect(mocks.models.size).toBe(0);
  expect(message).not.toHaveBeenCalled();
});
