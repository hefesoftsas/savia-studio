import { apiOrigin, companionRequest, isTauri, native } from "./client";

export const MAX_RUNNER_ASSET_BYTES = 16 * 1024 * 1024;
export const MAX_RUNNER_ASSET_REQUEST_BYTES = 25 * 1024 * 1024;
export const MAX_RUNNER_ARTIFACT_BYTES = MAX_RUNNER_ASSET_BYTES;
const runnerAssetIdentifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const runnerJobIdentifier = /^[A-Za-z0-9_-]{1,128}$/;
const runnerUuidIdentifier =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type RunnerJson =
  | null
  | boolean
  | number
  | string
  | RunnerJson[]
  | { [key: string]: RunnerJson };

export type RunnerResult = {
  platform: "macos" | "windows" | "linux";
  arch: string;
  version: string;
};

export type RunnerJob = {
  id: string;
  kind: string;
  state: "queued" | "running" | "succeeded" | "interrupted";
  createdAt: string;
  canResume?: true;
  input?: RunnerJson;
  progress?: RunnerJson;
  error?: { code: string; message: string };
  result: RunnerJson | null;
};

export type RunnerLease = {
  id: string;
  kind: string;
  capability?: string;
  acceptsModel?: true;
  lease: string;
  input?: RunnerJson;
};

export type RunnerActivityPhase =
  | "processing"
  | "fetching"
  | "uploading"
  | "delivering"
  | "retrying"
  | "succeeded"
  | "failed"
  | "unconfirmed";

export type RunnerActivityEvent = {
  id: string;
  kind: string;
  phase: RunnerActivityPhase;
  attempt?: number;
};

export type RunnerMetadata = RunnerResult;

export type RunnerArtifact = {
  index: number;
  name: string;
  bytes: Uint8Array;
};

export type RunnerArtifactReceipt = {
  index: number;
  name: string;
  size: number;
  sha256: string;
};

export type RunnerTaskContext = {
  job: RunnerLease;
  signal: AbortSignal;
  fetchAsset(assetId: string, maxBytes?: number): Promise<Uint8Array>;
  uploadArtifact(artifact: RunnerArtifact): Promise<RunnerArtifactReceipt>;
  reportProgress(progress: RunnerJson): Promise<unknown>;
  renew(): Promise<unknown>;
};

const runnerTaskFailureMessages = {
  OFFICE_DOCUMENT_UNREADABLE:
    "Companion could not extract readable text within the Office analysis limits.",
  LEGACY_OFFICE_UNAVAILABLE:
    "LibreOffice is required on this device to extract legacy Office documents.",
  LEGACY_OFFICE_TIMEOUT:
    "LibreOffice exceeded the time limit while converting the source.",
} as const;

export class RunnerTaskFailure extends Error {
  constructor(readonly code: keyof typeof runnerTaskFailureMessages) {
    super(runnerTaskFailureMessages[code]);
  }
}

export type RunnerTaskHandler = {
  capability: string;
  renewWhileRunning?: boolean;
  run(
    input: RunnerJson | undefined,
    context: RunnerTaskContext,
  ): Promise<RunnerJson>;
};

export type RunnerTaskRegistry = Readonly<Record<string, RunnerTaskHandler>>;

export interface RunnerTaskApi {
  claimRunnerJob(
    origin: string,
    token: string,
    capabilities: readonly string[],
  ): Promise<{ data: RunnerLease | null }>;
  completeRunnerJob(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease"> & { result: RunnerJson },
  ): Promise<unknown>;
  renewRunnerJob(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease">,
  ): Promise<unknown>;
  reportRunnerProgress(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease"> & { progress: RunnerJson },
  ): Promise<unknown>;
  failRunnerJob(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease"> & {
      error: { code: string; message: string };
    },
  ): Promise<unknown>;
  fetchRunnerAsset(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease">,
    assetId: string,
    signal?: AbortSignal,
    maxBytes?: number,
  ): Promise<Uint8Array>;
  uploadRunnerArtifact?(
    origin: string,
    token: string,
    job: Pick<RunnerLease, "id" | "lease">,
    artifact: RunnerArtifact,
    signal?: AbortSignal,
  ): Promise<RunnerArtifactReceipt>;
}

function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(75_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new Error(
      "Runner task was cancelled because its lease is no longer active.",
    );
}

export function runnerWebOrigin(origin: string) {
  const url = new URL(origin);
  // A desktop build can point to a forwarded API and admin on separate ports.
  // This affects browser links only and never redirects Runner requests.
  const web = import.meta.env.VITE_SAVIA_RUNNER_WEB_ORIGIN;
  if (web && url.origin === import.meta.env.VITE_SAVIA_RUNNER_ORIGIN) {
    const admin = new URL(apiOrigin(web));
    if (admin.protocol === url.protocol && admin.hostname === url.hostname)
      return admin.origin;
  }
  if (
    url.port === "8787" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    url.port = "5173";
  return url.origin;
}

export const runnerSections = [
  "my-day",
  "pages",
  "bookings",
  "companion-recordings",
] as const;
export type RunnerSection = (typeof runnerSections)[number];
export type RunnerWorkspace = { origin: string; sections: RunnerSection[] };
export type RunnerRenewal =
  | { state: "available"; expiresAt: string }
  | { state: "pending"; expiresAt: string; code: string }
  | { state: "enabled"; expiresAt: string; code: string; due: boolean };

// Copy only public metadata. Older hosts and invalid proposals cannot trigger
// rotation, and a string such as "false" is never treated as authorization.
function parseRenewal(value: unknown): RunnerRenewal | undefined {
  if (!value || typeof value !== "object") return;
  const { state, expiresAt, code, due } = value as Record<string, unknown>;
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))
    return;
  if (state === "available") return { state, expiresAt };
  if (typeof code !== "string" || !/^[a-f0-9]{16}$/.test(code)) return;
  if (state === "pending") return { state, expiresAt, code };
  if (state === "enabled" && typeof due === "boolean")
    return { state, expiresAt, code, due };
}

type RunnerInventory = {
  credentialExpiresAt?: string;
  credentialRenewal?: RunnerRenewal;
  data: RunnerJob[];
  sections?: RunnerSection[];
};

export async function listRunnerJobs(
  origin: string,
  token: string,
  send?: typeof fetch,
): Promise<RunnerInventory> {
  const result = await companionRequest<RunnerInventory>(
    origin,
    token,
    "runnerjobs",
    undefined,
    send,
  );
  if (!Array.isArray(result.data)) throw new Error("Invalid Runner inventory");
  if (result.sections !== undefined && !Array.isArray(result.sections))
    throw new Error("Invalid Runner sections");
  const renewal = parseRenewal(result.credentialRenewal);
  return {
    data: result.data,
    ...(typeof result.credentialExpiresAt === "string" &&
    Number.isFinite(Date.parse(result.credentialExpiresAt))
      ? { credentialExpiresAt: result.credentialExpiresAt }
      : {}),
    ...(renewal ? { credentialRenewal: renewal } : {}),
    ...(result.sections !== undefined
      ? {
          sections: runnerSections.filter((id) =>
            result.sections?.includes(id),
          ),
        }
      : {}),
  };
}

export async function resumeRunnerDiagnostic(
  origin: string,
  token: string,
  resumeId: string,
  send?: typeof fetch,
): Promise<{ data: RunnerJob }> {
  if (!runnerUuidIdentifier.test(resumeId))
    throw new Error("Invalid diagnostic identifier.");
  return companionRequest(
    origin,
    token,
    "runnercreate",
    { kind: "diagnostic", input: { resumeId } },
    send,
  );
}

export async function createRunnerDiagnostic(
  origin: string,
  token: string,
  send?: typeof fetch,
): Promise<{ data: RunnerJob }> {
  return companionRequest(
    origin,
    token,
    "runnercreate",
    undefined,
    send,
  ) as Promise<{ data: RunnerJob }>;
}

/** A missing capabilities argument preserves the original bodyless claim contract. */
export async function claimRunnerJob(
  origin: string,
  token: string,
  capabilitiesOrSend?: readonly string[] | typeof fetch,
  send?: typeof fetch,
): Promise<{ data: RunnerLease | null }> {
  const capabilities =
    typeof capabilitiesOrSend === "function" ? undefined : capabilitiesOrSend;
  const sender =
    typeof capabilitiesOrSend === "function" ? capabilitiesOrSend : send;
  const body = capabilities
    ? { capabilities: [...new Set(capabilities)] }
    : undefined;
  return companionRequest(
    origin,
    token,
    "runnerclaim",
    body,
    sender,
  ) as Promise<{ data: RunnerLease | null }>;
}

export async function completeRunnerJob(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease"> & { result: RunnerJson },
  send?: typeof fetch,
): Promise<{ data: RunnerJob }> {
  const { id, ...payload } = job;
  return companionRequest(
    origin,
    token,
    "runnercomplete",
    { id, payload },
    send,
  ) as Promise<{ data: RunnerJob }>;
}

export async function renewRunnerJob(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease">,
  send?: typeof fetch,
): Promise<{ data: { expiresAt: string } }> {
  const { id, ...payload } = job;
  return companionRequest(
    origin,
    token,
    "runnerrenew",
    { id, payload },
    send,
  ) as Promise<{ data: { expiresAt: string } }>;
}

export async function reportRunnerProgress(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease"> & { progress: RunnerJson },
  send?: typeof fetch,
): Promise<{ data: { id: string; state: "running"; progress: RunnerJson } }> {
  const { id, ...payload } = job;
  return companionRequest(
    origin,
    token,
    "runnerprogress",
    { id, payload },
    send,
  ) as Promise<{
    data: { id: string; state: "running"; progress: RunnerJson };
  }>;
}

export async function failRunnerJob(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease"> & {
    error: { code: string; message: string };
  },
  send?: typeof fetch,
): Promise<{ data: RunnerJob }> {
  const { id, ...payload } = job;
  return companionRequest(
    origin,
    token,
    "runnerfail",
    { id, payload },
    send,
  ) as Promise<{ data: RunnerJob }>;
}

/** Fetch an opaque source reference only through the current job's live lease. */
export async function fetchRunnerAsset(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease">,
  assetId: string,
  send?: typeof fetch,
  signal?: AbortSignal,
  maxBytes = MAX_RUNNER_ASSET_BYTES,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_RUNNER_ASSET_REQUEST_BYTES
  )
    throw new Error("Invalid Runner asset size limit");
  const limitLabel = `${Math.ceil(maxBytes / (1024 * 1024))} MiB`;
  if (!runnerJobIdentifier.test(job.id))
    throw new Error("Invalid runner job identifier");
  if (!runnerAssetIdentifier.test(assetId))
    throw new Error("Invalid Runner asset identifier");
  const base = apiOrigin(origin);
  if (
    !token.trim() ||
    token.length > 8192 ||
    /[\r\n]/.test(token) ||
    token.trim().toLowerCase().startsWith("sk-or-")
  )
    throw new Error("Enter a Savia access token, never an OpenRouter API key.");

  if (isTauri() && !send) {
    const response = await native<ArrayBuffer>("runner_fetch_asset", {
      origin: base,
      token: token.trim(),
      jobId: job.id,
      lease: job.lease,
      assetId,
      maxBytes,
    });
    throwIfAborted(signal);
    if (!(response instanceof ArrayBuffer))
      throw new Error("The desktop Runner returned an invalid asset payload.");
    if (response.byteLength > maxBytes)
      throw new Error(`Runner asset exceeds the ${limitLabel} limit.`);
    return new Uint8Array(response);
  }

  let response: Response;
  try {
    response = await (send ?? fetch)(
      `${base}/v1/companion/runner/jobs/${job.id}/assets`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token.trim()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ lease: job.lease, assetId }),
        redirect: "error",
        signal: requestSignal(signal),
      },
    );
  } catch {
    throw new Error("Runner asset request failed.");
  }
  if (!response.ok)
    throw new Error(`Runner asset request failed (${response.status}).`);
  if (
    response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase() !== "application/octet-stream" ||
    !response.headers.get("cache-control")?.toLowerCase().includes("no-store")
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(
      "The Runner asset response did not meet the expected safety headers.",
    );
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Runner asset exceeds the ${limitLabel} limit.`);
  }
  if (!response.body) return new Uint8Array();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel();
        throw new Error(`Runner asset exceeds the ${limitLabel} limit.`);
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof Error && error.message.includes("limit.")) throw error;
    throw new Error("Runner asset stream failed.");
  }
  const output = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  throwIfAborted(signal);
  return output;
}

function validatedArtifactName(name: unknown): string {
  if (
    typeof name !== "string" ||
    name.length < 1 ||
    Array.from(name).length > 255 ||
    name === "." ||
    name === ".." ||
    /[\u0000-\u001f\u007f-\u009f/\\]/u.test(name)
  ) {
    throw new Error("Invalid Runner artifact filename.");
  }
  try {
    encodeURIComponent(name);
  } catch {
    throw new Error("Invalid Runner artifact filename.");
  }
  return name;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }
  return btoa(binary);
}

async function validateArtifactReceipt(
  value: unknown,
  artifact: RunnerArtifact,
): Promise<RunnerArtifactReceipt> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("data" in value)
  ) {
    throw new Error("The Runner returned an invalid artifact receipt.");
  }
  const receipt = (value as { data?: unknown }).data;
  if (
    typeof receipt !== "object" ||
    receipt === null ||
    Array.isArray(receipt)
  ) {
    throw new Error("The Runner returned an invalid artifact receipt.");
  }
  const candidate = receipt as Partial<RunnerArtifactReceipt>;
  if (
    candidate.index !== artifact.index ||
    candidate.name !== artifact.name ||
    candidate.size !== artifact.bytes.byteLength ||
    typeof candidate.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(candidate.sha256)
  ) {
    throw new Error("The Runner returned an invalid artifact receipt.");
  }
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      artifact.bytes.slice().buffer as ArrayBuffer,
    ),
  );
  const expectedHash = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (candidate.sha256 !== expectedHash)
    throw new Error("The Runner returned an invalid artifact receipt.");
  return candidate as RunnerArtifactReceipt;
}

async function readArtifactReceipt(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("The Runner artifact receipt was empty.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > 8 * 1024) {
        await reader.cancel();
        throw new Error("The Runner artifact receipt is too large.");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof Error && error.message.includes("too large"))
      throw error;
    throw new Error("The Runner artifact receipt could not be read.");
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("The Runner artifact receipt was not valid JSON.");
  }
}

/** Upload a bounded binary output under the current job lease. */
export async function uploadRunnerArtifact(
  origin: string,
  token: string,
  job: Pick<RunnerLease, "id" | "lease">,
  artifact: RunnerArtifact,
  send?: typeof fetch,
  signal?: AbortSignal,
): Promise<RunnerArtifactReceipt> {
  throwIfAborted(signal);
  if (!runnerUuidIdentifier.test(job.id))
    throw new Error("Invalid runner job identifier");
  if (!runnerUuidIdentifier.test(job.lease))
    throw new Error("Invalid runner lease identifier");
  if (
    !Number.isInteger(artifact.index) ||
    artifact.index < 0 ||
    artifact.index > 255
  ) {
    throw new Error("Invalid Runner artifact index.");
  }
  const name = validatedArtifactName(artifact.name);
  if (!(artifact.bytes instanceof Uint8Array))
    throw new Error("Runner artifact must be binary data.");
  if (artifact.bytes.byteLength < 1)
    throw new Error("Runner artifact must not be empty.");
  if (artifact.bytes.byteLength > MAX_RUNNER_ARTIFACT_BYTES)
    throw new Error("Runner artifact exceeds the 16 MiB limit.");
  // Keep the bytes stable while the transport and receipt hash are in flight.
  const stableArtifact = { ...artifact, bytes: new Uint8Array(artifact.bytes) };
  const base = apiOrigin(origin);
  if (
    !token.trim() ||
    token.length > 8192 ||
    /[\r\n]/.test(token) ||
    token.trim().toLowerCase().startsWith("sk-or-")
  ) {
    throw new Error("Enter a Savia access token, never an OpenRouter API key.");
  }

  const encodedName = encodeURIComponent(name);
  if (isTauri() && !send) {
    const response = await native<unknown>("runner_upload_artifact", {
      origin: base,
      token: token.trim(),
      jobId: job.id,
      lease: job.lease,
      index: artifact.index,
      name,
      bytesBase64: encodeBase64(stableArtifact.bytes),
    });
    throwIfAborted(signal);
    return validateArtifactReceipt(response, stableArtifact);
  }

  let response: Response;
  try {
    response = await (send ?? fetch)(
      `${base}/v1/companion/runner/jobs/${job.id}/artifacts/${artifact.index}`,
      {
        method: "PUT",
        headers: {
          authorization: `Bearer ${token.trim()}`,
          "content-type": "application/octet-stream",
          "x-savia-runner-lease": job.lease,
          "x-savia-runner-filename": encodedName,
        },
        body: stableArtifact.bytes,
        redirect: "error",
        signal: requestSignal(signal),
      },
    );
  } catch {
    throw new Error("Runner artifact upload failed.");
  }
  if (response.status !== 200)
    throw new Error(`Runner artifact upload failed (${response.status}).`);
  if (
    response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase() !== "application/json"
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("The Runner artifact receipt was not valid JSON.");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 8 * 1024) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("The Runner artifact receipt is too large.");
  }
  const envelope = await readArtifactReceipt(response);
  throwIfAborted(signal);
  return validateArtifactReceipt(envelope, stableArtifact);
}

/** Finish an already claimed diagnostic before a stopped Runner exits its cycle. */
export async function processNextRunnerJob(
  origin: string,
  token: string,
  collectMetadata: () => Promise<RunnerMetadata>,
  api = { claimRunnerJob, completeRunnerJob },
): Promise<boolean> {
  const claim = await api.claimRunnerJob(origin, token);
  const job = claim.data;
  if (!job) return false;
  if (job.kind !== "diagnostic") return false;
  const result = await collectMetadata();
  await api.completeRunnerJob(origin, token, {
    id: job.id,
    lease: job.lease,
    result,
  });
  return true;
}

const defaultTaskApi: RunnerTaskApi = {
  claimRunnerJob: (origin, token, capabilities) =>
    claimRunnerJob(origin, token, capabilities),
  completeRunnerJob: (origin, token, job) =>
    completeRunnerJob(origin, token, job),
  renewRunnerJob: (origin, token, job) => renewRunnerJob(origin, token, job),
  reportRunnerProgress: (origin, token, job) =>
    reportRunnerProgress(origin, token, job),
  failRunnerJob: (origin, token, job) => failRunnerJob(origin, token, job),
  fetchRunnerAsset: (origin, token, job, assetId, signal, maxBytes) =>
    fetchRunnerAsset(origin, token, job, assetId, undefined, signal, maxBytes),
  uploadRunnerArtifact: (origin, token, job, artifact, signal) =>
    uploadRunnerArtifact(origin, token, job, artifact, undefined, signal),
};

/** UI observers must never interrupt a handler or replay a receipt. */
export function notifyRunnerObserver<T>(
  observer: ((event: T) => void) | undefined,
  event: T,
) {
  if (!observer) return;
  try {
    void Promise.resolve(observer(event)).catch(() => undefined);
  } catch {
    // Activity reporting is best effort.
  }
}

/** Claim only capabilities present in the trusted local handler registry. */
export async function processNextRegisteredRunnerJob(
  origin: string,
  token: string,
  registry: RunnerTaskRegistry,
  api: RunnerTaskApi = defaultTaskApi,
  onActivity?: (state: "processing" | "delivering" | "retrying") => void,
  onEvent?: (event: RunnerActivityEvent) => void,
): Promise<boolean> {
  const capabilities = [
    ...new Set(Object.values(registry).map(({ capability }) => capability)),
  ];
  if (capabilities.length === 0) return false;
  const { data: job } = await api.claimRunnerJob(origin, token, capabilities);
  if (!job) return false;
  const notify = (phase: RunnerActivityPhase, attempt?: number) =>
    notifyRunnerObserver(onEvent, {
      id: job.id,
      kind: job.kind,
      phase,
      ...(attempt === undefined ? {} : { attempt }),
    });
  const notifyLegacy = (state: "processing" | "delivering" | "retrying") =>
    notifyRunnerObserver(onActivity, state);
  notifyLegacy("processing");
  notify("processing");
  const fail = async (error: { code: string; message: string }) => {
    try {
      await api.failRunnerJob(origin, token, {
        id: job.id,
        lease: job.lease,
        error,
      });
    } catch (error) {
      notify("unconfirmed");
      throw error;
    }
    notify("failed");
  };
  const handler = Object.hasOwn(registry, job.kind)
    ? registry[job.kind]
    : undefined;
  if (!handler || job.capability !== handler.capability) {
    await fail({
      code: "HANDLER_UNAVAILABLE",
      message: "No matching registered task handler is available.",
    });
    return true;
  }
  const controller = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let renewalInFlight: Promise<unknown> | null = null;
  const renewLease = () => {
    throwIfAborted(controller.signal);
    if (!renewalInFlight) {
      renewalInFlight = Promise.resolve()
        .then(() =>
          api.renewRunnerJob(origin, token, { id: job.id, lease: job.lease }),
        )
        .finally(() => {
          renewalInFlight = null;
        });
    }
    return renewalInFlight;
  };
  if (handler.renewWhileRunning) {
    heartbeat = setInterval(() => {
      if (controller.signal.aborted) return;
      void renewLease().catch(() => controller.abort());
    }, 45_000);
  }
  const assertActive = () => throwIfAborted(controller.signal);
  const context: RunnerTaskContext = {
    job,
    signal: controller.signal,
    fetchAsset: async (assetId, maxBytes) => {
      assertActive();
      notify("fetching");
      try {
        const bytes = await api.fetchRunnerAsset(
          origin,
          token,
          { id: job.id, lease: job.lease },
          assetId,
          controller.signal,
          maxBytes,
        );
        assertActive();
        return bytes;
      } finally {
        notify("processing");
      }
    },
    uploadArtifact: async (artifact) => {
      assertActive();
      if (!api.uploadRunnerArtifact)
        throw new Error("Runner artifact upload is unavailable.");
      notify("uploading");
      try {
        const receipt = await api.uploadRunnerArtifact(
          origin,
          token,
          { id: job.id, lease: job.lease },
          artifact,
          controller.signal,
        );
        assertActive();
        return receipt;
      } finally {
        notify("processing");
      }
    },
    reportProgress: (progress) => {
      assertActive();
      return api.reportRunnerProgress(origin, token, {
        id: job.id,
        lease: job.lease,
        progress,
      });
    },
    renew: () => {
      assertActive();
      return renewLease();
    },
  };
  let result!: RunnerJson;
  let handlerFailed = false;
  let knownFailure: RunnerTaskFailure | undefined;
  try {
    result = await handler.run(job.input, context);
  } catch (error) {
    handlerFailed = true;
    if (error instanceof RunnerTaskFailure) knownFailure = error;
  } finally {
    if (heartbeat !== undefined) clearInterval(heartbeat);
  }
  if (handlerFailed || controller.signal.aborted) {
    // Avoid copying arbitrary exception messages into job state or logs.
    await fail({
      code: controller.signal.aborted
        ? "LEASE_RENEWAL_FAILED"
        : (knownFailure?.code ?? "HANDLER_FAILED"),
      message: controller.signal.aborted
        ? "The Runner lease could not be renewed."
        : (knownFailure?.message ?? "The registered task handler failed."),
    });
    return true;
  }
  // Completion transport errors leave the same leased result available for retry;
  // they are not evidence that the local task handler failed.
  const completion = { id: job.id, lease: job.lease, result };
  notifyLegacy("delivering");
  // The API accepts an exact replay of this receipt. Never repeat the handler,
  // renew a stale lease, or persist task content to disk.
  const backoff = [1000, 3000, 6000, 10000];
  for (let attempt = 0; ; attempt++) {
    notify("delivering");
    try {
      await api.completeRunnerJob(origin, token, completion);
    } catch (error) {
      if (
        error !== "RUNNER_COMPLETION_TRANSIENT" ||
        attempt >= backoff.length
      ) {
        notify("unconfirmed");
        throw error;
      }
      notifyLegacy("retrying");
      notify("retrying", attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, backoff[attempt]));
      continue;
    }
    notify("succeeded");
    return true;
  }
}
