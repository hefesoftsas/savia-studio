import type { ProjectEditorExtensionReference } from "@savia/studio-shared/plugin-editor-extensions";
import type {
  PluginProjectRevision,
  PluginAuthoringProvider,
  PluginPendingProposal,
} from "@savia/studio-shared/plugin-projects";
import type { IdeFiles } from "./plugin-ide-project";
export type ProjectProvider = PluginAuthoringProvider;
export type PendingProposal = PluginPendingProposal;
export type RevisionSource =
  | { revisionOrigin: "runner" | "assistant" | "import" | "edit" | "visual" }
  | { restoreVersion: number };
export type HistoricalDraft = PluginProjectRevision & { files: IdeFiles };
export type ProjectHistory = {
  list(
    before?: number,
  ): Promise<{ data: PluginProjectRevision[]; nextBefore: number | null }>;
  read(version: number): Promise<HistoricalDraft>;
  commit(
    before: IdeFiles,
    files: IdeFiles,
    source: RevisionSource,
  ): Promise<void>;
  flush(): Promise<void>;
};
export type ProjectDraft = {
  files: IdeFiles;
  provider?: ProjectProvider;
  pendingProposal?: PendingProposal | null;
  editorExtensions?: string[];
  installedEditorExtensions?: ProjectEditorExtensionReference[];
  history: { role: "user" | "assistant"; content: string }[];
};
export type RecoveryDraft = ProjectDraft & { version: number };
export type SaveState = {
  state: "saved" | "dirty" | "saving" | "error";
  error?: unknown;
};

type PendingExtensionRemoval = {
  installationId: string;
  version: number;
  baseSnapshot: string;
  expectedSnapshot: string;
  remove: (projectVersion: number) => Promise<number>;
  onRemoved: () => void;
  error: unknown;
};

export function serializeDraft(draft: ProjectDraft) {
  return JSON.stringify({
    files: Object.fromEntries(
      Object.entries(draft.files).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
    history: draft.history.map(({ role, content }) => [role, content]),
    provider: draft.provider ?? "openrouter",
    pendingProposal: draft.pendingProposal ?? null,
    editorExtensions: draft.editorExtensions ?? [],
    installedEditorExtensions: (draft.installedEditorExtensions ?? []).map(
      ({ installationId, sha256 }) => [installationId, sha256],
    ),
  });
}

async function fingerprint(snapshot: string): Promise<string> {
  try {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(snapshot),
    );
    return Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return snapshot;
  }
}

export async function recoveryProjectId(scope: string, draft: RecoveryDraft) {
  const digest = await fingerprint(
    JSON.stringify([
      "savia:plugin-project-recovery:v1",
      scope,
      draft.version,
      serializeDraft(draft),
    ]),
  );
  if (!/^[a-f0-9]{64}$/.test(digest)) return crypto.randomUUID();
  // Use a version 8 UUID with the standard UUID variant bits.
  const variant = ((Number.parseInt(digest[16], 16) & 3) | 8).toString(16);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${variant}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export class PluginProjectSession {
  private stopped = false;
  private latest: ProjectDraft;
  private acknowledged: string;
  private needsConfirmation = false;
  private unconfirmed = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private pendingRevision?: RecoveryDraft;
  private pendingRemoval?: PendingExtensionRemoval;
  private reportedRemovalNoWrite?: unknown;
  constructor(
    private version: number,
    initial: ProjectDraft,
    private save: (
      input: RecoveryDraft & Partial<RevisionSource>,
    ) => Promise<{ version: number }>,
    private recover: (input: RecoveryDraft | null) => void,
    private notify: (state: SaveState) => void,
    private readSaved?: () => Promise<RecoveryDraft>,
    private onRevisionConfirmed?: (draft: RecoveryDraft) => void,
  ) {
    this.latest = initial;
    this.acknowledged = serializeDraft(initial);
  }
  get savedVersion() {
    return this.version;
  }
  get isSaved() {
    return (
      !this.needsConfirmation &&
      !this.pendingRevision &&
      serializeDraft(this.latest) === this.acknowledged
    );
  }
  update(next: ProjectDraft) {
    if (this.stopped) return;
    if (serializeDraft(next) === serializeDraft(this.latest)) return;
    this.latest = next;
    this.recover({ ...next, version: this.version });
    this.notify({ state: "dirty" });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 600);
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.pending) return this.pending;
    return this.enqueue(() => this.drain());
  }
  /** Commit explicit replacements only after preserving pending manual edits.
   * The caller keeps displaying the original draft until this is acknowledged. */
  commitRevision(before: IdeFiles, files: IdeFiles, source: RevisionSource) {
    clearTimeout(this.timer);
    const expected = serializeDraft({ ...this.latest, files: before });
    return this.enqueue(async () => {
      await this.drain();
      if (this.stopped || serializeDraft(this.latest) !== expected)
        throw new Error(
          "The draft changed. Reopen the comparison and try again.",
        );
      const next = { ...this.latest, files, pendingProposal: null };
      const snapshot = serializeDraft(next);
      if (this.acknowledged === snapshot) return;
      const version = this.version;
      const attempted = { ...next, version: version + 1 };
      this.notify({ state: "saving" });
      try {
        const result = await this.save({ ...next, version, ...source });
        if (result.version !== version + 1)
          throw new Error("Unexpected project version.");
      } catch (error) {
        // An ambiguous response must never create a second restore or erase
        // local changes. Check the exact postcondition before accepting it.
        let outcome;
        if (!this.isKnownNoWrite(error) && this.readSaved && !this.stopped) {
          this.pendingRevision = attempted;
          outcome = await this.readRevisionOutcome().catch(() => "unknown");
        }
        if (outcome !== "committed") {
          const failure =
            outcome === "conflict" ? this.revisionConflict() : error;
          if (!this.stopped) this.notify({ state: "error", error: failure });
          throw failure;
        }
      }
      if (this.stopped) return;
      if (!this.acceptRevision(attempted, snapshot)) {
        await this.drain();
        throw new Error(
          "The draft changed during the operation. Your latest edit was kept.",
        );
      }
    });
  }
  private acceptRevision(
    attempted: RecoveryDraft,
    snapshot = serializeDraft(attempted),
  ) {
    const { version, ...draft } = attempted;
    const unchanged = serializeDraft(this.latest) === this.acknowledged;
    if (unchanged) this.latest = draft;
    this.acknowledge(snapshot, version);
    this.notify({ state: this.isSaved ? "saved" : "dirty" });
    return unchanged;
  }
  private revisionConflict() {
    return Object.assign(
      new Error("The saved project changed in another session."),
      { status: 409 },
    );
  }
  private async readRevisionOutcome() {
    const attempted = this.pendingRevision;
    if (!attempted || !this.readSaved)
      throw new Error("Missing revision confirmation.");
    // A failed read leaves the attempt pending. No later write may use the old
    // version until we have compared both the version and the complete draft.
    const saved = await this.readSaved();
    if (this.stopped) return "stopped";
    const snapshot = serializeDraft(saved);
    this.pendingRevision = undefined;
    if (
      saved.version === attempted.version &&
      snapshot === serializeDraft(attempted)
    )
      return "committed";
    if (saved.version === this.version && snapshot === this.acknowledged)
      return "unchanged";
    return "conflict";
  }
  removeEditorExtension(
    installationId: string,
    remove: (projectVersion: number) => Promise<number>,
    onRemoved: () => void,
  ): Promise<void> {
    clearTimeout(this.timer);
    if (this.stopped) return Promise.resolve();
    let outcome: "removed" | { error: unknown } | undefined;
    const saved = this.enqueue(async () => {
      await this.drain();
      if (this.stopped) return;
      outcome =
        (await this.removeSavedEditorExtension(
          installationId,
          remove,
          onRemoved,
        )) ?? "removed";
      if (!this.stopped) await this.drain();
    });
    // Flush callers await the draft save through the queue. The panel receives
    // its own operation outcome after the queued work has settled.
    return saved
      .catch((error: unknown) => {
        if (outcome === undefined) throw error;
      })
      .then(() => {
        if (outcome && outcome !== "removed") throw outcome.error;
      });
  }

  private async removeSavedEditorExtension(
    installationId: string,
    remove: (projectVersion: number) => Promise<number>,
    onRemoved: () => void,
  ): Promise<{ error: unknown } | undefined> {
    const base = this.latest;
    const references = base.installedEditorExtensions ?? [];
    if (
      !references.some(
        (reference) => reference.installationId === installationId,
      )
    )
      return {
        error: new Error("The project no longer references this installation."),
      };

    const nextDraft: ProjectDraft = {
      ...base,
      installedEditorExtensions: references.filter(
        (reference) => reference.installationId !== installationId,
      ),
    };
    const removal: PendingExtensionRemoval = {
      installationId,
      version: this.version,
      baseSnapshot: serializeDraft(base),
      expectedSnapshot: serializeDraft(nextDraft),
      remove,
      onRemoved,
      error: new Error("The extension removal could not be confirmed."),
    };
    this.notify({ state: "saving" });
    this.pendingRemoval = removal;
    let version: number;
    try {
      version = await remove(removal.version);
      if (version !== removal.version + 1)
        throw new Error(
          "The extension removal returned an unexpected version.",
        );
    } catch (error) {
      if (this.isKnownNoWrite(error)) {
        this.pendingRemoval = undefined;
        return { error };
      }
      removal.error = error;
      try {
        await this.reconcileRemoval(removal);
      } catch (reconcileError) {
        if (this.pendingRemoval) {
          this.deferRemovalConfirmation();
          this.notify({ state: "error", error });
        } else if (this.reportedRemovalNoWrite === reconcileError) {
          this.reportedRemovalNoWrite = undefined;
          return { error: reconcileError };
        }
        throw reconcileError;
      }
      if (this.stopped) throw error;
      return;
    }
    this.confirmRemoval(removal, version);
  }
  private acknowledge(snapshot: string, version: number) {
    this.version = version;
    this.acknowledged = snapshot;
    this.needsConfirmation = false;
    this.unconfirmed.clear();
    this.recover(this.isSaved ? null : { ...this.latest, version });
  }
  private async confirmUnacknowledgedSave() {
    if (!this.readSaved) return;
    let saved: RecoveryDraft;
    try {
      saved = await this.readSaved();
    } catch {
      return;
    }
    if (this.stopped || saved.version !== this.version + 1) return;
    const snapshot = serializeDraft(saved);
    const digest = await fingerprint(snapshot);
    if (!this.stopped && this.unconfirmed.has(digest))
      this.acknowledge(snapshot, saved.version);
  }
  private async drain() {
    try {
      if (this.pendingRevision) {
        this.notify({ state: "saving" });
        const attempted = this.pendingRevision;
        const outcome = await this.readRevisionOutcome();
        if (this.stopped) return;
        if (outcome === "conflict") throw this.revisionConflict();
        // The original editor action already returned an error. Refresh its
        // source only if the user hasn't typed since the interruption.
        if (outcome === "committed" && this.acceptRevision(attempted))
          this.onRevisionConfirmed?.(attempted);
      }
      if (this.pendingRemoval) {
        try {
          await this.reconcileRemoval(this.pendingRemoval);
        } catch (error) {
          // The retry was rejected and the server still has the same project.
          // The removal can end without cancelling this queued draft save.
          if (
            this.reportedRemovalNoWrite === undefined ||
            this.reportedRemovalNoWrite !== error
          )
            throw error;
          this.reportedRemovalNoWrite = undefined;
        }
      }
      if (this.unconfirmed.size) {
        this.notify({ state: "saving" });
        await this.confirmUnacknowledgedSave();
      }
      while (!this.stopped && !this.isSaved) {
        const snapshot = this.latest;
        const serialized = serializeDraft(snapshot);
        this.needsConfirmation = true;
        this.notify({ state: "saving" });
        let result: { version: number };
        try {
          result = await this.save({ ...snapshot, version: this.version });
        } catch (error) {
          if (this.readSaved && !this.stopped)
            this.unconfirmed.add(await fingerprint(serialized));
          throw error;
        }
        this.acknowledge(serialized, result.version);
      }
      this.notify({ state: "saved" });
    } catch (error) {
      this.notify({ state: "error", error });
      throw error;
    }
  }
  private enqueue(work: () => Promise<void>): Promise<void> {
    const previous = this.pending;
    const operation = (async () => {
      if (previous) await previous;
      if (!this.stopped) await work();
    })();
    let pending: Promise<void>;
    pending = operation.finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }
  private isKnownNoWrite(error: unknown) {
    return (
      error !== null &&
      typeof error === "object" &&
      "status" in error &&
      [400, 401, 403, 409, 422].includes(
        (error as { status?: number }).status ?? 0,
      )
    );
  }
  private isExpectedRemoval(
    saved: RecoveryDraft,
    removal: PendingExtensionRemoval,
  ) {
    return (
      saved.version === removal.version + 1 &&
      serializeDraft(saved) === removal.expectedSnapshot
    );
  }
  private async reconcileRemoval(removal: PendingExtensionRemoval) {
    const beforeRetry = await this.readRemovalState(removal);
    if (beforeRetry === "committed" || this.stopped) return;
    if (beforeRetry !== "base") throw removal.error;

    let version: number;
    try {
      version = await removal.remove(removal.version);
    } catch (error) {
      removal.error = error;
      const afterRetry = await this.readRemovalState(removal);
      if (afterRetry === "committed" || this.stopped) return;
      if (this.isKnownNoWrite(error)) {
        this.pendingRemoval = undefined;
        this.notify({ state: this.isSaved ? "saved" : "dirty" });
        if (afterRetry === "base") {
          this.reportedRemovalNoWrite = error;
          throw error;
        }
      }
      throw error;
    }
    if (version === removal.version + 1) {
      this.confirmRemoval(removal, version);
      return;
    }
    const error = new Error(
      "The extension removal returned an unexpected version.",
    );
    removal.error = error;
    const afterRetry = await this.readRemovalState(removal);
    if (afterRetry === "committed" || this.stopped) return;
    throw error;
  }
  private async readRemovalState(removal: PendingExtensionRemoval) {
    if (!this.readSaved) throw removal.error;
    let saved: RecoveryDraft;
    try {
      saved = await this.readSaved();
    } catch {
      throw removal.error;
    }
    if (this.stopped) return "other" as const;
    if (this.isExpectedRemoval(saved, removal)) {
      this.confirmRemoval(removal, saved.version);
      return "committed" as const;
    }
    return saved.version === removal.version &&
      serializeDraft(saved) === removal.baseSnapshot
      ? ("base" as const)
      : ("other" as const);
  }
  private confirmRemoval(removal: PendingExtensionRemoval, version: number) {
    if (this.stopped || this.pendingRemoval !== removal) return;
    this.version = version;
    this.acknowledged = removal.expectedSnapshot;
    this.needsConfirmation = false;
    this.unconfirmed.clear();
    const currentReferences = this.latest.installedEditorExtensions;
    this.latest = {
      ...this.latest,
      ...(currentReferences
        ? {
            installedEditorExtensions: currentReferences.filter(
              (reference) =>
                reference.installationId !== removal.installationId,
            ),
          }
        : {}),
    };
    this.pendingRemoval = undefined;
    this.recover(this.isSaved ? null : { ...this.latest, version });
    removal.onRemoved();
    this.notify({ state: this.isSaved ? "saved" : "dirty" });
  }
  private deferRemovalConfirmation() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 600);
  }
  cancel() {
    this.stopped = true;
    this.dispose();
  }
  dispose() {
    clearTimeout(this.timer);
  }
}
