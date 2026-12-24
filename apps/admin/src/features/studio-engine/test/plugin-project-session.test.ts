// @vitest-environment node
import { expect, it, vi } from "vitest";
import {
  PluginProjectSession,
  type RecoveryDraft,
} from "../plugin-project-session";
const draft = (code: string) => ({
  files: {
    "entry.tsx": code,
    "savia-extension.json": "{}",
    "store.json": "{}",
    "preview.json": "{}",
  },
  history: [],
});
it("serializes saves and carries the new version into changes typed during an in-flight save", async () => {
  let finish!: (data: { version: number }) => void;
  const save = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ version: 3 });
  const recover = vi.fn();
  const session = new PluginProjectSession(
    1,
    draft("one"),
    save,
    recover,
    vi.fn(),
  );
  session.update(draft("two"));
  const pending = session.flush();
  session.update(draft("three"));
  finish({ version: 2 });
  await pending;
  expect(
    save.mock.calls.map(([input]) => [input.version, input.files["entry.tsx"]]),
  ).toEqual([
    [1, "two"],
    [2, "three"],
  ]);
  expect(session.isSaved).toBe(true);
  session.dispose();
});
it("retains recovery content and does not overwrite a conflicted version", async () => {
  const save = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error("Conflict"), { status: 409 }));
  const recover = vi.fn();
  const session = new PluginProjectSession(
    2,
    draft("one"),
    save,
    recover,
    vi.fn(),
  );
  session.update(draft("unsaved"));
  await expect(session.flush()).rejects.toThrow("Conflict");
  expect(session.isSaved).toBe(false);
  expect(recover).toHaveBeenLastCalledWith({ ...draft("unsaved"), version: 2 });
  expect(save).toHaveBeenCalledTimes(1);
  session.dispose();
});

it("keeps the draft unsaved when undoing a change already being saved", async () => {
  let acknowledgeEdit!: (value: { version: number }) => void;
  let acknowledgeUndo!: (value: { version: number }) => void;
  const save = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeEdit = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          acknowledgeUndo = resolve;
        }),
    );
  const session = new PluginProjectSession(
    1,
    draft("original"),
    save,
    vi.fn(),
    vi.fn(),
  );

  session.update(draft("edited"));
  const pending = session.flush();
  session.update(draft("original"));
  expect(session.isSaved).toBe(false);

  acknowledgeEdit({ version: 2 });
  await Promise.resolve();
  expect(save).toHaveBeenLastCalledWith({ ...draft("original"), version: 2 });
  expect(session.isSaved).toBe(false);
  acknowledgeUndo({ version: 3 });
  await pending;
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it("retries the current draft if its earlier save was interrupted after an undo", async () => {
  let interrupt!: (reason: Error) => void;
  const save = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          interrupt = reject;
        }),
    )
    .mockResolvedValue({ version: 2 });
  const session = new PluginProjectSession(
    1,
    draft("original"),
    save,
    vi.fn(),
    vi.fn(),
  );

  session.update(draft("edited"));
  const pending = session.flush();
  session.update(draft("original"));
  interrupt(new Error("Lost response"));
  await expect(pending).rejects.toThrow("Lost response");
  expect(session.isSaved).toBe(false);

  await session.flush();
  expect(save).toHaveBeenLastCalledWith({ ...draft("original"), version: 1 });
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it.each([false, true])(
  "confirms a committed save after a lost response with newer edits=%s",
  async (newerEdits) => {
    const initial = draft("initial");
    let server: RecoveryDraft = { ...initial, version: 1 };
    const save = vi.fn(async (input: RecoveryDraft) => {
      if (input.version !== server.version) throw new Error("Conflict");
      server = { ...input, version: input.version + 1 };
      if (input.version === 1) throw new Error("Lost response");
      return { version: server.version };
    });
    const readSaved = vi.fn(async () => ({
      ...server,
      files: { "preview.json": server.files["preview.json"], ...server.files },
      editorExtensions: [],
      installedEditorExtensions: [],
    }));
    const recover = vi.fn();
    const session = new PluginProjectSession(
      1,
      initial,
      save,
      recover,
      vi.fn(),
      readSaved,
    );
    try {
      session.update(draft("sent"));
      await expect(session.flush()).rejects.toThrow("Lost response");
      if (newerEdits) session.update(draft("newer edit"));

      await session.flush();
      expect(readSaved).toHaveBeenCalledTimes(1);
      expect(save.mock.calls.map(([input]) => input.version)).toEqual(
        newerEdits ? [1, 2] : [1],
      );
      expect(server.files["entry.tsx"]).toBe(
        newerEdits ? "newer edit" : "sent",
      );
      expect(session.isSaved).toBe(true);
      expect(recover).toHaveBeenLastCalledWith(null);
    } finally {
      session.dispose();
    }
  },
);

it("keeps the conflict when newer server settings differ from the unconfirmed save", async () => {
  const save = vi
    .fn<(input: RecoveryDraft) => Promise<{ version: number }>>()
    .mockRejectedValueOnce(new Error("Interrupted"))
    .mockRejectedValueOnce(new Error("Conflict"));
  const readSaved = vi.fn(async () => ({
    ...draft("sent"),
    version: 2,
    editorExtensions: ["savia.formatter"],
  }));
  const recover = vi.fn();
  const session = new PluginProjectSession(
    1,
    draft("initial"),
    save,
    recover,
    vi.fn(),
    readSaved,
  );
  try {
    session.update(draft("sent"));
    await expect(session.flush()).rejects.toThrow("Interrupted");
    session.update(draft("new edit"));
    await expect(session.flush()).rejects.toThrow("Conflict");
    expect(readSaved).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenLastCalledWith({ ...draft("new edit"), version: 1 });
    expect(session.isSaved).toBe(false);
    expect(recover).toHaveBeenLastCalledWith({
      ...draft("new edit"),
      version: 1,
    });
  } finally {
    session.dispose();
  }
});

const extensionDraft = (
  code: string,
  installationIds = ["remove-me", "keep"],
): RecoveryDraft => ({
  ...draft(code),
  version: 1,
  installedEditorExtensions: installationIds.map((installationId) => ({
    installationId,
    sha256: installationId.padEnd(64, "a").slice(0, 64),
  })),
});

it("removes an extension after a delayed DELETE while preserving edits made during it", async () => {
  vi.useFakeTimers();
  const initial = extensionDraft("initial");
  let finishRemoval!: (version: number) => void;
  const remove = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        finishRemoval = resolve;
      }),
  );
  const save = vi.fn().mockResolvedValue({ version: 3 });
  const recover = vi.fn();
  const onRemoved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    save,
    recover,
    vi.fn(),
  );

  const removing = session.removeEditorExtension(
    "remove-me",
    remove,
    onRemoved,
  );
  await Promise.resolve();
  expect(remove).toHaveBeenCalledWith(1);
  session.update({
    ...initial,
    files: { ...initial.files, "entry.tsx": "typed during delete" },
  });
  await vi.advanceTimersByTimeAsync(700);
  expect(save).not.toHaveBeenCalled();
  finishRemoval(2);
  await removing;

  expect(onRemoved).toHaveBeenCalledOnce();
  expect(recover).toHaveBeenCalledWith({
    ...initial,
    files: { ...initial.files, "entry.tsx": "typed during delete" },
    installedEditorExtensions: [initial.installedEditorExtensions![1]],
    version: 2,
  });
  expect(save).toHaveBeenLastCalledWith({
    ...initial,
    files: { ...initial.files, "entry.tsx": "typed during delete" },
    installedEditorExtensions: [initial.installedEditorExtensions![1]],
    version: 2,
  });
  expect(session.savedVersion).toBe(3);
  expect(session.isSaved).toBe(true);
  session.dispose();
  vi.useRealTimers();
});

it.each([false, true])(
  "keeps a confirmed removal successful when the subsequent draft save fails (lost response: %s)",
  async (lostResponse) => {
    const initial = extensionDraft("initial");
    const references = [initial.installedEditorExtensions![1]];
    const saveError = new Error("Draft save interrupted.");
    const save = vi
      .fn<(draft: RecoveryDraft) => Promise<{ version: number }>>()
      .mockRejectedValueOnce(saveError)
      .mockResolvedValueOnce({ version: 3 });
    const readSaved = vi.fn().mockResolvedValue({
      ...initial,
      version: 2,
      installedEditorExtensions: references,
    });
    const recover = vi.fn();
    const notify = vi.fn();
    const onRemoved = vi.fn();
    let finishRemoval!: () => void;
    const remove = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishRemoval = resolve;
      });
      if (lostResponse) throw new Error("Removal response lost.");
      return 2;
    });
    const session = new PluginProjectSession(
      1,
      initial,
      save,
      recover,
      notify,
      readSaved,
    );
    try {
      const removing = session.removeEditorExtension(
        "remove-me",
        remove,
        onRemoved,
      );
      await Promise.resolve();
      expect(remove).toHaveBeenCalledWith(1);
      const files = { ...initial.files, "entry.tsx": "edited during removal" };
      session.update({ ...initial, files });
      const saving = session.flush().catch((error: unknown) => error);
      finishRemoval();

      await expect(removing).resolves.toBeUndefined();
      expect(await saving).toBe(saveError);
      expect(onRemoved).toHaveBeenCalledOnce();
      expect(session.savedVersion).toBe(2);
      expect(session.isSaved).toBe(false);
      expect(notify).toHaveBeenLastCalledWith({
        state: "error",
        error: saveError,
      });
      expect(recover).toHaveBeenLastCalledWith({
        ...initial,
        files,
        installedEditorExtensions: references,
        version: 2,
      });

      await session.flush();
      expect(save).toHaveBeenLastCalledWith({
        ...initial,
        files,
        installedEditorExtensions: references,
        version: 2,
      });
      expect(remove).toHaveBeenCalledOnce();
      expect(session.isSaved).toBe(true);
    } finally {
      session.dispose();
    }
  },
);

it("leaves the draft and references unchanged after an explicit removal conflict", async () => {
  const initial = extensionDraft("initial");
  const save = vi.fn();
  const recover = vi.fn();
  const onRemoved = vi.fn();
  const conflict = Object.assign(new Error("Conflict"), { status: 409 });
  const remove = vi.fn().mockRejectedValue(conflict);
  const readSaved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    save,
    recover,
    vi.fn(),
    readSaved,
  );

  await expect(
    session.removeEditorExtension("remove-me", remove, onRemoved),
  ).rejects.toBe(conflict);

  expect(session.savedVersion).toBe(1);
  expect(session.isSaved).toBe(true);
  expect(recover).not.toHaveBeenCalled();
  expect(onRemoved).not.toHaveBeenCalled();
  expect(readSaved).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  session.dispose();
});

it.each([false, true])(
  "saves edits made during a blocked removal after autosave fires (reconciled later: %s)",
  async (reconciledLater) => {
    vi.useFakeTimers();
    const initial = extensionDraft("initial");
    const conflict = Object.assign(
      new Error("Extension is in another project."),
      { status: 409 },
    );
    const firstError = reconciledLater
      ? new Error("Removal response interrupted.")
      : conflict;
    let rejectRemoval!: (reason: Error) => void;
    const remove = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<number>((_resolve, reject) => {
            rejectRemoval = reject;
          }),
      )
      .mockRejectedValueOnce(conflict);
    const readSaved = vi
      .fn()
      .mockRejectedValueOnce(new Error("Read unavailable."))
      .mockResolvedValue(initial);
    const save = vi.fn().mockResolvedValue({ version: 2 });
    const onRemoved = vi.fn();
    const session = new PluginProjectSession(
      1,
      initial,
      save,
      vi.fn(),
      vi.fn(),
      readSaved,
    );
    try {
      const removing = session
        .removeEditorExtension("remove-me", remove, onRemoved)
        .catch((error) => error);
      await Promise.resolve();
      expect(remove).toHaveBeenCalledWith(1);

      const files = { ...initial.files, "entry.tsx": "edited during removal" };
      session.update({ ...initial, files });
      await vi.advanceTimersByTimeAsync(600);
      expect(save).not.toHaveBeenCalled();

      const saving = session.flush().catch((error: unknown) => error);
      rejectRemoval(firstError);
      expect(await removing).toBe(firstError);
      expect(await saving).toBe(reconciledLater ? firstError : undefined);
      if (reconciledLater) await vi.advanceTimersByTimeAsync(600);
      expect(onRemoved).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledExactlyOnceWith({ ...initial, files });
      expect(session.isSaved).toBe(true);
    } finally {
      session.dispose();
      vi.useRealTimers();
    }
  },
);

it("clears a known no-write removal failure so the user can retry", async () => {
  const initial = extensionDraft("initial");
  const failure = Object.assign(new Error("Invalid request"), { status: 422 });
  const remove = vi
    .fn<(version: number) => Promise<number>>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(2);
  const notify = vi.fn();
  const onRemoved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    vi.fn(),
    vi.fn(),
    notify,
  );

  await expect(
    session.removeEditorExtension("remove-me", remove, onRemoved),
  ).rejects.toBe(failure);
  expect(session.isSaved).toBe(true);
  expect(notify).toHaveBeenLastCalledWith({ state: "saved" });
  expect(onRemoved).not.toHaveBeenCalled();

  await session.removeEditorExtension("remove-me", remove, onRemoved);
  expect(remove).toHaveBeenNthCalledWith(2, 1);
  expect(onRemoved).toHaveBeenCalledOnce();
  session.dispose();
});

it("does not report a removal when the project no longer references the installation", async () => {
  const initial = extensionDraft("initial", ["keep"]);
  const remove = vi.fn().mockResolvedValue(2);
  const onRemoved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    vi.fn(),
    vi.fn(),
    vi.fn(),
  );

  await expect(
    session.removeEditorExtension("remove-me", remove, onRemoved),
  ).rejects.toThrow(/no longer references/i);

  expect(remove).not.toHaveBeenCalled();
  expect(onRemoved).not.toHaveBeenCalled();
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it("retries a not-found removal only after confirming the original project is unchanged", async () => {
  const initial = extensionDraft("initial");
  const removed: RecoveryDraft = {
    ...initial,
    version: 2,
    installedEditorExtensions: [initial.installedEditorExtensions![1]],
  };
  let server = initial;
  const remove = vi
    .fn<(version: number) => Promise<number>>()
    .mockRejectedValueOnce(
      Object.assign(new Error("Not found"), { status: 404 }),
    )
    .mockImplementationOnce(async (version) => {
      expect(version).toBe(1);
      server = removed;
      return 2;
    });
  const readSaved = vi.fn(async () => server);
  const onRemoved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    vi.fn(),
    vi.fn(),
    vi.fn(),
    readSaved,
  );

  await session.removeEditorExtension("remove-me", remove, onRemoved);

  expect(remove).toHaveBeenNthCalledWith(1, 1);
  expect(remove).toHaveBeenNthCalledWith(2, 1);
  expect(readSaved).toHaveBeenCalledOnce();
  expect(onRemoved).toHaveBeenCalledOnce();
  expect(session.savedVersion).toBe(2);
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it("confirms a lost removal response later before autosaving newer edits", async () => {
  const initial = extensionDraft("initial");
  const removed: RecoveryDraft = {
    ...initial,
    version: 2,
    installedEditorExtensions: [initial.installedEditorExtensions![1]],
  };
  let server = initial;
  const remove = vi.fn(async (version: number) => {
    expect(version).toBe(1);
    server = removed;
    throw new Error("Lost response");
  });
  const readSaved = vi
    .fn<() => Promise<RecoveryDraft>>()
    .mockRejectedValueOnce(new Error("Read unavailable"))
    .mockImplementation(async () => server);
  const save = vi.fn(async (input: RecoveryDraft) => ({
    version: (input.version ?? 0) + 1,
  }));
  const recover = vi.fn();
  const onRemoved = vi.fn();
  const session = new PluginProjectSession(
    initial.version,
    initial,
    save,
    recover,
    vi.fn(),
    readSaved,
  );

  await expect(
    session.removeEditorExtension("remove-me", remove, onRemoved),
  ).rejects.toThrow("Lost response");
  expect(onRemoved).not.toHaveBeenCalled();
  expect(session.savedVersion).toBe(1);

  session.update({
    ...initial,
    files: { ...initial.files, "entry.tsx": "typed after lost response" },
  });
  await session.flush();

  expect(readSaved).toHaveBeenCalledTimes(2);
  expect(onRemoved).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith({
    ...initial,
    files: { ...initial.files, "entry.tsx": "typed after lost response" },
    installedEditorExtensions: [initial.installedEditorExtensions![1]],
    version: 2,
  });
  expect(session.savedVersion).toBe(3);
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it("does not confirm an interrupted removal after the project session ends", async () => {
  const initial = extensionDraft("initial");
  const lostResponse = new Error("Lost removal response.");
  let finishRead!: (draft: RecoveryDraft) => void;
  const readSaved = vi.fn(
    () =>
      new Promise<RecoveryDraft>((resolve) => {
        finishRead = resolve;
      }),
  );
  const onRemoved = vi.fn();
  const save = vi.fn();
  const session = new PluginProjectSession(
    1,
    initial,
    save,
    vi.fn(),
    vi.fn(),
    readSaved,
  );
  const removing = session
    .removeEditorExtension(
      "remove-me",
      vi.fn().mockRejectedValue(lostResponse),
      onRemoved,
    )
    .catch((error: unknown) => error);
  await vi.waitFor(() => expect(readSaved).toHaveBeenCalledOnce());
  session.cancel();
  finishRead(initial);
  expect(await removing).toBe(lostResponse);
  expect(onRemoved).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("flushes unsaved work before a restore and does not replay the command on future saves", async () => {
  const save = vi.fn(async ({ version }: RecoveryDraft) => ({
    version: version + 1,
  }));
  const recover = vi.fn();
  const session = new PluginProjectSession(
    4,
    draft("four"),
    save,
    recover,
    vi.fn(),
  );
  session.update({ ...draft("five"), provider: "companion-runner" });
  await session.commitRevision(draft("five").files, draft("two").files, {
    restoreVersion: 2,
  });
  expect(session.isSaved).toBe(true);
  expect(session.savedVersion).toBe(6);
  expect(save.mock.calls[0][0]).toMatchObject({
    version: 4,
    files: { "entry.tsx": "five" },
  });
  expect(save.mock.calls[1][0]).toMatchObject({
    version: 5,
    files: { "entry.tsx": "two" },
    restoreVersion: 2,
    provider: "companion-runner",
    pendingProposal: null,
  });
  expect(recover).toHaveBeenLastCalledWith(null);
  session.update({ ...draft("seven"), provider: "companion-runner" });
  await session.flush();
  expect(save.mock.calls[2][0]).not.toHaveProperty("restoreVersion");
  expect(save.mock.calls[2][0].version).toBe(6);
  session.dispose();
});

it("reconciles exactly one committed restore if its reply was lost", async () => {
  const save = vi.fn().mockRejectedValue(new Error("Response lost"));
  const read = vi.fn().mockResolvedValue({ ...draft("previous"), version: 8 });
  const session = new PluginProjectSession(
    7,
    draft("current"),
    save,
    vi.fn(),
    vi.fn(),
    read,
  );
  await session.commitRevision(
    draft("current").files,
    draft("previous").files,
    { restoreVersion: 2 },
  );
  await session.flush();
  expect(session.isSaved).toBe(true);
  expect(session.savedVersion).toBe(8);
  expect(save).toHaveBeenCalledTimes(1);
  session.dispose();
});

it.each([{ restoreVersion: 2 }, { revisionOrigin: "visual" as const }])(
  "confirms a lost %j reply on a later flush without replaying it",
  async (source) => {
    const save = vi.fn().mockRejectedValue(new Error("Response lost"));
    const read = vi
      .fn()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockRejectedValueOnce(new Error("Still offline"))
      .mockResolvedValue({ ...draft("replacement"), version: 8 });
    const reconciled = vi.fn();
    const notify = vi.fn();
    const session = new PluginProjectSession(
      7,
      draft("head"),
      save,
      vi.fn(),
      notify,
      read,
      reconciled,
    );
    await expect(
      session.commitRevision(
        draft("head").files,
        draft("replacement").files,
        source,
      ),
    ).rejects.toThrow("Response lost");
    expect(session.isSaved).toBe(false);
    await expect(session.flush()).rejects.toThrow();
    expect(session.isSaved).toBe(false);
    expect(session.savedVersion).toBe(7);
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "error" }),
    );
    expect(reconciled).not.toHaveBeenCalled();
    await session.flush();
    expect(session.savedVersion).toBe(8);
    expect(session.isSaved).toBe(true);
    expect(reconciled).toHaveBeenCalledWith(
      expect.objectContaining({
        version: 8,
        files: draft("replacement").files,
        pendingProposal: null,
      }),
    );
    await session.flush();
    expect(read).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(reconciled).toHaveBeenCalledTimes(1);
    session.dispose();
  },
);

it("preserves newer edits and advances their base after confirming a lost revision", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Lost"))
    .mockResolvedValueOnce({ version: 9 });
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ ...draft("replacement"), version: 8 });
  const reconciled = vi.fn();
  const session = new PluginProjectSession(
    7,
    draft("head"),
    save,
    vi.fn(),
    vi.fn(),
    read,
    reconciled,
  );
  await expect(
    session.commitRevision(draft("head").files, draft("replacement").files, {
      restoreVersion: 2,
    }),
  ).rejects.toThrow("Lost");
  session.update(draft("typed after failure"));
  await session.flush();
  expect(reconciled).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0]).toEqual({
    ...draft("typed after failure"),
    version: 8,
  });
  expect(session.savedVersion).toBe(9);
  expect(session.isSaved).toBe(true);
  session.dispose();
});

it("checks the full project before accepting a late revision and reports concurrent changes", async () => {
  const save = vi.fn().mockRejectedValue(new Error("Lost"));
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({
      ...draft("replacement"),
      provider: "companion-runner",
      version: 8,
    });
  const reconciled = vi.fn();
  const session = new PluginProjectSession(
    7,
    draft("head"),
    save,
    vi.fn(),
    vi.fn(),
    read,
    reconciled,
  );
  await expect(
    session.commitRevision(draft("head").files, draft("replacement").files, {
      restoreVersion: 2,
    }),
  ).rejects.toThrow("Lost");
  await expect(session.flush()).rejects.toMatchObject({ status: 409 });
  expect(session.savedVersion).toBe(7);
  expect(save).toHaveBeenCalledTimes(1);
  expect(reconciled).not.toHaveBeenCalled();
  session.dispose();
});

it("does not replay a replacement when the original draft is still on the server", async () => {
  const save = vi.fn().mockRejectedValue(new Error("Lost"));
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ ...draft("head"), version: 7 });
  const reconciled = vi.fn();
  const session = new PluginProjectSession(
    7,
    draft("head"),
    save,
    vi.fn(),
    vi.fn(),
    read,
    reconciled,
  );
  await expect(
    session.commitRevision(draft("head").files, draft("replacement").files, {
      revisionOrigin: "runner",
    }),
  ).rejects.toThrow("Lost");
  await session.flush();
  expect(session.savedVersion).toBe(7);
  expect(session.isSaved).toBe(true);
  expect(save).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(reconciled).not.toHaveBeenCalled();
  session.dispose();
});

it("keeps the existing draft after a rejected restore and stops on concurrent edits", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(
      Object.assign(new Error("Conflict"), { status: 409 }),
    )
    .mockResolvedValueOnce({ version: 4 });
  const notify = vi.fn();
  const session = new PluginProjectSession(
    3,
    draft("head"),
    save,
    vi.fn(),
    notify,
  );
  await expect(
    session.commitRevision(draft("head").files, draft("old").files, {
      restoreVersion: 1,
    }),
  ).rejects.toThrow("Conflict");
  expect(session.savedVersion).toBe(3);
  expect(notify).toHaveBeenLastCalledWith({
    state: "error",
    error: expect.objectContaining({ status: 409 }),
  });
  session.update(draft("latest"));
  await expect(
    session.commitRevision(draft("head").files, draft("old").files, {
      restoreVersion: 1,
    }),
  ).rejects.toThrow("draft changed");
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0]).toMatchObject({
    files: { "entry.tsx": "latest" },
    version: 3,
  });
  expect(save.mock.calls[1][0]).not.toHaveProperty("restoreVersion");
  expect(session.isSaved).toBe(true);
  session.dispose();
});
