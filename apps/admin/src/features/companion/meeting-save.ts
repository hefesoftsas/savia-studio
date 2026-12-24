import { ApiClientError } from "@/api/api-client";
import { encodeStoredZipBlob } from "@savia/plugin-authoring/zip";
import type { MeetingSegment } from "./meeting-capture";
import type {
  CompanionSessionsClient,
  MeetingDraft,
  MeetingMarker,
  SessionChunk,
  SessionUpload,
} from "./sessions-client";

export type SavingState = {
  status: "waiting" | "sending" | "delayed" | "blocked" | "saved";
  confirmedSeconds: number;
  savedMarkers: number;
  pending: number;
};
export const initialSaving: SavingState = {
  status: "waiting",
  confirmedSeconds: 0,
  savedMarkers: 0,
  pending: 0,
};

type Uploads = Pick<
  CompanionSessionsClient,
  "createMeeting" | "uploadSegment" | "addMarker" | "finalizeMeeting"
>;

export const audioEnd = (chunks: SessionChunk[]) =>
  Math.min(
    3600,
    Math.max(0, ...chunks.map((c) => c.startSeconds + c.durationSeconds)),
  );

export function assertFinalized(
  saved: SessionUpload,
  id: string,
  expected: SessionChunk[],
  duration: number,
) {
  if (
    saved.id !== id ||
    saved.state !== "ready" ||
    saved.durationSeconds !== duration ||
    saved.chunks.length !== expected.length ||
    expected.some(
      (c) =>
        !saved.chunks.some(
          (item) =>
            item.source === c.source &&
            item.sequence === c.sequence &&
            item.startSeconds === c.startSeconds &&
            item.durationSeconds === c.durationSeconds &&
            item.sha256 === c.sha256 &&
            item.bytes === c.bytes &&
            item.format === c.format,
        ),
    )
  )
    throw new Error("Meeting finalization was not confirmed");
}

// A single writer keeps each track contiguous, even after timeouts. Only
// confirmed blocks are recoverable. Unconfirmed bytes live in this tab's RAM.
export class MeetingSave {
  private audio: MeetingSegment[] = [];
  private markers: MeetingMarker[] = [];
  private savedMarkers = 0;
  private ends = { microphone: 0, system: 0 };
  private confirmed: SessionChunk[] = [];
  private created = false;
  private busy = false;
  private closed = false;
  private stopRequest?: { duration: number; recover: boolean };
  private retryTimer?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private blocked = false;

  constructor(
    private readonly client: Uploads,
    readonly draft: MeetingDraft,
    private readonly signal: AbortSignal,
    private readonly update: (state: SavingState) => void,
    private readonly inScope: () => boolean,
  ) {
    signal.addEventListener(
      "abort",
      () => {
        this.release();
      },
      { once: true },
    );
    if (typeof window !== "undefined")
      window.addEventListener("online", this.retry);
  }
  private release() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    if (typeof window !== "undefined")
      window.removeEventListener("online", this.retry);
    this.audio = [];
    this.markers = [];
  }
  private valid() {
    if (!this.closed && !this.signal.aborted && this.inScope()) return true;
    this.release();
    return false;
  }
  private publish(status: SavingState["status"]) {
    this.update({
      status,
      confirmedSeconds:
        this.draft.webSource === "microphone" ||
        (status === "saved" && this.stopRequest?.recover)
          ? Math.max(this.ends.microphone, this.ends.system)
          : Math.min(this.ends.microphone, this.ends.system),
      savedMarkers: this.savedMarkers,
      pending: this.audio.length + this.markers.length,
    });
  }
  addAudio(segment: MeetingSegment) {
    if (!this.valid() || this.stopRequest) return;
    this.audio.push(segment);
    void this.drain();
  }
  addMarker(marker: MeetingMarker) {
    if (!this.valid() || this.stopRequest) return;
    this.markers.push(marker);
    void this.drain();
  }
  finish(duration: number, recover: boolean) {
    if (!this.valid() || this.stopRequest) return;
    this.stopRequest = { duration, recover };
    void this.drain();
  }
  /** Explicit user download after a failed save. This never alters the retry queue. */
  async pendingArchive() {
    if (
      !this.valid() ||
      !this.stopRequest ||
      (!this.audio.length && !this.markers.length)
    )
      return null;
    const audio = [...this.audio];
    const markers = [...this.markers];
    const timeline = {
      sessionId: this.draft.id,
      durationSeconds: this.stopRequest.duration,
      pendingAudio: audio.map(({ bytes: _bytes, ...item }) => item),
      pendingMarkers: markers,
    };
    const signal = this.signal;
    async function* files() {
      yield { name: "pending.json", data: JSON.stringify(timeline, null, 2) };
      for (const part of audio) {
        signal.throwIfAborted();
        yield {
          name: `${part.source}/${String(part.sequence).padStart(6, "0")}.ogg`,
          data: part.bytes,
        };
      }
    }
    const zip = await encodeStoredZipBlob(files());
    return this.valid() ? zip : null;
  }
  retry = () => {
    if (!this.valid() || this.busy) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.blocked = false;
    void this.drain();
  };
  private async drain() {
    if (this.busy || !this.valid()) return;
    if (this.blocked || this.retryTimer) {
      this.publish(this.blocked ? "blocked" : "delayed");
      return;
    }
    // Keep early markers until audio exists. Cancelling a check, or stopping
    // before the first audio frame, never creates an empty meeting.
    if (!this.created && !this.audio.length) return;
    this.busy = true;
    const { id } = this.draft;
    try {
      while (this.valid()) {
        this.publish("sending");
        if (!this.created) {
          const created = await this.client.createMeeting(
            this.draft,
            this.signal,
          );
          if (
            created.id !== id ||
            created.webSource !== this.draft.webSource ||
            created.state !== "uploading"
          )
            throw new Error("Unexpected web meeting");
          this.created = true;
        } else if (this.audio.length) {
          const item = await this.client.uploadSegment(
            id,
            this.audio[0],
            this.signal,
          );
          this.ends[item.source] = item.startSeconds + item.durationSeconds;
          this.audio.shift();
          this.confirmed.push(item);
        } else if (this.markers.length) {
          await this.client.addMarker(id, this.markers[0], this.signal);
          this.markers.shift();
          this.savedMarkers++;
        } else if (this.stopRequest) {
          const { recover, duration } = this.stopRequest;
          const durationSeconds = recover
            ? Math.max(this.ends.microphone, this.ends.system)
            : duration;
          const saved = await this.client.finalizeMeeting(
            id,
            {
              expectedChunks: this.confirmed.length,
              durationSeconds,
              ...(recover ? { recover: true } : {}),
            },
            this.signal,
          );
          if (!this.valid()) return;
          assertFinalized(saved, id, this.confirmed, durationSeconds);
          this.release();
          this.publish("saved");
          return;
        } else {
          this.publish("waiting");
          return;
        }
        this.failures = 0;
      }
    } catch (error) {
      if (!this.valid()) return;
      this.failures++;
      const permanent =
        error instanceof ApiClientError &&
        error.status >= 400 &&
        error.status < 500 &&
        ![408, 429].includes(error.status) &&
        error.code !== "SESSION_BUSY";
      if (permanent || this.failures >= 6) {
        this.blocked = true;
        this.publish("blocked");
      } else {
        const backoff = Math.min(30, 2 ** this.failures);
        this.retryTimer = setTimeout(this.retry, backoff * 1000);
        this.publish("delayed");
      }
    } finally {
      this.busy = false;
    }
  }
}
