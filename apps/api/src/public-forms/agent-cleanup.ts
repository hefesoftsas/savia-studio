/** Retain deduplication and quota rows while removing unclaimed customer data. */
export async function purgeExpiredQuoteAuthorizations(
  db: D1Database,
  tenant?: string,
) {
  return db
    .prepare(
      `UPDATE public_form_submissions SET agent_payload=NULL, state='failed'
     WHERE agent_payload IS NOT NULL AND agent_expires_at<=?${tenant ? " AND tenant_id=?" : ""}`,
    )
    .bind(new Date().toISOString(), ...(tenant ? [tenant] : []))
    .run();
}

export async function discardPendingQuoteAuthorizations(
  db: D1Database,
  formId: string,
) {
  return db
    .prepare(
      `UPDATE public_form_submissions SET agent_payload=NULL, state='failed'
     WHERE form_id=? AND agent_payload IS NOT NULL`,
    )
    .bind(formId)
    .run();
}
