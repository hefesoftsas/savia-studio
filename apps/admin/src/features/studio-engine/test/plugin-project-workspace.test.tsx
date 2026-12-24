import React from "react";
import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import Workspace from "../plugin-project-workspace";
import { setStudioRuntime } from "../runtime";
import { pluginProjectIdSchema } from "@savia/studio-shared/plugin-projects";
const mocks = vi.hoisted(() => ({
  identity: vi.fn().mockResolvedValue({ id: "alice" }),
}));
vi.mock("@/features/assistant/assistant-context", () => ({
  useAppServices: () => ({
    apiClient: {},
    authSession: { getIdentity: mocks.identity },
  }),
}));
vi.mock("../plugin-ide", () => ({
  default: ({
    initialFiles,
    revisions,
    initialInstalledEditorExtensions,
    onDraftChange,
    onRemoveInstalledEditorExtension,
    onClose,
    onPublished,
    saveStatus,
    backLabel,
  }: any) => {
    const [publishedCallbackComplete, setPublishedCallbackComplete] =
      React.useState(false);
    const [references, setReferences] = React.useState(
      initialInstalledEditorExtensions,
    );
    const [removalError, setRemovalError] = React.useState("");
    return (
      <div>
        <p data-testid="save-status">{saveStatus}</p>
        {removalError && <p role="alert">{removalError}</p>}
        <textarea
          aria-label="source"
          defaultValue={initialFiles["entry.tsx"]}
          onChange={(event) =>
            onDraftChange({
              files: { ...initialFiles, "entry.tsx": event.target.value },
              history: [],
              ...(initialInstalledEditorExtensions?.length
                ? { installedEditorExtensions: references }
                : {}),
            })
          }
        />
        <button
          type="button"
          onClick={() => {
            void revisions
              .commit(
                initialFiles,
                { ...initialFiles, "entry.tsx": "restored" },
                { restoreVersion: 1 },
              )
              .catch(() => {});
          }}
        >
          Restore draft
        </button>
        {references?.length > 0 && (
          <button
            type="button"
            onClick={() =>
              void onRemoveInstalledEditorExtension(
                references[0].installationId,
                () => setReferences([]),
              ).catch((error: unknown) => setRemovalError(String(error)))
            }
          >
            Remove enabled extension
          </button>
        )}
        <button type="button" aria-label={backLabel} onClick={onClose}>
          Close editor
        </button>
        <button
          type="button"
          onClick={async () => {
            await onPublished();
            setPublishedCallbackComplete(true);
          }}
        >
          Publish release
        </button>
        {publishedCallbackComplete && <p>Publication callback completed</p>}
      </div>
    );
  },
}));
const files = {
  "entry.tsx": "original",
  "savia-extension.json": "{}",
  "store.json": "{}",
  "preview.json": "{}",
};
const id = "d67c9667-4df6-48be-a94a-c2e28c88ea6b";
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

async function verifyProjectRemoval(blocked: boolean) {
  const installationId = "f3286d10-a0b8-48c8-ad88-c6adbe54fa01";
  const references = [{ installationId, sha256: "a".repeat(64) }];
  let server = {
    id,
    updatedAt: "today",
    version: 1,
    files,
    history: [],
    installedEditorExtensions: references,
  };
  let finishRemoval!: () => void;
  const deletePaths: string[] = [];
  const writes: Array<{
    version: number;
    files: typeof files;
    installedEditorExtensions: typeof references;
  }> = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({
          data: [
            {
              id,
              label: "Draft",
              updatedAt: "today",
              version: server.version,
            },
          ],
        });
      if (path === `/api/plugin-projects/${id}`) {
        if (init?.method === "PUT") {
          const draft = JSON.parse(String(init.body));
          writes.push(draft);
          if (draft.version !== server.version)
            return Response.json({ error: "Conflict" }, { status: 409 });
          server = { ...server, ...draft, version: server.version + 1 };
        }
        return Response.json({ data: server });
      }
      if (
        path.startsWith(
          `/api/plugin-editor-extensions/installed/${installationId}?`,
        )
      ) {
        deletePaths.push(path);
        expect(init?.method).toBe("DELETE");
        return new Promise((resolve) => {
          finishRemoval = () => {
            if (blocked) {
              resolve(
                Response.json(
                  { error: "Extension is referenced by projects." },
                  { status: 409 },
                ),
              );
              return;
            }
            server = {
              ...server,
              installedEditorExtensions: [],
              version: server.version + 1,
            };
            resolve(Response.json({ projectVersion: server.version }));
          };
        });
      }
      if (path === "/api/plugin-store") return Response.json({ data: [] });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(await screen.findByText("Draft"));
  const editor = await screen.findByRole("textbox", { name: "source" });
  fireEvent.change(editor, { target: { value: "before removal" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Remove enabled extension" }),
  );
  await waitFor(() => expect(finishRemoval).toBeTypeOf("function"));
  expect(deletePaths).toEqual([
    `/api/plugin-editor-extensions/installed/${installationId}?projectId=${id}&projectVersion=2`,
  ]);
  expect(writes).toMatchObject([
    {
      version: 1,
      files: { "entry.tsx": "before removal" },
      installedEditorExtensions: references,
    },
  ]);
  fireEvent.change(editor, { target: { value: "during removal" } });
  if (blocked)
    fireEvent.click(screen.getByRole("button", { name: "Volver a proyectos" }));
  await act(async () => finishRemoval());
  await waitFor(
    () =>
      expect(writes[1]).toMatchObject({
        version: blocked ? 2 : 3,
        files: { "entry.tsx": "during removal" },
        installedEditorExtensions: blocked ? references : [],
      }),
    { timeout: 2_000 },
  );
  if (blocked) {
    expect(await screen.findByText("Draft")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "source" })).toBeNull();
    expect(server.installedEditorExtensions).toEqual(references);
  }
  expect(
    screen.queryByRole("button", { name: "Remove enabled extension" }),
  ).toBeNull();
  expect(server.version).toBe(blocked ? 3 : 4);
}

it.each([false, true])(
  "keeps edits made during removal (leave after a blocked removal: %s)",
  verifyProjectRemoval,
);

it.each([false, true])(
  "saves edits delivered while returning to projects and refreshes the list version (auto-saved: %s)",
  async (autoSaved) => {
    let lists = 0;
    let version = 1;
    let serverFiles = files;
    let finishList!: () => void;
    const writes: Array<{ version: number; files: typeof files }> = [];
    setStudioRuntime({
      embedded: true,
      tenantId: 1,
      pluginTransport: async (path, init) => {
        if (path === "/api/plugin-projects") {
          const response = Response.json({
            data: [{ id, label: "Draft", updatedAt: "today", version }],
          });
          if (++lists === 2)
            return new Promise((resolve) => {
              finishList = () => resolve(response);
            });
          return response;
        }
        if (path === `/api/plugin-projects/${id}`) {
          if (init?.method === "PUT") {
            const draft = JSON.parse(String(init.body));
            writes.push(draft);
            serverFiles = draft.files;
            version += 1;
          }
          return Response.json({
            data: { id, files: serverFiles, history: [], version },
          });
        }
        if (path === "/api/plugin-store") return Response.json({ data: [] });
        if (path.endsWith("/registry"))
          return Response.json({ canPublish: false });
        throw new Error(`Unexpected request: ${path}`);
      },
    });
    render(
      <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />,
    );
    fireEvent.click(await screen.findByText("Draft"));
    const editor = await screen.findByRole("textbox", { name: "source" });
    fireEvent.click(screen.getByRole("button", { name: "Volver a proyectos" }));
    await waitFor(() => expect(finishList).toBeTypeOf("function"));
    fireEvent.change(editor, { target: { value: "Late edit" } });
    if (autoSaved) await waitFor(() => expect(writes).toHaveLength(1));
    finishList();

    fireEvent.click(await screen.findByText("Draft"));
    expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
      "Late edit",
    );
    expect(
      writes.map((write) => [write.version, write.files["entry.tsx"]]),
    ).toEqual([[1, "Late edit"]]);
    expect(lists).toBe(3);
  },
);

it("refreshes the store picker after publication and before returning to projects", async () => {
  const calls: string[] = [];
  let latestVersion = "1.1.7";
  let finishPublication!: () => void;
  const onPublished = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finishPublication = () => {
          latestVersion = "1.1.8";
          resolve();
        };
      }),
  );
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      calls.push(path);
      if (path === "/api/plugin-projects")
        return Response.json({
          data: [{ id, label: "Draft", updatedAt: "today", version: 1 }],
        });
      if (path === `/api/plugin-projects/${id}`)
        return Response.json({ data: { id, files, history: [], version: 1 } });
      if (path === "/api/plugin-store")
        return Response.json({
          data: ["1.1.7", ...(latestVersion === "1.1.8" ? ["1.1.8"] : [])].map(
            (version) => ({
              manifest: { id: "custom.demo", label: "Demo" },
              version,
            }),
          ),
        });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT")
        return Response.json({
          data: { id, files, history: [], version: 2 },
        });
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(
    <Workspace tenantId={1} onClose={() => {}} onPublished={onPublished} />,
  );
  fireEvent.click(await screen.findByText("Draft"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Publish release" }),
  );
  expect(calls.filter((path) => path === "/api/plugin-store")).toHaveLength(1);
  finishPublication();
  await waitFor(() =>
    expect(calls.filter((path) => path === "/api/plugin-store")).toHaveLength(
      2,
    ),
  );
  expect(onPublished).toHaveBeenCalledOnce();
  expect(
    await screen.findByText("Publication callback completed"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Volver a proyectos" }));

  expect(await screen.findByText("1.1.8")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Editar última versión" }),
  ).toBeVisible();
  fireEvent.click(screen.getByText("Versiones anteriores (1)"));
  expect(screen.getByText("1.1.7")).toBeVisible();
  expect(screen.getByRole("button", { name: "Usar como base" })).toBeVisible();
});
it("keeps publication successful when the follow-up catalog refresh fails", async () => {
  let catalogRequests = 0;
  const onPublished = vi.fn(async () => {});
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({
          data: [{ id, label: "Draft", updatedAt: "today", version: 1 }],
        });
      if (path === `/api/plugin-projects/${id}`)
        return Response.json({ data: { id, files, history: [], version: 1 } });
      if (path === "/api/plugin-store") {
        catalogRequests++;
        return catalogRequests === 1
          ? Response.json({
              data: [
                {
                  manifest: { id: "custom.demo", label: "Demo" },
                  version: "1.1.7",
                },
              ],
            })
          : Response.json({ error: "catalog unavailable" }, { status: 503 });
      }
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT")
        return Response.json({
          data: { id, files, history: [], version: 2 },
        });
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(
    <Workspace tenantId={1} onClose={() => {}} onPublished={onPublished} />,
  );
  fireEvent.click(await screen.findByText("Draft"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Publish release" }),
  );

  expect(
    await screen.findByText("Publication callback completed"),
  ).toBeVisible();
  expect(onPublished).toHaveBeenCalledOnce();
  expect(
    screen.getByText(
      /El plugin se publicó, pero no se pudo actualizar el catálogo\. Recarga la página/i,
    ),
  ).toBeVisible();
});
it("resumes server drafts and saves through the original tenant transport after navigation", async () => {
  const calls: { path: string; body: any }[] = [];
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({
      path,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (path === "/api/plugin-projects")
      return Response.json({
        data: [{ id, label: "Draft", updatedAt: "today" }],
      });
    if (path.endsWith("/registry")) return Response.json({ canPublish: false });
    return Response.json({
      data: { id, files, history: [], version: init?.method === "PUT" ? 2 : 1 },
    });
  });
  setStudioRuntime({ embedded: true, tenantId: 1, pluginTransport: transport });
  const view = render(
    <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />,
  );
  fireEvent.click(await screen.findByText("Draft"));
  fireEvent.change(await screen.findByLabelText("source"), {
    target: { value: "recovered edit" },
  });
  expect(screen.getByTestId("save-status")).toHaveTextContent("Guardando");
  await waitFor(() =>
    expect(
      localStorage.getItem(`savia:plugin-project:alice:1:${id}`),
    ).toContain("recovered edit"),
  );
  const other = vi.fn();
  setStudioRuntime({ embedded: true, tenantId: 2, pluginTransport: other });
  view.unmount();
  await waitFor(() =>
    expect(
      calls.some((call) => call.body?.files["entry.tsx"] === "recovered edit"),
    ).toBe(true),
  );
  expect(other).not.toHaveBeenCalled();
});
it("flushes editor changes and returns to the project list when the IDE closes", async () => {
  const writes: any[] = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({ data: [{ id, label: "Draft" }] });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        writes.push(JSON.parse(String(init.body)));
        return Response.json({
          data: { id, files, history: [], version: 2 },
        });
      }
      return Response.json({ data: { id, files, history: [], version: 1 } });
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(await screen.findByText("Draft"));
  fireEvent.change(await screen.findByLabelText("source"), {
    target: { value: "edited before close" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Volver a proyectos" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].files["entry.tsx"]).toBe("edited before close");
  expect(await screen.findByText("Tus proyectos de plugins")).toBeVisible();
  expect(screen.getByRole("link", { name: "Guía de VS Code" })).toHaveAttribute(
    "href",
    "#/plugins?tenantId=1&help=vscode",
  );
});
it("reconciles a Save as copy retry after its first response is lost", async () => {
  const projects = new Map<string, Record<string, unknown>>();
  let sourceId = "";
  const copyIds: string[] = [];
  let copyReconciliationUnavailable = false;
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (path.startsWith("/api/plugin-projects/") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        const projectId = path.split("/").at(-1)!;
        if (body.version === 0 && !sourceId) {
          sourceId = projectId;
          const created = { ...body, id: projectId, version: 1 };
          projects.set(projectId, created);
          return Response.json({ data: created });
        }
        if (projectId === sourceId) {
          return Response.json(
            { error: "Source save failed" },
            { status: 503 },
          );
        }
        copyIds.push(projectId);
        if (projects.has(projectId))
          return Response.json(
            { error: "Project already exists" },
            { status: 409 },
          );
        const copy: Record<string, unknown> = {
          ...body,
          id: projectId,
          version: 1,
        };
        projects.set(projectId, copy);
        if (copyIds.length === 1) {
          copyReconciliationUnavailable = true;
          return Response.json(
            { error: "Copy response lost" },
            { status: 503 },
          );
        }
        return Response.json({ data: copy });
      }
      if (path.startsWith("/api/plugin-projects/")) {
        const projectId = path.split("/").at(-1)!;
        const saved = projects.get(projectId);
        if (saved && copyReconciliationUnavailable) {
          copyReconciliationUnavailable = false;
          return Response.json(
            { error: "Reconciliation unavailable" },
            { status: 503 },
          );
        }
        return saved
          ? Response.json({ data: saved })
          : new Response(null, { status: 404 });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Nuevo proyecto" }),
  );
  const source = await screen.findByRole("textbox", { name: "source" });
  fireEvent.change(source, { target: { value: "edited source" } });
  expect(await screen.findByText(/Source save failed/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Guardar como copia" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Copy response lost",
  );
  expect(projects.size).toBe(2);

  fireEvent.click(screen.getByRole("button", { name: "Guardar como copia" }));
  await waitFor(() =>
    expect(screen.getByTestId("save-status")).toHaveTextContent("Guardado"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
    "edited source",
  );
  expect(copyIds).toHaveLength(2);
  expect(new Set(copyIds).size).toBe(1);
  expect(projects.size).toBe(2);
});
it("does not activate a Save as copy result after its source session ends", async () => {
  let resolveCopy!: (response: Response) => void;
  const copyResponse = new Promise<Response>((resolve) => {
    resolveCopy = resolve;
  });
  const recoveredSource = "edited source";
  const close = vi.fn();
  let copyId = "";
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({ data: [{ id, label: "Draft", version: 1 }] });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (
        path === `/api/plugin-projects/${id}` &&
        (!init?.method || init.method === "GET")
      )
        return Response.json({ data: { id, files, history: [], version: 1 } });
      if (init?.method === "PUT" && path === `/api/plugin-projects/${id}`)
        return Response.json({ error: "Source save failed" }, { status: 503 });
      if (init?.method === "PUT") {
        copyId = path.split("/").at(-1)!;
        return copyResponse;
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={close} onPublished={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "source" }), {
    target: { value: recoveredSource },
  });
  expect(await screen.findByText(/Source save failed/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Guardar como copia" }));
  await waitFor(() => expect(copyId).not.toBe(""));
  await act(async () => {
    window.dispatchEvent(new Event("savia:session-cleared"));
  });
  await act(async () =>
    resolveCopy(
      Response.json({
        data: {
          id: copyId,
          files: { ...files, "entry.tsx": recoveredSource },
          history: [],
          version: 1,
        },
      }),
    ),
  );

  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "source" })).toBeNull(),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(localStorage.getItem(`savia:plugin-project:alice:1:${id}`)).toContain(
    recoveredSource,
  );
});
it("does not activate a copy after the source draft changes during its request", async () => {
  let resolveCopy!: (response: Response) => void;
  let copyId = "";
  let copyBody: Record<string, any> | undefined;
  const copyResponse = new Promise<Response>((resolve) => {
    resolveCopy = resolve;
  });
  const close = vi.fn();
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({ data: [{ id, label: "Draft", version: 1 }] });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (
        path === `/api/plugin-projects/${id}` &&
        (!init?.method || init.method === "GET")
      )
        return Response.json({ data: { id, files, history: [], version: 1 } });
      if (init?.method === "PUT" && path === `/api/plugin-projects/${id}`)
        return Response.json({ error: "Source save failed" }, { status: 503 });
      if (init?.method === "PUT") {
        copyId = path.split("/").at(-1)!;
        copyBody = JSON.parse(String(init.body));
        return copyResponse;
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={close} onPublished={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
  const source = await screen.findByRole("textbox", { name: "source" });
  fireEvent.change(source, { target: { value: "copy snapshot" } });
  expect(await screen.findByText(/Source save failed/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Guardar como copia" }));
  await waitFor(() => expect(copyId).not.toBe(""));
  fireEvent.change(source, { target: { value: "newer source edit" } });
  await act(async () =>
    resolveCopy(
      Response.json({
        data: {
          ...copyBody,
          id: copyId,
          version: 1,
        },
      }),
    ),
  );

  expect(await screen.findByRole("textbox", { name: "source" })).toHaveValue(
    "newer source edit",
  );
  expect(close).not.toHaveBeenCalled();
  expect(localStorage.getItem(`savia:plugin-project:alice:1:${id}`)).toContain(
    "newer source edit",
  );
});
it("loads the selected release source into a new project and clears the deep link", async () => {
  const calls: string[] = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      calls.push(path);
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path === "/api/plugin-store")
        return Response.json({
          data: [
            {
              manifest: { id: "custom.demo", label: "Demo" },
              version: "1.0.0",
            },
          ],
        });
      if (path.startsWith("/api/plugin-store/custom.demo/source?"))
        return Response.json({ data: { files, history: [] } });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        return Response.json({
          data: {
            id: "new-draft",
            label: "Demo source",
            files: JSON.parse(String(init.body)).files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  const sourceOpened = vi.fn();
  render(
    <Workspace
      tenantId={1}
      source={{ id: "custom.demo", version: "1.0.0" }}
      onSourceOpened={sourceOpened}
      onClose={() => {}}
      onPublished={() => {}}
    />,
  );
  expect(await screen.findByLabelText("source")).toHaveValue("original");
  expect(
    calls.some(
      (path) => path === "/api/plugin-store/custom.demo/source?version=1.0.0",
    ),
  ).toBe(true);
  expect(sourceOpened).toHaveBeenCalledOnce();
});
it("lists published store versions and opens the selected one as a new project", async () => {
  const calls: string[] = [];
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      calls.push(path);
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path === "/api/plugin-store")
        return Response.json({
          data: [
            {
              manifest: { id: "custom.demo", label: "Demo" },
              version: "1.0.0",
            },
          ],
        });
      if (path.startsWith("/api/plugin-store/custom.demo/source?"))
        return Response.json({ data: { files, history: [] } });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        return Response.json({
          data: {
            id: "store-draft",
            label: "Demo",
            files: JSON.parse(String(init.body)).files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  expect(await screen.findByText("Abrir un plugin existente")).toBeVisible();
  fireEvent.click(
    await screen.findByRole("button", { name: "Editar última versión" }),
  );
  expect(await screen.findByLabelText("source")).toHaveValue("original");
  expect(
    calls.some(
      (path) => path === "/api/plugin-store/custom.demo/source?version=1.0.0",
    ),
  ).toBe(true);
});
it("marks only latest release for editing and forks older source at latest plus one patch", async () => {
  const calls: { path: string; body: any }[] = [];
  const catalog = [
    {
      manifest: { id: "custom.demo", label: "Demo", version: "1.2.0" },
      version: "1.2.0",
    },
    {
      manifest: { id: "custom.demo", label: "Demo", version: "1.4.3" },
      version: "1.4.3",
    },
  ];
  const oldFiles = {
    ...files,
    "savia-extension.json": JSON.stringify({
      format: "savia.extension",
      formatVersion: 1,
      id: "custom.demo",
      version: "1.2.0",
      label: "Demo",
      description: "Demo plugin.",
      requires: [],
      apiVersion: 1,
    }),
  };
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      calls.push({
        path,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path === "/api/plugin-store") return Response.json({ data: catalog });
      if (path === "/api/plugin-store/custom.demo/source?version=1.2.0")
        return Response.json({ data: { files: oldFiles, history: [] } });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        return Response.json({
          data: {
            id: "older-base-draft",
            label: "Demo",
            files: JSON.parse(String(init.body)).files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);

  expect(
    await screen.findByRole("button", { name: "Editar última versión" }),
  ).toBeVisible();
  expect(
    screen.getByText("Versiones anteriores (1)").closest("details"),
  ).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("Versiones anteriores (1)"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Usar como base" }),
  );

  expect(await screen.findByLabelText("source")).toHaveValue("original");
  await waitFor(() =>
    expect(
      calls.filter((call) => call.path === "/api/plugin-store"),
    ).toHaveLength(2),
  );
  const fork = calls.find((call) => call.body?.version === 0);
  expect(fork?.body.files["savia-extension.json"]).toContain(
    '"version": "1.4.4"',
  );
  expect(
    calls.some(
      (call) =>
        call.path === "/api/plugin-store/custom.demo/source?version=1.2.0",
    ),
  ).toBe(true);
  expect(
    calls.some(
      (call) =>
        call.path === "/api/plugin-store/custom.demo/source?version=1.4.3",
    ),
  ).toBe(false);
});
it("recovers compiled JavaScript when an older source archive omits imported assets", async () => {
  const calls: { path: string; body: any }[] = [];
  const incompleteSource = {
    ...files,
    "original-source.json": JSON.stringify({
      "src/entry.tsx":
        'import logo from "./logo.svg"; export const render = () => logo;',
    }),
  };
  const compiledEntry = "export const render = () => 'retained runtime';";
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      calls.push({
        path,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path === "/api/plugin-store")
        return Response.json({
          data: [
            {
              manifest: { id: "custom.demo", label: "Demo" },
              version: "1.0.0",
            },
          ],
        });
      if (path === "/api/plugin-store/custom.demo/source?version=1.0.0")
        return Response.json({
          data: { files: incompleteSource, history: [], synthesized: false },
        });
      if (path === "/api/plugin-store/custom.demo/entry?version=1.0.0")
        return new Response(compiledEntry, {
          headers: { "content-type": "text/javascript" },
        });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT")
        return Response.json({
          data: {
            id: "recovered-draft",
            label: "Demo",
            files: JSON.parse(String(init.body)).files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Editar última versión" }),
  );
  expect(await screen.findByLabelText("source")).toHaveValue(compiledEntry);
  expect(
    await screen.findByText(/no conserva todos sus archivos fuente/i),
  ).toBeVisible();
  await waitFor(() =>
    expect(
      calls.some(
        (call) =>
          call.body?.version === 0 &&
          call.body.files["entry.tsx"] === compiledEntry &&
          !call.body.files["original-source.json"],
      ),
    ).toBe(true),
  );
});
it("shows a compact localized date instead of the raw timestamp", async () => {
  const updatedAt = "2026-10-04T21:40:44.008Z";
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path) =>
      Response.json(
        path === "/api/plugin-projects"
          ? { data: [{ id, label: "Draft", updatedAt }] }
          : path.endsWith("/registry")
            ? { canPublish: false }
            : { data: { id, files, history: [], version: 1 } },
      ),
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  await screen.findByText("Draft");
  expect(screen.queryByText(updatedAt)).not.toBeInTheDocument();
  expect(screen.getByTitle(updatedAt)).toHaveTextContent(/2026/);
});
it("shows a dismissible notice when the store source was synthesized", async () => {
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects") return Response.json({ data: [] });
      if (path === "/api/plugin-store")
        return Response.json({
          data: [
            {
              manifest: { id: "custom.demo", label: "Demo" },
              version: "1.0.0",
            },
          ],
        });
      if (path.startsWith("/api/plugin-store/custom.demo/source?"))
        return Response.json({
          data: { files, history: [], synthesized: true },
        });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        return Response.json({
          data: {
            id: "new-draft",
            label: "Demo source",
            files: JSON.parse(String(init.body)).files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(
    <Workspace
      tenantId={1}
      source={{ id: "custom.demo", version: "1.0.0" }}
      onSourceOpened={() => {}}
      onClose={() => {}}
      onPublished={() => {}}
    />,
  );
  expect(await screen.findByLabelText("source")).toHaveValue("original");
  const notice = await screen.findByText(/no incluía su código fuente/);
  expect(notice.closest("[role='status']")).toHaveClass("border-amber-500/30");
  fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
  expect(
    screen.queryByText(/no incluía su código fuente/),
  ).not.toBeInTheDocument();
});
it("lists and reopens a newly created project after returning from the IDE", async () => {
  const draftId = "new-draft";
  let exists = false;
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-projects")
        return Response.json({
          data: exists
            ? [{ id: draftId, label: "New draft", updatedAt: "today" }]
            : [],
        });
      if (path === `/api/plugin-projects/${draftId}` && init?.method !== "PUT")
        return Response.json({
          data: {
            id: draftId,
            label: "New draft",
            files,
            history: [],
            version: 1,
          },
        });
      if (path.endsWith("/registry"))
        return Response.json({ canPublish: false });
      if (init?.method === "PUT") {
        exists = true;
        return Response.json({
          data: {
            id: draftId,
            label: "New draft",
            files,
            history: [],
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Nuevo proyecto" }),
  );
  expect(await screen.findByLabelText("source")).toHaveValue("original");
  fireEvent.click(screen.getByRole("button", { name: "Volver a proyectos" }));
  fireEvent.click(await screen.findByRole("button", { name: "New draft" }));
  expect(await screen.findByLabelText("source")).toHaveValue("original");
});
it("recovers unsaved local content for the same owner and version", async () => {
  localStorage.setItem(
    `savia:plugin-project:alice:1:${id}`,
    JSON.stringify({
      files: { ...files, "entry.tsx": "offline edit" },
      history: [],
      version: 1,
    }),
  );
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path) =>
      Response.json(
        path === "/api/plugin-projects"
          ? { data: [{ id, label: "Draft" }] }
          : path.endsWith("/registry")
            ? { canPublish: false }
            : { data: { id, files, history: [], version: 1 } },
      ),
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(await screen.findByText("Draft"));
  expect(await screen.findByLabelText("source")).toHaveValue("offline edit");
});
it.each([false, true])(
  "recovers source from an older draft with obsolete extension settings (needs copy: %s)",
  async (needsCopy) => {
    const recoveryKey = `savia:plugin-project:alice:1:${id}`;
    localStorage.setItem(
      recoveryKey,
      JSON.stringify({
        files: { ...files, "entry.tsx": "local source to recover" },
        history: [{ role: "user", content: "Keep this conversation" }],
        version: 1,
        editorExtensions: [needsCopy ? "savia.formatter" : "savia.retired"],
        installedEditorExtensions: [
          { installationId: id, sha256: "a".repeat(64) },
        ],
      }),
    );
    const save = vi.fn((path: string, requestBody: string) => {
      const record = JSON.parse(requestBody);
      if (record.version === 0 && record.installedEditorExtensions?.length)
        return Response.json(
          { error: "Obsolete extension reference" },
          { status: 422 },
        );
      return Response.json({
        data: { ...record, id: path.split("/").at(-1), version: 1 },
      });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 1,
      pluginTransport: async (path, init) => {
        if (path === "/api/plugin-projects")
          return Response.json({ data: [{ id, label: "Draft" }] });
        if (path.endsWith("/registry"))
          return Response.json({ canPublish: false });
        if (init?.method === "PUT") return save(path, String(init.body));
        return Response.json({
          data: { id, files, history: [], version: needsCopy ? 2 : 1 },
        });
      },
    });
    render(
      <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
    expect(await screen.findByLabelText("source")).toHaveValue(
      "local source to recover",
    );
    if (needsCopy) {
      expect(save).toHaveBeenCalledTimes(1);
      expect(JSON.parse(save.mock.calls[0][1])).toEqual({
        files: { ...files, "entry.tsx": "local source to recover" },
        history: [{ role: "user", content: "Keep this conversation" }],
        version: 0,
      });
      expect(localStorage.getItem(recoveryKey)).toBeNull();
    }
  },
);
it.each([true, false])(
  "creates a recovery copy only for divergent content when the files match (matching history: %s)",
  async (sameHistory) => {
    const recoveryKey = `savia:plugin-project:alice:1:${id}`;
    const source = "saved before the response was lost";
    const history = [{ role: "user", content: "Keep this conversation" }];
    localStorage.setItem(
      recoveryKey,
      JSON.stringify({
        files: {
          "preview.json": files["preview.json"],
          ...files,
          "entry.tsx": source,
        },
        history: sameHistory
          ? history
          : [{ role: "user", content: "Offline conversation" }],
        version: 1,
      }),
    );
    const save = vi.fn((path: string, body: string) => {
      return Response.json({
        data: { ...JSON.parse(body), id: path.split("/").at(-1), version: 1 },
      });
    });
    setStudioRuntime({
      embedded: true,
      tenantId: 1,
      pluginTransport: async (path, init) => {
        if (path === "/api/plugin-projects")
          return Response.json({ data: [{ id, label: "Draft" }] });
        if (path.endsWith("/registry"))
          return Response.json({ canPublish: false });
        if (init?.method === "PUT") return save(path, String(init.body));
        return Response.json({
          data: {
            id,
            files: { ...files, "entry.tsx": source },
            history,
            editorExtensions: ["savia.formatter"],
            version: 2,
          },
        });
      },
    });
    render(
      <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
    expect(await screen.findByLabelText("source")).toHaveValue(source);
    expect(save).toHaveBeenCalledTimes(sameHistory ? 0 : 1);
    expect(localStorage.getItem(recoveryKey)).toBeNull();
  },
);
it.each([false, true])(
  "reports recovery only after saving a separate project (retry: %s)",
  async (retry) => {
    const recoveryKey = `savia:plugin-project:alice:1:${id}`;
    localStorage.setItem(
      recoveryKey,
      JSON.stringify({
        files: { ...files, "entry.tsx": "stale local edit" },
        history: [],
        version: 1,
      }),
    );
    const writes: Array<{ path: string; version: number }> = [];
    const recoveryResponses: Array<(response: Response) => void> = [];
    setStudioRuntime({
      embedded: true,
      tenantId: 1,
      pluginTransport: async (path, init) => {
        if (path === "/api/plugin-projects")
          return Response.json({ data: [{ id, label: "Draft" }] });
        if (path.endsWith("/registry"))
          return Response.json({ canPublish: false });
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          writes.push({ path, ...body });
          return new Promise<Response>((resolve) => {
            recoveryResponses.push(resolve);
          });
        }
        return Response.json({ data: { id, files, history: [], version: 2 } });
      },
    });
    render(
      <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />,
    );
    const draft = await screen.findByRole("button", { name: "Draft" });
    await act(async () => fireEvent.click(draft));
    await waitFor(() => expect(recoveryResponses).toHaveLength(1));
    expect(draft).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Nuevo proyecto" }),
    ).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(draft);
    if (retry) {
      recoveryResponses[0](
        Response.json({ error: "Recovery unavailable" }, { status: 503 }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Recovery unavailable",
      );
      expect(localStorage.getItem(recoveryKey)).toContain("stale local edit");
      await act(async () => fireEvent.click(draft));
      await waitFor(() => expect(recoveryResponses).toHaveLength(2));
      expect(screen.queryByRole("alert")).toBeNull();
    }
    const recovered = writes.at(-1)!;
    recoveryResponses.at(-1)!(
      Response.json({
        data: { ...recovered, id: recovered.path.split("/").pop(), version: 1 },
      }),
    );
    expect(await screen.findByLabelText("source")).toHaveValue(
      "stale local edit",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Tus cambios se recuperaron en un proyecto separado.",
    );
    expect(localStorage.getItem(recoveryKey)).toBeNull();
    expect(writes).toHaveLength(retry ? 2 : 1);
    expect(recovered.path).not.toContain(id);
    expect(recovered.version).toBe(0);
  },
);
it.each([false, true])(
  "reuses a recovery project after a lost response only when it matches (changed: %s)",
  async (changed) => {
    vi.stubGlobal("crypto", webcrypto);
    const recoveryKey = `savia:plugin-project:alice:1:${id}`;
    const source = "unsaved offline source";
    localStorage.setItem(
      recoveryKey,
      JSON.stringify({
        files: { ...files, "entry.tsx": source },
        history: [],
        version: 1,
      }),
    );
    let disconnected = true;
    const recoveredProjects = new Map<string, object>();
    setStudioRuntime({
      embedded: true,
      tenantId: 1,
      pluginTransport: async (path, init) => {
        if (path === "/api/plugin-projects")
          return Response.json({ data: [{ id, label: "Draft" }] });
        if (path.endsWith("/registry"))
          return Response.json({ canPublish: false });
        if (path === `/api/plugin-projects/${id}`)
          return Response.json({
            data: { id, files, history: [], version: 2 },
          });
        if (init?.method === "PUT") {
          expect(
            pluginProjectIdSchema.safeParse(path.split("/").at(-1)).success,
          ).toBe(true);
          if (recoveredProjects.has(path))
            return Response.json(
              { error: "Project already exists" },
              { status: 409 },
            );
          const data = {
            ...JSON.parse(String(init.body)),
            id: path.split("/").at(-1),
            version: 1,
          };
          recoveredProjects.set(path, data);
          if (disconnected)
            return Response.json({ error: "Response lost" }, { status: 503 });
          return Response.json({ data });
        }
        if (disconnected)
          return Response.json(
            { error: "Connection unavailable" },
            { status: 503 },
          );
        const data = recoveredProjects.get(path);
        return data
          ? Response.json({ data })
          : new Response(null, { status: 404 });
      },
    });
    const workspace = (
      <Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />
    );
    try {
      const first = render(workspace);
      fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Response lost",
      );
      expect(recoveredProjects.size).toBe(1);
      expect(localStorage.getItem(recoveryKey)).toContain(source);
      first.unmount();

      if (changed) {
        const [path, saved] = [...recoveredProjects][0];
        recoveredProjects.set(path, {
          ...saved,
          files: { ...files, "entry.tsx": "changed in the saved copy" },
          version: 2,
        });
      }
      disconnected = false;
      render(workspace);
      fireEvent.click(await screen.findByRole("button", { name: "Draft" }));
      if (changed) {
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Project already exists",
        );
        expect(localStorage.getItem(recoveryKey)).toContain(source);
      } else {
        expect(await screen.findByLabelText("source")).toHaveValue(source);
        expect(localStorage.getItem(recoveryKey)).toBeNull();
      }
      expect(recoveredProjects.size).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("does not load another account’s browser recovery", async () => {
  localStorage.setItem(
    `savia:plugin-project:bob:1:${id}`,
    JSON.stringify({
      files: { ...files, "entry.tsx": "private bob draft" },
      history: [],
      version: 1,
    }),
  );
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path) =>
      Response.json(
        path === "/api/plugin-projects"
          ? { data: [{ id, label: "Draft" }] }
          : path.endsWith("/registry")
            ? { canPublish: false }
            : { data: { id, files, history: [], version: 1 } },
      ),
  });
  render(<Workspace tenantId={1} onClose={() => {}} onPublished={() => {}} />);
  fireEvent.click(await screen.findByText("Draft"));
  expect(await screen.findByLabelText("source")).toHaveValue("original");
});
it("closes on principal replacement so reopening captures a fresh identity and request controller", async () => {
  const transport = vi.fn(async (path: string, _init?: RequestInit) =>
    Response.json(
      path === "/api/plugin-projects"
        ? { data: [{ id, label: "Draft" }] }
        : path.endsWith("/registry")
          ? { canPublish: false }
          : { data: { id, files, history: [], version: 1 } },
    ),
  );
  setStudioRuntime({ embedded: true, tenantId: 1, pluginTransport: transport });
  const close = vi.fn();
  const first = render(
    <Workspace tenantId={1} onClose={close} onPublished={() => {}} />,
  );
  await screen.findByText("Draft");
  fireEvent(window, new Event("savia:principal-changed"));
  expect(close).toHaveBeenCalledOnce();
  first.unmount();
  render(<Workspace tenantId={1} onClose={close} onPublished={() => {}} />);
  await screen.findByText("Draft");
  const signals = transport.mock.calls
    .map((call) => (call[1] as RequestInit)?.signal)
    .filter(Boolean);
  expect(signals.at(-1)?.aborted).toBe(false);
});
it("keeps an open project workspace mounted after a same-principal profile refresh", async () => {
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path) =>
      Response.json(
        path === "/api/plugin-projects"
          ? { data: [{ id, label: "Draft" }] }
          : path.endsWith("/registry")
            ? { canPublish: false }
            : { data: { id, files, history: [], version: 1 } },
      ),
  });
  const close = vi.fn();
  render(<Workspace tenantId={1} onClose={close} onPublished={() => {}} />);
  fireEvent.click(await screen.findByText("Draft"));
  const editor = await screen.findByLabelText("source");
  fireEvent.change(editor, { target: { value: "unsaved source" } });

  fireEvent(window, new Event("savia:identity-changed"));

  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText("source")).toHaveValue("unsaved source");
});

it("shows the confirmed replacement in the editor after retrying a lost response and read", async () => {
  let reads = 0;
  let writes = 0;
  const transport = async (path: string, init?: RequestInit) => {
    if (path === "/api/plugin-projects")
      return Response.json({
        data: [{ id, label: "Draft", updatedAt: "today" }],
      });
    if (path.endsWith("/registry")) return Response.json({ canPublish: false });
    if (!path.endsWith(id)) return Response.json({ data: [] });
    if (init?.method === "PUT") {
      writes++;
      return Response.json({ error: "Response lost" }, { status: 503 });
    }
    reads++;
    if (reads === 2)
      return Response.json({ error: "Offline" }, { status: 503 });
    return Response.json({
      data: {
        id,
        history: [],
        version: reads === 1 ? 7 : 8,
        files: reads === 1 ? files : { ...files, "entry.tsx": "restored" },
      },
    });
  };
  setStudioRuntime({ embedded: true, tenantId: 1, pluginTransport: transport });
  render(<Workspace tenantId={1} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(await screen.findByText("Draft"));
  fireEvent.click(await screen.findByText("Restore draft"));
  const retry = await screen.findByRole("button", { name: "Reintentar" });
  expect(screen.getByLabelText("source")).toHaveValue("original");
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.getByLabelText("source")).toHaveValue("restored"),
  );
  expect(screen.getByTestId("save-status")).toHaveTextContent("Guardado");
  expect(reads).toBe(3);
  expect(writes).toBe(1);
});

it("keeps saved source accessible when a stored proposal belongs to another base", async () => {
  const writes: string[] = [];
  const server = {
    id,
    files,
    history: [],
    version: 3,
    provider: "companion-runner",
    pendingProposal: {
      provider: "companion-runner",
      message: "Stale proposal",
      patch: {
        format: "savia.draft-diff.v1",
        base: "0".repeat(64),
        target: "1".repeat(64),
        modules: false,
        edits: [],
      },
    },
  };
  const transport = vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") writes.push(path);
    if (path === "/api/plugin-projects")
      return Response.json({
        data: [{ id, label: "Draft", updatedAt: "today" }],
      });
    if (path.endsWith("/registry")) return Response.json({ canPublish: false });
    if (path.endsWith(id)) return Response.json({ data: server });
    return Response.json({ data: [] });
  });
  setStudioRuntime({ embedded: true, tenantId: 1, pluginTransport: transport });
  render(<Workspace tenantId={1} onClose={vi.fn()} onPublished={vi.fn()} />);
  fireEvent.click(await screen.findByText("Draft"));
  expect(
    await screen.findByText(/No se pudo verificar la propuesta pendiente/),
  ).toBeInTheDocument();
  expect(await screen.findByLabelText("source")).toHaveValue(
    files["entry.tsx"],
  );
  expect(writes).toEqual([]);
});

it("imports a Studio project as a private fork with its own identity and a clean history", async () => {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const published = vi.fn();
  setStudioRuntime({
    embedded: true,
    tenantId: 1,
    pluginTransport: async (path, init) => {
      if (path === "/api/plugin-store/registry")
        return Response.json({ canPublish: false });
      if (path === "/api/plugin-projects" || path === "/api/plugin-store")
        return Response.json({ data: [] });
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        requests.push({ path, body });
        return Response.json({
          data: {
            ...body,
            id: path.split("/").at(-1),
            version: 1,
            updatedAt: "today",
          },
        });
      }
      throw new Error("Unexpected request: " + path);
    },
  });
  const { container } = render(
    <Workspace tenantId={1} onClose={() => {}} onPublished={published} />,
  );
  const load = await screen.findByRole("button", {
    name: "Importar copia privada",
  });
  await waitFor(() => expect(load).toBeEnabled());
  const input = container.querySelector("input[type=file]")!;
  const upload = async (text: string, size = text.length) => {
    fireEvent.change(input, {
      target: { files: [{ size, text: async () => text }] },
    });
  };
  await upload('{"files":{}}');
  expect(await screen.findByText(/Elige un proyecto JSON/)).toBeInTheDocument();
  await upload("{}", 6 * 1024 * 1024);
  expect(await screen.findByText(/supera los 5 MB/)).toBeInTheDocument();
  expect(requests).toHaveLength(0);
  const manifest = { id: "custom.source", version: "3.2.1", label: "Tasks" };
  await upload(
    JSON.stringify({
      format: "savia.plugin-ide-project",
      formatVersion: 1,
      files: { ...files, "savia-extension.json": JSON.stringify(manifest) },
    }),
  );
  expect(await screen.findByLabelText("source")).toHaveValue("original");
  expect(requests).toHaveLength(1);
  expect(requests[0].path).toMatch(/^\/api\/plugin-projects\/[a-f0-9-]+$/);
  const body = requests[0].body;
  expect(body).toMatchObject({
    provider: "companion-runner",
    version: 0,
    history: [],
  });
  expect(
    JSON.parse((body.files as typeof files)["savia-extension.json"]),
  ).toMatchObject({
    id: expect.stringMatching(/^custom\.copy-/),
    label: "Tasks",
    version: "1.0.0",
  });
  expect(published).not.toHaveBeenCalled();
});
