import {
  createCompanionRunnerModel,
  companionInferenceImages,
  type CompanionInferenceRequest,
  type CompanionModelOptions,
} from "./model";
import {
  companionInferenceCapability,
  companionInferenceKind,
  companionVisionCapability,
  companionVisionKind,
  createCompanionRunnerService,
  runnerPresenceTtlMs,
  type RunnerServiceEnqueueInput,
} from "./routes";

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function companionInferenceAvailable(
  db: D1Database,
  principalId: string,
  capability = companionInferenceCapability,
) {
  const cutoff = new Date(Date.now() - runnerPresenceTtlMs).toISOString();
  return Boolean(
    await db
      .prepare(
        `SELECT 1 FROM companion_runner_presence
     WHERE principal_id = ? AND capability = ? AND last_seen_at >= ?`,
      )
      .bind(principalId, capability, cutoff)
      .first(),
  );
}

export function companionInferenceModel(
  db: D1Database,
  principalId: string,
  options?: CompanionModelOptions,
) {
  return createCompanionRunnerModel(
    (input, signal) =>
      executeCompanionInference(db, principalId, input, signal),
    options,
  );
}

export class CompanionInferenceUnavailableError extends Error {
  constructor() {
    super("No connected Companion Runner can execute AI for this account");
  }
}

export class CompanionInferenceJobError extends Error {
  constructor(readonly code?: string) {
    super("Companion did not complete the inference request");
  }
}

export async function executeCompanionInference(
  db: D1Database,
  principalId: string,
  input: CompanionInferenceRequest,
  requestSignal: AbortSignal,
) {
  const requiresVision = companionInferenceImages(input.messages).length > 0;
  return executeCompanionInferenceJob(
    db,
    createCompanionRunnerService(db),
    {
      principalId,
      kind: requiresVision ? companionVisionKind : companionInferenceKind,
      input,
    },
    requiresVision ? companionVisionCapability : companionInferenceCapability,
    AbortSignal.any([requestSignal, AbortSignal.timeout(55_000)]),
  );
}

export async function executeCompanionInferenceJob(
  db: D1Database,
  service: ReturnType<typeof createCompanionRunnerService>,
  request: RunnerServiceEnqueueInput,
  capability: string,
  signal: AbortSignal,
) {
  const { principalId, kind, scopeContext } = request;
  signal.throwIfAborted();
  if (!(await companionInferenceAvailable(db, principalId, capability)))
    throw new CompanionInferenceUnavailableError();

  let queued = await service.enqueue(request);
  while (!queued.ok && queued.code === "conflict") {
    await delay(750, signal);
    signal.throwIfAborted();
    queued = await service.enqueue(request);
  }
  if (!queued.ok)
    throw new Error("Companion could not queue the inference request");
  const job = { principalId, kind, jobId: queued.data.id, scopeContext };

  try {
    while (!signal.aborted) {
      const observed = await service.get(job);
      if (!observed.ok || observed.data.state === "interrupted")
        throw new CompanionInferenceJobError(
          observed.ok ? observed.data.error?.code : undefined,
        );
      if (observed.data.state === "succeeded") return observed.data.result;
      await delay(750, signal);
    }
    throw signal.reason;
  } finally {
    // Inference prompts and results are temporary transport payloads.
    await db
      .prepare(
        `DELETE FROM companion_runner_jobs WHERE id = ? AND principal_id = ? AND kind = ?`,
      )
      .bind(job.jobId, principalId, kind)
      .run();
  }
}
