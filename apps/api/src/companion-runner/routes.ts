import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { transaction } from "@savia/studio-server/services";
import { HTTPException } from "hono/http-exception";
import { readAvailability } from "../routes/workspace-options";
import { actorFromContext } from "../auth/middleware";
import { SAVIA_READ_SCOPE, SAVIA_WRITE_SCOPE } from "../auth/oauth-resource";
import { AuthenticationError } from "../auth/types";
import {
  createLinuxRunnerCredential,
  createRunnerCredential,
  isRunnerExecutionRequest,
  listLinuxRunnerCredentials,
  revokeLinuxRunnerCredential,
  revokeRunnerCredential,
  runnerBearerHash,
} from "./credentials";
import {
  changeRenewal,
  ownerRenewal,
  renewRunnerCredential,
  requestRenewal,
} from "./credential-renewal";
import {
  companionInferenceCompletionSchema,
  companionInferenceImages,
  companionInferenceRequestSchema,
  companionVisionRequestSchema,
} from "./model";
import { companionVisionMaxRequestBytes } from "./vision";

const root = "/v1/companion/runner";
export const companionInferenceKind = "savia.ai.chat";
export const companionInferenceCapability = "savia-ai";
export const companionVisionKind = "savia.ai.vision";
export const companionVisionCapability = "savia-ai-vision";
const defaultLeaseMs = 60_000;
export const runnerPresenceTtlMs = 45_000;
const maxLeaseMs = 15 * 60_000;
const historyLimit = 20;
const inputLimit = 64 * 1024;
const resultLimit = 64 * 1024;
const progressLimit = 8 * 1024;
const payloadLimit = 1024 * 1024;
const runnerAssetLimit = 16 * 1024 * 1024;
const runnerAssetMaximum = 25 * 1024 * 1024;
const runnerArtifactLimit = 16 * 1024 * 1024;
type ZodType = z.ZodType;
const kindName = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const capabilityName = /^[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)*$/;
const assetIdentifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const diagnosticResultSchema = z.object({
  platform: z.enum(["macos", "windows", "linux"]),
  arch: z.string().regex(/^[a-z0-9_]{1,20}$/),
  version: z.string().regex(/^[a-zA-Z0-9.+-]{1,40}$/),
});
const jsonBody = z.object({ kind: z.string(), input: z.unknown() });
const claimBody = z.object({
  capabilities: z.array(z.string().regex(capabilityName)).max(32),
});
const leaseBody = z.object({ lease: z.uuid() });
const completeBody = z.object({ lease: z.uuid(), result: z.unknown() });
const progressBody = z.object({ lease: z.uuid(), progress: z.unknown() });
const failureBody = z.object({
  lease: z.uuid(),
  error: z.object({
    code: z.string().regex(/^[A-Z0-9_]{1,60}$/),
    message: z.string().max(200),
  }),
});
const runnerAssetBody = z
  .object({ lease: z.uuid(), assetId: z.string().regex(assetIdentifier) })
  .strict();
const artifactReceiptSchema = z.object({
  index: z.number().int().min(0).max(255),
  name: z.string().min(1).max(255),
  size: z.number().int().positive().max(runnerArtifactLimit),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const jobSchema = z.object({
  id: z.uuid(),
  kind: z.string(),
  state: z.enum(["queued", "running", "succeeded", "interrupted"]),
  createdAt: z.string(),
  canResume: z.literal(true).optional(),
  input: z.unknown().optional(),
  progress: z.unknown().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
  result: z.unknown().nullable(),
});
const jobResponse = z.object({ data: jobSchema });
const response = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const authResponses = {
  401: { description: "Authentication required" },
  403: { description: "Access denied" },
};
const readSecurity = [{ oauth2: [SAVIA_READ_SCOPE] }];
const writeSecurity = [{ oauth2: [SAVIA_WRITE_SCOPE] }];

export type RunnerJobAction =
  | "enqueue"
  | "read"
  | "claim"
  | "complete"
  | "renew"
  | "progress"
  | "fail"
  | "asset"
  | "artifact"
  | "cancel";

export interface RunnerAssetResolverContext {
  principalId: string;
  jobId: string;
  kind: string;
  capability: string;
  scope: string;
  scopeContext?: RunnerJobScopeContext;
  input: unknown;
  assetId: string;
}

export interface RunnerResolvedAsset {
  /** Resolver returns an unopened stream; bytes are pulled only after lease checks. */
  body: ReadableStream<Uint8Array>;
}

export interface RunnerAssetAccess {
  /** Byte ceiling for this kind. Defaults to 16 MiB; deployments may lower it. */
  maxBytes?: number;
  /** Resolve an opaque reference from trusted storage; never accept an arbitrary URL. */
  resolve: (
    context: RunnerAssetResolverContext,
  ) => RunnerResolvedAsset | null | Promise<RunnerResolvedAsset | null>;
}

export type RunnerArtifactReceipt = z.infer<typeof artifactReceiptSchema>;
type RunnerArtifactJob = Omit<RunnerAssetResolverContext, "assetId"> & {
  leaseHash: string;
};

export interface RunnerArtifactAccess {
  stage: (
    context: RunnerArtifactJob & {
      receipt: RunnerArtifactReceipt;
      bytes: ArrayBuffer;
    },
  ) => Promise<boolean>;
  /** Statements commit with the job transition. Fence the lease and all
   * publication preconditions in the batch, with rollback if a fence fails. */
  prepareCompletion: (
    context: RunnerArtifactJob & { result: unknown },
  ) => Promise<{
    before: D1PreparedStatement[];
    after: D1PreparedStatement[];
  } | null>;
}

/** The schemas and capability mapping are deployment code, never request supplied. */
export interface RunnerKindDefinition {
  capability: string;
  scope: string;
  inputSchema: ZodType;
  resultSchema: ZodType;
  /** Fixed per-kind lease duration. Repeated renewals remain tied to this lease. */
  leaseMs?: number;
  /** UTF-8 JSON byte limit; defaults to 64 KiB, with a 1 MiB absolute ceiling. */
  maxInputBytes?: number;
  /** UTF-8 JSON byte limit; defaults to 64 KiB, with a 1 MiB absolute ceiling. */
  maxResultBytes?: number;
  /** UTF-8 JSON byte limit; defaults to 8 KiB, with a 1 MiB absolute ceiling. */
  maxProgressBytes?: number;
  /** Enables source retrieval only when paired with the server authorization hook. */
  assets?: RunnerAssetAccess;
  /** Binary outputs are enabled only by trusted deployment code. */
  artifacts?: RunnerArtifactAccess;
  /** A capability may opt into interrupting a live lease through the Store. */
  cancelRunning?: boolean;
  /** Only a trusted server service may enqueue this kind. */
  serverOnly?: boolean;
  /** This kind accepts an optional allowlisted locally selected model in its result. */
  acceptsModel?: true;
}

export interface RunnerAuthorizationContext {
  action: RunnerJobAction;
  principalId: string;
  kind: string;
  capability: string;
  scope: string;
  /** Parsed from the stored or submitted job schema; it does not establish authority. */
  input: unknown;
  scopeContext?: RunnerJobScopeContext;
  jobId?: string;
  assetId?: string;
}

/** Trusted extension/resource scope attached by server code, never by HTTP input. */
export interface RunnerJobScopeContext {
  tenantId: string;
  extensionId: string;
  resourceId: string;
}

export interface RunnerJobRecord {
  id: string;
  principalId: string;
  kind: string;
  capability: string;
  scope: string;
  scopeContext?: RunnerJobScopeContext;
  state: Job["state"];
  createdAt: string;
  input: unknown;
  progress?: unknown;
  error?: { code: string; message: string };
  result: unknown | null;
}

export type RunnerServiceResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code:
        | "invalid_kind"
        | "invalid_input"
        | "not_found"
        | "conflict"
        | "forbidden";
    };

export interface CompanionRunnerOptions {
  /** Trusted deployment allowlist. The built-in diagnostic kind is always retained. */
  registry?: Readonly<Record<string, RunnerKindDefinition>>;
  /** Optional deployment authorization, e.g. active installation and project access. */
  authorize?: (
    context: RunnerAuthorizationContext,
  ) => boolean | Promise<boolean>;
  /** Optional transaction fences for a job whose resource can be deleted. */
  prepareScopedEnqueue?: (request: RunnerServiceEnqueueInput) =>
    | {
        before: D1PreparedStatement[];
        after: D1PreparedStatement[];
      }
    | undefined;
}

const builtInRegistry: Readonly<Record<string, RunnerKindDefinition>> = {
  diagnostic: {
    capability: "diagnostic",
    scope: SAVIA_WRITE_SCOPE,
    inputSchema: z.null(),
    resultSchema: diagnosticResultSchema,
  },
  [companionInferenceKind]: {
    capability: companionInferenceCapability,
    scope: SAVIA_WRITE_SCOPE,
    inputSchema: companionInferenceRequestSchema.refine(
      ({ messages }) => !companionInferenceImages(messages).length,
      { message: "Images require a vision-capable Runner." },
    ),
    resultSchema: companionInferenceCompletionSchema,
    maxInputBytes: 256 * 1024,
    cancelRunning: true,
    serverOnly: true,
  },
  [companionVisionKind]: {
    capability: companionVisionCapability,
    scope: SAVIA_WRITE_SCOPE,
    inputSchema: companionVisionRequestSchema,
    resultSchema: companionInferenceCompletionSchema,
    maxInputBytes: companionVisionMaxRequestBytes,
    cancelRunning: true,
    serverOnly: true,
  },
};

const sectionSchema = z.enum([
  "my-day",
  "pages",
  "bookings",
  "companion-recordings",
]);
const codeSchema = z.string().regex(/^[a-f0-9]{16}$/);
const renewalSchema = z.object({
  state: z.enum(["available", "pending", "enabled"]),
  expiresAt: z.iso.datetime(),
  code: codeSchema.optional(),
  due: z.boolean().optional(),
});
const successorBody = z
  .object({ tokenHash: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
const renewalRequest = <T extends z.ZodType>(schema: T) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const renewalErrors = {
  ...authResponses,
  400: { description: "Invalid renewal request" },
  409: {
    description:
      "The credential or its renewal state changed, or renewal is not due",
  },
};
const enrollmentResponse = response(
  z.object({ credentialRenewal: renewalSchema }),
  "Current device approval state",
);
const proposeRenewal = createRoute({
  method: "post",
  path: root + "/credential/renewal/request",
  tags: ["Companion Runner"],
  summary: "Propose the next desktop key for approval by the signed-in owner",
  security: [{ runnerCredential: [] }],
  request: renewalRequest(successorBody),
  responses: { 200: enrollmentResponse, ...renewalErrors },
});
const configureRenewal = createRoute({
  method: "post",
  path: root + "/credential/renewal",
  tags: ["Companion Runner"],
  summary: "Approve or disable automatic renewal of the owner's desktop key",
  security: [{ sessionAuth: [] }],
  request: renewalRequest(
    z.object({ enabled: z.boolean(), code: codeSchema }).strict(),
  ),
  responses: { 200: enrollmentResponse, ...renewalErrors },
});
const rotateCredential = createRoute({
  method: "post",
  path: root + "/credential/renew",
  tags: ["Companion Runner"],
  summary:
    "Activate a preapproved desktop key during the current key's last seven days",
  security: [{ runnerCredential: [] }],
  request: renewalRequest(successorBody),
  responses: {
    200: response(
      z.object({ expiresAt: z.iso.datetime() }),
      "New key expiration",
    ),
    ...renewalErrors,
  },
});
const list = createRoute({
  method: "get",
  path: root + "/jobs",
  tags: ["Companion Runner"],
  summary: "List recent Runner jobs for the signed-in account",
  request: { query: z.object({ sections: z.literal("1").optional() }) },
  security: readSecurity,
  responses: {
    200: response(
      z.object({
        data: z.array(jobSchema),
        sections: z.array(sectionSchema).optional(),
        credentialExpiresAt: z.iso.datetime().optional(),
        credentialRenewal: renewalSchema.optional(),
      }),
      "Recent jobs",
    ),
    ...authResponses,
  },
});
const status = createRoute({
  method: "get",
  path: root + "/status",
  tags: ["Companion Runner"],
  summary: "Get Runner presence for the signed-in account",
  security: readSecurity,
  responses: {
    200: response(
      z.object({
        connected: z.boolean(),
        lastSeenAt: z.iso.datetime().nullable(),
        capabilities: z.array(z.string()),
        credentialRenewal: renewalSchema.optional(),
      }),
      "Runner presence",
    ),
    ...authResponses,
  },
});
const createCredential = createRoute({
  method: "post",
  path: root + "/credential",
  tags: ["Companion Runner"],
  summary: "Create or replace the signed-in account's Runner key",
  security: writeSecurity,
  responses: {
    201: response(
      z.object({ token: z.string(), expiresAt: z.iso.datetime() }),
      "Runner key shown once",
    ),
    ...authResponses,
  },
});
const revokeCredential = createRoute({
  method: "delete",
  path: root + "/credential",
  tags: ["Companion Runner"],
  summary: "Revoke the signed-in account's Runner key",
  security: writeSecurity,
  responses: { 204: { description: "Key revoked" }, ...authResponses },
});
const linuxCredentialName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\u0000-\u001f\u007f]+$/);
const linuxCredentials = createRoute({
  method: "get",
  path: root + "/linux-credentials",
  tags: ["Companion Runner"],
  summary: "List named Linux Runner credentials for the signed-in account",
  security: readSecurity,
  responses: {
    200: response(
      z.object({
        data: z.array(
          z.object({
            id: z.uuid(),
            name: linuxCredentialName,
            expiresAt: z.iso.datetime(),
            createdAt: z.iso.datetime(),
          }),
        ),
      }),
      "Named Linux device credentials without secret values",
    ),
    ...authResponses,
  },
});
const createLinuxCredential = createRoute({
  method: "post",
  path: root + "/linux-credentials",
  tags: ["Companion Runner"],
  summary: "Create a named, independently revocable Linux Runner credential",
  security: writeSecurity,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ name: linuxCredentialName }).strict(),
        },
      },
    },
  },
  responses: {
    201: response(
      z.object({
        id: z.uuid(),
        name: linuxCredentialName,
        expiresAt: z.iso.datetime(),
        createdAt: z.iso.datetime(),
        token: z.string(),
      }),
      "Linux device credential; token shown once",
    ),
    409: { description: "A Linux device already uses this name" },
    ...authResponses,
  },
});
const revokeLinuxCredential = createRoute({
  method: "delete",
  path: root + "/linux-credentials/{id}",
  tags: ["Companion Runner"],
  summary: "Revoke one named Linux Runner credential",
  security: writeSecurity,
  request: { params: z.object({ id: z.uuid() }) },
  responses: {
    204: { description: "Linux device credential revoked" },
    ...authResponses,
  },
});
const enqueue = createRoute({
  method: "post",
  path: root + "/jobs",
  tags: ["Companion Runner"],
  summary: "Queue a registered desktop Runner job",
  description:
    "Omit the request body to queue the built-in diagnostic. To resume an expired diagnostic, send {kind: diagnostic, input: {resumeId}}. Trusted deployments may send JSON {kind, input} for a registered job kind.",
  security: writeSecurity,
  responses: {
    201: response(jobResponse, "Registered job queued"),
    400: { description: "Unknown kind or invalid job input" },
    403: authResponses[403],
    409: { description: "An active job already exists" },
  },
});
const claim = createRoute({
  method: "post",
  path: root + "/claim",
  tags: ["Companion Runner"],
  summary: "Claim a pending job for an advertised capability",
  description:
    "A bodyless POST claims only the built-in diagnostic for backward compatibility. Capability-aware workers may send JSON {capabilities: string[]} to claim one of the registered capabilities.",
  security: writeSecurity,
  responses: {
    200: response(
      z
        .object({
          data: jobSchema.pick({ id: true, kind: true, input: true }).extend({
            capability: z.string(),
            lease: z.uuid(),
            acceptsModel: z.literal(true).optional(),
          }),
        })
        .or(z.object({ data: z.null() })),
      "Job and lease, or no pending work",
    ),
    ...authResponses,
  },
});
const complete = createRoute({
  method: "post",
  path: root + "/jobs/{id}/complete",
  tags: ["Companion Runner"],
  summary: "Deliver the result of a leased desktop Runner job",
  security: writeSecurity,
  request: {
    params: z.object({ id: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: completeBody } },
    },
  },
  responses: {
    200: response(jobResponse, "Job result recorded"),
    400: { description: "Result does not match the registered kind" },
    409: { description: "Lease expired, invalid, or result conflicts" },
    ...authResponses,
  },
});
const renew = createRoute({
  method: "post",
  path: root + "/jobs/{id}/renew",
  tags: ["Companion Runner"],
  summary: "Renew a live Runner job lease",
  security: writeSecurity,
  request: {
    params: z.object({ id: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: leaseBody } },
    },
  },
  responses: {
    200: response(
      z.object({ data: z.object({ expiresAt: z.string() }) }),
      "Lease renewed",
    ),
    409: { description: "Lease expired or invalid" },
    ...authResponses,
  },
});
const progress = createRoute({
  method: "post",
  path: root + "/jobs/{id}/progress",
  tags: ["Companion Runner"],
  summary: "Record bounded JSON progress for a live Runner job",
  security: writeSecurity,
  request: {
    params: z.object({ id: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: progressBody } },
    },
  },
  responses: {
    200: response(
      z.object({
        data: jobResponse.shape.data.pick({
          id: true,
          state: true,
          progress: true,
        }),
      }),
      "Progress recorded",
    ),
    400: { description: "Progress payload is too large" },
    409: { description: "Lease expired or invalid" },
    ...authResponses,
  },
});
const failJob = createRoute({
  method: "post",
  path: root + "/jobs/{id}/fail",
  tags: ["Companion Runner"],
  summary: "Finish a Runner job after a handler failure",
  security: writeSecurity,
  request: {
    params: z.object({ id: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: failureBody } },
    },
  },
  responses: {
    200: response(jobResponse, "Job failure recorded"),
    409: { description: "Lease expired or invalid" },
    ...authResponses,
  },
});
const fetchAsset = createRoute({
  method: "post",
  path: root + "/jobs/{id}/assets",
  tags: ["Companion Runner"],
  summary: "Fetch an authorized source asset for a live Runner job",
  description:
    "The opaque assetId is resolved only by trusted deployment code after the job owner, lease, scope, and authorization hook are verified. The response is streamed as an attachment.",
  security: writeSecurity,
  request: {
    params: z.object({ id: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: runnerAssetBody } },
    },
  },
  responses: {
    200: {
      description: "Authorized source asset bytes",
      content: {
        "application/octet-stream": {
          schema: z.string().openapi({ type: "string", format: "binary" }),
        },
      },
    },
    404: { description: "Asset is unavailable for this job" },
    409: { description: "Lease is invalid, expired, or not live" },
    ...authResponses,
  },
});
const uploadArtifact = createRoute({
  method: "put",
  path: root + "/jobs/{id}/artifacts/{index}",
  tags: ["Companion Runner"],
  summary: "Stage one binary artifact for a live Runner job",
  description:
    "The request body is raw application/octet-stream. Supply the current lease and a URI-encoded filename in the request headers. The bytes are only made visible by a successful job completion.",
  security: writeSecurity,
  request: {
    params: z.object({
      id: z.uuid(),
      index: z.string().regex(/^(0|[1-9][0-9]{0,2})$/),
    }),
    headers: z.object({
      "x-savia-runner-lease": z.uuid(),
      "x-savia-runner-filename": z.string().min(1).max(3072),
    }),
    body: {
      required: true,
      content: {
        "application/octet-stream": {
          schema: z.string().openapi({ type: "string", format: "binary" }),
        },
      },
    },
  },
  responses: {
    200: response(
      z.object({ data: artifactReceiptSchema }),
      "Staged artifact receipt",
    ),
    400: { description: "Invalid filename, index, media type, or body" },
    404: { description: "Artifact output is unavailable for this job" },
    409: {
      description: "Lease is invalid, expired, or the artifact conflicts",
    },
    413: { description: "The artifact exceeds the size limit" },
    503: { description: "The artifact could not be staged" },
    ...authResponses,
  },
});

type Job = z.infer<typeof jobSchema>;
type StoredJob = Job & {
  capability: string;
  scope: string;
  scopeContext?: RunnerJobScopeContext;
};
type Row = {
  id: string;
  principal_id: string;
  kind: string;
  capability: string;
  scope: string;
  scope_context_json: string | null;
  state: Job["state"];
  createdAt: string;
  input_json: string | null;
  progress_json: string | null;
  result_json: string | null;
  failure_json: string | null;
};
const columns =
  'id, principal_id, kind, capability, scope, scope_context_json, state, created_at AS "createdAt", input_json, progress_json, result_json, failure_json';

function artifactName(encoded: string): string | null {
  try {
    const name = decodeURIComponent(encoded);
    if (
      name.length < 1 ||
      name.length > 255 ||
      name === "." ||
      name === ".." ||
      /[\\/\x00-\x1f\x7f]/.test(name)
    )
      return null;
    return name;
  } catch {
    return null;
  }
}

async function readArtifactBody(request: Request) {
  const declared = request.headers.get("content-length");
  if (
    declared !== null &&
    /^\d+$/.test(declared) &&
    Number(declared) > runnerArtifactLimit
  )
    return { ok: false, status: 413 } as const;
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400 } as const;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > runnerArtifactLimit) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 } as const;
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 } as const;
  } finally {
    reader.releaseLock();
  }
  if (!size || (declared !== null && Number(declared) !== size))
    return { ok: false, status: 400 } as const;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: bytes.buffer } as const;
}

function payloadMax(value: number | undefined, fallback: number) {
  return value ?? fallback;
}

function parseScopeContext(
  value: string | null,
): RunnerJobScopeContext | undefined {
  if (value === null) return undefined;
  const scopeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
  const parsed = z
    .object({
      tenantId: scopeId,
      extensionId: scopeId,
      resourceId: scopeId,
    })
    .strict()
    .parse(JSON.parse(value));
  return parsed;
}

function serializeScopeContext(value?: RunnerJobScopeContext): string | null {
  if (!value) return null;
  const scopeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
  const parsed = z
    .object({
      tenantId: scopeId,
      extensionId: scopeId,
      resourceId: scopeId,
    })
    .strict()
    .safeParse(value);
  return parsed.success ? JSON.stringify(parsed.data) : null;
}

function sameScopeContext(
  left: RunnerJobScopeContext | undefined,
  right: RunnerJobScopeContext | undefined,
) {
  if (left === undefined || right === undefined) return left === right;
  const canonicalLeft = serializeScopeContext(left);
  const canonicalRight = serializeScopeContext(right);
  return (
    canonicalLeft !== null &&
    canonicalRight !== null &&
    canonicalLeft === canonicalRight
  );
}

function makeRegistry(options?: CompanionRunnerOptions) {
  if (
    Object.keys(builtInRegistry).some((kind) =>
      Object.hasOwn(options?.registry ?? {}, kind),
    )
  )
    throw new Error(
      "Built-in Companion Runner registrations cannot be replaced",
    );
  const registry: Record<string, RunnerKindDefinition> = Object.assign(
    Object.create(null),
    builtInRegistry,
    options?.registry,
  );
  for (const [kind, definition] of Object.entries(registry)) {
    if (
      !kindName.test(kind) ||
      !capabilityName.test(definition.capability) ||
      !definition.scope.trim() ||
      definition.scope.length > 128 ||
      (definition.leaseMs !== undefined &&
        (!Number.isInteger(definition.leaseMs) ||
          definition.leaseMs < defaultLeaseMs ||
          definition.leaseMs > maxLeaseMs)) ||
      [
        definition.maxInputBytes,
        definition.maxResultBytes,
        definition.maxProgressBytes,
      ].some(
        (limit) =>
          limit !== undefined &&
          (!Number.isInteger(limit) || limit < 1 || limit > payloadLimit),
      ) ||
      (definition.assets?.maxBytes !== undefined &&
        (!Number.isInteger(definition.assets.maxBytes) ||
          definition.assets.maxBytes < 1 ||
          definition.assets.maxBytes > runnerAssetMaximum))
    ) {
      throw new Error(`Invalid Companion Runner registration: ${kind}`);
    }
  }
  return registry;
}

function parseStoredJson(value: string | null, schema?: ZodType): unknown {
  if (value === null) return undefined;
  const parsed: unknown = JSON.parse(value);
  return schema ? schema.parse(parsed) : parsed;
}

function serializeJson(value: unknown, maxBytes: number): string | null {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return null;
  }
  if (
    serialized === undefined ||
    new TextEncoder().encode(serialized).byteLength > maxBytes
  )
    return null;
  return serialized;
}

function storedJob(row: Row, registration: RunnerKindDefinition): StoredJob {
  const input = parseStoredJson(row.input_json, registration.inputSchema);
  const progressValue = parseStoredJson(row.progress_json);
  const resultValue = parseStoredJson(
    row.result_json,
    registration.resultSchema,
  );
  const errorValue = parseStoredJson(
    row.failure_json,
    z.object({ code: z.string(), message: z.string() }),
  ) as { code: string; message: string } | undefined;
  return {
    id: row.id,
    kind: row.kind,
    capability: row.capability,
    scope: row.scope,
    ...(row.scope_context_json === null
      ? {}
      : { scopeContext: parseScopeContext(row.scope_context_json) }),
    state: row.state,
    createdAt: row.createdAt,
    ...(row.input_json === null ? {} : { input }),
    ...(row.progress_json === null ? {} : { progress: progressValue }),
    ...(row.failure_json === null ? {} : { error: errorValue }),
    result: row.result_json === null ? null : resultValue,
  };
}

function publicJob(
  row: Row,
  registry: Record<string, RunnerKindDefinition>,
): Job {
  const definition = registry[row.kind];
  if (!definition)
    throw new Error("Stored Companion Runner kind is not registered");
  const {
    capability: _capability,
    scope: _scope,
    scopeContext: _scopeContext,
    ...value
  } = storedJob(row, definition);
  if (
    row.kind === "diagnostic" &&
    row.state === "interrupted" &&
    row.scope_context_json === null &&
    row.failure_json === null &&
    row.result_json === null
  )
    return { ...value, canResume: true };
  if (!definition.serverOnly) return value;
  const { input: _input, progress: _progress, ...metadata } = value;
  return { ...metadata, result: null };
}

function scopeGranted(
  context: Parameters<typeof actorFromContext>[0],
  scope: string,
  mutation: boolean,
) {
  const actor = actorFromContext(context);
  const kind = actor.credential?.kind ?? "interactive";
  if (kind === "interactive") {
    const origin = context.req.header("origin");
    return !mutation || !origin || origin === new URL(context.req.url).origin;
  }
  if (kind === "companion-runner")
    return isRunnerExecutionRequest(context.req.raw);
  return (
    actor.credential?.kind === "oauth" &&
    actor.credential.scopes.includes(scope)
  );
}

function ownerFor(
  context: Parameters<typeof actorFromContext>[0],
  scope: string,
  mutation = false,
) {
  const actor = actorFromContext(context);
  if (!actor.principal.isActive || !scopeGranted(context, scope, mutation)) {
    throw new AuthenticationError(
      "INSUFFICIENT_SCOPE",
      "The account cannot access Runner jobs",
    );
  }
  context.header("Cache-Control", "private, no-store");
  return actor.principal.id;
}

function renewalOwner(
  context: Parameters<typeof actorFromContext>[0],
  required: "interactive" | "companion-runner",
) {
  const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
  const actor = actorFromContext(context);
  if (
    (actor.credential?.kind ?? "interactive") !== required ||
    actor.impersonation
  )
    throw new AuthenticationError(
      "INSUFFICIENT_SCOPE",
      "This credential cannot manage automatic renewal",
    );
  return owner;
}

async function hashLease(lease: string) {
  return digestBytes(new TextEncoder().encode(lease).buffer);
}

async function digestBytes(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function guardedAssetStream(
  source: ReadableStream<Uint8Array>,
  isAuthorized: () => Promise<boolean>,
  maxBytes: number,
) {
  const reader = source.getReader();
  let bytesRead = 0;
  let finished = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) return;
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        finished = true;
        controller.error(new Error("Runner asset stream failed."));
        return;
      }
      if (finished) return;
      if (chunk.done) {
        finished = true;
        controller.close();
        return;
      }
      if (!(chunk.value instanceof Uint8Array)) {
        finished = true;
        await reader.cancel().catch(() => undefined);
        controller.error(
          new Error("Runner asset stream returned invalid bytes."),
        );
        return;
      }
      if (bytesRead + chunk.value.byteLength > maxBytes) {
        finished = true;
        await reader.cancel().catch(() => undefined);
        controller.error(
          new Error("Runner asset exceeds the configured size limit."),
        );
        return;
      }
      // File reads can suspend while access is revoked or the lease expires.
      const authorized = await isAuthorized().catch(() => false);
      if (finished) return;
      if (!authorized) {
        finished = true;
        await reader.cancel().catch(() => undefined);
        controller.error(
          new Error("Runner asset access is no longer authorized."),
        );
        return;
      }
      bytesRead += chunk.value.byteLength;
      controller.enqueue(chunk.value);
    },
    async cancel(reason) {
      finished = true;
      await reader.cancel(reason).catch(() => undefined);
    },
  });
}

export function registerCompanionRunnerRoutes(
  app: OpenAPIHono,
  db: D1Database,
  options?: CompanionRunnerOptions,
  workspace?: {
    recordingsEnabled: boolean;
    activeTenantFor: (
      principalId: string,
    ) => Promise<number | undefined> | undefined;
  },
) {
  app.openAPIRegistry.registerComponent("securitySchemes", "runnerCredential", {
    type: "http",
    scheme: "bearer",
    description:
      "Desktop Runner key. Activation requires the approved successor key.",
  });
  const registry = makeRegistry(options);
  const registeredCapabilities = new Set(
    Object.values(registry).map(({ capability }) => capability),
  );
  const recordPresence = async (
    owner: string,
    capabilities: readonly string[],
  ) => {
    const accepted = [...new Set(capabilities)].filter((capability) =>
      registeredCapabilities.has(capability),
    );
    if (accepted.length === 0) return;
    const seen = new Date().toISOString();
    await db.batch(
      accepted.map((capability) =>
        db
          .prepare(
            `INSERT INTO companion_runner_presence (principal_id, capability, last_seen_at)
       VALUES (?, ?, ?) ON CONFLICT (principal_id, capability) DO UPDATE
       SET last_seen_at = excluded.last_seen_at
       WHERE excluded.last_seen_at > companion_runner_presence.last_seen_at`,
          )
          .bind(owner, capability, seen),
      ),
    );
  };
  const authorize = async (
    action: RunnerJobAction,
    principalId: string,
    kind: string,
    input: unknown,
    jobId?: string,
    scopeContext?: RunnerJobScopeContext,
    assetId?: string,
  ) => {
    const definition = registry[kind];
    if (!definition) return false;
    if ((action === "asset" || action === "artifact") && !options?.authorize)
      return false;
    if (kind === companionInferenceKind || kind === companionVisionKind) {
      return !scopeContext && action !== "asset" && action !== "artifact";
    }
    if (scopeContext && !options?.authorize) return false;
    if (!options?.authorize) return true;
    return await options.authorize({
      action,
      principalId,
      kind,
      capability: definition.capability,
      scope: definition.scope,
      input,
      ...(jobId ? { jobId } : {}),
      ...(scopeContext ? { scopeContext } : {}),
      ...(assetId ? { assetId } : {}),
    });
  };

  app.openapi(status, async (context) => {
    const owner = ownerFor(context, SAVIA_READ_SCOPE);
    const actor = actorFromContext(context);
    const credentialRenewal =
      (actor.credential?.kind ?? "interactive") === "interactive" &&
      !actor.impersonation
        ? await ownerRenewal(db, owner)
        : undefined;
    const cutoff = new Date(Date.now() - runnerPresenceTtlMs).toISOString();
    const { results } = await db
      .prepare(
        `SELECT capability, last_seen_at FROM companion_runner_presence
       WHERE principal_id = ? ORDER BY last_seen_at DESC, capability`,
      )
      .bind(owner)
      .all<{ capability: string; last_seen_at: string }>();
    const capabilities = results
      .filter(
        ({ capability, last_seen_at }) =>
          last_seen_at >= cutoff && registeredCapabilities.has(capability),
      )
      .map(({ capability }) => capability)
      .sort();
    return context.json(
      {
        connected: capabilities.length > 0,
        lastSeenAt: results[0]?.last_seen_at ?? null,
        capabilities,
        credentialRenewal,
      },
      200,
    );
  });

  app.openapi(proposeRenewal, async (context) => {
    const owner = renewalOwner(context, "companion-runner");
    const { tokenHash } = context.req.valid("json");
    const currentHash = await runnerBearerHash(context.req.raw);
    return context.json(
      {
        credentialRenewal: await requestRenewal(
          db,
          owner,
          currentHash,
          tokenHash,
        ),
      },
      200,
    );
  });

  app.openapi(configureRenewal, async (context) => {
    const owner = renewalOwner(context, "interactive");
    const { enabled, code } = context.req.valid("json");
    return context.json(
      { credentialRenewal: await changeRenewal(db, owner, enabled, code) },
      200,
    );
  });

  app.openapi(rotateCredential, async (context) => {
    const owner = renewalOwner(context, "companion-runner");
    const { tokenHash } = context.req.valid("json");
    const approvedHash = await runnerBearerHash(context.req.raw);
    return context.json(
      await renewRunnerCredential(db, owner, approvedHash, tokenHash),
      200,
    );
  });

  app.openapi(createCredential, async (context) => {
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    return context.json(await createRunnerCredential(db, owner), 201);
  });

  app.openapi(revokeCredential, async (context) => {
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    await revokeRunnerCredential(db, owner);
    await db
      .prepare("DELETE FROM companion_runner_presence WHERE principal_id = ?")
      .bind(owner)
      .run();
    return context.body(null, 204);
  });

  app.openapi(linuxCredentials, async (context) => {
    const owner = ownerFor(context, SAVIA_READ_SCOPE);
    return context.json(
      { data: await listLinuxRunnerCredentials(db, owner) },
      200,
    );
  });

  app.openapi(createLinuxCredential, async (context) => {
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const { name } = context.req.valid("json");
    context.header("Cache-Control", "private, no-store");
    return context.json(
      await createLinuxRunnerCredential(db, owner, name),
      201,
    );
  });

  app.openapi(revokeLinuxCredential, async (context) => {
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const { id } = context.req.valid("param");
    await revokeLinuxRunnerCredential(db, owner, id);
    return context.body(null, 204);
  });

  app.openapi(list, async (context) => {
    const owner = ownerFor(context, SAVIA_READ_SCOPE);
    const now = new Date().toISOString();
    const { results } = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE principal_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(owner, historyLimit)
      .all<Row>();
    const visible: Job[] = [];
    for (const row of results) {
      const definition = registry[row.kind];
      if (!definition) continue;
      const parsed = storedJob(row, definition);
      if (
        await authorize(
          "read",
          owner,
          row.kind,
          parsed.input,
          row.id,
          parsed.scopeContext,
        )
      ) {
        const expired = await db
          .prepare(
            "UPDATE companion_runner_jobs SET state = 'interrupted', lease_hash = NULL, lease_expires_at = NULL WHERE id = ? AND principal_id = ? AND state = 'running' AND lease_expires_at <= ? RETURNING id",
          )
          .bind(row.id, owner, now)
          .first<{ id: string }>();
        if (expired) row.state = "interrupted";
        visible.push(publicJob(row, registry));
      }
    }
    if (!context.req.valid("query").sections)
      return context.json({ data: visible }, 200);
    // Runner keys stay restricted to Runner endpoints. Resolve membership and
    // roles in the database instead of accepting workspace IDs from the client.
    const actor = actorFromContext(context);
    const availability = await readAvailability(
      db,
      actor,
      actor.workspaceTenantId ??
        (await workspace?.activeTenantFor(actor.principal.id)),
      true,
    );
    const sections = sectionSchema.options.filter((id) => {
      if (id === "bookings") return availability.bookingTenantIds.length > 0;
      if (id === "companion-recordings" && !workspace?.recordingsEnabled)
        return false;
      return availability[id];
    });
    context.header("cache-control", "private, no-store");
    return context.json(
      {
        data: visible,
        sections,
        ...(actor.credential?.kind === "companion-runner" &&
        actor.credential.expiresAt
          ? {
              credentialExpiresAt: actor.credential.expiresAt,
              credentialRenewal: actor.credential.renewal,
            }
          : {}),
      },
      200,
    );
  });

  app.openapi(enqueue, async (context) => {
    const rawBody = context.req.raw.body
      ? await context.req.json().catch(() => undefined)
      : undefined;
    const parsedRequest =
      rawBody === undefined ? undefined : jsonBody.safeParse(rawBody);
    if (parsedRequest && !parsedRequest.success) return context.body(null, 400);
    const request = parsedRequest?.success ? parsedRequest.data : undefined;
    const kind = request?.kind ?? "diagnostic";
    const definition = registry[kind];
    if (!definition || definition.serverOnly) return context.body(null, 400);
    if (
      kind !== "diagnostic" &&
      actorFromContext(context).credential?.kind === "companion-runner"
    ) {
      return context.body(null, 403);
    }
    const owner = ownerFor(context, definition.scope, true);
    const input = request?.input ?? null;
    if (kind === "diagnostic" && input !== null) {
      // Only this built-in, side-effect-free operation can be reclaimed after a crash.
      // Old servers reject the non-null input instead of creating a second job.
      const resume = z.object({ resumeId: z.uuid() }).strict().safeParse(input);
      if (!resume.success) return context.body(null, 400);
      const id = resume.data.resumeId;
      if (
        !(await authorize("enqueue", owner, kind, null, id)) ||
        !(await authorize("read", owner, kind, null, id))
      )
        return context.body(null, 403);
      const recovered = await db
        .prepare(
          `UPDATE companion_runner_jobs SET state='queued', progress_json=NULL
          WHERE id=? AND principal_id=? AND kind='diagnostic' AND state='interrupted'
            AND scope_context_json IS NULL AND failure_json IS NULL AND result_json IS NULL
            AND lease_hash IS NULL AND lease_expires_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM companion_runner_jobs AS active
              WHERE active.principal_id=? AND active.state IN ('queued','running'))
          RETURNING ${columns}`,
        )
        .bind(id, owner, owner)
        .first<Row>();
      if (!recovered) return context.body(null, 409);
      return context.json({ data: publicJob(recovered, registry) }, 201);
    }
    const parsedInput = definition.inputSchema.safeParse(input);
    if (!parsedInput.success) return context.body(null, 400);
    const inputJson = serializeJson(
      parsedInput.data,
      payloadMax(definition.maxInputBytes, inputLimit),
    );
    if (inputJson === null) return context.body(null, 400);
    if (!(await authorize("enqueue", owner, kind, parsedInput.data)))
      return context.body(null, 403);
    const now = new Date().toISOString();
    await db
      .prepare(
        "UPDATE companion_runner_jobs SET state = 'interrupted', lease_hash = NULL, lease_expires_at = NULL WHERE principal_id = ? AND state = 'running' AND lease_expires_at <= ?",
      )
      .bind(owner, now)
      .run();
    const row = await db
      .prepare(
        `INSERT INTO companion_runner_jobs (id, principal_id, kind, capability, scope, scope_context_json, state, created_at, input_json)
       VALUES (?, ?, ?, ?, ?, NULL, 'queued', ?, ?) ON CONFLICT DO NOTHING RETURNING ${columns}`,
      )
      .bind(
        crypto.randomUUID(),
        owner,
        kind,
        definition.capability,
        definition.scope,
        now,
        inputJson,
      )
      .first<Row>();
    if (!row) return context.body(null, 409);
    await db
      .prepare(
        `DELETE FROM companion_runner_jobs WHERE principal_id = ? AND state IN ('interrupted', 'succeeded')
       AND id NOT IN (SELECT id FROM companion_runner_jobs WHERE principal_id = ? AND state IN ('interrupted', 'succeeded') ORDER BY created_at DESC, id DESC LIMIT ?)`,
      )
      .bind(owner, owner, historyLimit)
      .run();
    return context.json({ data: publicJob(row, registry) }, 201);
  });

  app.openapi(claim, async (context) => {
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const rawBody = context.req.raw.body
      ? await context.req.json().catch(() => undefined)
      : undefined;
    const parsedBody =
      rawBody === undefined ? undefined : claimBody.safeParse(rawBody);
    if (parsedBody && !parsedBody.success) return context.body(null, 400);
    const body = parsedBody?.success ? parsedBody.data : undefined;
    // The historical bodyless contract claims diagnostics only. New workers opt in
    // to additional deployment-defined capabilities in an explicit request body.
    const capabilities = body?.capabilities ?? ["diagnostic"];
    await recordPresence(owner, capabilities);
    if (capabilities.length === 0) return context.json({ data: null }, 200);
    const placeholders = capabilities.map(() => "?").join(", ");
    const { results } = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE principal_id = ? AND state = 'queued' AND capability IN (${placeholders}) ORDER BY created_at, id LIMIT 20`,
      )
      .bind(owner, ...capabilities)
      .all<Row>();
    for (const candidate of results) {
      const definition = registry[candidate.kind];
      if (!definition || definition.capability !== candidate.capability)
        continue;
      if (!scopeGranted(context, candidate.scope, true)) continue;
      const parsed = storedJob(candidate, definition);
      if (
        !(await authorize(
          "claim",
          owner,
          candidate.kind,
          parsed.input,
          candidate.id,
          parsed.scopeContext,
        ))
      )
        continue;
      const lease = crypto.randomUUID();
      const leaseHash = await hashLease(lease);
      const expiry = new Date(
        Date.now() + (definition.leaseMs ?? defaultLeaseMs),
      ).toISOString();
      const row = await db
        .prepare(
          `UPDATE companion_runner_jobs SET state = 'running', lease_hash = ?, lease_expires_at = ?
         WHERE id = ? AND principal_id = ? AND state = 'queued' RETURNING ${columns}`,
        )
        .bind(leaseHash, expiry, candidate.id, owner)
        .first<Row>();
      if (row) {
        return context.json(
          {
            data: {
              id: row.id,
              kind: row.kind,
              capability: row.capability,
              ...(row.input_json === null ? {} : { input: parsed.input }),
              ...(definition.acceptsModel
                ? { acceptsModel: true as const }
                : {}),
              lease,
            },
          },
          200,
        );
      }
    }
    return context.json({ data: null }, 200);
  });

  app.openapi(complete, async (context) => {
    const { id } = context.req.valid("param");
    const { lease, result } = context.req.valid("json");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    if (!definition || definition.capability !== current.capability)
      return context.body(null, 409);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );
    const parsed = definition.resultSchema.safeParse(result);
    if (!parsed.success) return context.body(null, 400);
    const serialized = serializeJson(
      parsed.data,
      payloadMax(definition.maxResultBytes, resultLimit),
    );
    if (serialized === null) return context.body(null, 400);
    const stored = storedJob(current, definition);
    if (
      !(await authorize(
        definition.artifacts && current.state === "succeeded"
          ? "read"
          : "complete",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
      ))
    )
      return context.body(null, 403);
    const leaseHash = await hashLease(lease);
    const settled = () =>
      db
        .prepare(
          `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'succeeded' AND result_json = ?`,
        )
        .bind(id, owner, leaseHash, serialized)
        .first<Row>();
    const transition = db
      .prepare(
        `UPDATE companion_runner_jobs SET state = 'succeeded', result_json = ?, lease_expires_at = NULL
       WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ?
       RETURNING ${columns}`,
      )
      .bind(serialized, id, owner, leaseHash, new Date().toISOString());
    let completed: Row | null = null;
    if (definition.artifacts && current.state === "running") {
      const plan = await definition.artifacts.prepareCompletion({
        principalId: owner,
        jobId: id,
        kind: current.kind,
        capability: current.capability,
        scope: current.scope,
        scopeContext: stored.scopeContext,
        input: stored.input,
        leaseHash,
        result: parsed.data,
      });
      if (plan) {
        try {
          const results = await transaction(db, [
            ...plan.before,
            transition,
            ...plan.after,
          ]);
          completed =
            (results[plan.before.length]?.results?.[0] as Row) ?? null;
        } catch (error) {
          if (!(error instanceof HTTPException && error.status === 409))
            throw error;
        }
      }
    } else if (!definition.artifacts) {
      completed = await transition.first<Row>();
    }
    const replay = completed ?? (await settled());
    return replay
      ? context.json({ data: publicJob(replay, registry) }, 200)
      : context.body(null, 409);
  });

  app.openapi(renew, async (context) => {
    const { id } = context.req.valid("param");
    const { lease } = context.req.valid("json");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    if (!definition || definition.capability !== current.capability)
      return context.body(null, 409);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );
    const stored = storedJob(current, definition);
    if (
      !(await authorize(
        "renew",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
      ))
    )
      return context.body(null, 403);
    const now = new Date().toISOString();
    const expiry = new Date(
      Date.now() + (definition.leaseMs ?? defaultLeaseMs),
    ).toISOString();
    const row = await db
      .prepare(
        "UPDATE companion_runner_jobs SET lease_expires_at = ? WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ? RETURNING id",
      )
      .bind(expiry, id, owner, await hashLease(lease), now)
      .first<{ id: string }>();
    if (!row) return context.body(null, 409);
    await recordPresence(owner, [current.capability]);
    return context.json({ data: { expiresAt: expiry } }, 200);
  });

  app.openapi(progress, async (context) => {
    const { id } = context.req.valid("param");
    const { lease, progress: value } = context.req.valid("json");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    if (!definition || definition.capability !== current.capability)
      return context.body(null, 409);
    const serialized = serializeJson(
      value,
      payloadMax(definition.maxProgressBytes, progressLimit),
    );
    if (serialized === null) return context.body(null, 400);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );
    const stored = storedJob(current, definition);
    if (
      !(await authorize(
        "progress",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
      ))
    )
      return context.body(null, 403);
    const now = new Date().toISOString();
    const row = await db
      .prepare(
        `UPDATE companion_runner_jobs SET progress_json = ? WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ? RETURNING ${columns}`,
      )
      .bind(serialized, id, owner, await hashLease(lease), now)
      .first<Row>();
    return row
      ? context.json(
          {
            data: {
              id: row.id,
              state: row.state,
              progress: parseStoredJson(row.progress_json),
            },
          },
          200,
        )
      : context.body(null, 409);
  });

  app.openapi(failJob, async (context) => {
    const { id } = context.req.valid("param");
    const { lease, error } = context.req.valid("json");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    if (!definition || definition.capability !== current.capability)
      return context.body(null, 409);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );
    const stored = storedJob(current, definition);
    if (
      !(await authorize(
        "fail",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
      ))
    )
      return context.body(null, 403);
    const serialized = serializeJson(error, 1024);
    if (serialized === null) return context.body(null, 400);
    const now = new Date().toISOString();
    const row = await db
      .prepare(
        `UPDATE companion_runner_jobs SET state = 'interrupted', failure_json = ?, lease_expires_at = NULL
         WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ?
         RETURNING ${columns}`,
      )
      .bind(serialized, id, owner, await hashLease(lease), now)
      .first<Row>();
    return row
      ? context.json({ data: publicJob(row, registry) }, 200)
      : context.body(null, 409);
  });

  app.openapi(fetchAsset, async (context) => {
    const { id } = context.req.valid("param");
    const { lease, assetId } = context.req.valid("json");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    const assetAccess = definition?.assets;
    if (
      !definition ||
      definition.capability !== current.capability ||
      !assetAccess ||
      !options?.authorize
    )
      return context.body(null, 404);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );

    const leaseHash = await hashLease(lease);
    const isLeaseLive = async () =>
      Boolean(
        await db
          .prepare(
            "SELECT id FROM companion_runner_jobs WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ?",
          )
          .bind(id, owner, leaseHash, new Date().toISOString())
          .first<{ id: string }>(),
      );
    if (!(await isLeaseLive())) return context.body(null, 409);

    const stored = storedJob(current, definition);
    const isAuthorized = async () =>
      scopeGranted(context, current.scope, true) &&
      (await isLeaseLive()) &&
      (await authorize(
        "asset",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
        assetId,
      ));
    if (!(await isAuthorized())) return context.body(null, 404);

    let resolved: RunnerResolvedAsset | null;
    try {
      resolved = await assetAccess.resolve({
        principalId: owner,
        jobId: id,
        kind: current.kind,
        capability: current.capability,
        scope: current.scope,
        ...(stored.scopeContext ? { scopeContext: stored.scopeContext } : {}),
        input: stored.input,
        assetId,
      });
    } catch {
      return context.body(null, 503);
    }
    if (!resolved) return context.body(null, 404);
    if (!(await isAuthorized())) {
      await resolved.body.cancel().catch(() => undefined);
      return (await isLeaseLive())
        ? context.body(null, 404)
        : context.body(null, 409);
    }

    const stream = guardedAssetStream(
      resolved.body,
      isAuthorized,
      assetAccess.maxBytes ?? runnerAssetLimit,
    );
    return context.newResponse(stream, 200, {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="runner-asset.bin"',
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.openapi(uploadArtifact, async (context) => {
    const { id, index: rawIndex } = context.req.valid("param");
    const {
      "x-savia-runner-lease": lease,
      "x-savia-runner-filename": encodedName,
    } = context.req.valid("header");
    const owner = ownerFor(context, SAVIA_WRITE_SCOPE, true);
    const index = Number(rawIndex);
    const name = artifactName(encodedName);
    if (
      index > 255 ||
      name === null ||
      context.req.header("content-type")?.toLowerCase() !==
        "application/octet-stream"
    )
      return context.body(null, 400);
    const current = await db
      .prepare(
        `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
      )
      .bind(id, owner)
      .first<Row>();
    if (!current) return context.body(null, 409);
    const definition = registry[current.kind];
    if (!definition?.artifacts || definition.capability !== current.capability)
      return context.body(null, 404);
    if (!scopeGranted(context, current.scope, true))
      throw new AuthenticationError(
        "INSUFFICIENT_SCOPE",
        "The account cannot access this Runner job",
      );
    const leaseHash = await hashLease(lease);
    const isLeaseLive = async () =>
      Boolean(
        await db
          .prepare(
            "SELECT id FROM companion_runner_jobs WHERE id = ? AND principal_id = ? AND lease_hash = ? AND state = 'running' AND lease_expires_at > ?",
          )
          .bind(id, owner, leaseHash, new Date().toISOString())
          .first<{ id: string }>(),
      );
    if (!(await isLeaseLive())) return context.body(null, 409);
    const stored = storedJob(current, definition);
    const isAuthorized = () =>
      authorize(
        "artifact",
        owner,
        current.kind,
        stored.input,
        id,
        stored.scopeContext,
      );
    if (!(await isAuthorized())) return context.body(null, 404);
    const body = await readArtifactBody(context.req.raw);
    if (!body.ok) return context.body(null, body.status);
    const receipt = {
      index,
      name,
      size: body.bytes.byteLength,
      sha256: await digestBytes(body.bytes),
    };
    if (!(await isLeaseLive())) return context.body(null, 409);
    if (!(await isAuthorized())) return context.body(null, 404);
    try {
      const staged = await definition.artifacts.stage({
        principalId: owner,
        jobId: id,
        kind: current.kind,
        capability: current.capability,
        scope: current.scope,
        scopeContext: stored.scopeContext,
        input: stored.input,
        leaseHash,
        receipt,
        bytes: body.bytes,
      });
      return staged
        ? context.json({ data: receipt }, 200)
        : context.body(null, 409);
    } catch {
      return context.body(null, 503);
    }
  });
}

export interface RunnerServiceEnqueueInput {
  principalId: string;
  kind: string;
  input: unknown;
  /** Supplied only by trusted server-side composition, never by Runner HTTP. */
  scopeContext?: RunnerJobScopeContext;
}

export interface RunnerServiceLookupInput {
  principalId: string;
  jobId: string;
  /** Require the exact trusted Store capability for this operation. */
  kind?: string;
  /** Exact-match scope. Omit to address only an unscoped job. */
  scopeContext?: RunnerJobScopeContext;
}

/**
 * Server-side queue access for trusted platform composition. Every lookup is
 * principal-bound and scope-context-bound; a mismatched scope is indistinguishable
 * from a missing job. This API does not execute registered work.
 */
export function createCompanionRunnerService(
  db: D1Database,
  options?: CompanionRunnerOptions,
) {
  const registry = makeRegistry(options);
  const authorize = async (
    action: RunnerJobAction,
    principalId: string,
    kind: string,
    input: unknown,
    jobId?: string,
    scopeContext?: RunnerJobScopeContext,
    assetId?: string,
  ) => {
    const definition = registry[kind];
    if (!definition) return false;
    if (action === "asset" && !options?.authorize) return false;
    if (scopeContext && !options?.authorize) return false;
    if (!options?.authorize) return true;
    return await options.authorize({
      action,
      principalId,
      kind,
      capability: definition.capability,
      scope: definition.scope,
      input,
      ...(jobId ? { jobId } : {}),
      ...(scopeContext ? { scopeContext } : {}),
      ...(assetId ? { assetId } : {}),
    });
  };

  const toRecord = (
    row: Row,
    definition: RunnerKindDefinition,
  ): RunnerJobRecord => {
    const job = storedJob(row, definition);
    return {
      id: job.id,
      principalId: row.principal_id,
      kind: job.kind,
      capability: job.capability,
      scope: job.scope,
      ...(job.scopeContext ? { scopeContext: job.scopeContext } : {}),
      state: job.state,
      createdAt: job.createdAt,
      input: job.input,
      ...(job.progress === undefined ? {} : { progress: job.progress }),
      ...(job.error === undefined ? {} : { error: job.error }),
      result: job.result,
    };
  };

  const inScope = (row: Row, request: RunnerServiceLookupInput) =>
    (request.kind === undefined || row.kind === request.kind) &&
    sameScopeContext(
      parseScopeContext(row.scope_context_json),
      request.scopeContext,
    );

  return {
    async enqueue(
      request: RunnerServiceEnqueueInput,
    ): Promise<RunnerServiceResult<RunnerJobRecord>> {
      const definition = registry[request.kind];
      if (!definition) return { ok: false, code: "invalid_kind" };
      if (!identifier.safeParse(request.principalId).success)
        return { ok: false, code: "invalid_input" };
      const input = definition.inputSchema.safeParse(request.input);
      if (!input.success) return { ok: false, code: "invalid_input" };
      const inputJson = serializeJson(
        input.data,
        payloadMax(definition.maxInputBytes, inputLimit),
      );
      const scopeContextJson = serializeScopeContext(request.scopeContext);
      if (
        inputJson === null ||
        (request.scopeContext && scopeContextJson === null)
      )
        return { ok: false, code: "invalid_input" };
      if (
        !(await authorize(
          "enqueue",
          request.principalId,
          request.kind,
          input.data,
          undefined,
          request.scopeContext,
        ))
      )
        return { ok: false, code: "forbidden" };
      const now = new Date().toISOString();
      await db
        .prepare(
          "UPDATE companion_runner_jobs SET state = 'interrupted', lease_hash = NULL, lease_expires_at = NULL WHERE principal_id = ? AND state = 'running' AND lease_expires_at <= ?",
        )
        .bind(request.principalId, now)
        .run();
      const insert = db
        .prepare(
          `INSERT INTO companion_runner_jobs (id, principal_id, kind, capability, scope, scope_context_json, state, created_at, input_json)
           VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?) ON CONFLICT DO NOTHING RETURNING ${columns}`,
        )
        .bind(
          crypto.randomUUID(),
          request.principalId,
          request.kind,
          definition.capability,
          definition.scope,
          scopeContextJson,
          now,
          inputJson,
        );
      const fence = options?.prepareScopedEnqueue?.(request);
      let row: Row | null | undefined;
      if (fence) {
        try {
          const results = await transaction(db, [
            ...fence.before,
            insert,
            ...fence.after,
          ]);
          row = results[fence.before.length]?.results?.[0] as Row | undefined;
        } catch (error) {
          if (error instanceof HTTPException && error.status === 409)
            return { ok: false, code: "conflict" };
          throw error;
        }
      } else {
        row = await insert.first<Row>();
      }
      if (!row) return { ok: false, code: "conflict" };
      return { ok: true, data: toRecord(row, definition) };
    },

    async get(
      request: RunnerServiceLookupInput,
    ): Promise<RunnerServiceResult<RunnerJobRecord>> {
      const candidate = await db
        .prepare(
          `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
        )
        .bind(request.jobId, request.principalId)
        .first<Row>();
      if (!candidate || !inScope(candidate, request))
        return { ok: false, code: "not_found" };
      const definition = registry[candidate.kind];
      if (!definition || definition.capability !== candidate.capability)
        return { ok: false, code: "not_found" };
      const record = toRecord(candidate, definition);
      if (
        !(await authorize(
          "read",
          request.principalId,
          candidate.kind,
          record.input,
          candidate.id,
          record.scopeContext,
        ))
      )
        return { ok: false, code: "not_found" };
      await db
        .prepare(
          "UPDATE companion_runner_jobs SET state = 'interrupted', lease_hash = NULL, lease_expires_at = NULL WHERE id = ? AND principal_id = ? AND state = 'running' AND lease_expires_at <= ?",
        )
        .bind(request.jobId, request.principalId, new Date().toISOString())
        .run();
      const observed = await db
        .prepare(
          `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
        )
        .bind(request.jobId, request.principalId)
        .first<Row>();
      return observed
        ? { ok: true, data: toRecord(observed, definition) }
        : { ok: false, code: "not_found" };
    },

    async status(
      request: RunnerServiceLookupInput,
    ): Promise<RunnerServiceResult<RunnerJobRecord>> {
      return this.get(request);
    },

    async cancel(
      request: RunnerServiceLookupInput,
    ): Promise<RunnerServiceResult<RunnerJobRecord>> {
      const row = await db
        .prepare(
          `SELECT ${columns} FROM companion_runner_jobs WHERE id = ? AND principal_id = ?`,
        )
        .bind(request.jobId, request.principalId)
        .first<Row>();
      if (!row || !inScope(row, request))
        return { ok: false, code: "not_found" };
      const definition = registry[row.kind];
      if (!definition || definition.capability !== row.capability)
        return { ok: false, code: "not_found" };
      const record = toRecord(row, definition);
      if (
        !(await authorize(
          "cancel",
          request.principalId,
          row.kind,
          record.input,
          row.id,
          record.scopeContext,
        ))
      )
        return { ok: false, code: "not_found" };
      if (
        row.state !== "queued" &&
        !(definition.cancelRunning && row.state === "running")
      )
        return { ok: false, code: "conflict" };
      const cancelled = await db
        .prepare(
          `UPDATE companion_runner_jobs SET state = 'interrupted', lease_expires_at = NULL
           WHERE id = ? AND principal_id = ? AND (state = 'queued' OR (? = 1 AND state = 'running'))
           RETURNING ${columns}`,
        )
        .bind(
          request.jobId,
          request.principalId,
          definition.cancelRunning ? 1 : 0,
        )
        .first<Row>();
      return cancelled
        ? { ok: true, data: toRecord(cancelled, definition) }
        : { ok: false, code: "conflict" };
    },
  };
}
