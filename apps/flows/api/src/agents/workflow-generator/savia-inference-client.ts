import type { SaviaCollectionIdentity } from "@savia/studio-shared/savia-flows";
import {
  saviaInferenceRequestSchema,
  saviaInferenceResponseSchema,
  type SaviaInferenceRequest,
  type SaviaInferenceResult,
} from "@savia/studio-shared/savia-flows-inference";
import { SignJWT } from "jose";
import type { Bindings } from "../../context";

export type {
  SaviaInferenceProvider,
  SaviaInferenceRequest,
  SaviaInferenceResult,
} from "@savia/studio-shared/savia-flows-inference";

type InferenceHostBindings = Pick<
  Bindings,
  "SAVIA_HOST" | "SAVIA_FLOWS_BRIDGE_SECRET"
>;
type InferenceIdentity = Pick<
  SaviaCollectionIdentity,
  "principalId" | "tenant"
>;

const INFERENCE_HOST_URL =
  "https://savia-host.internal/api/public/savia-flows/inference";
function validateIdentity(identity: InferenceIdentity): void {
  if (
    typeof identity.principalId !== "string" ||
    !identity.principalId.trim() ||
    identity.principalId.trim() === "api" ||
    !/^tenant:(0|[1-9]\d*)$/.test(identity.tenant)
  ) {
    throw new Error("Savia inference identity is incomplete");
  }
}

/** Calls the fixed Savia inference host with a short-lived, body-bound identity token. */
export async function callSaviaInference(
  env: InferenceHostBindings,
  request: SaviaInferenceRequest,
  identity: InferenceIdentity,
  signal?: AbortSignal,
): Promise<SaviaInferenceResult> {
  if (!saviaInferenceRequestSchema.safeParse(request).success)
    throw new Error("Savia inference request is invalid");
  validateIdentity(identity);

  const host = env.SAVIA_HOST;
  const secret = env.SAVIA_FLOWS_BRIDGE_SECRET;
  if (!host || !secret || new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error("Savia inference is unavailable");
  }

  const body = JSON.stringify(request);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  const bodyDigest = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const issuedAt = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ tenant: identity.tenant, bodyDigest })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("savia-flows")
    .setAudience("savia-flows-inference-host")
    .setSubject(identity.principalId)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + 10)
    .sign(new TextEncoder().encode(secret));

  let response: Response;
  try {
    response = await host.fetch(
      new Request(INFERENCE_HOST_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body,
        ...(signal ? { signal } : {}),
      }),
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Savia inference is unavailable");
  }
  if (!response.ok) {
    throw new Error(
      `Savia inference host rejected the request (${response.status})`,
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Savia inference response is unavailable");
  }
  let value: unknown;
  try {
    value = text ? JSON.parse(text) : undefined;
  } catch {
    throw new Error("Savia inference response is invalid");
  }
  const result = saviaInferenceResponseSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Savia inference response is invalid");
  }
  return result.data.data;
}
