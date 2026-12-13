import type { ApiClient } from "@/api/api-client";
import { withRequestTimeout } from "@/api/request-timeout";
import { isReadAccessDenied, isReadNotFound } from "@/queries/read-state";
import type { PageSummary } from "@savia/studio-shared/pages";

const FRESH_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
const MAX_ENTRIES = 64;
type Entry = { value: unknown; savedAt: number };
let caches = new WeakMap<ApiClient, PagesReadCache>();
let sessionController = new AbortController();
const indexDenialListeners = new Set<(api: ApiClient) => void>();

export function subscribePageIndexDenials(listener: (api: ApiClient) => void) {
  indexDenialListeners.add(listener);
  return () => {
    indexDenialListeners.delete(listener);
  };
}

if (typeof window !== "undefined") {
  const clear = () => {
    const previous = sessionController;
    sessionController = new AbortController();
    caches = new WeakMap();
    previous.abort();
  };
  window.addEventListener("savia:session-cleared", clear);
  window.addEventListener("savia:principal-changed", clear);
}

/** Bounded, session-only read cache. Never persist private page content globally. */
class PagesReadCache {
  private entries = new Map<string, Entry>();
  private pending = new Map<string, Promise<unknown>>();
  private revision = 0;
  private readonly scopeController = new AbortController();
  readonly signal = AbortSignal.any([
    sessionController.signal,
    this.scopeController.signal,
  ]);
  constructor(
    private readonly api: ApiClient,
    initialIndex?: PageSummary[],
  ) {
    if (initialIndex) this.put("list:", initialIndex);
  }

  private isCurrent() {
    return !this.signal.aborted;
  }

  assertCurrentSession() {
    if (!this.isCurrent()) throw new Error("Page session changed");
  }

  peek<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry || !this.isCurrent()) return;
    if (navigator.onLine !== false && Date.now() - entry.savedAt >= FRESH_MS)
      return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    // Editors may mutate Slate nodes; never hand them the retained snapshot.
    return structuredClone(entry.value) as T;
  }

  private put(key: string, value: unknown, savedAt = Date.now()) {
    if (!this.isCurrent()) return;
    this.entries.delete(key);
    this.entries.set(key, {
      value: structuredClone(value),
      savedAt,
    });
    while (this.entries.size > MAX_ENTRIES)
      this.entries.delete(this.entries.keys().next().value!);
  }

  async readCurrent<T>(load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      const value = await withRequestTimeout(
        load,
        READ_TIMEOUT_MS,
        this.signal,
      );
      this.assertCurrentSession();
      return value;
    } catch (error) {
      this.assertCurrentSession();
      if (isReadAccessDenied(error) || isReadNotFound(error)) this.invalidate();
      throw error;
    }
  }

  async read<T>(
    key: string,
    load: (signal: AbortSignal) => Promise<T>,
    force = false,
  ): Promise<T> {
    const cached = !force ? this.peek<T>(key) : undefined;
    if (cached !== undefined) return cached;
    const existing = this.pending.get(key);
    if (existing) return structuredClone(await existing) as T;
    if (navigator.onLine === false)
      throw new Error("Page is not available offline");
    const revision = this.revision;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Page read timed out"));
      }, READ_TIMEOUT_MS);
    });
    const signal = AbortSignal.any([controller.signal, this.signal]);
    const request = Promise.race([load(signal), timeout])
      .then(async (value) => {
        this.assertCurrentSession();
        // A save/delete must win over a read started before that mutation.
        if (revision !== this.revision) return this.read<T>(key, load);
        this.put(key, value);
        return value;
      })
      .catch((error: unknown) => {
        this.assertCurrentSession();
        const denied = isReadAccessDenied(error);
        if (
          this.pending.get(key) === request &&
          (denied || isReadNotFound(error))
        ) {
          this.invalidate();
          if (denied && key.startsWith("list:")) {
            // Late write responses must not repopulate the denied scope.
            this.scopeController.abort();
            caches.delete(this.api);
            for (const listener of indexDenialListeners) listener(this.api);
          }
        }
        throw error;
      })
      .finally(() => {
        clearTimeout(timer);
        if (this.pending.get(key) === request) this.pending.delete(key);
      });
    this.pending.set(key, request);
    return structuredClone(await request) as T;
  }

  changed(page?: PageSummary & { content: unknown }, removedId?: string) {
    this.assertCurrentSession();
    this.revision++;
    this.pending.clear();
    const index = this.entries.get("list:");
    // Search membership/excerpts are server-derived; invalidate those queries.
    for (const key of this.entries.keys())
      if (key.startsWith("list:") && key !== "list:") this.entries.delete(key);
    if (page) this.put(`document:${page.id}`, page);
    if (removedId) this.entries.delete(`document:${removedId}`);
    if (index) {
      const pages = index.value as PageSummary[];
      const next = pages.filter((item) => item.id !== (page?.id ?? removedId));
      if (page) {
        const { content: _content, ...summary } = page;
        next.push(summary);
      }
      // The server index is bounded and ordered by recent updates.
      next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      this.put("list:", next.slice(0, 200), index.savedAt);
    }
  }

  invalidate() {
    this.assertCurrentSession();
    this.revision++;
    this.entries.clear();
    this.pending.clear();
  }
}
// Only the very first cache for this client may accept the startup index.
// A prior access denial can remove the cache before the layout mounts.
const initialized = new WeakSet<ApiClient>();
export function pagesReadCache(api: ApiClient, initialIndex?: PageSummary[]) {
  let cache = caches.get(api);
  if (!cache) {
    cache = new PagesReadCache(
      api,
      initialized.has(api) ? undefined : initialIndex,
    );
    caches.set(api, cache);
    initialized.add(api);
  }
  return cache;
}
