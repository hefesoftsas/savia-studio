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
  expect(guide).toHaveAttribute(
    "href",
    "#/studio?tenantId=12&view=admin&tab=extensions&help=vscode",
  );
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

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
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
    fireEvent.click(screen.getByRole("button", { name: "Extensions" }));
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

it("keeps multi-module editing in the code editor instead of generating an ignored compiled entry", () => {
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
    screen.getByText(/El asistente aún no edita proyectos/),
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
