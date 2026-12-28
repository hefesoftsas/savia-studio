import type { PersonalIntegrationNangoClient } from "../personal-integrations/contracts";
import { createJiraPrivacyRepository } from "../personal-integrations/jira-privacy-repository";

export type ConnectionRemover = Pick<
  PersonalIntegrationNangoClient,
  "deleteConnection"
>;

// These records belong to a workspace or another user. Removing their author
// would violate a retained foreign key. Reject before disabling the account.
export async function hasSharedIdentityReferences(
  db: D1Database,
  principalId: string,
) {
  return Boolean(
    await db
      .prepare(
        `SELECT 1 FROM identity_principal p WHERE p.id=? AND (
            EXISTS (SELECT 1 FROM tenant_crm_connections WHERE created_by_principal_id=p.id)
            OR EXISTS (SELECT 1 FROM tenant_crm_connection_audit_events WHERE principal_id=p.id)
            OR EXISTS (SELECT 1 FROM tenant_whatsapp_connections WHERE created_by_principal_id=p.id)
            OR EXISTS (SELECT 1 FROM tenant_whatsapp_assistant_bindings WHERE updated_by=p.id)
            OR EXISTS (SELECT 1 FROM whatsapp_channel_settings WHERE updated_by=p.id)
            OR EXISTS (SELECT 1 FROM user_provider_credentials WHERE owner_principal_id<>p.id
              AND (created_by_principal_id=p.id OR updated_by_principal_id=p.id))
            OR EXISTS (SELECT 1 FROM user_provider_credential_audit_events
              WHERE owner_principal_id<>p.id AND actor_principal_id=p.id)
          )`,
      )
      .bind(principalId)
      .first(),
  );
}

// Switching Zoom accounts retires the old row without revoking its grant.
// Keep each grant ID until revocation is confirmed or another owner needs it.
// A missing Nango connection is already considered successfully revoked.
export async function disconnectUserIntegrations(
  db: D1Database,
  principalId: string,
  nango?: ConnectionRemover,
) {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.nango_connection_id, c.nango_integration_id,
          j.generation,
          (EXISTS (SELECT 1 FROM personal_integration_connections other
            WHERE other.principal_id<>c.principal_id
              AND (other.disconnected_at IS NULL OR other.provider='zoom')
              AND other.nango_integration_id=c.nango_integration_id
              AND other.nango_connection_id=c.nango_connection_id)
           OR EXISTS (SELECT 1 FROM tenant_crm_connections crm
            WHERE crm.disconnected_at IS NULL AND crm.nango_integration_id=c.nango_integration_id
              AND crm.nango_connection_id=c.nango_connection_id)
           OR EXISTS (SELECT 1 FROM tenant_whatsapp_connections channel
            WHERE channel.disconnected_at IS NULL AND channel.nango_integration_id=c.nango_integration_id
              AND channel.nango_connection_id=c.nango_connection_id)
           OR EXISTS (SELECT 1 FROM jira_privacy_connections owner
            WHERE (owner.principal_id IS NULL OR owner.principal_id<>c.principal_id)
              AND owner.integration_id=c.nango_integration_id
              AND owner.nango_connection_id=c.nango_connection_id)) AS shared
        FROM personal_integration_connections c
        LEFT JOIN jira_privacy_connections j ON c.provider='jira'
          AND j.principal_id=c.principal_id AND j.connection_id=c.id
          AND j.integration_id=c.nango_integration_id
          AND j.nango_connection_id=c.nango_connection_id
        WHERE c.principal_id=? AND (c.disconnected_at IS NULL
          OR (c.provider='zoom' AND c.nango_connection_id<>''))
        ORDER BY c.id`,
    )
    .bind(principalId)
    .all<{
      id: string;
      nango_connection_id: string;
      nango_integration_id: string;
      generation: string | null;
      shared: number | boolean;
    }>();

  const revoked = new Set<string>();
  for (const connection of results) {
    const {
      nango_connection_id: connectionId,
      nango_integration_id: integrationId,
      generation,
    } = connection;
    const grant = JSON.stringify([integrationId, connectionId]);
    if (!connection.shared && !revoked.has(grant)) {
      if (!nango) throw new Error("Personal connection cleanup unavailable");
      await nango.deleteConnection(connectionId, integrationId);
      revoked.add(grant);
    }
    const now = new Date().toISOString();
    if (generation) {
      await createJiraPrivacyRepository(db).finishCleanup(
        { generation, nangoConnectionId: connectionId },
        now,
      );
    }
    await db
      .prepare(
        `UPDATE personal_integration_connections
        SET status='disconnected', disconnected_at=COALESCE(disconnected_at, ?), updated_at=?,
          nango_connection_id=CASE WHEN provider='zoom' THEN '' ELSE nango_connection_id END
        WHERE principal_id=? AND id=? AND nango_connection_id=? AND nango_integration_id=?
          AND (disconnected_at IS NULL OR provider='zoom')`,
      )
      .bind(now, now, principalId, connection.id, connectionId, integrationId)
      .run();
  }
}
