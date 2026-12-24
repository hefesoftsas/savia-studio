import { isPreviewTrial, quoteForForm, trialPrices } from "./preview-trial";
import { z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { PersonalActionPayloadCipher } from "../assistant/personal-action-payload";
import { projectPrices } from "../tenant-mcp/quote-comparison";
import { quoteAgentLinks } from "./agent-links";
import { captchaConfiguration } from "./captcha";
import {
  activePublicForm,
  canPublishAgentQuotes,
  digest,
  executeReservedSubmission,
  submissionSchema,
  submitPublicForm,
  type PublicFormOptions,
  type PublicFormRow,
} from "./service";

const code = z.string().regex(/^[a-f0-9]{64}$/);
export const authorizationSchema = submissionSchema
  .extend({
    authorizationCode: code,
    consent: z.literal(true),
  })
  .strict();
export const statusSchema = z.object({ authorizationCode: code }).strict();
export const requestQuoteSchema = statusSchema
  .extend({ consent: z.literal(true) })
  .strict();

const unavailable = () =>
  new HTTPException(404, { message: "Quote authorization unavailable." });

/** An installed quotation adapter, a live organization and explicit opt-in are all required. */
export async function activeAgentForm(
  db: D1Database,
  options: PublicFormOptions,
  token: string,
) {
  const row = await activePublicForm(db, token, options);
  const tenantId = Number(row.tenant_id.slice("tenant:".length));
  if (
    row.kind !== "quote" ||
    !row.agent_enabled ||
    !row.return_result ||
    !options.quote ||
    !options.publicOrigin ||
    row.tenant_id !== "tenant:" + tenantId ||
    !(await canPublishAgentQuotes(db, tenantId))
  )
    throw unavailable();
  captchaConfiguration(options);
  await quoteForForm(options, row)?.assertAvailable?.({
    db,
    tenant: row.tenant_id,
    tenantId,
    objectName: row.object_name,
    snapshot: JSON.parse(row.snapshot),
  });
  return row;
}

// Only the visitor and their chosen agent have the random 32-byte secret.
// Separate the lookup digest from the encryption key and bind the payload to
// the exact organization, form, submission and expiry. Never store the code.
function codeHash(form: PublicFormRow, authorizationCode: string) {
  return digest(
    ["quote-authorization-v1", form.id, authorizationCode].join("/"),
  );
}
function payloadContext(
  form: PublicFormRow,
  submission: string,
  expiry: string,
) {
  return {
    principalId: form.tenant_id,
    actionId: ["public-quote-v1", form.id, submission, expiry].join("/"),
  };
}
function cipher(authorizationCode: string) {
  return new PersonalActionPayloadCipher(
    "public-quote-v1/" + authorizationCode,
  );
}

export async function authorizeQuote(
  db: D1Database,
  options: PublicFormOptions,
  form: PublicFormRow,
  input: z.infer<typeof authorizationSchema>,
  ip: string,
) {
  const { authorizationCode, submissionId, token, values } = input;
  const { expiresAt } = await submitPublicForm(
    db,
    options,
    form,
    { submissionId, token, values },
    ip,
    {
      codeHash: await codeHash(form, authorizationCode),
      seal: (payload, expiry) =>
        cipher(authorizationCode).seal({
          ...payloadContext(form, submissionId, expiry),
          payload,
        }),
    },
  );
  return {
    authorizationCode,
    expiresAt,
    ...quoteAgentLinks(options.publicOrigin!, form.token),
  };
}

type Grant = {
  submission_id: string;
  agent_expires_at: string;
  agent_payload: string | null;
  agent_cancelled_at: string | null;
  state: "reserved" | "complete" | "failed";
  response: string | null;
};

async function readGrant(db: D1Database, form: PublicFormRow, hash: string) {
  const row = await db
    .prepare(
      `SELECT submission_id, agent_expires_at, agent_payload, agent_cancelled_at, state, response
     FROM public_form_submissions WHERE tenant_id=? AND form_id=? AND agent_code_hash=? AND agent_expires_at>?`,
    )
    .bind(form.tenant_id, form.id, hash, new Date().toISOString())
    .first<Grant>();
  if (!row) throw unavailable();
  return row;
}

function grantStatus(form: PublicFormRow, grant: Grant) {
  if (grant.agent_cancelled_at) return { state: "cancelled" as const };
  if (grant.state === "reserved")
    return {
      state: grant.agent_payload ? ("ready" as const) : ("processing" as const),
    };
  if (grant.state === "complete" && grant.response) {
    try {
      if (isPreviewTrial(form)) return trialPrices(grant.response);
      const { prices, excludedWithoutPrice } = projectPrices(grant.response);
      return {
        state: "complete" as const,
        prices,
        unavailable: excludedWithoutPrice,
      };
    } catch {
      // Unknown formats must never fall back to the full receipt.
    }
  }
  return { state: "failed" as const };
}

/** A cancellation competes with the same atomic claim as a provider request.
 * A retry can read status but cannot trigger another quote, even on failure. */
export async function runQuoteOperation(
  db: D1Database,
  options: PublicFormOptions,
  form: PublicFormRow,
  operation: "status" | "cancel" | "quote",
  authorizationCode: string,
) {
  const hash = await codeHash(form, authorizationCode);
  const grant = await readGrant(db, form, hash);
  if (
    operation === "status" ||
    !grant.agent_payload ||
    grant.state !== "reserved"
  )
    return grantStatus(form, grant);
  const now = new Date().toISOString();
  const claim = await db
    .prepare(
      `UPDATE public_form_submissions SET agent_payload=NULL, agent_cancelled_at=?, state=?
     WHERE tenant_id=? AND form_id=? AND submission_id=? AND agent_code_hash=? AND agent_expires_at>?
       AND state='reserved' AND agent_payload IS NOT NULL
       AND EXISTS (SELECT 1 FROM public_forms WHERE id=? AND tenant_id=? AND kind='quote'
         AND agent_enabled=1 AND return_result=1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?))
       AND EXISTS (SELECT 1 FROM tenants WHERE id=? AND is_active=1 AND kind='commercial' AND purge_token IS NULL)
     RETURNING submission_id`,
    )
    .bind(
      operation === "cancel" ? now : null,
      operation === "cancel" ? "failed" : "reserved",
      form.tenant_id,
      form.id,
      grant.submission_id,
      hash,
      now,
      form.id,
      form.tenant_id,
      now,
      Number(form.tenant_id.slice("tenant:".length)),
    )
    .first();
  if (claim && operation === "quote") {
    try {
      const values = await cipher(authorizationCode).unseal({
        ...payloadContext(form, grant.submission_id, grant.agent_expires_at),
        storedInput: { sealedPayload: grant.agent_payload },
      });
      await executeReservedSubmission(
        db,
        options,
        form,
        grant.submission_id,
        values,
        now,
      );
    } catch {
      // Validation, decryption and adapter errors must not disclose details to an agent.
      await db
        .prepare(
          "UPDATE public_form_submissions SET state='failed' WHERE form_id=? AND submission_id=? AND state='reserved'",
        )
        .bind(form.id, grant.submission_id)
        .run();
    }
  }
  await activeAgentForm(db, options, form.token);
  return grantStatus(form, await readGrant(db, form, hash));
}
