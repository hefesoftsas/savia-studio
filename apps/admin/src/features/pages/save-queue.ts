import { ApiClientError } from "@/api/api-client";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";

export function isRetryablePageSaveError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof ApiClientError &&
      ((error.status === 0 && error.code === "REQUEST_TIMEOUT") ||
        error.status === 408 ||
        (error.status >= 500 && error.status < 600)))
  );
}

type PageSaveConfirmation<R> = { page: R; confirm(): void };

type PageSaveRecovery<T, R> = {
  readCurrent(): Promise<PageSaveConfirmation<R>>;
  fingerprint(draft: T | R): Promise<string>;
};

/** Serializes versioned writes. After a temporary failure, only an explicit retry may continue. */
export class PageSaveQueue<T, R extends { version: number }> {
  private pending: Promise<R> | null = null;
  private failure: unknown;
  private unconfirmed = new Set<string>();
  constructor(
    private version: number,
    private write: (draft: T, version: number) => Promise<R>,
    private recovery?: PageSaveRecovery<T, R>,
  ) {}

  private acknowledge(saved: R) {
    this.version = saved.version;
    this.failure = undefined;
    this.unconfirmed.clear();
  }

  private async writeDraft(draft: T): Promise<R> {
    try {
      const saved = await this.write(draft, this.version);
      this.acknowledge(saved);
      return saved;
    } catch (error) {
      this.failure = error;
      if (this.recovery && isRetryablePageSaveError(error)) {
        try {
          this.unconfirmed.add(await this.recovery.fingerprint(draft));
        } catch {
          // Preserve the original failure if the draft cannot be compared safely.
        }
      }
      throw error;
    }
  }

  save(draft: T): Promise<R> {
    const run = async () => {
      if (this.failure) throw this.failure;
      return this.writeDraft(draft);
    };
    const next = this.pending ? this.pending.then(run) : run();
    this.pending = next;
    return next;
  }

  retry(draft: T): Promise<R> {
    if (!this.failure) return this.pending ?? this.save(draft);
    if (!isRetryablePageSaveError(this.failure))
      return Promise.reject(this.failure);
    const previousFailure = this.failure;
    this.failure = undefined;
    // The old chain rejects its queued writes. Start with the latest draft.
    const next = this.retryDraft(draft, previousFailure);
    this.pending = next;
    return next;
  }

  private async retryDraft(draft: T, previousFailure: unknown): Promise<R> {
    const recovery = this.recovery;
    let saved: R;
    let alreadySaved: boolean;
    try {
      return await this.writeDraft(draft);
    } catch (error) {
      if (
        !recovery ||
        !this.unconfirmed.size ||
        !(error instanceof ApiClientError) ||
        error.status !== 409 ||
        error.code !== "VERSION_CONFLICT"
      )
        throw error;

      let savedFingerprint: string;
      let latestFingerprint: string;
      let confirmation: PageSaveConfirmation<R>;
      try {
        confirmation = await recovery.readCurrent();
        saved = confirmation.page;
        savedFingerprint = await recovery.fingerprint(saved);
        latestFingerprint = await recovery.fingerprint(draft);
      } catch (cause) {
        // A temporary read failure leaves the previous write outcome uncertain.
        this.failure =
          isReadAccessDenied(cause) || isReadMissing(cause)
            ? cause
            : previousFailure;
        throw this.failure;
      }
      if (
        saved.version !== this.version + 1 ||
        !this.unconfirmed.has(savedFingerprint)
      )
        throw error;
      alreadySaved = latestFingerprint === savedFingerprint;
      try {
        confirmation.confirm();
      } catch (cause) {
        this.failure = cause;
        throw cause;
      }
      this.acknowledge(saved);
    }
    return alreadySaved ? saved : this.writeDraft(draft);
  }
}
