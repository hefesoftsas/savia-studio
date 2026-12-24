import { encodeStoredZipBlob } from "@savia/plugin-authoring/zip";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import type { MeetingSegment } from "./meeting-capture";
import type { CaptureSource } from "./mic-capture";
import type {
  RecordingNotes,
  RecordingTextProvider,
  RecordingTranscriptionProvider,
} from "./client";
const FULL_AUDIO_REQUEST_TIMEOUT_MS = 60_000;
export type SessionChunk = {
  source: "microphone" | "system";
  sequence: number;
  startSeconds: number;
  durationSeconds: number;
  bytes: number;
  format: "ogg" | "m4a";
  sha256?: string;
};
export type MeetingMarker = {
  id: string;
  kind: "note" | "decision" | "task";
  atSeconds: number;
  text: string;
};
export type MeetingTask = {
  id: string;
  title: string;
  dueDate: string | null;
  completed: boolean;
  origin: string;
};
export type MeetingDraft = {
  id: string;
  name: string;
  webSource: CaptureSource;
  consent: true;
  expectedTenantId?: number;
};
export type MeetingDraftPage = {
  tenantId: number;
  drafts: { id: string; name: string; createdAt: string; through: number }[];
  cursor: string | null;
};
export type SessionUpload = Omit<RecordingSession, "job" | "tasks" | "markers">;
export type MeetingFinalization = {
  expectedChunks: number;
  durationSeconds: number;
  recover?: true;
};
export type RecordingSession = {
  id: string;
  name: string;
  createdAt: string;
  state: "uploading" | "ready";
  durationSeconds: number | null;
  chunks: SessionChunk[];
  webSource?: CaptureSource;
  recovered?: true;
  markers?: MeetingMarker[];
  tasks?: MeetingTask[];
  job: {
    runId?: string | null;
    status:
      | "idle"
      | "queued"
      | "transcribing"
      | "summarizing"
      | "complete"
      | "needs_attention"
      | "cancelled"
      | "failed";
    language: string;
    provider?: RecordingTextProvider;
    transcriptionProvider?: RecordingTranscriptionProvider;
    completedChunks: number;
    totalChunks: number;
    error?: string;
    transcripts: Record<string, NonNullable<RecordingNotes["transcript"]>>;
    summary: RecordingNotes["summary"];
  };
};
export class CompanionSessionsClient {
  constructor(private api: ApiClient) {}
  meetingDrafts(
    signal?: AbortSignal,
    cursor?: string,
  ): Promise<MeetingDraftPage> {
    return this.api.get(
      `/v1/companion/meeting-drafts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      { signal },
    );
  }
  createMeeting(
    draft: MeetingDraft,
    signal?: AbortSignal,
  ): Promise<SessionUpload> {
    return this.api.post(
      "/v1/companion/sessions",
      {
        ...draft,
        sources:
          draft.webSource === "microphone"
            ? ["microphone"]
            : ["microphone", "system"],
      },
      { signal },
    );
  }
  async uploadSegment(
    id: string,
    segment: MeetingSegment,
    signal?: AbortSignal,
  ): Promise<SessionChunk> {
    const { bytes, source, sequence, startSeconds } = segment;
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer),
      ),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    signal?.throwIfAborted();
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const result = await this.api.post<SessionUpload>(
      `/v1/companion/sessions/${encodeURIComponent(id)}/chunks`,
      {
        source,
        sequence,
        startSeconds,
        audio: { format: "ogg", data: btoa(binary) },
      },
      { signal },
    );
    const chunk = result.chunks.find(
      (item) => item.source === source && item.sequence === sequence,
    );
    if (
      result.id !== id ||
      !chunk ||
      chunk.sha256 !== hash ||
      chunk.bytes !== bytes.length ||
      chunk.startSeconds !== startSeconds ||
      Math.abs(chunk.durationSeconds - segment.durationSeconds) > 0.001 ||
      !Number.isFinite(chunk.durationSeconds)
    )
      throw new Error("Meeting segment confirmation mismatch");
    return chunk;
  }
  finalizeMeeting(
    id: string,
    input: MeetingFinalization,
    signal?: AbortSignal,
  ): Promise<SessionUpload> {
    return this.api.post(
      `/v1/companion/sessions/${encodeURIComponent(id)}/finalize`,
      input,
      { signal },
    );
  }
  async addMarker(id: string, marker: MeetingMarker, signal?: AbortSignal) {
    const result = await this.api.post<{ id: string }>(
      `/v1/companion/sessions/${encodeURIComponent(id)}/markers`,
      marker,
      { signal },
    );
    if (result.id !== marker.id)
      throw new Error("Meeting marker confirmation mismatch");
  }
  createTask(
    id: string,
    input: Omit<MeetingTask, "id" | "completed">,
    signal?: AbortSignal,
  ): Promise<MeetingTask> {
    return this.api.post(
      `/v1/companion/sessions/${encodeURIComponent(id)}/tasks`,
      input,
      { signal },
    );
  }
  completeTask(
    id: string,
    taskId: string,
    completed: boolean,
    signal?: AbortSignal,
  ): Promise<Pick<MeetingTask, "id" | "completed">> {
    return this.api.post(
      `/v1/companion/sessions/${encodeURIComponent(id)}/task-status`,
      { id: taskId, completed },
      { signal },
    );
  }
  listTasks(
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<{
    tasks: (MeetingTask & { sessionId: string; sessionName: string })[];
    cursor: string | null;
  }> {
    return this.api.get(
      `/v1/companion/meeting-tasks${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      { signal },
    );
  }
  list(
    cursor?: string,
  ): Promise<{ sessions: RecordingSession[]; cursor: string | null }> {
    return this.api.get(
      `/v1/companion/sessions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
  }
  get(id: string, signal?: AbortSignal): Promise<RecordingSession> {
    return this.api.get(`/v1/companion/sessions/${encodeURIComponent(id)}`, {
      signal,
    });
  }
  advanceMeeting(id: string, runId: string, signal: AbortSignal) {
    return this.api.request<
      Pick<
        RecordingSession["job"],
        "status" | "completedChunks" | "totalChunks"
      > & { runId: string; busy: boolean }
    >(
      `/v1/companion/sessions/${encodeURIComponent(id)}/advance`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId, consent: true }),
        signal,
      },
      90_000,
    );
  }
  process(
    id: string,
    retryAmbiguous: boolean,
    language?: string,
    retranscribe?: boolean,
    provider?: RecordingTextProvider,
    transcriptionProvider?: RecordingTranscriptionProvider,
  ): Promise<RecordingSession> {
    return this.api.post(
      `/v1/companion/sessions/${encodeURIComponent(id)}/notes`,
      {
        consent: true,
        retryAmbiguous,
        language,
        retranscribe,
        provider,
        ...(transcriptionProvider ? { transcriptionProvider } : {}),
      },
    );
  }
  cancel(id: string): Promise<RecordingSession> {
    return this.api.post(
      `/v1/companion/sessions/${encodeURIComponent(id)}/cancel`,
    );
  }
  rename(id: string, name: string): Promise<SessionUpload> {
    return this.api.patch(`/v1/companion/sessions/${encodeURIComponent(id)}`, {
      name,
    });
  }
  async remove(id: string): Promise<void> {
    try {
      await this.api.delete(`/v1/companion/sessions/${encodeURIComponent(id)}`);
    } catch (failure) {
      if (
        !(failure instanceof ApiClientError) ||
        failure.status !== 404 ||
        failure.code !== "SESSION_NOT_FOUND"
      )
        throw failure;
    }
  }
  async audio(
    id: string,
    chunk: SessionChunk,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const { response, body } = await this.api.requestResponseWithBody(
      `/v1/companion/sessions/${encodeURIComponent(id)}/chunks/${chunk.source}/${chunk.sequence}`,
      { signal },
      async (result) => (result.ok ? result.blob() : null),
    );
    if (!response.ok || !body) throw new Error("Audio unavailable");
    return body;
  }
  /** Preserve uploaded bytes and formats, grouped by source in timeline order. */
  async originalAudioZip(
    session: RecordingSession,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const client = this;
    const chunks = [...session.chunks].sort(
      (a, b) => a.source.localeCompare(b.source) || a.sequence - b.sequence,
    );
    // The archive consumes each chunk before fetching the next. Only ZIP Blob
    // records are retained, avoiding multiple full-session binary buffers.
    async function* entries() {
      for (const chunk of chunks) {
        signal?.throwIfAborted();
        const blob = await client.audio(session.id, chunk, signal);
        const data = new Uint8Array(await blob.arrayBuffer());
        signal?.throwIfAborted();
        yield {
          name: `${chunk.source}/${String(chunk.sequence).padStart(6, "0")}.${chunk.format ?? "ogg"}`,
          data,
        };
      }
      signal?.throwIfAborted();
    }
    return encodeStoredZipBlob(entries());
  }
  /** Single concatenated Ogg file for one source, in timeline order. */
  async fullAudio(
    id: string,
    source: SessionChunk["source"],
    signal?: AbortSignal,
  ): Promise<Blob> {
    const { response, body } = await this.api.requestResponseWithBody(
      `/v1/companion/sessions/${encodeURIComponent(id)}/audio?source=${source}`,
      { signal },
      async (result) => (result.ok ? result.blob() : null),
      FULL_AUDIO_REQUEST_TIMEOUT_MS,
    );
    if (!response.ok || !body) throw new Error("Audio unavailable");
    return body;
  }
}
