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
    if (stagedInput && bundleCommit?.setRecovery) {
      const request = createStudioRequest(runtime);
      bundleCommit.setRecovery(() => {
        return request<RelatedRecordBundleReceipt>(
          `/record-bundles/${encodeURIComponent(object)}?receipt=only`,
          "POST",
          stagedInput,
          {
            headers: { "Idempotency-Key": idempotencyKey },
            signal: bundleCommit.signal,
          },
        );
      });
    }
    return saved;
  }
  if (navigator.onLine === false)
    throw new Error(
      "El guardado conjunto necesita conexión. Mantén el formulario abierto para conservar tus cambios.",
    );
  const result = await api<RelatedRecordBundleReceipt>(
    `/record-bundles/${encodeURIComponent(object)}`,
    "POST",
    input,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  if (bundleCommit && !bundleCommit.signal.aborted)
    bundleCommit.receive(result);
  return result.data;
}
