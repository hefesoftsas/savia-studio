import type { StudioRecord } from "@savia/studio-shared/metadata";
import type { RelationDefinition } from "@savia/studio-shared/relations";
import type {
  RelatedRecordBundle,
  RelatedRecordBundleReceipt,
  RelatedRecordChanges,
} from "@savia/studio-shared/related-records";
import { api, createStudioRequest } from "./api";
import { getStudioRuntime } from "./runtime";

export type BundleCommitObserver = {
  signal: AbortSignal;
  receive: (receipt: RelatedRecordBundleReceipt) => void;
  setRecovery?: (lookup: () => Promise<RelatedRecordBundleReceipt>) => void;
};

export class UnconfirmedBundleSaveError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "UnconfirmedBundleSaveError";
  }
}

export async function saveRelatedRecords(
  object: string,
  data: Record<string, unknown>,
  previous: StudioRecord | undefined,
  relations: RelatedRecordChanges[],
  idempotencyKey: string,
  bundleCommit?: BundleCommitObserver,
): Promise<StudioRecord> {
  const runtime = getStudioRuntime();
  const workspace = runtime.localWorkspace;
  const path = `/record-bundles/${encodeURIComponent(object)}`;
  const headers = { "Idempotency-Key": idempotencyKey };
  function receiptLookup(body: RelatedRecordBundle) {
    const request = createStudioRequest(runtime);
    return () =>
      request<RelatedRecordBundleReceipt>(
        `${path}?receipt=only`,
        "POST",
        body,
        {
          headers,
          ...(bundleCommit && { signal: bundleCommit.signal }),
        },
      );
  }
  const input: RelatedRecordBundle = {
    record: {
      data,
      ...(previous ? { id: previous.id, version: previous._version } : {}),
    },
    relations,
  };
  if (workspace) {
    const definitions = await api<{ data: RelationDefinition[] }>(
      "/collection-relations",
    );
    const unsubscribe = bundleCommit
      ? workspace.store.observeBundleReceipt(
          idempotencyKey,
          bundleCommit.receive,
          bundleCommit.signal,
        )
      : undefined;
    let saved: StudioRecord;
    let stagedInput: RelatedRecordBundle | undefined;
    try {
      if (bundleCommit?.setRecovery) {
        const staged = await workspace.store.enqueueBundleWithInput(
          object,
          input,
          definitions.data,
          idempotencyKey,
        );
        saved = staged.data;
        stagedInput = staged.input;
      } else {
        saved = await workspace.store.enqueueBundle(
          object,
          input,
          definitions.data,
          idempotencyKey,
        );
      }
    } catch (error) {
      unsubscribe?.();
      throw error;
    }
    workspace.requestSync();
    if (stagedInput) bundleCommit?.setRecovery?.(receiptLookup(stagedInput));
    return saved;
  }
  if (navigator.onLine === false)
    throw new Error(
      "El guardado conjunto necesita conexión. Mantén el formulario abierto para conservar tus cambios.",
    );
  const body = JSON.parse(JSON.stringify(input)) as RelatedRecordBundle;
  const findReceipt = receiptLookup(body);
  bundleCommit?.setRecovery?.(findReceipt);
  let result: RelatedRecordBundleReceipt;
  try {
    result = await api<RelatedRecordBundleReceipt>(path, "POST", body, {
      headers,
    });
    if (!result?.data?.id) throw new Error("The bundle receipt is missing.");
  } catch (error) {
    const { name, status } = (error ?? {}) as {
      name?: string;
      status?: number;
    };
    if (
      bundleCommit?.signal.aborted ||
      name === "AbortError" ||
      (status && status >= 400 && status < 500 && status !== 408)
    )
      throw error;
    // The write may already have committed even though its response was lost.
    const failure = bundleCommit?.setRecovery
      ? new UnconfirmedBundleSaveError(error)
      : error;
    try {
      result = await findReceipt();
    } catch {
      throw failure;
    }
    if (!result?.data?.id) throw failure;
  }
  if (bundleCommit && !bundleCommit.signal.aborted)
    bundleCommit.receive(result);
  return result.data;
}
