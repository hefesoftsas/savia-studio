import type { ApiClient } from "@/api/api-client";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import type { MyDayWidget } from "@savia/studio-shared/my-day-widgets";

export type ObjectsResponse = {
  data: Array<{
    name?: unknown;
    label?: unknown;
    version?: unknown;
    created_at?: unknown;
    count?: unknown;
    hidden?: unknown;
    config?: {
      fields?: Record<string, { type?: unknown; label?: unknown }>;
      studio?: {
        screen?: { hidden?: unknown };
        requestPage?: unknown;
        business?: unknown;
        collection?: {
          kind?: unknown;
          sourceId?: unknown;
          capabilities?: { sort?: unknown };
        };
      };
    };
  }>;
};

type CatalogRead = {
  generation: number;
  controller: AbortController;
  result: Promise<ObjectsResponse>;
  readers: number;
  expiresAt?: number;
};
export type CatalogReadOptions = {
  signal?: AbortSignal;
  shareOpeningRead?: boolean;
};
const prefetchLifetimeMs = 3_000;
const openingCatalogs = new WeakMap<ApiClient, Map<string, CatalogRead>>();

export async function readWidgetObjects(
  client: ApiClient,
  apiBasePath: string,
  { signal, shareOpeningRead }: CatalogReadOptions = {},
  prefetch = false,
) {
  const path = `${apiBasePath}/api/objects`;
  if (!shareOpeningRead) {
    // Explicit and live refreshes always invalidate any startup result.
    openingCatalogs.get(client)?.delete(path);
    return client.get<ObjectsResponse>(path, signal ? { signal } : undefined);
  }
  signal?.throwIfAborted();
  if (getSessionReadsPaused())
    throw new DOMException("Widget reads are paused.", "AbortError");
  const generation = getSessionGeneration();
  const pending = openingCatalogs.get(client) ?? new Map<string, CatalogRead>();
  openingCatalogs.set(client, pending);
  let entry = pending.get(path);
  if (
    !entry ||
    entry.generation !== generation ||
    (entry.expiresAt !== undefined && entry.expiresAt <= Date.now())
  ) {
    if (entry && entry.generation !== generation) entry.controller.abort();
    const controller = new AbortController();
    const current: CatalogRead = {
      generation,
      controller,
      readers: 0,
      ...(prefetch ? { expiresAt: Date.now() + prefetchLifetimeMs } : {}),
      result: client
        .get<ObjectsResponse>(path, {
          signal: controller.signal,
          ...(prefetch ? { priority: "low" } : {}),
        })
        .then((response) => {
          controller.signal.throwIfAborted();
          if (getSessionGeneration() !== generation || getSessionReadsPaused())
            throw new DOMException("The widget session changed.", "AbortError");
          return response;
        })
        .catch((error: unknown) => {
          if (pending.get(path) === current) pending.delete(path);
          throw error;
        })
        .finally(() => {
          if (!prefetch && pending.get(path) === current) pending.delete(path);
        }),
    };
    pending.set(path, current);
    if (prefetch) {
      setTimeout(() => {
        if (pending.get(path) === current) pending.delete(path);
      }, prefetchLifetimeMs);
    }
    entry = current;
  }
  const read = entry;
  read.readers++;
  return new Promise<ObjectsResponse>((resolve, reject) => {
    const release = () => {
      signal?.removeEventListener("abort", abort);
      if (
        --read.readers === 0 &&
        read.expiresAt === undefined &&
        pending.get(path) === read
      ) {
        pending.delete(path);
        read.controller.abort();
      }
    };
    const abort = () => {
      release();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
    void read.result.then(
      (response) => {
        if (signal?.aborted) return;
        release();
        if (getSessionGeneration() !== generation || getSessionReadsPaused()) {
          reject(new DOMException("The widget session changed.", "AbortError"));
          return;
        }
        resolve(response);
      },
      (error: unknown) => {
        if (signal?.aborted) return;
        release();
        reject(error);
      },
    );
  });
}

export async function prefetchWidgetCatalogs(
  client: ApiClient,
  widgets: readonly MyDayWidget[],
): Promise<void> {
  const paths = new Set(
    widgets.flatMap((widget) =>
      "apiBasePath" in widget ? [widget.apiBasePath] : [],
    ),
  );
  await Promise.allSettled(
    [...paths].map((path) =>
      readWidgetObjects(client, path, { shareOpeningRead: true }, true),
    ),
  );
}
