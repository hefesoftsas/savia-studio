import { ApiClientError } from "@/api/api-client";

export function isRetryablePageSaveError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiClientError &&
      ((error.status === 0 && error.code === "REQUEST_TIMEOUT") ||
        (error.status >= 500 && error.status < 600)))
  );
}

/** Serializes versioned writes. After a temporary failure, only an explicit retry may continue. */
export class PageSaveQueue<T, R extends { version: number }> {
  private pending: Promise<R> | null = null;
  private failure: unknown;
  constructor(
    private version: number,
    private write: (draft: T, version: number) => Promise<R>,
  ) {}
  save(draft: T): Promise<R> {
    const run = async () => {
      if (this.failure) throw this.failure;
      try {
        const result = await this.write(draft, this.version);
        this.version = result.version;
        return result;
      } catch (error) {
        this.failure = error;
        throw error;
      }
    };
    const next = this.pending ? this.pending.then(run) : run();
    this.pending = next;
    return next;
  }

  retry(draft: T): Promise<R> {
    if (!this.failure) return this.pending ?? this.save(draft);
    if (!isRetryablePageSaveError(this.failure))
      return Promise.reject(this.failure);
    // The old chain rejects its queued writes. The retry keeps the acknowledged version.
    this.failure = undefined;
    this.pending = null;
    return this.save(draft);
  }
}
