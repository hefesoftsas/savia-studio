import { z } from "@hono/zod-openapi";
import { SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";
import {
  importedAudioFormatSchema,
  MAX_RECORDING_BYTES,
} from "../companion/imported-audio";
import type { CompanionRecordingTranscription } from "../companion/service";
import { companionTranscriptionModelSchema } from "./model";
import {
  companionInferenceAvailable,
  CompanionInferenceUnavailableError,
  executeCompanionInferenceJob,
} from "./inference";
import {
  createCompanionRunnerService,
  type CompanionRunnerOptions,
  type RunnerKindDefinition,
} from "./routes";

export const runnerTranscriptionCapability = "savia-ai-transcription";
export const runnerTranscriptionKind = "savia.ai.transcription";
const macTranscriptionKind = "savia.ai.transcription-converted";
const macTranscriptionCapability = "savia-ai-transcription-converted";
const audioSliceBytes = 16 * 1024 * 1024;
const audioLifetimeMs = 5 * 60_000;
const audioPrefix = "companion/runner-transcription/";
const inputSchema = z
  .object({
    assetId: z.uuid(),
    expiresAt: z.number().int().positive().max(9_999_999_999_999),
    format: importedAudioFormatSchema,
    size: z.number().int().positive().max(MAX_RECORDING_BYTES),
    language: z
      .string()
      .regex(/^[a-z]{2}$/)
      .optional(),
  })
  .strict();
const resultSchema = z
  .object({
    text: z.string().max(60_000),
    model: companionTranscriptionModelSchema.optional(),
  })
  .strict();

async function objectKey(
  principalId: string,
  expiresAt: number,
  assetId: string,
) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(principalId),
  );
  const owner = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `${audioPrefix}${String(expiresAt).padStart(13, "0")}/${owner}/${assetId}`;
}

function audioSlice(input: z.infer<typeof inputSchema>, assetId: string) {
  const prefix = `${input.assetId}-`;
  if (!assetId.startsWith(prefix)) return null;
  const index = assetId.slice(prefix.length);
  if (!/^[0-2]$/.test(index)) return null;
  const offset = Number(index) * audioSliceBytes;
  if (offset >= input.size) return null;
  return { offset, length: Math.min(audioSliceBytes, input.size - offset) };
}

export function runnerTranscriptionOptions(
  files: R2Bucket,
  deployment?: CompanionRunnerOptions,
): CompanionRunnerOptions {
  const { authorize, prepareScopedEnqueue } = deployment ?? {};
  const transcription = (
    capability: string,
    convert: boolean,
  ): RunnerKindDefinition => ({
    capability,
    acceptsModel: true,
    scope: SAVIA_WRITE_SCOPE,
    inputSchema: inputSchema.refine(
      ({ format }) => (format === "m4a" || format === "mp3") === convert,
    ),
    resultSchema,
    serverOnly: true,
    cancelRunning: true,
    maxResultBytes: 384 * 1024,
    leaseMs: 110_000,
    assets: {
      maxBytes: audioSliceBytes,
      async resolve({ principalId, input: raw, assetId }) {
        const input = inputSchema.parse(raw);
        const range = audioSlice(input, assetId);
        if (!range || input.expiresAt <= Date.now()) return null;
        const key = await objectKey(
          principalId,
          input.expiresAt,
          input.assetId,
        );
        const audio = await files.get(key, { range });
        if (!audio) return null;
        if (audio.size !== input.size) {
          await audio.body.cancel();
          return null;
        }
        return { body: audio.body };
      },
    },
  });
  return {
    ...deployment,
    registry: {
      ...deployment?.registry,
      [runnerTranscriptionKind]: transcription(
        runnerTranscriptionCapability,
        false,
      ),
      [macTranscriptionKind]: transcription(macTranscriptionCapability, true),
    },
    async authorize(context) {
      if (
        context.kind !== runnerTranscriptionKind &&
        context.kind !== macTranscriptionKind
      )
        return authorize
          ? authorize(context)
          : !context.scopeContext &&
              context.action !== "asset" &&
              context.action !== "artifact";

      const input = inputSchema.safeParse(context.input);
      if (
        context.scopeContext ||
        !input.success ||
        input.data.expiresAt <= Date.now()
      )
        return false;
      if (context.action === "asset")
        return Boolean(
          context.assetId && audioSlice(input.data, context.assetId),
        );
      return context.action !== "artifact";
    },
    prepareScopedEnqueue: prepareScopedEnqueue
      ? (request) =>
          request.kind === runnerTranscriptionKind ||
          request.kind === macTranscriptionKind
            ? undefined
            : prepareScopedEnqueue(request)
      : undefined,
  };
}

export function createRunnerTranscription(
  db: D1Database,
  files: R2Bucket,
): CompanionRecordingTranscription {
  const service = createCompanionRunnerService(
    db,
    runnerTranscriptionOptions(files),
  );
  return async (principalId, { bytes, format, language }) => {
    const convert = format === "mp3" || format === "m4a";
    const kind = convert ? macTranscriptionKind : runnerTranscriptionKind;
    const capability = convert
      ? macTranscriptionCapability
      : runnerTranscriptionCapability;
    if (!(await companionInferenceAvailable(db, principalId, capability)))
      throw new CompanionInferenceUnavailableError();

    const input = inputSchema.parse({
      assetId: crypto.randomUUID(),
      expiresAt: Date.now() + audioLifetimeMs,
      format,
      size: bytes.byteLength,
      language,
    });
    const key = await objectKey(principalId, input.expiresAt, input.assetId);
    try {
      await files.put(key, bytes);
      const result = await executeCompanionInferenceJob(
        db,
        service,
        { principalId, kind, input },
        capability,
        AbortSignal.timeout(78_000),
      );
      const parsed = resultSchema.parse(result);
      return parsed.model ? parsed : parsed.text;
    } finally {
      // The scheduled cleanup handles a Worker interruption or transient deletion failure.
      await files.delete(key).catch(() => undefined);
    }
  };
}

export async function cleanupRunnerTranscription(files: R2Bucket) {
  const elapsed = Date.now();
  const { objects } = await files.list({ prefix: audioPrefix, limit: 128 });
  const expired = objects.filter((object) => {
    const expiry = object.key.slice(audioPrefix.length).split("/", 1)[0];
    return /^\d{13}$/.test(expiry) && Number(expiry) <= elapsed;
  });
  if (expired.length) await files.delete(expired.map((object) => object.key));
}
