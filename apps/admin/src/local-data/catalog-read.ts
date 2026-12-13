import { getSessionReadsPaused } from "@/auth/logout-progress";
import { isReadAccessDenied } from "@/queries/read-state";

export type MetadataRead = {
  checkedAt: number;
  join?: (signal?: AbortSignal | null) => Promise<unknown>;
};

// Share only an outstanding cold read. Each caller may leave independently.
export function startCatalogRead<T>(
  read: MetadataRead,
  load: (signal: AbortSignal) => Promise<T>,
  current: () => boolean,
  caller?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let subscribers = 0;
  const check = () => {
    controller.signal.throwIfAborted();
    if (!current() || getSessionReadsPaused())
      throw new DOMException("Studio metadata changed.", "AbortError");
  };
  const pending = Promise.resolve()
    .then(() => {
      check();
      return load(controller.signal);
    })
    .finally(() => {
      delete read.join;
    });
  const join = (signal?: AbortSignal | null) =>
    new Promise<T>((resolve, reject) => {
      subscribers++;
      let active = true;
      const leave = () => {
        active = false;
        signal?.removeEventListener("abort", abort);
        if (--subscribers === 0 && read.join) {
          delete read.join;
          controller.abort();
        }
      };
      const abort = () => {
        if (isReadAccessDenied(signal?.reason))
          controller.abort(signal?.reason);
        leave();
        reject(signal?.reason);
      };
      pending.then(
        (value) => {
          if (!active) return;
          try {
            check();
            resolve(value);
          } catch (error) {
            reject(error);
          }
          leave();
        },
        (error) => {
          if (!active) return;
          leave();
          reject(error);
        },
      );
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    });
  read.join = join;
  return join(caller);
}
