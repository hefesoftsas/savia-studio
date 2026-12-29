import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { shallowEqual } from "ra-core";
import { RouteLoading } from "@/components/admin/route-loading";
import { Button } from "@/components/ui/button";
import { useAppServices } from "@/features/assistant/assistant-context";
import { createEmbeddedTransport } from "@/api/embedded-transport";
import { useAppLocale } from "@/i18n/core";
import { apiFetch } from "./api";
import { PluginEditorExtensionClient } from "./plugin-editor-extension-client";
import { getStudioRuntime } from "./runtime";
import {
  createPluginProject,
  parsePluginProject,
} from "@savia/plugin-authoring/project";
import {
  applyDraftPatch,
  createDraftPatch,
  fingerprint,
} from "@savia/studio-shared/plugin-draft-diff";
import { findMissingPluginSourceAssets } from "@savia/plugin-authoring/source-compiler";
import {
  PluginProjectSession,
  recoveryProjectId,
  serializeDraft,
  type ProjectDraft,
  type ProjectHistory,
  type HistoricalDraft,
  type RecoveryDraft,
  type SaveState,
} from "./plugin-project-session";
import {
  PLUGIN_PROJECT_MAX_BYTES,
  pluginProjectFilesSchema,
  pluginProjectSaveSchema,
} from "@savia/studio-shared/plugin-projects";
import { compareSolutionVersions } from "@savia/studio-shared/solution-version";

const PluginIde = lazy(() => import("./plugin-ide"));

type Project = RecoveryDraft & {
  id: string;
  updatedAt: string;
  supportsPatches?: boolean;
  proposalUnavailable?: boolean;
};
type OpenProject = Project & {
  revisions: ProjectHistory;
  proposalFiles?: ProjectDraft["files"];
};
type StoreCatalogItem = { id: string; label: string; version: string };

function groupStoreVersions(items: StoreCatalogItem[]) {
  const byId = new Map<string, StoreCatalogItem[]>();
  for (const item of items) {
    const versions = byId.get(item.id);
    if (versions) versions.push(item);
    else byId.set(item.id, [item]);
  }
  return [...byId.entries()]
    .map(([id, versions]) => {
      const sorted = [...versions].sort((a, b) =>
        compareSolutionVersions(b.version, a.version),
      );
      return { id, latest: sorted[0], older: sorted.slice(1) };
    })
    .sort((a, b) => a.latest.label.localeCompare(b.latest.label));
}

function nextPatchVersion(version: string): string {
  const parts = version.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^\d+$/.test(part)))
    throw new Error(`Cannot increment invalid plugin version: ${version}`);
  return `${parts[0]}.${parts[1]}.${(BigInt(parts[2]) + 1n).toString()}`;
}

export default function PluginProjectWorkspace({
  tenantId,
  source,
  onSourceOpened,
  onClose,
  onPublished,
}: {
  tenantId: number;
  source?: { id: string; version: string };
  onSourceOpened?: () => void;
  onClose: () => void;
  onPublished: () => void | Promise<unknown>;
}) {
  const services = useAppServices();
  const locale = useAppLocale();
  const tr = (es: string, en: string, pt: string) =>
    locale.startsWith("es") ? es : locale.startsWith("pt") ? pt : en;
  const [transport] = useState(
    () =>
      getStudioRuntime().pluginTransport ??
      createEmbeddedTransport(
        services.apiClient,
        getStudioRuntime().apiBasePath ?? `/v1/studio/${tenantId}`,
      ),
  );
  const [requests] = useState(() => new AbortController());
  const request = <T,>(path: string, method = "GET", data?: unknown) =>
    apiFetch<T>(
      `/api${path}`,
      {
        method,
        signal: requests.signal,
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
      transport,
    );
  const [projects, setProjects] = useState<
    { id: string; label: string; version: number; updatedAt: string }[]
  >([]);
  const [storeItems, setStoreItems] = useState<
    { id: string; label: string; version: string }[]
  >([]);
  const [project, setProject] = useState<OpenProject | null>(null);
  const [status, setStatus] = useState<SaveState>({ state: "saved" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const privateFile = useRef<HTMLInputElement>(null);
  const [canPublishShared, setCanPublishShared] = useState(false);
  const session = useRef<PluginProjectSession | null>(null);
  const owner = useRef("");
  const latest = useRef<ProjectDraft | null>(null);
  const copyProjectAttempt = useRef<{
    scope: string;
    sourceSession: PluginProjectSession;
    snapshot: string;
    id: string;
  } | null>(null);
  const tenantScope = useRef(tenantId);
  tenantScope.current = tenantId;
  const mounted = useRef(true);
  const storeCatalogRequest = useRef(0);
  const key = (id: string) =>
    `savia:plugin-project:${encodeURIComponent(owner.current)}:${tenantId}:${id}`;
  async function requireOwner(expectedOwner: string) {
    const identity = await services.authSession.getIdentity({
      waitForAvatar: false,
    });
    if (
      String(identity?.id) !== expectedOwner ||
      owner.current !== expectedOwner
    )
      throw new Error(
        "The signed-in account changed. Reopen this project with its owner account.",
      );
  }

  async function removeProjectEditorExtension(
    projectId: string,
    installationId: string,
    onRemoved: () => void,
  ) {
    const current = session.current;
    if (!current) throw new Error("Project session is unavailable.");
    const projectOwner = owner.current;
    const isCurrent = () =>
      mounted.current &&
      session.current === current &&
      owner.current === projectOwner &&
      tenantScope.current === tenantId;
    const client = new PluginEditorExtensionClient((path, init) =>
      transport(path, { ...init, signal: requests.signal }),
    );
    await current.removeEditorExtension(
      installationId,
      async (projectVersion) => {
        await requireOwner(projectOwner);
        if (!isCurrent()) throw new Error("Project session is unavailable.");
        return client.uninstall(installationId, { projectId, projectVersion });
      },
      () => {
        if (!isCurrent()) return;
        const draft = latest.current;
        if (draft)
          latest.current = {
            ...draft,
            installedEditorExtensions: draft.installedEditorExtensions?.filter(
              (ref) => ref.installationId !== installationId,
            ),
          };
        onRemoved();
      },
    );
  }

  async function activate(value: Project): Promise<void> {
    session.current?.dispose();
    const recoveryKey = key(value.id);
    let recovery:
      Pick<RecoveryDraft, "files" | "history" | "version"> | undefined;
    try {
      const raw = localStorage.getItem(recoveryKey);
      if (raw) {
        const stored = JSON.parse(raw) as Partial<RecoveryDraft> | null;
        const { files, history, version } = pluginProjectSaveSchema.parse({
          files: stored?.files,
          history: stored?.history,
          version: stored?.version,
        });
        const historyMatches =
          history.length === value.history.length &&
          history.every(({ role, content }, index) => {
            const saved = value.history[index];
            return role === saved.role && content === saved.content;
          });
        if (historyMatches && shallowEqual(files, value.files))
          localStorage.removeItem(recoveryKey);
        else recovery = { files, history, version };
      }
    } catch {
      /* Invalid recovery is never executed. */
    }
    if (recovery && recovery.version !== value.version) {
      setError("");
      setNotice("");
      await create(recovery, await recoveryProjectId(recoveryKey, recovery));
      try {
        localStorage.removeItem(recoveryKey);
      } catch {
        /* Retrying a completed recovery opens the same project again. */
      }
      if (mounted.current) {
        setNotice(
          tr(
            "Tus cambios se recuperaron en un proyecto separado.",
            "Your changes were recovered in a separate project.",
            "Suas alterações foram recuperadas em um projeto separado.",
          ),
        );
      }
      return;
    }
    const initial: ProjectDraft = {
      files: value.files,
      history: value.history,
      provider: value.provider,
      pendingProposal: value.pendingProposal,
      editorExtensions: value.editorExtensions ?? [],
      installedEditorExtensions: value.installedEditorExtensions ?? [],
    };
    let draft: ProjectDraft = recovery
      ? {
          ...initial,
          files: recovery.files,
          history: recovery.history,
          pendingProposal: shallowEqual(recovery.files, value.files)
            ? value.pendingProposal
            : null,
        }
      : initial;
    let proposalFiles: ProjectDraft["files"] | undefined;
    let proposalUnavailable = value.proposalUnavailable;
    if (draft.pendingProposal) {
      try {
        proposalFiles = await applyDraftPatch(
          draft.files,
          draft.pendingProposal.patch,
        );
      } catch {
        proposalUnavailable = true;
        draft = { ...draft, pendingProposal: null };
        initial.pendingProposal = null;
      }
    }
    if (!mounted.current || requests.signal.aborted) return;
    if (proposalUnavailable)
      setNotice(
        tr(
          "No se pudo verificar la propuesta pendiente. Abrimos el borrador guardado sin aplicarla.",
          "The pending proposal could not be verified. The saved draft opened without applying it.",
          "Não foi possível verificar a proposta pendente. Abrimos o rascunho salvo sem aplicá-la.",
        ),
      );
    latest.current = draft;
    const projectPath = `/plugin-projects/${value.id}`;
    const projectOwner = owner.current;
    let savedFiles = value.files;
    const current = new PluginProjectSession(
      value.version,
      initial,
      async (input) => {
        await requireOwner(projectOwner);
        const { files, ...metadata } = input;
        let body: unknown = input;
        if (value.supportsPatches && globalThis.crypto?.subtle) {
          if ("restoreVersion" in input && input.restoreVersion !== undefined) {
            body = {
              version: input.version,
              restoreVersion: input.restoreVersion,
              restoreHash: await fingerprint(files),
            };
          } else {
            const patch = await createDraftPatch(savedFiles, files);
            if (JSON.stringify(patch).length < JSON.stringify(files).length)
              body = { ...metadata, patch };
          }
        }
        const { data } = await request<{
          data: Pick<Project, "id" | "version">;
        }>(projectPath, "PUT", body);
        if (data.version !== input.version + 1 || data.id !== value.id)
          throw new Error("Unexpected project save response.");
        savedFiles = files;
        return data;
      },
      (input) => {
        try {
          if (input) {
            const { files, history, version } = input;
            localStorage.setItem(
              recoveryKey,
              JSON.stringify({ files, history, version }),
            );
          } else localStorage.removeItem(recoveryKey);
        } catch {
          if (mounted.current)
            setError(
              tr(
                "La recuperación local no está disponible. Mantén abierta la página hasta guardar.",
                "Local recovery is unavailable. Keep this page open until saved.",
                "A recuperação local não está disponível. Mantenha a página aberta até salvar.",
              ),
            );
        }
      },
      (state) => {
        if (mounted.current) setStatus(state);
      },
      async () => {
        await requireOwner(projectOwner);
        const { data } = await request<{ data: Project }>(projectPath);
        savedFiles = data.files;
        return data;
      },
      (confirmed) => {
        assertCurrent();
        const { version, ...draft } = confirmed;
        latest.current = draft;
        setProject((open) =>
          open?.id === value.id
            ? { ...open, ...draft, version, proposalFiles: undefined }
            : open,
        );
        setError("");
      },
    );
    session.current = current;
    function assertCurrent() {
      if (
        !mounted.current ||
        session.current !== current ||
        tenantScope.current !== tenantId ||
        owner.current !== projectOwner ||
        requests.signal.aborted
      )
        throw new Error("Project session is unavailable.");
    }
    const revisions: ProjectHistory = {
      async list(before) {
        assertCurrent();
        await requireOwner(projectOwner);
        assertCurrent();
        const response = await request<
          Awaited<ReturnType<ProjectHistory["list"]>>
        >(
          projectPath +
            "/revisions" +
            (before === undefined ? "" : "?before=" + before),
        );
        assertCurrent();
        return response;
      },
      async read(version) {
        assertCurrent();
        await requireOwner(projectOwner);
        assertCurrent();
        const response = await request<{ data: HistoricalDraft }>(
          projectPath + "/revisions/" + version,
        );
        assertCurrent();
        if (response.data.version !== version)
          throw new Error("Unexpected revision.");
        return {
          ...response.data,
          files: pluginProjectFilesSchema.parse(response.data.files),
        };
      },
      async flush() {
        assertCurrent();
        await current.flush();
        await requireOwner(projectOwner);
        assertCurrent();
        if (!current.isSaved)
          throw new Error("Project changes are still pending.");
      },
      async commit(before, files, origin) {
        assertCurrent();
        await current.commitRevision(before, files, origin);
        assertCurrent();
        if (latest.current)
          latest.current = { ...latest.current, files, pendingProposal: null };
      },
    };
    setProject({
      ...value,
      ...draft,
      revisions,
      proposalFiles,
    });
    setStatus({ state: "saved" });
    if (recovery) current.update(draft);
  }
  function fail(reason: unknown) {
    if (mounted.current)
      setError(reason instanceof Error ? reason.message : String(reason));
  }
  async function refreshStoreCatalog(isCancelled: () => boolean = () => false) {
    const requestId = ++storeCatalogRequest.current;
    const result = await request<{
      data: Array<{
        manifest: { id: string; label?: string };
        version: string;
      }>;
    }>("/plugin-store");
    if (!Array.isArray(result.data)) return;
    const items = result.data
      .filter(
        (item) =>
          item &&
          typeof item.manifest?.id === "string" &&
          typeof item.version === "string",
      )
      .map((item) => ({
        id: item.manifest.id,
        label:
          typeof item.manifest.label === "string" && item.manifest.label.trim()
            ? item.manifest.label
            : item.manifest.id,
        version: item.version,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    if (
      mounted.current &&
      !isCancelled() &&
      requestId === storeCatalogRequest.current
    )
      setStoreItems(items);
  }
  async function handlePublished() {
    await onPublished();
    if (!mounted.current) return;
    try {
      await refreshStoreCatalog();
      if (mounted.current) setError("");
    } catch {
      if (mounted.current)
        setError(
          tr(
            "El plugin se publicó, pero no se pudo actualizar el catálogo. Recarga la página para volver a intentarlo.",
            "The plugin was published, but the catalog could not be refreshed. Reload the page to try again.",
            "O plugin foi publicado, mas não foi possível atualizar o catálogo. Recarregue a página para tentar novamente.",
          ),
        );
    }
  }
  function formatUpdatedAt(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  async function create(
    draft: ProjectDraft = { files: createPluginProject(), history: [] },
    recoveredId?: string,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> {
    const id = recoveredId ?? crypto.randomUUID();
    const path = `/plugin-projects/${id}`;
    const result = await request<{ data: Project }>(path, "PUT", {
      ...draft,
      version: 0,
    }).catch(async (error: unknown) => {
      if (!recoveredId) throw error;
      const existing = await request<{ data: Project }>(path).catch(() => null);
      if (
        existing?.data?.id === id &&
        serializeDraft(existing.data) === serializeDraft(draft)
      )
        return existing;
      throw error;
    });
    if (!mounted.current || !isCurrent()) return false;
    await activate(result.data);
    return true;
  }
  async function importPrivateCopy(file: File) {
    if (file.size > PLUGIN_PROJECT_MAX_BYTES)
      throw new Error(
        tr(
          "El proyecto supera los 5 MB.",
          "The project exceeds 5 MB.",
          "O projeto ultrapassa 5 MB.",
        ),
      );
    let files: ProjectDraft["files"];
    try {
      const project = pluginProjectFilesSchema.parse(
        parsePluginProject(await file.text()),
      );
      const manifest = JSON.parse(project["savia-extension.json"]);
      if (
        !manifest ||
        typeof manifest !== "object" ||
        Array.isArray(manifest) ||
        typeof manifest.id !== "string"
      )
        throw new Error();
      // A fork starts a new history and cannot overwrite the source plugin's
      // release, even if the author later chooses to publish from the copy.
      files = {
        ...project,
        "savia-extension.json": JSON.stringify(
          {
            ...manifest,
            id: "custom.copy-" + crypto.randomUUID(),
            version: "1.0.0",
          },
          null,
          2,
        ),
      };
    } catch {
      throw new Error(
        tr(
          "Elige un proyecto JSON exportado desde Studio.",
          "Choose a JSON project exported from Studio.",
          "Escolha um projeto JSON exportado do Studio.",
        ),
      );
    }
    if (mounted.current)
      await create({ files, history: [], provider: "companion-runner" });
  }
  async function importFromStore(sourceId: string, sourceVersion: string) {
    const response = await request<{
      data: ProjectDraft & { synthesized?: boolean };
    }>(
      `/plugin-store/${encodeURIComponent(sourceId)}/source?version=${encodeURIComponent(sourceVersion)}`,
    );
    const catalog = await request<{
      data: Array<{
        manifest: { id: string; label?: string };
        version: string;
      }>;
    }>("/plugin-store");
    const versions = catalog.data
      .filter(
        (item) =>
          item?.manifest?.id === sourceId && typeof item.version === "string",
      )
      .map((item) => item.version);
    if (!versions.includes(sourceVersion))
      throw new Error(
        tr(
          "La versión seleccionada ya no está disponible. Actualiza el catálogo e inténtalo de nuevo.",
          "The selected release is no longer available. Refresh the catalog and try again.",
          "A versão selecionada não está mais disponível. Atualize o catálogo e tente novamente.",
        ),
      );
    const latestVersion = versions.reduce((latest, candidate) =>
      compareSolutionVersions(candidate, latest) > 0 ? candidate : latest,
    );
    const files = { ...response.data.files };
    const missingAssets = files["original-source.json"]
      ? findMissingPluginSourceAssets(files["original-source.json"])
      : [];
    if (missingAssets.length) {
      const compiled = await transport(
        `/api/plugin-store/${encodeURIComponent(sourceId)}/entry?version=${encodeURIComponent(sourceVersion)}`,
        { method: "GET", signal: requests.signal },
      );
      if (!compiled.ok)
        throw new Error("Could not recover the compiled plugin entry.");
      files["entry.tsx"] = await compiled.text();
      delete files["original-source.json"];
    }
    const manifest = JSON.parse(files["savia-extension.json"]);
    const targetVersion = nextPatchVersion(latestVersion);
    manifest.version = targetVersion;
    files["savia-extension.json"] = JSON.stringify(manifest, null, 2);
    const notices = [
      tr(
        `Se abrió ${sourceVersion} como base; el nuevo borrador será ${targetVersion} (última publicada: ${latestVersion}).`,
        `Opened ${sourceVersion} as the base; the new draft will be ${targetVersion} (latest release: ${latestVersion}).`,
        `A versão ${sourceVersion} foi aberta como base; o novo rascunho será ${targetVersion} (última publicada: ${latestVersion}).`,
      ),
      (response.data as { synthesized?: boolean }).synthesized
        ? tr(
            "Este plugin no incluía su código fuente; se abrió una copia de su JavaScript compilado.",
            "This plugin did not include its source; a copy of its compiled JavaScript was opened.",
            "Este plugin não incluía seu código-fonte; uma cópia do JavaScript compilado foi aberta.",
          )
        : "",
      missingAssets.length
        ? tr(
            "Esta versión no conserva todos sus archivos fuente; se recuperó su JavaScript compilado como base editable.",
            "This release does not retain all of its source files; its compiled JavaScript was recovered as the editable base.",
            "Esta versão não conserva todos os arquivos-fonte; seu JavaScript compilado foi recuperado como base editável.",
          )
        : "",
    ].filter(Boolean);
    setNotice(notices.join(" "));
    await create({ files, history: [] });
  }
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void (async () => {
      const identity = await services.authSession.getIdentity({
        waitForAvatar: false,
      });
      if (cancelled) return;
      if (!identity?.id) throw new Error("A signed-in identity is required.");
      owner.current = String(identity.id);
      const result = await request<{ data: typeof projects }>(
        "/plugin-projects",
      );
      if (cancelled) return;
      setProjects(result.data);
      void refreshStoreCatalog(() => cancelled).catch(() => {
        /* The store list is best-effort; projects remain usable. */
      });
      if (source) {
        await importFromStore(source.id, source.version);
        if (cancelled) return;
        onSourceOpened?.();
      }
      const registry = await request<{ canPublish?: boolean }>(
        "/plugin-store/registry",
      ).catch(() => null);
      if (!cancelled) setCanPublishShared(registry?.canPublish === true);
    })()
      .catch(fail)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const leave = () => {
      cancelled = true;
      requests.abort();
      session.current?.cancel();
      session.current = null;
      setProject(null);
      setProjects([]);
      setLoading(true);
      // The store closes this workspace; reopening captures the new account and transport.
      onClose();
    };
    window.addEventListener("savia:session-cleared", leave);
    window.addEventListener("savia:principal-changed", leave);
    const guard = (event: BeforeUnloadEvent) => {
      if (session.current && !session.current.isSaved) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => {
      cancelled = true;
      mounted.current = false;
      void session.current?.flush().catch(() => {});
      session.current?.dispose();
      window.removeEventListener("beforeunload", guard);
      window.removeEventListener("savia:session-cleared", leave);
      window.removeEventListener("savia:principal-changed", leave);
    };
    // The direct-source route is captured on mount. Clearing its query after
    // opening must not re-run the import and create a duplicate draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function action(run: () => Promise<unknown>) {
    if (acting) return;
    setActing(true);
    try {
      await run();
    } catch (reason) {
      fail(reason);
    } finally {
      if (mounted.current) setActing(false);
    }
  }
  async function remove(id: string, version: number) {
    if (
      !window.confirm(
        tr(
          "¿Eliminar este proyecto guardado? No elimina versiones publicadas.",
          "Delete this saved project? Published releases are kept.",
          "Excluir este projeto salvo? As versões publicadas serão mantidas.",
        ),
      )
    )
      return;
    await request(`/plugin-projects/${id}?version=${version}`, "DELETE");
    localStorage.removeItem(key(id));
    setProjects((values) => values.filter((item) => item.id !== id));
  }
  async function close() {
    const closing = session.current;
    if (!closing) return;
    const isCurrent = () => mounted.current && session.current === closing;
    await action(async () => {
      while (isCurrent()) {
        await closing.flush();
        if (!isCurrent()) return;
        const version = closing.savedVersion;
        const refreshed = await request<{ data: typeof projects }>(
          "/plugin-projects",
        );
        if (!isCurrent()) return;
        if (!closing.isSaved || closing.savedVersion !== version) continue;

        closing.dispose();
        session.current = null;
        setProjects(refreshed.data);
        setProject(null);
        setStatus({ state: "saved" });
        return;
      }
    });
  }
  const canReopen =
    status.state === "error" &&
    status.error instanceof Error &&
    "status" in status.error &&
    status.error.status === 409 &&
    session.current?.isSaved;
  async function reopen(id: string) {
    const source = session.current;
    const projectOwner = owner.current;
    if (!source?.isSaved) return;
    await requireOwner(projectOwner);
    const { data } = await request<{ data: Project }>(`/plugin-projects/${id}`);
    await requireOwner(projectOwner);
    if (
      mounted.current &&
      source === session.current &&
      source.isSaved &&
      data.id === id &&
      tenantScope.current === tenantId
    ) {
      await activate(data);
      setError("");
    }
  }
  const groupedStoreItems = groupStoreVersions(storeItems);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {project ? (
        <section
          aria-label={tr(
            "Editor de plugins",
            "Plugin Studio",
            "Editor de plugins",
          )}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          {error && (
            <p role="alert" className="mb-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <div
              role="status"
              className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300"
            >
              <span className="min-w-0 flex-1">{notice}</span>
              <Button size="sm" variant="ghost" onClick={() => setNotice("")}>
                {tr("Entendido", "Got it", "Entendi")}
              </Button>
            </div>
          )}
          {status.state === "error" && (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {tr(
                  "No se pudo guardar",
                  "Could not save",
                  "Não foi possível salvar",
                )}
                :{" "}
                {String(
                  status.error instanceof Error
                    ? status.error.message
                    : status.error,
                )}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={acting}
                onClick={() =>
                  canReopen
                    ? void action(() => reopen(project.id))
                    : void session.current?.flush().catch(fail)
                }
              >
                {canReopen
                  ? tr(
                      "Abrir último guardado",
                      "Reopen latest save",
                      "Abrir último salvamento",
                    )
                  : tr("Reintentar", "Retry", "Tentar novamente")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={acting}
                onClick={() => {
                  const draft = latest.current;
                  const sourceProjectId = project.id;
                  const sourceSession = session.current;
                  const sourceOwner = owner.current;
                  const sourceTenant = tenantId;
                  const previousKey = key(sourceProjectId);
                  if (draft && sourceSession) {
                    const snapshot = serializeDraft(draft);
                    let attempt = copyProjectAttempt.current;
                    if (
                      !attempt ||
                      attempt.scope !== previousKey ||
                      attempt.sourceSession !== sourceSession ||
                      attempt.snapshot !== snapshot
                    ) {
                      attempt = {
                        scope: previousKey,
                        sourceSession,
                        snapshot,
                        id: crypto.randomUUID(),
                      };
                      copyProjectAttempt.current = attempt;
                    }
                    const copyId = attempt.id;
                    const sameScope = () =>
                      mounted.current &&
                      tenantScope.current === sourceTenant &&
                      owner.current === sourceOwner &&
                      key(sourceProjectId) === previousKey;
                    const sameSnapshot = () =>
                      latest.current !== null &&
                      serializeDraft(latest.current) === snapshot;
                    const isCurrent = () =>
                      sameScope() &&
                      session.current === sourceSession &&
                      sameSnapshot();
                    void action(async () => {
                      const activated = await create(draft, copyId, isCurrent);
                      if (!activated) return;
                      if (!sameScope() || !sameSnapshot()) return;
                      if (copyProjectAttempt.current?.id === copyId)
                        copyProjectAttempt.current = null;
                      setError("");
                      try {
                        localStorage.removeItem(previousKey);
                      } catch {
                        /* The new server copy is already saved. */
                      }
                    });
                  }
                }}
              >
                {tr("Guardar como copia", "Save as copy", "Salvar como cópia")}
              </Button>
            </div>
          )}
          <div className="min-h-0 min-w-0 flex-1" inert={acting}>
            <Suspense
              fallback={
                <RouteLoading
                  compact
                  className="p-4"
                  label={tr(
                    "Cargando editor…",
                    "Loading editor…",
                    "Carregando editor…",
                  )}
                />
              }
            >
              <PluginIde
                key={`${project.id}:${project.version}`}
                tenantId={tenantId}
                initialFiles={project.files}
                initialHistory={project.history}
                initialProvider={project.provider}
                initialProposal={
                  project.pendingProposal && project.proposalFiles
                    ? {
                        ...project.pendingProposal,
                        files: project.proposalFiles,
                      }
                    : undefined
                }
                revisions={project.revisions}
                savedVersion={session.current?.savedVersion}
                saveFailed={status.state === "error"}
                projectId={project.id}
                initialInstalledEditorExtensions={
                  project.installedEditorExtensions
                }
                initialEditorExtensions={project.editorExtensions}
                backLabel={tr(
                  "Volver a proyectos",
                  "Back to plugin projects",
                  "Voltar aos projetos de plugins",
                )}
                saveStatus={
                  <span data-save-state={status.state}>
                    {status.state === "saved"
                      ? tr("Guardado", "Saved", "Salvo")
                      : status.state === "error"
                        ? tr(
                            "No se pudo guardar",
                            "Could not save",
                            "Não foi possível salvar",
                          )
                        : tr("Guardando…", "Saving…", "Salvando…")}
                  </span>
                }
                onInstalledExtensionsChange={async (draft) => {
                  latest.current = draft;
                  if (!session.current)
                    throw new Error("Project session is unavailable.");
                  session.current.update(draft);
                  await session.current.flush();
                }}
                onRemoveInstalledEditorExtension={(installationId, onRemoved) =>
                  removeProjectEditorExtension(
                    project.id,
                    installationId,
                    onRemoved,
                  )
                }
                onDraftChange={(draft) => {
                  latest.current = draft;
                  session.current?.update(draft);
                }}
                onPersistDraft={async (draft) => {
                  if (!session.current)
                    throw new Error("Project session is unavailable.");
                  latest.current = draft;
                  session.current.update(draft);
                  await project.revisions.flush();
                }}
                canPublishShared={canPublishShared}
                onClose={close}
                onPublished={handlePublished}
              />
            </Suspense>
          </div>
        </section>
      ) : (
        <section
          aria-label={tr(
            "Tus proyectos de plugins",
            "Your plugin projects",
            "Seus projetos de plugins",
          )}
          className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6"
        >
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300"
            >
              <span className="min-w-0 flex-1">{notice}</span>
              <Button size="sm" variant="ghost" onClick={() => setNotice("")}>
                {tr("Entendido", "Got it", "Entendi")}
              </Button>
            </div>
          )}
          <header className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:flex-wrap sm:items-center">
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={onClose}
            >
              {tr("Volver a plugins", "Back to plugins", "Voltar aos plugins")}
            </Button>
            <h1 className="min-w-0 flex-1 text-lg font-semibold tracking-tight text-foreground">
              {tr(
                "Tus proyectos de plugins",
                "Your plugin projects",
                "Seus projetos de plugins",
              )}
            </h1>
            <Button asChild size="sm" variant="outline">
              <a href={`#/plugins?tenantId=${tenantId}&help=vscode`}>
                {tr("Guía de VS Code", "VS Code guide", "Guia do VS Code")}
              </a>
            </Button>
            <input
              type="file"
              hidden
              ref={privateFile}
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void action(() => importPrivateCopy(file));
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={loading || acting}
              onClick={() => privateFile.current?.click()}
            >
              {tr(
                "Importar copia privada",
                "Import private copy",
                "Importar cópia privada",
              )}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || acting}
              onClick={() => void action(() => create())}
            >
              {tr("Nuevo proyecto", "New project", "Novo projeto")}
            </Button>
            <Button
              size="sm"
              disabled={loading || acting}
              onClick={() =>
                void action(() =>
                  create({
                    files: createPluginProject(),
                    history: [],
                    provider: "companion-runner",
                  }),
                )
              }
            >
              {tr("Crear con Runner", "Create with Runner", "Criar com Runner")}
            </Button>
          </header>
          {loading ? (
            <p role="status" className="py-4 text-sm text-muted-foreground">
              {tr("Cargando…", "Loading…", "Carregando…")}
            </p>
          ) : projects.length === 0 ? (
            <div className="py-6">
              <h2 className="text-sm font-medium text-foreground">
                {tr(
                  "Todavía no hay proyectos",
                  "No projects yet",
                  "Ainda não há projetos",
                )}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {tr(
                  "Crea un proyecto para empezar a diseñar y probar un plugin.",
                  "Create a project to start building and previewing a plugin.",
                  "Crie um projeto para começar a criar e testar um plugin.",
                )}
              </p>
            </div>
          ) : (
            <ul className="divide-y rounded-lg border bg-background px-3">
              {projects.map((item) => (
                <li
                  key={item.id}
                  className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2.5"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-w-0"
                    disabled={acting}
                    onClick={() =>
                      void action(() =>
                        request<{ data: Project }>(
                          `/plugin-projects/${item.id}`,
                        ).then((result) => activate(result.data)),
                      )
                    }
                  >
                    <span className="truncate">{item.label}</span>
                  </Button>
                  <span
                    className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground"
                    title={item.updatedAt}
                  >
                    {formatUpdatedAt(item.updatedAt)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={acting}
                    onClick={() =>
                      void action(() => remove(item.id, item.version))
                    }
                  >
                    {tr("Eliminar", "Delete", "Excluir")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {!loading && storeItems.length > 0 && (
            <section
              aria-label={tr(
                "Abrir un plugin existente",
                "Open an existing plugin",
                "Abrir um plugin existente",
              )}
              className="flex flex-col gap-2 rounded-lg border bg-background px-3 py-3"
            >
              <h2 className="text-sm font-medium text-foreground">
                {tr(
                  "Abrir un plugin existente",
                  "Open an existing plugin",
                  "Abrir um plugin existente",
                )}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tr(
                  "La última versión inicia una actualización. Las anteriores solo sirven como base para un nuevo borrador.",
                  "Start an update from the latest release. Older releases are available only as bases for a new draft.",
                  "Comece uma atualização a partir da última versão. As versões anteriores só podem ser usadas como base para um novo rascunho.",
                )}
              </p>
              <ul className="divide-y">
                {groupedStoreItems.map(({ id, latest, older }) => (
                  <li key={id} className="py-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {latest.label}{" "}
                        <span className="text-xs text-muted-foreground">
                          {latest.version}
                        </span>
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        disabled={acting}
                        onClick={() =>
                          void action(() => importFromStore(id, latest.version))
                        }
                      >
                        {tr(
                          "Editar última versión",
                          "Edit latest",
                          "Editar última versão",
                        )}
                      </Button>
                    </div>
                    {older.length > 0 && (
                      <details className="mt-2 pl-3 text-sm">
                        <summary className="cursor-pointer text-muted-foreground">
                          {tr(
                            `Versiones anteriores (${older.length})`,
                            `Older versions (${older.length})`,
                            `Versões anteriores (${older.length})`,
                          )}
                        </summary>
                        <ul className="mt-1 divide-y border-l pl-3">
                          {older.map((item) => (
                            <li
                              key={`${item.id}@${item.version}`}
                              className="flex min-w-0 items-center gap-3 py-2"
                            >
                              <span className="min-w-0 flex-1 truncate text-sm">
                                {item.version}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="shrink-0"
                                disabled={acting}
                                onClick={() =>
                                  void action(() =>
                                    importFromStore(item.id, item.version),
                                  )
                                }
                              >
                                {tr(
                                  "Usar como base",
                                  "Use as base",
                                  "Usar como base",
                                )}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>
      )}
    </div>
  );
}
