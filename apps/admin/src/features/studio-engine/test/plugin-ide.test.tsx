// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import type { InstalledEditorExtension } from "@savia/studio-shared/plugin-editor-extensions";
import { render } from "./locale-test-render";
import PluginIde from "../plugin-ide";
import { PluginEditorExtensionClient } from "../plugin-editor-extension-client";

it("opens VS Code setup guidance without closing the current draft", async () => {
  const onClose = vi.fn();
  render(<PluginIde tenantId={12} onClose={onClose} onPublished={vi.fn()} />);
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Opciones del proyecto" }),
    { button: 0, ctrlKey: false },
  );
  const guide = await screen.findByRole("menuitem", {
    name: "Trabajar desde VS Code",
  });
  expect(guide).toHaveAttribute("href", "#/plugins?tenantId=12&help=vscode");
  expect(guide).toHaveAttribute("target", "_blank");
  expect(onClose).not.toHaveBeenCalled();
});

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  requestResponse: vi.fn(),
  publish: vi.fn(),
  compile: vi.fn(),
  pack: vi.fn(),
}));
vi.mock("@/features/assistant/assistant-context", () => {
  const services = {
    apiClient: {
      post: mocks.post,
      requestResponse: mocks.requestResponse,
    },
  };
  return { useAppServices: () => services };
});

function sseResponse(frames: unknown[], status = 200) {
  const text = frames
    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
    .join("");
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function sseSuccess(
  message: string,
  files: Record<string, string>,
  usage = { input: 120, output: 45 },
) {
  const mid = Math.ceil(message.length / 2);
  return sseResponse([
    { type: "message", delta: message.slice(0, mid) },
    { type: "message", delta: message.slice(mid) },
    { type: "usage", ...usage },
    { type: "result", message, files },
  ]);
}

function sseErrorResponse(
  code: string,
  message: string,
  details?: unknown,
  status = 502,
) {
  return new Response(JSON.stringify({ error: { code, message, details } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function streamController() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  const send = (frame: unknown) =>
    controller.enqueue(
      new TextEncoder().encode(`data: ${JSON.stringify(frame)}\n\n`),
    );
  return { response, send, close: () => controller.close() };
}

function streamPayload(callIndex = 0) {
  return JSON.parse(
    String(mocks.requestResponse.mock.calls[callIndex][1].body),
  );
}
vi.mock("../api", () => ({ pluginApi: mocks.publish }));
vi.mock("../monaco-code-editor", () => ({
  MonacoCodeEditor: ({
    value,
    onChange,
    ariaLabel,
    readOnly,
    semanticValidation,
    selection,
  }: any) => (
    <textarea
      aria-label={ariaLabel}
      data-semantic-validation={semanticValidation !== false}
      data-selection={selection ? JSON.stringify(selection) : undefined}
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));
vi.mock("../plugin-ide-project", () => ({
  createPluginProject: () => ({
    "entry.tsx": "export function render() {}",
    "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
    "store.json": "{}",
    "preview.json": "{}",
  }),
  compilePluginProject: mocks.compile,
  packagePluginProject: mocks.pack,
  serializePluginProject: JSON.stringify,
  parsePluginProject: JSON.parse,
}));
vi.mock("../plugin-ide-preview", () => ({
  createPluginPreviewDocument: (
    _entry: string,
    _fixtures: unknown,
    _store: unknown,
    session: string,
  ) => session,
}));
vi.mock("../plugin-visual-source-worker?worker", async () => {
  const { analyzeVisualSource } =
    await import("../plugin-visual-source-analysis");
  return {
    default: class {
      onmessage?: (event: MessageEvent) => void;
      postMessage({ id, files }: any) {
        const analysis = analyzeVisualSource(files);
        queueMicrotask(() =>
          this.onmessage?.(
            new MessageEvent("message", { data: { id, analysis } }),
          ),
        );
      }
      terminate() {}
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function mockInstalledExtension() {
  vi.stubEnv(
    "VITE_PLUGIN_EDITOR_RUNTIME_URL",
    "https://editor.example.test/plugin-editor",
  );
  const installation: InstalledEditorExtension = {
    id: "acme.snippets",
    publisher: "acme",
    name: "snippets",
    version: "1.0.0",
    installationId: "d4ccc664-5d54-4dd6-8678-a7365486684b",
    sha256: "a".repeat(64),
    source: "vsix",
    createdAt: "2026-01-01T00:00:00.000Z",
    license: null,
    compressedBytes: 1,
    expandedBytes: 1,
    dependencies: [],
    compatibility: { supported: true, reason: null },
  };
  vi.spyOn(PluginEditorExtensionClient.prototype, "list").mockResolvedValue([
    installation,
  ]);
  vi.spyOn(PluginEditorExtensionClient.prototype, "search").mockResolvedValue({
    results: [],
    nextOffset: null,
    totalSize: 0,
    offset: 0,
  });
  return {
    installationId: installation.installationId,
    sha256: installation.sha256,
  };
}

it("keeps extension settings through concurrent edits and queues the previous settings if activation fails", async () => {
  const references = [mockInstalledExtension()];
  let finishSave!: () => void;
  const persist = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("Fixture rollback save failed"));
  const onDraftChange = vi.fn();
  const view = render(
    <PluginIde
      tenantId={2}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      onDraftChange={onDraftChange}
      onInstalledExtensionsChange={persist}
    />,
    { locale: "en" },
  );

  fireEvent.click(screen.getByRole("button", { name: "Extensions" }));
  fireEvent.click(screen.getByRole("tab", { name: "Installed" }));
  fireEvent.click(await screen.findByRole("button", { name: "Enable" }));
  expect(persist).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Code" }));
  fireEvent.change(screen.getByRole("textbox", { name: "entry.tsx" }), {
    target: { value: "export function render() { return 1; }" },
  });
  const editedFiles = expect.objectContaining({
    "entry.tsx": "export function render() { return 1; }",
  });
  expect(onDraftChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      files: editedFiles,
      installedEditorExtensions: references,
    }),
  );
  await act(async () => finishSave());
  const iframe = view.container.querySelector<HTMLIFrameElement>(
    "iframe.plugin-vscode-editor",
  )!;
  fireEvent(
    window,
    new MessageEvent("message", {
      source: iframe.contentWindow,
      origin: new URL(iframe.src).origin,
      data: {
        session: Object.fromEntries(
          new URLSearchParams(new URL(iframe.src).hash.slice(1)),
        ),
        message: {
          type: "savia-editor-state-applied",
          installedExtensions: references,
          error: "Fixture activation failed",
        },
      },
    }),
  );
  const restore = expect.objectContaining({
    files: editedFiles,
    installedEditorExtensions: [],
  });
  await waitFor(() => {
    expect(persist).toHaveBeenCalledTimes(2);
    expect(persist).toHaveBeenLastCalledWith(restore);
    expect(onDraftChange).toHaveBeenLastCalledWith(restore);
  });
  fireEvent.click(screen.getByRole("button", { name: "Extensions" }));
  fireEvent.click(screen.getByRole("tab", { name: "Installed" }));
  expect(await screen.findByRole("button", { name: "Enable" })).toBeEnabled();
  expect(
    await screen.findByText(
      /Fixture activation failed.*previous extension settings/i,
    ),
  ).toBeVisible();
});

it.each(["saving", "activating"] as const)(
  "restores extension settings before closing while %s",
  async (phase) => {
    const reference = mockInstalledExtension();
    let finishSave!: () => void;
    let finishRestore!: () => void;
    const persist = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSave = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishRestore = resolve;
          }),
      );
    let finishClose!: () => void;
    const onClose = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    );
    const view = render(
      <PluginIde
        tenantId={2}
        onClose={onClose}
        backLabel="Back to projects"
        onPublished={vi.fn()}
        onDraftChange={vi.fn()}
        onInstalledExtensionsChange={persist}
      />,
      { locale: "en" },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Extensions" }));
    });
    fireEvent.click(screen.getByRole("tab", { name: "Installed" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enable" }));
    expect(persist).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ installedEditorExtensions: [reference] }),
    );
    if (phase === "activating") {
      await act(async () => finishSave());
      expect(
        view.container.querySelector("iframe.plugin-vscode-editor"),
      ).toBeInTheDocument();
    }

    const back = screen.getByRole("button", { name: "Back to projects" });
    fireEvent.click(back);
    expect(back).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    if (phase === "saving") {
      await act(async () => finishSave());
      expect(
        view.container.querySelector("iframe.plugin-vscode-editor"),
      ).toBeNull();
    }
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    expect(persist).toHaveBeenLastCalledWith(
      expect.objectContaining({ installedEditorExtensions: [] }),
    );
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finishRestore());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(back).toBeDisabled();
    await act(async () => finishClose());
    expect(back).toBeEnabled();
  },
);

it("keeps semantic diagnostics for standalone entry files", () => {
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  expect(
    screen.getByRole("textbox", { name: "entry.tsx", exact: true }),
  ).toHaveAttribute("data-semantic-validation", "true");
});

it("keeps source files in separate closable tabs and filters the explorer", async () => {
  const entry = "store-ports/demo/entry.tsx";
  const module = "packages/demo/src/screen.tsx";
  const entryTab = `src/${entry}`;
  const moduleTab = `src/${module}`;
  render(
    <PluginIde
      tenantId={2}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      initialFiles={{
        "entry.tsx": "export function render() {}",
        "savia-extension.json": '{"id":"custom.demo","version":"1.0.1"}',
        "store.json": "{}",
        "preview.json": "{}",
        "original-source.json": JSON.stringify({
          [entry]: "// Entry source",
          [module]: "// Screen source",
        }),
      }}
    />,
  );
  expect(
    screen.getByRole("textbox", { name: entry, exact: true }),
  ).toHaveAttribute("data-semantic-validation", "false");
  for (const folder of [
    "src/packages",
    "src/packages/demo",
    "src/packages/demo/src",
  ]) {
    fireEvent.click(
      screen
        .getByRole("treeitem", { name: folder, exact: true })
        .querySelector(".plugin-file-tree-row")!,
    );
  }
  fireEvent.click(
    screen.getByRole("treeitem", { name: moduleTab, exact: true }),
  );
  expect(
    screen.getByRole("tab", { name: entryTab, exact: true }),
  ).toHaveAttribute("aria-selected", "false");
  expect(
    screen.getByRole("tab", { name: moduleTab, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  fireEvent.change(screen.getByRole("textbox", { name: module, exact: true }), {
    target: { value: "// Edited screen" },
  });
  fireEvent.click(screen.getByRole("tab", { name: entryTab, exact: true }));
  fireEvent.click(screen.getByRole("tab", { name: moduleTab, exact: true }));
  expect(
    screen.getByRole("textbox", { name: module, exact: true }),
  ).toHaveValue("// Edited screen");
  fireEvent.click(
    screen.getByRole("button", {
      name: `Cerrar ${moduleTab}`,
      exact: true,
    }),
  );
  expect(
    screen.queryByRole("tab", { name: moduleTab, exact: true }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("tab", { name: entryTab, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Buscar archivos", exact: true }),
    { target: { value: "screen" } },
  );
  expect(
    screen.queryByRole("treeitem", { name: entryTab, exact: true }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("treeitem", { name: moduleTab, exact: true }),
  ).toBeInTheDocument();
});

it("keeps archived root files separate from project config files", async () => {
  const onDraftChange = vi.fn();
  const entry = "src/entry.tsx";
  const sourceStore = "src/store.json";
  render(
    <PluginIde
      tenantId={2}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      onDraftChange={onDraftChange}
      initialFiles={{
        "entry.tsx": "export function render() {}",
        "savia-extension.json": '{"id":"custom.demo","version":"1.0.1"}',
        "store.json": '{"project":"before"}',
        "preview.json": "{}",
        "original-source.json": JSON.stringify({
          "entry.tsx": "// archived entry",
          "store.json": '{"source":"before"}',
        }),
      }}
    />,
  );

  expect(screen.getByRole("tab", { name: entry, exact: true })).toBeVisible();
  fireEvent.click(
    screen.getByRole("treeitem", { name: "store.json", exact: true }),
  );
  expect(
    screen.getByRole("tab", { name: "store.json", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  fireEvent.change(
    screen.getByRole("textbox", { name: "store.json", exact: true }),
    {
      target: { value: '{"project":"edited"}' },
    },
  );
  await waitFor(() =>
    expect(onDraftChange.mock.lastCall?.[0].files["store.json"]).toBe(
      '{"project":"edited"}',
    ),
  );

  fireEvent.click(
    screen.getByRole("treeitem", { name: sourceStore, exact: true }),
  );
  expect(
    screen.getByRole("tab", { name: "store.json", exact: true }),
  ).toHaveAttribute("aria-selected", "false");
  expect(
    screen.getByRole("tab", { name: sourceStore, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  expect(
    screen.getByRole("textbox", { name: "store.json", exact: true }),
  ).toHaveValue('{"source":"before"}');
  fireEvent.change(
    screen.getByRole("textbox", { name: "store.json", exact: true }),
    {
      target: { value: '{"source":"edited"}' },
    },
  );
  await waitFor(() => {
    const draft = onDraftChange.mock.lastCall?.[0].files;
    expect(draft?.["store.json"]).toBe('{"project":"edited"}');
    expect(
      JSON.parse(draft?.["original-source.json"] ?? "{}")["store.json"],
    ).toBe('{"source":"edited"}');
  });

  fireEvent.click(screen.getByRole("tab", { name: "store.json", exact: true }));
  expect(
    screen.getByRole("textbox", { name: "store.json", exact: true }),
  ).toHaveValue('{"project":"edited"}');
  fireEvent.click(screen.getByRole("tab", { name: sourceStore, exact: true }));
  expect(
    screen.getByRole("textbox", { name: "store.json", exact: true }),
  ).toHaveValue('{"source":"edited"}');
});

function previewReady() {
  const frame = screen.getByTitle(
    "Vista previa del plugin",
  ) as HTMLIFrameElement;
  fireEvent(
    window,
    new MessageEvent("message", {
      source: frame.contentWindow,
      origin: "null",
      data: {
        type: "savia-plugin-ide",
        session: frame.getAttribute("srcdoc"),
        kind: "ready",
        message: "",
      },
    }),
  );
}

it("shows editable workspace source and hides the retained compiled entry", () => {
  const entry = "export function render() {}";
  const original =
    'import { Screen } from "./screen";\nexport function render() { return Screen; }';
  const draft = vi.fn();
  render(
    <PluginIde
      tenantId={12}
      onClose={() => {}}
      onPublished={() => {}}
      onDraftChange={draft}
      initialFiles={{
        "entry.tsx": entry,
        "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
        "store.json": "{}",
        "preview.json": "{}",
        "original-source.json": JSON.stringify({
          "store-ports/demo/entry.tsx": original,
        }),
      }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Archivos", exact: true }),
  );
  fireEvent.click(
    screen.getByRole("treeitem", {
      name: "src/store-ports/demo/entry.tsx",
      exact: true,
    }),
  );
  const source = screen.getByRole("textbox", {
    name: "store-ports/demo/entry.tsx",
  });
  expect(source).toHaveValue(original);
  expect(source).not.toHaveAttribute("readonly");
  expect(
    screen.queryByRole("tab", { name: "entry.tsx", exact: true }),
  ).toBeNull();
  expect(
    screen.getByRole("tab", {
      name: "src/store-ports/demo/entry.tsx",
      exact: true,
    }),
  ).toBeInTheDocument();
  expect(draft.mock.calls.at(-1)?.[0].files["original-source.json"]).toContain(
    "store-ports/demo/entry.tsx",
  );
});

it("requires Runner for retained modules to avoid generating an ignored compiled entry", () => {
  render(
    <PluginIde
      tenantId={12}
      onClose={() => {}}
      onPublished={() => {}}
      initialFiles={{
        "entry.tsx": "export function render() {}",
        "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
        "store.json": "{}",
        "preview.json": "{}",
        "original-source.json": JSON.stringify({
          "demo/entry.tsx": "export function render() {}",
        }),
      }}
    />,
  );
  expect(screen.getByLabelText("Describe tu plugin")).toBeDisabled();
  expect(
    screen.getByText(/Selecciona Savia Companion Runner/),
  ).toBeInTheDocument();
});

it.each(["success", "failure"] as const)(
  "discards a cancelled compilation's late %s while compiling edited code",
  async (outcome) => {
    let finishOld!: (value: unknown) => void;
    let rejectOld!: (reason: Error) => void;
    let finishNew!: (value: unknown) => void;
    mocks.compile
      .mockReturnValueOnce(
        new Promise((resolve, reject) => {
          finishOld = resolve;
          rejectOld = reject;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishNew = resolve;
        }),
      );
    render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
    const run = () =>
      screen.getByRole("button", { name: "Ejecutar vista previa" });
    const stop = () =>
      screen.getByRole("button", { name: "Detener vista previa" });
    const editor = () =>
      screen.getByLabelText("entry.tsx", { selector: "textarea" });
    fireEvent.click(run());
    expect(editor()).toHaveAttribute("readonly");
    fireEvent.click(stop());
    expect(editor()).not.toHaveAttribute("readonly");

    const revised = "export function render(el) { el.textContent = 'Edited'; }";
    fireEvent.change(editor(), { target: { value: revised } });
    fireEvent.click(run());
    await act(async () => {
      if (outcome === "failure")
        rejectOld(new Error("Obsolete compiler error"));
      else finishOld({ entryJs: "stale", fixtures: {}, store: {} });
    });
    expect(stop()).toBeEnabled();
    expect(
      screen.queryByText("Obsolete compiler error"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTitle("Vista previa del plugin"),
    ).not.toBeInTheDocument();
    expect(mocks.compile).toHaveBeenLastCalledWith(
      expect.objectContaining({ "entry.tsx": revised }),
    );

    await act(async () =>
      finishNew({ entryJs: "current", fixtures: {}, store: {} }),
    );
    expect(
      await screen.findByTitle("Vista previa del plugin"),
    ).toBeInTheDocument();
    expect(run()).toBeEnabled();
  },
);

it("closes a timed-out frame and keeps its error until a new preview runs", async () => {
  vi.useFakeTimers();
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  try {
    render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
    const run = () =>
      screen.getByRole("button", { name: "Ejecutar vista previa" });
    await act(async () => fireEvent.click(run()));
    const frame = screen.getByTitle<HTMLIFrameElement>(
      "Vista previa del plugin",
    );
    const source = frame.contentWindow;
    const session = frame.getAttribute("srcdoc");

    await act(async () => vi.advanceTimersByTimeAsync(15000));
    for (const kind of ["ready", "error"]) {
      fireEvent(
        window,
        new MessageEvent("message", {
          source,
          origin: "null",
          data: {
            type: "savia-plugin-ide",
            session,
            kind,
            message: "Obsolete frame message",
          },
        }),
      );
    }
    expect(screen.getByRole("alert")).toHaveTextContent(
      "La vista previa no respondió",
    );
    expect(
      screen.queryByTitle("Vista previa del plugin"),
    ).not.toBeInTheDocument();

    await act(async () => fireEvent.click(run()));
    expect(
      screen.getByTitle("Vista previa del plugin").getAttribute("srcdoc"),
    ).not.toBe(session);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(14999);
      previewReady();
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

it("publishes and activates only a successfully previewed revision and invalidates it after edits", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.pack.mockResolvedValue({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  mocks.publish.mockResolvedValue({
    data: { id: "custom.demo", version: "1.0.0" },
  });
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled(),
  );
  fireEvent.change(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
    {
      target: { value: "export function render() { return () => {}; }" },
    },
  );
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  );
  expect(await screen.findByText(/custom.demo · 1.0.0/)).toBeInTheDocument();
  expect(mocks.publish).toHaveBeenCalledWith(
    "/plugin-store/upload",
    "POST",
    expect.any(FormData),
  );
  await waitFor(() =>
    expect(mocks.publish).toHaveBeenCalledWith(
      "/extensions/custom.demo/install",
      "POST",
      { version: "1.0.0" },
    ),
  );
  expect(
    await screen.findByText(/Publicado y activo en este espacio/),
  ).toBeInTheDocument();
});

it("keeps a published version when activation fails and retries without uploading again", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.pack.mockResolvedValue({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  mocks.publish
    .mockResolvedValueOnce({ data: { id: "custom.demo", version: "1.0.0" } })
    .mockRejectedValueOnce(new Error("Activation failed"))
    .mockResolvedValueOnce({
      data: { id: "custom.demo", version: "1.0.0", enabled: true },
    });
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  fireEvent.click(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Activation failed",
  );
  expect(screen.getByText(/custom.demo · 1.0.0/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Activar esta versión" }));
  expect(
    await screen.findByText(/Publicado y activo en este espacio/),
  ).toBeInTheDocument();
  expect(
    mocks.publish.mock.calls.filter(
      ([path]) => path === "/plugin-store/upload",
    ),
  ).toHaveLength(1);
  expect(
    mocks.publish.mock.calls.filter(
      ([path]) => path === "/extensions/custom.demo/install",
    ),
  ).toHaveLength(2);
});

it("publishes without activating when selected in project options", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.pack.mockResolvedValue({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  mocks.publish.mockResolvedValue({
    data: { id: "custom.demo", version: "1.0.0" },
  });
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Opciones del proyecto" }),
    { button: 0, ctrlKey: false },
  );
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Publicar sin activar" }),
  );
  expect(
    await screen.findByRole("button", { name: "Activar esta versión" }),
  ).toBeEnabled();
  expect(mocks.publish).toHaveBeenCalledTimes(1);
  expect(mocks.publish).toHaveBeenCalledWith(
    "/plugin-store/upload",
    "POST",
    expect.any(FormData),
  );
});

it("publishes shared releases without installing them in the workspace", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.pack.mockResolvedValue({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  mocks.publish.mockResolvedValue({
    data: { id: "custom.demo", version: "1.0.0" },
  });
  render(
    <PluginIde
      tenantId={2}
      canPublishShared
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Opciones del proyecto" }),
    { button: 0, ctrlKey: false },
  );
  fireEvent.click(
    await screen.findByRole("menuitemradio", { name: "Catálogo compartido" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  fireEvent.click(screen.getByRole("button", { name: "Publicar en el store" }));
  await screen.findByText(/custom.demo · 1.0.0/);
  expect(mocks.publish).toHaveBeenCalledTimes(1);
  expect(mocks.publish).toHaveBeenCalledWith(
    "/plugin-store/registry/publish",
    "POST",
    expect.any(FormData),
  );
  expect(
    screen.queryByRole("button", { name: "Activar esta versión" }),
  ).not.toBeInTheDocument();
});

it("keeps AI changes as a proposal until applied and supports undo", async () => {
  const files = {
    "entry.tsx": "export function render() { /* proposed */ }",
    "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
    "store.json": "{}",
    "preview.json": "{}",
  };
  mocks.requestResponse.mockResolvedValue(sseSuccess("Added a report", files));
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Create a report" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await screen.findByRole("button", { name: "Aplicar cambios" });
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue("export function render() {}");
  fireEvent.click(screen.getByRole("button", { name: "Aplicar cambios" }));
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue(files["entry.tsx"]);
  fireEvent.click(
    screen.getByRole("button", { name: "Deshacer cambios de IA" }),
  );
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue("export function render() {}");
});

it("preserves editable source and reports upload failures without claiming publication", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.pack.mockResolvedValue({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  mocks.publish.mockRejectedValue(new Error("Version already exists"));
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Version already exists",
  );
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue("export function render() {}");
});

it("ignores readiness messages from another frame and blocks publication after runtime errors", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  const frame = (await screen.findByTitle(
    "Vista previa del plugin",
  )) as HTMLIFrameElement;
  const data = {
    type: "savia-plugin-ide",
    session: frame.getAttribute("srcdoc"),
    kind: "ready",
    message: "",
  };
  fireEvent(window, new MessageEvent("message", { source: window, data }));
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  previewReady();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled(),
  );
  fireEvent(
    window,
    new MessageEvent("message", {
      source: frame.contentWindow,
      origin: "null",
      data: { ...data, kind: "error", message: "Render failed" },
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Render failed");
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  previewReady();
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
});

it("discards a cancelled AI response even if the transport completes later", async () => {
  let finish!: (value: unknown) => void;
  mocks.requestResponse.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Create a report" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
  finish(
    sseSuccess("Late response", {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Enviar a la IA" }),
    ).toBeEnabled(),
  );
  expect(screen.queryByText("Late response")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Aplicar cambios" }),
  ).not.toBeInTheDocument();
});

it("does not upload if preview fails while the package is being prepared", async () => {
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  let finish!: (value: unknown) => void;
  mocks.pack.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  const frame = (await screen.findByTitle(
    "Vista previa del plugin",
  )) as HTMLIFrameElement;
  previewReady();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  );
  fireEvent(
    window,
    new MessageEvent("message", {
      source: frame.contentWindow,
      origin: "null",
      data: {
        type: "savia-plugin-ide",
        session: frame.getAttribute("srcdoc"),
        kind: "error",
        message: "Late render error",
      },
    }),
  );
  finish({
    entryJs: "compiled",
    manifest: { id: "custom.demo", version: "1.0.0" },
    blob: new Blob(["zip"]),
  });
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("El proyecto cambió"),
  );
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("switches focused views and file selection without discarding source", () => {
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Código", exact: true }));
  expect(
    screen.getByRole("button", { name: "Código", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
    {
      target: { value: "export function render() { /* edited */ }" },
    },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Archivos", exact: true }),
  );
  fireEvent.click(
    screen.getByRole("treeitem", { name: "preview.json", hidden: true }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Código", exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "Archivos", exact: true }),
  );
  fireEvent.click(
    screen.getByRole("treeitem", { name: "entry.tsx", hidden: true }),
  );
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue("export function render() { /* edited */ }");
});

it("shows the user message while generating and retries failure without duplicating history", async () => {
  let fail!: (reason: Error) => void;
  mocks.requestResponse.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Build a counter" },
  });
  fireEvent.keyDown(screen.getByLabelText("Describe tu plugin"), {
    key: "Enter",
  });
  expect(screen.getByText("Build a counter")).toBeInTheDocument();
  expect(screen.getByText("Generando propuesta…")).toBeInTheDocument();
  expect(screen.getByLabelText("Describe tu plugin")).toHaveValue("");
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalled());
  fail(new Error("The model is temporarily unavailable"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The model is temporarily unavailable",
  );
  mocks.requestResponse.mockResolvedValue(
    sseSuccess("Ready", {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await screen.findByText("Ready");
  expect(screen.getAllByText("Build a counter")).toHaveLength(1);
  expect(streamPayload(1)).toMatchObject({
    prompt: "Build a counter",
    history: [],
  });
});

it("keeps a pending proposal when a follow-up request fails and sends its code as context", async () => {
  const proposed = {
    "entry.tsx": "export function render() { /* proposal */ }",
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
  };
  mocks.requestResponse.mockResolvedValueOnce(
    sseSuccess("First proposal", proposed),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Build a counter" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await screen.findByRole("button", { name: "Aplicar cambios" });
  mocks.requestResponse.mockRejectedValueOnce(new Error("Try again later"));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Add a title" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await screen.findByRole("alert");
  expect(streamPayload(1).files).toEqual(proposed);
  fireEvent.click(screen.getByRole("button", { name: "Aplicar cambios" }));
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue(proposed["entry.tsx"]);
});

it("moves editor tab selection with arrow keys", () => {
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  const code = screen.getByRole("tab", { name: "entry.tsx" });
  code.focus();
  fireEvent.keyDown(code, { key: "ArrowRight" });
  const preview = screen.getByRole("tab", { name: "Vista previa" });
  expect(preview).toHaveFocus();
  expect(preview).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(preview, { key: "Home" });
  expect(code).toHaveFocus();
  expect(code).toHaveAttribute("aria-selected", "true");
});

it("runs preview while AI is pending without clearing the generation state", async () => {
  mocks.requestResponse.mockReturnValue(new Promise(() => {}));
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Build a board" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  const run = screen.getByRole("button", { name: "Ejecutar vista previa" });
  expect(run).toBeEnabled();
  fireEvent.click(run);
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeEnabled();
});

it("shows localized validation failure with file diagnostics and allows retry", async () => {
  mocks.requestResponse.mockResolvedValue(
    sseErrorResponse(
      "PLUGIN_AUTHORING_INVALID_OUTPUT",
      "Generated files failed validation",
      [
        {
          file: "store.json",
          path: "collections.0",
          message: "Invalid collection declaration",
        },
      ],
    ),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat", exact: true }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Build a board" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(
    "La IA no consiguió generar archivos válidos",
  );
  expect(alert).toHaveTextContent(
    "store.json (collections.0): Invalid collection declaration",
  );
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  ).toBeEnabled();
});

it("streams the assistant message live and records token usage", async () => {
  const first = streamController();
  mocks.requestResponse.mockResolvedValue(first.response);
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Build a board" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  first.send({ type: "message", delta: "Drafting" });
  await screen.findByText("Drafting");
  first.send({ type: "usage", input: 120, output: 5 });
  first.send({
    type: "result",
    message: "Drafting the board",
    files: {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    },
  });
  first.close();
  await screen.findByRole("button", { name: "Aplicar cambios" });
  expect(await screen.findByText("Drafting the board")).toBeInTheDocument();
  expect(screen.getByText("↑120")).toBeInTheDocument();
  expect(screen.getByText("↓5")).toBeInTheDocument();
  const payload = streamPayload(0);
  expect(payload.prompt).toBe("Build a board");
  for (const entry of payload.history) {
    expect(Object.keys(entry).sort()).toEqual(["content", "role"]);
  }
});

it("queues follow-ups while generating and sends them in order", async () => {
  const first = streamController();
  mocks.requestResponse.mockResolvedValueOnce(first.response);
  mocks.requestResponse.mockResolvedValueOnce(
    sseSuccess("Second done", {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    }),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "First request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Second request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Encolar mensaje" }));
  expect(screen.getByText("Tú · En cola")).toBeInTheDocument();
  expect(screen.getByLabelText("Describe tu plugin")).toHaveValue("");
  first.send({
    type: "result",
    message: "First done",
    files: {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    },
  });
  first.close();
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(2));
  expect(streamPayload(0).prompt).toBe("First request");
  expect(streamPayload(1).prompt).toBe("Second request");
  await screen.findByText("Second done");
  expect(screen.queryByText("Tú · En cola")).not.toBeInTheDocument();
});

it("carries each successful proposal and conversation into the next queued request", async () => {
  const first = streamController();
  const second = streamController();
  const third = streamController();
  const firstFiles = {
    "entry.tsx": "export function render() { /* first */ }",
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
  };
  const secondFiles = {
    ...firstFiles,
    "entry.tsx": "export function render() { /* second */ }",
  };
  mocks.requestResponse.mockResolvedValueOnce(first.response);
  mocks.requestResponse.mockResolvedValueOnce(second.response);
  mocks.requestResponse.mockResolvedValueOnce(third.response);
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "First request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  for (const prompt of ["Second request", "Third request"]) {
    fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
      target: { value: prompt },
    });
    fireEvent.click(screen.getByRole("button", { name: "Encolar mensaje" }));
  }
  first.send({ type: "result", message: "First done", files: firstFiles });
  first.close();

  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(2));
  expect(streamPayload(1)).toMatchObject({
    prompt: "Second request",
    files: firstFiles,
    history: [
      { role: "user", content: "First request" },
      { role: "assistant", content: "First done" },
    ],
  });
  second.send({ type: "result", message: "Second done", files: secondFiles });
  second.close();
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(3));
  expect(streamPayload(2)).toMatchObject({
    prompt: "Third request",
    files: secondFiles,
    history: [
      { role: "user", content: "First request" },
      { role: "assistant", content: "First done" },
      { role: "user", content: "Second request" },
      { role: "assistant", content: "Second done" },
    ],
  });
  third.send({ type: "result", message: "Third done", files: secondFiles });
  third.close();
  await screen.findByText("Third done");
});

it("drains queued work after cancelling the current generation", async () => {
  const first = streamController();
  mocks.requestResponse.mockResolvedValueOnce(first.response);
  mocks.requestResponse.mockResolvedValueOnce(
    sseSuccess("Queued result", {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": "{}",
      "store.json": "{}",
      "preview.json": "{}",
    }),
  );
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Current request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Queued request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Encolar mensaje" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));

  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(2));
  expect(streamPayload(1).prompt).toBe("Queued request");
  await screen.findByText("Queued result");
});

it("keeps a full-queue prompt in the composer instead of discarding it", async () => {
  mocks.requestResponse.mockReturnValue(new Promise(() => {}));
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Current request" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  for (let index = 1; index <= 5; index += 1) {
    const composer = screen.getByLabelText("Describe tu plugin");
    fireEvent.change(composer, { target: { value: `Queued ${index}` } });
    fireEvent.click(screen.getByRole("button", { name: "Encolar mensaje" }));
  }
  const composer = screen.getByLabelText("Describe tu plugin");
  fireEvent.change(composer, { target: { value: "Keep this prompt" } });
  fireEvent.click(screen.getByRole("button", { name: "Encolar mensaje" }));
  expect(composer).toHaveValue("Keep this prompt");
});

it("edits original modules and saves the source archive used by preview", async () => {
  const onDraftChange = vi.fn();
  const name = "store-ports/demo/entry.tsx";
  const initialFiles = {
    "entry.tsx": "export function render() {}",
    "savia-extension.json": '{"id":"custom.demo","version":"1.0.1"}',
    "store.json": "{}",
    "preview.json": "{}",
    "original-source.json": JSON.stringify({
      [name]: "export function render() { /* before */ }",
    }),
  };
  render(
    <PluginIde
      tenantId={2}
      initialFiles={initialFiles}
      onDraftChange={onDraftChange}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  const editor = screen.getByRole("textbox", { name, exact: true });
  expect(editor).not.toHaveAttribute("readonly");
  fireEvent.change(editor, {
    target: { value: "export function render() { /* after */ }" },
  });
  await waitFor(() =>
    expect(
      JSON.parse(onDraftChange.mock.lastCall![0].files["original-source.json"])[
        name
      ],
    ).toContain("after"),
  );
  expect(screen.getByRole("textbox", { name, exact: true })).toHaveValue(
    "export function render() { /* after */ }",
  );
  mocks.compile.mockResolvedValue({
    entryJs: "export function render() {}",
    manifest: {},
    store: {},
    fixtures: {},
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await waitFor(() =>
    expect(
      JSON.parse(mocks.compile.mock.lastCall![0]["original-source.json"])[name],
    ).toContain("after"),
  );
});

it("searches project content and opens an archived match at its line", async () => {
  const path = "packages/demo/src/screen.tsx";
  render(
    <PluginIde
      tenantId={2}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      initialFiles={{
        "entry.tsx": "// Compiled needle must be excluded",
        "savia-extension.json": '{"id":"demo","version":"1.0.0"}',
        "store.json": "{}",
        "preview.json": "{}",
        "original-source.json": JSON.stringify({
          "store-ports/demo/entry.tsx": "// Entry",
          [path]: "// Screen\nconst needle = 1;\n",
        }),
      }}
    />,
  );
  fireEvent.keyDown(screen.getByRole("region", { name: "Editor de plugins" }), {
    key: "f",
    ctrlKey: true,
    shiftKey: true,
  });
  const query = screen.getByRole("searchbox", { name: "Buscar en el código" });
  fireEvent.change(query, { target: { value: "needle" } });
  fireEvent.click(
    screen.getByRole("button", {
      name: `src/${path}:2:7 const needle = 1;`,
      exact: true,
    }),
  );
  const editor = screen.getByRole("textbox", { name: path, exact: true });
  expect(editor).toHaveAttribute(
    "data-selection",
    expect.stringContaining('"lineNumber":2'),
  );
  expect(editor).toHaveAttribute(
    "data-selection",
    expect.stringContaining('"column":7'),
  );
  expect(
    screen.getByRole("tab", { name: `src/${path}`, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
});

it("offers a visible content search for standalone projects and updates matches after editing", () => {
  render(<PluginIde tenantId={2} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Buscar", exact: true }));
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Buscar en el código" }),
    { target: { value: "render" } },
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "entry.tsx:1:17 export function render() {}",
      exact: true,
    }),
  );
  const entry = screen.getByRole("textbox", { name: "entry.tsx", exact: true });
  expect(entry).toHaveAttribute(
    "data-selection",
    expect.stringContaining('"column":17'),
  );
  fireEvent.change(entry, { target: { value: "// Replaced entry" } });
  fireEvent.click(screen.getByRole("button", { name: "Buscar", exact: true }));
  expect(
    screen.getByRole("searchbox", { name: "Buscar en el código" }),
  ).toHaveValue("render");
  expect(screen.getByText("Sin coincidencias")).toBeInTheDocument();
});

it("previews a Runner proposal before applying it, saves only its patch, and guards publication", async () => {
  const { webcrypto } = await import("node:crypto");
  const { applyDraftPatch } =
    await import("@savia/studio-shared/plugin-draft-diff");
  vi.stubGlobal("crypto", webcrypto);
  try {
    const files = {
      "entry.tsx": "export function render() {}",
      "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
      "store.json": "{}",
      "preview.json": "{}",
    };
    const next = {
      ...files,
      "entry.tsx": "export function render() { /* ready */ }",
    };
    mocks.requestResponse.mockResolvedValue(sseSuccess("Ready", next));
    mocks.compile.mockResolvedValue({
      entryJs: "compiled",
      fixtures: {},
      store: {},
    });
    const persist = vi.fn().mockResolvedValue(undefined);
    const revisions = {
      list: vi.fn(),
      read: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
      flush: vi.fn(),
    };
    render(
      <PluginIde
        tenantId={2}
        initialProvider="companion-runner"
        initialFiles={files}
        onClose={vi.fn()}
        onPublished={vi.fn()}
        onPersistDraft={persist}
        revisions={revisions}
      />,
    );
    fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
      target: { value: "Create a task board" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
    await screen.findByTitle("Vista previa del plugin");
    previewReady();
    expect(streamPayload().provider).toBe("companion-runner");
    expect(streamPayload().runnerEdit).toBeUndefined();
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requestResponse.mock.invocationCallOrder[0],
    );
    const pending = persist.mock.calls.at(-1)?.[0];
    expect(pending.files).toEqual(files);
    expect(pending.provider).toBe("companion-runner");
    expect(pending.pendingProposal.files).toBeUndefined();
    expect(await applyDraftPatch(files, pending.pendingProposal.patch)).toEqual(
      next,
    );
    expect(screen.getByText("Propuesta sin aplicar")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Publicar y activar en este espacio",
      }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Aplicar cambios" }));
    await waitFor(() =>
      expect(revisions.commit).toHaveBeenCalledWith(files, next, {
        revisionOrigin: "runner",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Propuesta sin aplicar")).toBeNull(),
    );
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.pack).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sends only the selected Runner module and compiles the restored full graph", async () => {
  const modules = {
    "demo/entry.tsx": 'import "./cards.css"; export function render() {}',
    "demo/cards.css": "h1 { color: navy; }",
    "demo/icon.png": "data:image/png;base64,YWJj",
  };
  const files = {
    "entry.tsx": "compiled-fallback",
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
    "original-source.json": JSON.stringify(modules),
  };
  const body = {
    "entry.tsx": "h1 { color: green; }",
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
  };
  mocks.requestResponse.mockResolvedValue(sseSuccess("Green", body));
  mocks.compile.mockResolvedValue({ entryJs: "ok", fixtures: {}, store: {} });
  render(
    <PluginIde
      tenantId={2}
      initialProvider="companion-runner"
      initialFiles={files}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Archivos", exact: true }),
  );
  fireEvent.click(screen.getByRole("treeitem", { name: /demo\/cards.css/ }));
  fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
    target: { value: "Use green headings" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await screen.findByTitle("Vista previa del plugin");
  expect(streamPayload()).toMatchObject({
    provider: "companion-runner",
    runnerEdit: { path: "src/demo/cards.css" },
    files: { "entry.tsx": modules["demo/cards.css"] },
  });
  expect(JSON.stringify(streamPayload())).not.toMatch(
    /compiled-fallback|icon.png|original-source/,
  );
  expect(mocks.compile).toHaveBeenCalledWith({
    ...files,
    "original-source.json": JSON.stringify({
      ...modules,
      "demo/cards.css": body["entry.tsx"],
    }),
  });
  expect(
    screen.getByText("src/demo/cards.css", {
      selector: ".plugin-ide-change-file span",
    }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Descartar propuesta" }));
  expect(screen.queryByTitle("Vista previa del plugin")).toBeNull();
  expect(
    screen.getByLabelText("demo/cards.css", { selector: "textarea" }),
  ).toHaveValue(modules["demo/cards.css"]);
});

it("lets authors preview or compare a saved version and restore it only after confirmation", async () => {
  const files = {
    "entry.tsx": "export function render() {}",
    "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
    "store.json": "{}",
    "preview.json": "{}",
  };
  const older = {
    ...files,
    "entry.tsx": "export function render() { /* earlier */ }",
  };
  const row = {
    version: 2,
    origin: "edit",
    bytes: 350,
    changedFiles: ["entry.tsx"],
    kind: "diff",
    createdAt: "2026-01-02T09:00:00Z",
    restoredFrom: null,
  };
  const revisions = {
    list: vi
      .fn()
      .mockResolvedValueOnce({ data: [{ ...row, version: 6 }], nextBefore: 6 })
      .mockResolvedValue({ data: [row], nextBefore: null }),
    read: vi.fn().mockResolvedValue({ ...row, files: older }),
    commit: vi.fn().mockResolvedValue(undefined),
    flush: vi.fn().mockResolvedValue(undefined),
  };
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  render(
    <PluginIde
      tenantId={2}
      initialFiles={files}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      revisions={revisions}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  const publish = () =>
    screen.getByRole("button", { name: "Publicar y activar en este espacio" });
  expect(publish()).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Historial" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Ver más versiones" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: /Versión 2/ }));
  expect(revisions.list).toHaveBeenCalledWith(6);
  fireEvent.click(
    await screen.findByRole("button", { name: "entry.tsx Revisar" }),
  );
  expect(publish()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Todas las versiones" }));
  expect(
    await screen.findByRole("button", { name: /Versión 6/ }),
  ).toBeInTheDocument();
  expect(revisions.list).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: /Versión 2/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Probar versión" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  expect(mocks.compile).toHaveBeenCalledWith(older);
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  expect(revisions.commit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "entry.tsx Revisar" }));
  expect(
    await screen.findByRole("tab", { name: /Revisar · entry.tsx/ }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Restaurar versión" }));
  expect(revisions.commit).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar restauración" }),
  );
  await waitFor(() =>
    expect(
      screen.getByLabelText("entry.tsx", { selector: "textarea" }),
    ).toHaveValue(older["entry.tsx"]),
  );
  expect(revisions.commit).toHaveBeenCalledWith(files, older, {
    restoreVersion: 2,
  });
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.pack).not.toHaveBeenCalled();
});

it("never packages a valid preview if a project save failed or the save queue rejects", async () => {
  const revisions = {
    list: vi.fn(),
    read: vi.fn(),
    commit: vi.fn(),
    flush: vi.fn().mockRejectedValue(new Error("Write could not be confirmed")),
  };
  const props = {
    tenantId: 2,
    onClose: vi.fn(),
    onPublished: vi.fn(),
    revisions,
  };
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  const view = render(<PluginIde {...props} saveFailed />);
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  const publish = () =>
    screen.getByRole("button", { name: "Publicar y activar en este espacio" });
  expect(publish()).toBeDisabled();
  view.rerender(<PluginIde {...props} saveFailed={false} />);
  expect(publish()).toBeEnabled();
  fireEvent.click(publish());
  expect(
    await screen.findByText("Write could not be confirmed"),
  ).toBeInTheDocument();
  expect(revisions.flush).toHaveBeenCalledTimes(1);
  expect(mocks.pack).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("leaves a rejected Runner proposal actionable and never switches providers after disconnection", async () => {
  const files = {
    "entry.tsx": "export function render() {}",
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
  };
  const proposal = {
    ...files,
    "entry.tsx": "export function render() { /* proposal */ }",
  };
  const revisions = {
    list: vi.fn(),
    read: vi.fn(),
    commit: vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("Conflict"), { status: 409 })),
    flush: vi.fn(),
  };
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: {},
    store: {},
  });
  mocks.requestResponse
    .mockResolvedValueOnce(sseSuccess("Ready", proposal))
    .mockResolvedValueOnce(
      sseErrorResponse("PLUGIN_AUTHORING_UNAVAILABLE", "Offline"),
    );
  render(
    <PluginIde
      initialFiles={files}
      initialProvider="companion-runner"
      tenantId={2}
      onClose={vi.fn()}
      onPublished={vi.fn()}
      revisions={revisions}
    />,
  );
  const send = (value: string) => {
    fireEvent.change(screen.getByLabelText("Describe tu plugin"), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  };
  send("Create board");
  await screen.findByTitle("Vista previa del plugin");
  previewReady();
  fireEvent.click(
    await screen.findByRole("button", { name: "Aplicar cambios" }),
  );
  expect(
    await screen.findByText(/El proyecto cambió en otra sesión/),
  ).toBeInTheDocument();
  expect(
    screen.getByLabelText("entry.tsx", { selector: "textarea" }),
  ).toHaveValue(files["entry.tsx"]);
  send("Add another lane");
  expect(
    await screen.findByText(/Comprueba que Savia Companion esté conectado/),
  ).toBeInTheDocument();
  expect(mocks.requestResponse).toHaveBeenCalledTimes(2);
  expect(streamPayload(1)).toMatchObject({
    provider: "companion-runner",
    files: proposal,
    runnerEdit: { path: "entry.tsx" },
  });
  expect(screen.getByRole("button", { name: "Aplicar cambios" })).toBeEnabled();
  expect(revisions.commit).toHaveBeenCalledTimes(1);
  expect(mocks.publish).not.toHaveBeenCalled();
});

const visualFiles = {
  "entry.tsx": `export function render() {
  return <><h2>Summary</h2>
    <button data-testid="create">Create</button></>;
}`,
  "savia-extension.json": '{"id":"custom.demo","version":"1.0.0"}',
  "store.json": "{}",
  "preview.json": JSON.stringify({
    checks: [
      {
        name: "Visible action",
        steps: [{ action: "expectText", testId: "create", text: "Create" }],
      },
    ],
  }),
};

async function setupVisualTests() {
  const { webcrypto } = await import("node:crypto");
  vi.stubGlobal("crypto", webcrypto);
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: JSON.parse(visualFiles["preview.json"]),
    store: {},
  });
  return {
    list: vi.fn(),
    read: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
    flush: vi.fn(),
  };
}
function frameEvent(
  frame: HTMLIFrameElement,
  payload: Record<string, unknown>,
  origin = "null",
) {
  fireEvent(
    window,
    new MessageEvent("message", {
      source: frame.contentWindow,
      origin,
      data: {
        type: "savia-plugin-ide",
        session: frame.getAttribute("srcdoc"),
        ...payload,
      },
    }),
  );
}
async function beginInspection() {
  fireEvent.click(screen.getByRole("button", { name: "Editar visualmente" }));
  const frame = (await screen.findByTitle(
    "Vista previa del plugin",
  )) as HTMLIFrameElement;
  previewReady();
  const instrumented = mocks.compile.mock.calls.at(-1)?.[0][
    "entry.tsx"
  ] as string;
  const ids = [...instrumented.matchAll(/data-savia-visual="([^"]+)"/g)].map(
    (match) => match[1],
  );
  expect(ids).toHaveLength(2);
  frameEvent(frame, { type: "savia-visual-targets", ids: [...ids, "unknown"] });
  const input = await screen.findByLabelText("Texto visible");
  expect(
    screen
      .getAllByRole("option")
      .filter(
        (option) =>
          option.parentElement?.getAttribute("aria-label") ===
          "Elemento seleccionado",
      ),
  ).toHaveLength(2);
  return { frame, ids, input };
}

it("stages only replayable visual edits and requires ordered checks from the isolated frame before applying", async () => {
  const revisions = await setupVisualTests();
  const draft = vi.fn();
  render(
    <PluginIde
      tenantId={2}
      initialFiles={visualFiles}
      onDraftChange={draft}
      revisions={revisions}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  const { frame, input, ids } = await beginInspection();
  expect(input).toHaveValue("Summary");
  frameEvent(
    frame,
    { type: "savia-visual-pick", id: ids[1] },
    "https://other.invalid",
  );
  frameEvent(frame, { type: "savia-visual-pick", id: ids[1], session: "old" });
  frameEvent(frame, {
    type: "savia-visual-pick",
    id: "unknown",
    file: "store.json",
  });
  expect(input).toHaveValue("Summary");
  frameEvent(frame, { type: "savia-visual-pick", id: ids[1] });
  expect(input).toHaveValue("Create");
  frameEvent(frame, { type: "savia-visual-pick", id: ids[0] });
  fireEvent.change(input, { target: { value: "" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Escribe un texto");
  expect(screen.getByRole("button", { name: "Probar cambios" })).toBeDisabled();
  const value = 'Área <Q4> "equipo" 😀';
  fireEvent.change(input, { target: { value } });
  const tryChanges = screen.getByRole("button", { name: "Probar cambios" });
  await waitFor(
    () => {
      expect(draft.mock.calls.at(-1)?.[0].pendingProposal?.visual).toBe(true);
      expect(tryChanges).toBeEnabled();
    },
    { timeout: 5000 },
  );
  const staged = draft.mock.calls.at(-1)?.[0];
  expect(staged.files).toEqual(visualFiles);
  expect(staged.pendingProposal).toMatchObject({
    visual: true,
    patch: { format: "savia.draft-diff.v1" },
  });
  expect(staged.pendingProposal.files).toBeUndefined();
  expect(JSON.stringify(staged)).not.toContain("data-savia-visual");
  const { applyDraftPatch } =
    await import("@savia/studio-shared/plugin-draft-diff");
  const candidate = await applyDraftPatch(
    visualFiles,
    staged.pendingProposal.patch,
  );
  expect(candidate["entry.tsx"]).toContain("{" + JSON.stringify(value) + "}");
  expect(revisions.commit).not.toHaveBeenCalled();
  expect(mocks.requestResponse).not.toHaveBeenCalled();
  fireEvent.click(tryChanges);
  const checks = (await screen.findByTitle(
    "Pruebas automáticas del plugin",
  )) as HTMLIFrameElement;
  const displayed = screen.getByTitle(
    "Vista previa del plugin",
  ) as HTMLIFrameElement;
  expect(displayed).not.toBe(frame);
  expect(checks.getAttribute("srcdoc")).not.toEqual(
    displayed.getAttribute("srcdoc"),
  );
  expect(mocks.compile).toHaveBeenLastCalledWith(candidate);
  const apply = screen.getByRole("button", { name: "Aplicar al borrador" });
  previewReady();
  frameEvent(checks, { kind: "ready" });
  frameEvent(displayed, {
    kind: "check",
    session: checks.getAttribute("srcdoc"),
    index: 0,
    passed: true,
  });
  frameEvent(
    checks,
    { kind: "check", index: 0, passed: true },
    "https://other.invalid",
  );
  frameEvent(checks, { kind: "check", index: 1, passed: true });
  frameEvent(checks, { kind: "ready" });
  expect(apply).toBeDisabled();
  frameEvent(checks, { kind: "check", index: 0, passed: true });
  frameEvent(checks, { kind: "check", index: 1, passed: true });
  expect(apply).toBeDisabled();
  frameEvent(checks, { kind: "ready" });
  expect(apply).toBeEnabled();
  expect(screen.queryByTitle("Pruebas automáticas del plugin")).toBeNull();
  fireEvent.click(apply);
  await waitFor(() =>
    expect(revisions.commit).toHaveBeenCalledWith(visualFiles, candidate, {
      revisionOrigin: "visual",
    }),
  );
  expect(revisions.commit).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(draft.mock.calls.at(-1)?.[0].pendingProposal).toBeNull(),
  );
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.pack).not.toHaveBeenCalled();
});

it("keeps the previous Runner proposal when visual edits are reverted and sends only the selected source location on request", async () => {
  await setupVisualTests();
  const { createDraftPatch } =
    await import("@savia/studio-shared/plugin-draft-diff");
  const previous = {
    ...visualFiles,
    "entry.tsx": visualFiles["entry.tsx"].replace("Summary", "Runner title"),
  };
  const pending = {
    provider: "companion-runner" as const,
    message: "Title",
    patch: await createDraftPatch(visualFiles, previous),
  };
  const draft = vi.fn();
  const next = {
    ...previous,
    "entry.tsx": previous["entry.tsx"].replace("Create", "Create item"),
  };
  mocks.requestResponse.mockResolvedValue(sseSuccess("Updated action", next));
  render(
    <PluginIde
      tenantId={2}
      initialFiles={visualFiles}
      initialProvider="companion-runner"
      initialProposal={{ ...pending, files: previous }}
      onDraftChange={draft}
      onPersistDraft={vi.fn().mockResolvedValue(undefined)}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  const { frame, input, ids } = await beginInspection();
  expect(input).toHaveValue("Runner title");
  fireEvent.change(input, { target: { value: "Temporary title" } });
  await waitFor(() =>
    expect(draft.mock.calls.at(-1)?.[0].pendingProposal?.visual).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "Descartar edición" }));
  expect(input).toHaveValue("Runner title");
  expect(draft.mock.calls.at(-1)?.[0].pendingProposal).toEqual(pending);
  frameEvent(frame, { type: "savia-visual-pick", id: null });
  expect(screen.queryByLabelText("Texto visible")).toBeNull();
  expect(screen.getByLabelText("Elemento seleccionado")).toHaveValue("");
  frameEvent(frame, { type: "savia-visual-pick", id: ids[1] });
  fireEvent.click(screen.getByRole("button", { name: "Pedir a Runner" }));
  const prompt = await screen.findByLabelText("Describe tu plugin");
  await waitFor(() => expect(prompt).toBeEnabled());
  expect(mocks.requestResponse).not.toHaveBeenCalled();
  fireEvent.change(prompt, { target: { value: "Rename this action" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(1));
  const body = streamPayload();
  expect(body).toMatchObject({
    provider: "companion-runner",
    files: previous,
    runnerEdit: { path: "entry.tsx", selection: { tag: "button", line: 3 } },
    diagnostics: "",
  });
  expect(JSON.stringify(body)).not.toContain("data-savia-visual");
  await waitFor(() => expect(mocks.compile).toHaveBeenLastCalledWith(next));
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("retests a reopened visual proposal and offers a bounded Runner repair after a failing check", async () => {
  const revisions = await setupVisualTests();
  const { createDraftPatch } =
    await import("@savia/studio-shared/plugin-draft-diff");
  const candidate = {
    ...visualFiles,
    "entry.tsx": visualFiles["entry.tsx"].replace("Create", "Submit"),
  };
  const pending = {
    visual: true as const,
    provider: "openrouter" as const,
    message: "Visual",
    patch: await createDraftPatch(visualFiles, candidate),
    files: candidate,
  };
  mocks.requestResponse.mockResolvedValue(sseSuccess("Repair", visualFiles));
  render(
    <PluginIde
      tenantId={2}
      initialFiles={visualFiles}
      initialProposal={pending}
      revisions={revisions}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Aplicar cambios" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Probar propuesta" }));
  const checks = (await screen.findByTitle(
    "Pruebas automáticas del plugin",
  )) as HTMLIFrameElement;
  previewReady();
  frameEvent(checks, { kind: "check", index: 0, passed: true });
  frameEvent(checks, {
    kind: "check",
    index: 1,
    passed: false,
    step: 1,
    message: "secret text from the frame",
  });
  expect(screen.getByText("Paso 1")).toBeInTheDocument();
  expect(
    screen.getByText("Se esperaba «Create» en create."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Aplicar al borrador" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  expect(screen.queryByText(/secret text from/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Corregir con Runner" }));
  expect(mocks.requestResponse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(1));
  const body = streamPayload();
  expect(body.provider).toBe("companion-runner");
  expect(body.files).toEqual(candidate);
  expect(body.runnerEdit).toEqual({ path: "entry.tsx", repairPreview: true });
  expect(body.diagnostics).toContain("preview.json checks[0].steps[0]");
  expect(JSON.stringify(body)).not.toContain("secret text");
  expect(revisions.commit).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("repairs a retained plugin from its source when the fixtures tab was active", async () => {
  await setupVisualTests();
  const modules = {
    "demo/other.tsx": "export const other = 1;",
    "demo/entry.tsx": visualFiles["entry.tsx"],
  };
  const files = {
    ...visualFiles,
    "entry.tsx": "compiled-fallback",
    "original-source.json": JSON.stringify(modules),
  };
  const repaired = visualFiles["entry.tsx"] + "\n// repaired";
  mocks.requestResponse.mockResolvedValue(
    sseSuccess("Repair", { ...visualFiles, "entry.tsx": repaired }),
  );
  render(
    <PluginIde
      tenantId={12}
      initialFiles={files}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Archivos", exact: true }),
  );
  fireEvent.click(screen.getByRole("treeitem", { name: /preview\.json/ }));
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  const checks = (await screen.findByTitle(
    "Pruebas automáticas del plugin",
  )) as HTMLIFrameElement;
  previewReady();
  frameEvent(checks, { kind: "check", index: 0, passed: true });
  frameEvent(checks, { kind: "check", index: 1, passed: false, step: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Corregir con Runner" }));
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(1));
  expect(streamPayload()).toMatchObject({
    provider: "companion-runner",
    runnerEdit: { path: "src/demo/entry.tsx", repairPreview: true },
    files: visualFiles,
  });
  expect(JSON.stringify(streamPayload())).not.toMatch(
    /compiled-fallback|other\.tsx|original-source/,
  );
  await waitFor(() =>
    expect(mocks.compile).toHaveBeenCalledWith({
      ...files,
      "original-source.json": JSON.stringify({
        ...modules,
        "demo/entry.tsx": repaired,
      }),
    }),
  );
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("accepts test selectors only from the active preview and waits for an explicit Runner request", async () => {
  const revisions = await setupVisualTests();
  mocks.compile.mockResolvedValue({
    entryJs: "compiled",
    fixtures: { collections: {}, settings: {} },
    store: {},
  });
  mocks.requestResponse.mockReturnValue(new Promise(() => {}));
  render(
    <PluginIde
      tenantId={2}
      initialFiles={{
        ...visualFiles,
        "preview.json": '{"collections":{},"settings":{}}',
      }}
      revisions={revisions}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  const frame = (await screen.findByTitle(
    "Vista previa del plugin",
  )) as HTMLIFrameElement;
  previewReady();
  fireEvent.click(screen.getByRole("button", { name: /Pruebas.*1\/1/ }));
  const selectors = [
    { testId: "create", tag: "button" },
    { testId: "tasks-table", tag: "table" },
  ];
  frameEvent(
    frame,
    { kind: "targets", targets: selectors },
    "https://other.invalid",
  );
  frameEvent(frame, {
    kind: "targets",
    targets: selectors,
    session: "previous",
  });
  frameEvent(frame, {
    kind: "targets",
    targets: [{ ...selectors[0], text: "untrusted value" }],
  });
  frameEvent(frame, { kind: "targets", targets: [selectors[0], selectors[0]] });
  expect(
    screen.queryByRole("button", { name: "Generar pruebas con Runner" }),
  ).toBeNull();
  frameEvent(frame, { kind: "targets", targets: selectors });
  fireEvent.click(
    screen.getByRole("button", { name: "Generar pruebas con Runner" }),
  );
  expect(mocks.requestResponse).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Enviar a la IA" }));
  await waitFor(() => expect(mocks.requestResponse).toHaveBeenCalledTimes(1));
  expect(streamPayload()).toMatchObject({
    provider: "companion-runner",
    runnerEdit: {
      path: "entry.tsx",
      generateChecks: true,
      testTargets: selectors,
    },
  });
  expect(JSON.stringify(streamPayload())).not.toContain("untrusted value");
  expect(revisions.commit).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
});

it("revalidates each fixed viewport and ignores a check result from the old width", async () => {
  await setupVisualTests();
  render(
    <PluginIde
      tenantId={2}
      initialFiles={visualFiles}
      onClose={vi.fn()}
      onPublished={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Ejecutar vista previa" }),
  );
  const previous = (await screen.findByTitle(
    "Pruebas automáticas del plugin",
  )) as HTMLIFrameElement;
  const oldSession = previous.getAttribute("srcdoc");
  previewReady();
  fireEvent.click(screen.getByRole("button", { name: "Móvil · 390 px" }));
  const next = (await screen.findByTitle(
    "Pruebas automáticas del plugin",
  )) as HTMLIFrameElement;
  expect(next.getAttribute("srcdoc")).not.toBe(oldSession);
  expect(next.style.width).toBe("390px");
  previewReady();
  frameEvent(next, {
    kind: "check",
    index: 0,
    passed: true,
    session: oldSession,
  });
  frameEvent(next, { kind: "check", index: 1, passed: true });
  frameEvent(next, { kind: "ready" });
  expect(
    screen.getByRole("button", { name: "Publicar y activar en este espacio" }),
  ).toBeDisabled();
  frameEvent(next, { kind: "check", index: 0, passed: true });
  frameEvent(next, { kind: "check", index: 1, passed: true });
  frameEvent(next, { kind: "ready" });
  expect(
    screen.getByRole("button", { name: /Pruebas.*2\/2/ }),
  ).toBeInTheDocument();
  expect(mocks.publish).not.toHaveBeenCalled();
});
