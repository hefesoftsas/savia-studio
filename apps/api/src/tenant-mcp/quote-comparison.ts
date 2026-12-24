import { sanitizeAssistantCopy } from "@savia/studio-shared/plugin-store";
import { z } from "@hono/zod-openapi";
import { activePublicForm, type PublicFormRow } from "../public-forms/service";
import {
  createPublicLinkToken,
  isPublicLinkToken,
} from "../public-links/lifecycle";

export const comparisonOperation = (id: string) =>
  "public:form:" + id + ":compare-prices:read";

// Never send a form token, submission ID or full provider receipt to an
// assistant. The visitor may opt in after the form has returned its result.
export async function comparisonEnabled(db: D1Database, form: PublicFormRow) {
  if (form.kind !== "quote" || !form.return_result) return false;
  const tenantId = Number(form.tenant_id.slice("tenant:".length));
  if (
    !Number.isSafeInteger(tenantId) ||
    tenantId <= 0 ||
    form.tenant_id !== "tenant:" + tenantId
  )
    return false;
  const { results } = await db
    .prepare(
      `SELECT s.operations FROM tenant_mcp_servers s JOIN tenants t ON s.tenant_id=t.id
      WHERE s.tenant_id=? AND s.enabled=1
      AND t.kind='commercial' AND t.is_active=1 AND t.purge_token IS NULL`,
    )
    .bind(tenantId)
    .all<{ operations: string }>();
  return results.some(({ operations }) => {
    const grants: unknown = JSON.parse(operations);
    return (
      Array.isArray(grants) && grants.includes(comparisonOperation(form.id))
    );
  });
}

async function comparisonHash(code: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(code),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// A provider may return stale offers or preview prices alongside live results.
const currentOffer = z.object({
  simulated: z.literal(false).optional(),
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .refine((value) => Date.parse(value) > Date.now())
    .optional(),
});
const receiptSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    quotes: z.array(z.unknown()).min(1).max(20),
    unavailable: z.number().int().min(0).optional(),
  }),
});
const pricedOffer = z.object({
  provider: z.string().trim().min(1).max(160),
  product: z.string().trim().min(1).max(240),
  premiumTotal: z.number().finite().positive().max(1e12),
  currency: z.literal("COP"),
});

function projectPrices(response: string) {
  const { result } = receiptSchema.parse(JSON.parse(response));
  const prices = result.quotes
    .flatMap((quote) => {
      if (!currentOffer.safeParse(quote).success) return [];
      const parsed = pricedOffer.safeParse(quote);
      if (!parsed.success) return [];
      const {
        provider,
        product,
        premiumTotal: premium,
        currency,
      } = parsed.data;
      const issuer = sanitizeAssistantCopy(provider, 160);
      const name = sanitizeAssistantCopy(product, 240);
      return issuer && name
        ? [{ provider: issuer, product: name, premium, currency }]
        : [];
    })
    .sort((a, b) => a.premium - b.premium);
  return {
    prices,
    excludedWithoutPrice:
      result.quotes.length - prices.length + (result.unavailable ?? 0),
    comparison:
      "Ordered by premium only. Check the original quote for coverage, exclusions and validity before choosing.",
  };
}

export { projectPrices };

export async function issueComparison(
  db: D1Database,
  form: PublicFormRow,
  submissionId: string,
) {
  if (!(await comparisonEnabled(db, form))) return null;
  const submission = await db
    .prepare(
      "SELECT response FROM public_form_submissions WHERE tenant_id=? AND form_id=? AND submission_id=? AND state='complete'",
    )
    .bind(form.tenant_id, form.id, submissionId)
    .first<{ response: string | null }>();
  if (!submission?.response) return null;
  try {
    if (!projectPrices(submission.response).prices.length) return null;
  } catch {
    return null;
  }
  const code = createPublicLinkToken();
  const now = Date.now();
  const expiresAt = new Date(
    Math.min(
      now + 15 * 60_000,
      form.expires_at ? Date.parse(form.expires_at) : Infinity,
    ),
  ).toISOString();
  // A retry rotates the capability, immediately invalidating the old one.
  const result = await db
    .prepare(
      `UPDATE public_form_submissions SET mcp_comparison_hash=?,mcp_comparison_expires_at=?
       WHERE tenant_id=? AND form_id=? AND submission_id=? AND state='complete'
       AND EXISTS (SELECT 1 FROM public_forms WHERE id=? AND tenant_id=? AND kind='quote'
         AND return_result=1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?))`,
    )
    .bind(
      await comparisonHash(code),
      expiresAt,
      form.tenant_id,
      form.id,
      submissionId,
      form.id,
      form.tenant_id,
      new Date(now).toISOString(),
    )
    .run();
  return result.meta.changes === 1 ? { code, expiresAt } : null;
}

export async function readComparison(
  db: D1Database,
  tenant: string,
  formId: string,
  code: unknown,
  consent: unknown,
) {
  if (consent !== true || typeof code !== "string" || !isPublicLinkToken(code))
    throw new Error("Unavailable comparison");
  const row = await db
    .prepare(
      `SELECT s.response, f.token FROM public_form_submissions s
       JOIN public_forms f ON f.tenant_id=s.tenant_id AND f.id=s.form_id
       WHERE s.tenant_id=? AND s.form_id=? AND s.state='complete' AND s.mcp_comparison_hash=?
         AND s.mcp_comparison_expires_at>? AND f.kind='quote' AND f.return_result=1 AND f.revoked_at IS NULL`,
    )
    .bind(tenant, formId, await comparisonHash(code), new Date().toISOString())
    .first<{ response: string; token: string }>();
  if (!row) throw new Error("Unavailable comparison");
  const form = await activePublicForm(db, row.token);
  if (
    form.tenant_id !== tenant ||
    form.id !== formId ||
    !(await comparisonEnabled(db, form))
  )
    throw new Error("Unavailable comparison");
  return projectPrices(row.response);
}
