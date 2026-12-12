import { invoke, isTauri } from "@tauri-apps/api/core";
export { isTauri };
export type Source = "microphone" | "system";
export type CaptureErrorCode =
  | "microphonePermissionDenied"
  | "systemPermissionDenied"
  | "captureUnavailable"
  | "captureFailed"
  | "pendingDraft";
export type CaptureStatus = {
  state: "idle" | "recording" | "paused" | "ready" | "interrupted" | "error";
  elapsedSeconds: number;
  sessionId?: string | null;
  recovered?: boolean;
  interrupted?: boolean;
  chunks?: {
    source: Source;
    sequence: number;
    startSeconds: number;
    durationSeconds: number;
    bytes: number;
    sampleRate: number;
  }[];
  activeSources?: Source[];
  sourceWarnings?: { source: Source; errorCode: CaptureErrorCode }[];
  tracks: {
    source: Source;
    durationSeconds: number;
    sampleRate: number;
    bytes: number;
  }[];
  error: string | null;
  errorCode?: CaptureErrorCode | null;
};
export type LocalMeeting = {
  sessionId: string;
  name: string;
  createdAtMs: number;
  state: "recording" | "interrupted" | "ready" | "error" | string;
  elapsedSeconds: number;
  chunks: NonNullable<CaptureStatus["chunks"]>;
  uploadedOrigin: string | null;
  error: string | null;
  recovered: boolean;
};
export type Transcript = {
  text: string;
  source: Source;
  model: string;
  durationSeconds: number;
};
export type MeetingSummary = {
  summary: string;
  decisions: string[];
  actions: {
    description: string;
    owner: string | null;
    dueDate: string | null;
  }[];
  openQuestions: string[];
};
export type SavedRecording = {
  id: string;
  source: Source;
  format: "ogg";
  bytes: number;
  durationSeconds: number;
  createdAt: string;
  sha256: string;
};
export type Capabilities = {
  recordingEnabled?: boolean;
  grantedRecordingScopes?: string[];
  storageAvailable: boolean;
  maxCompressedAudioBytes: number;
  audioFormats: ("wav" | "ogg")[];
  sttModel: string;
  summaryModel: string;
  maxDurationSeconds: number;
  maxAudioBytes: number;
  privacyRouting: string;
};
export function apiOrigin(value: string): string {
  const url = new URL(value.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error(
      "Use an HTTPS Savia origin, or HTTP on localhost, without a path or credentials.",
    );
  return url.origin;
}
export async function companionRequest<T = unknown>(
  origin: string,
  token: string,
  operation:
    | "capabilities"
    | "transcribe"
    | "summarize"
    | "save"
    | "recordings"
    | "sessioncreate"
    | "sessionchunk"
    | "sessionfinalize"
    | "runnerjobs"
    | "runnercreate"
    | "runnerclaim"
    | "runnercomplete"
    | "runnerrenew"
    | "runnerprogress"
    | "runnerfail",
  body?: unknown,
  send?: typeof fetch,
): Promise<T> {
  const base = apiOrigin(origin);
  if (
    !token.trim() ||
    token.length > 8192 ||
    /[\r\n]/.test(token) ||
    token.trim().toLowerCase().startsWith("sk-or-")
  )
    throw new Error("Enter a Savia access token, never an OpenRouter API key.");
  if (isTauri() && !send)
    return invoke<T>("companion_request", {
      origin: base,
      token: token.trim(),
      operation,
      body: body ?? null,
    });
  let path: string =
    operation === "save"
      ? "recordings"
      : operation === "sessioncreate"
        ? "sessions"
        : operation;
  if (operation === "sessionchunk" || operation === "sessionfinalize") {
    const envelope = body as { sessionId?: string; payload?: unknown };
    if (
      !envelope?.sessionId ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
        envelope.sessionId,
      )
    )
      throw new Error("Invalid recording session identifier.");
    path = `sessions/${envelope.sessionId}/${operation === "sessionchunk" ? "chunks" : "finalize"}`;
    body = envelope.payload;
  }
  const runnerAction = {
    runnercomplete: "complete",
    runnerrenew: "renew",
    runnerprogress: "progress",
    runnerfail: "fail",
  } as const;
  if (
    operation === "runnercomplete" ||
    operation === "runnerrenew" ||
    operation === "runnerprogress" ||
    operation === "runnerfail"
  ) {
    const envelope = body as { id?: string; payload?: unknown };
    if (!envelope?.id || !/^[A-Za-z0-9_-]{1,128}$/.test(envelope.id))
      throw new Error("Invalid runner job identifier.");
    path = `runner/jobs/${envelope.id}/${runnerAction[operation]}`;
    body = envelope.payload;
  } else if (operation === "runnerclaim") {
    path = "runner/claim";
  } else if (operation === "runnerjobs" || operation === "runnercreate") {
    path =
      operation === "runnerjobs" ? "runner/jobs?sections=1" : "runner/jobs";
  }
  // Browser preview supports layout/tests; deployed desktop calls through the native boundary.
  const response = await (send ?? fetch)(`${base}/v1/companion/${path}`, {
    method:
      body === undefined &&
      operation !== "runnercreate" &&
      operation !== "runnerclaim"
        ? "GET"
        : "POST",
    headers: {
      authorization: `Bearer ${token.trim()}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(75000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      result?.error?.message ?? `Request failed (${response.status})`,
    );
  return result as T;
}
export async function native<T>(
  command: string,
  args?: Parameters<typeof invoke>[1],
  options?: Parameters<typeof invoke>[2],
): Promise<T> {
  if (!isTauri())
    throw new Error(
      "Open the desktop app to capture audio. This browser view only previews the interface.",
    );
  return invoke<T>(command, args, options);
}

export function canUploadRecording(capabilities: Capabilities | null): boolean {
  return Boolean(
    capabilities?.storageAvailable &&
    capabilities.recordingEnabled !== false &&
    (capabilities.grantedRecordingScopes === undefined ||
      capabilities.grantedRecordingScopes.includes("recordings:upload")),
  );
}
