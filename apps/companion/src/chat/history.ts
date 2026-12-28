import { useEffect, useRef, useState } from "react";
import { isTauri, native } from "../client";
import {
  byteLength,
  emptyLibrary,
  historySchema,
  maxHistoryBytes,
  savedLibrary,
  type Library,
} from "./conversation";

export type StorageIssue = "conflict" | "tooLarge" | "corrupt" | "unavailable";

function storageIssue(error: unknown): StorageIssue {
  switch (error) {
    case "CHAT_HISTORY_CONFLICT":
      return "conflict";
    case "CHAT_HISTORY_TOO_LARGE":
      return "tooLarge";
    case "CHAT_HISTORY_CORRUPT":
      return "corrupt";
    default:
      return "unavailable";
  }
}

interface Snapshot {
  revision: string | null;
  data: unknown;
}

export class ChatStorage {
  private revision: string | null = null;
  private queue = Promise.resolve();
  private loaded = false;

  constructor(private invoke = native) {}

  async read() {
    const { data, revision } = await this.invoke<Snapshot>("chat_history_load");
    if (data === null && revision === null) {
      this.loaded = true;
      return { data: emptyLibrary(), remembered: false };
    }
    const parsed = historySchema.safeParse(data);
    if (!revision || typeof revision !== "string" || !parsed.success)
      throw "CHAT_HISTORY_CORRUPT";
    this.loaded = true;
    this.revision = revision;
    return { data: parsed.data, remembered: true };
  }

  // Never let a slow write overwrite a newer turn or resurrect cleared data.
  // After a failure the next explicit write still uses the last known revision.
  write(library: Library | null) {
    const pending = this.queue.then(async () => {
      if (!this.loaded) throw "CHAT_HISTORY_UNAVAILABLE";
      if (!library) {
        if (this.revision !== null) {
          await this.invoke("chat_history_clear", {
            expectedRevision: this.revision,
          });
          this.revision = null;
        }
        return;
      }
      const data = savedLibrary(library);
      if (byteLength(JSON.stringify(data)) > maxHistoryBytes)
        throw "CHAT_HISTORY_TOO_LARGE";
      const next = await this.invoke<string>("chat_history_save", {
        expectedRevision: this.revision,
        data,
      });
      if (!next || typeof next !== "string") throw "CHAT_HISTORY_UNAVAILABLE";
      this.revision = next;
    });
    this.queue = pending.catch(() => undefined);
    return pending;
  }
}

// Library updates are immutable. Temporary chats and drafts must not cause a
// keychain lookup, disk rewrite or revision change in a saved history.
function unchanged(previous: Library | null, next: Library) {
  return (
    previous &&
    previous.presets === next.presets &&
    previous.agentLibrary === next.agentLibrary &&
    previous.templates === next.templates &&
    previous.defaultPreset === next.defaultPreset &&
    previous.threads.length === next.threads.length &&
    previous.threads.every((thread, i) => thread === next.threads[i])
  );
}

export function useChatHistory() {
  const [store] = useState(() => new ChatStorage());
  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const [remembered, setRemembered] = useState(false);
  const [phase, setPhase] = useState<
    "loading" | "ready" | "disabled" | "clearing"
  >("loading");
  const [issue, setIssue] = useState<StorageIssue>();
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastQueued = useRef<Library | null>(null);
  const read = useRef<ReturnType<ChatStorage["read"]> | null>(null);
  const operation = useRef(0);

  useEffect(() => {
    if (!isTauri()) {
      setPhase("disabled");
      return;
    }
    let active = true;
    const timeout = window.setTimeout(() => {
      active = false;
      setIssue("unavailable");
      setPhase("disabled");
    }, 30_000);
    const pending = (read.current ??= store.read());
    void pending
      .then(({ data, remembered }) => {
        if (!active) return;
        lastQueued.current = data;
        setLibrary(data);
        setRemembered(remembered);
        setPhase("ready");
      })
      .catch((reason) => {
        if (!active) return;
        setIssue(storageIssue(reason));
        setPhase("disabled");
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (read.current === pending) read.current = null;
      });
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [store]);

  useEffect(() => {
    if (phase !== "ready" || !remembered) return;
    const snapshot = savedLibrary(library);
    if (unchanged(lastQueued.current, snapshot)) return;
    lastQueued.current = snapshot;
    const current = ++operation.current;
    setSaving(true);
    void store
      .write(snapshot)
      .then(
        () => {
          if (current === operation.current) setIssue(undefined);
        },
        (error) => {
          if (current === operation.current) setIssue(storageIssue(error));
        },
      )
      .finally(() => {
        if (current === operation.current) setSaving(false);
      });
  }, [store, phase, library, remembered, attempt]);

  const enable = () => {
    lastQueued.current = null;
    setRemembered(true);
  };

  const clear = async () => {
    if (phase !== "ready" || !remembered) return;
    ++operation.current;
    setPhase("clearing");
    setSaving(false);
    try {
      await store.write(null);
      lastQueued.current = null;
      setRemembered(false);
      setIssue(undefined);
    } catch (error) {
      lastQueued.current = savedLibrary(library);
      setIssue(storageIssue(error));
    } finally {
      setPhase("ready");
    }
  };

  const retry = () => {
    lastQueued.current = null;
    setAttempt((n) => n + 1);
  };
  return {
    library,
    setLibrary,
    phase,
    remembered,
    issue,
    saving,
    enable,
    clear,
    retry,
  };
}
export type ChatHistory = ReturnType<typeof useChatHistory>;
