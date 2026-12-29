export type PushLocale = "es" | "en" | "pt";

export type PushIdentity = {
  publicKey: string;
  sealedPrivateKey: string;
  createdAt: number;
};

export type PushDevice = {
  id: string;
  principalId: string;
  tenant: string;
  origin: string;
  locale: PushLocale;
  endpointHash: string;
  sealedSubscription: string;
  createdAt: number;
  updatedAt: number;
};

export type LeasedPush = {
  deliveryId: string;
  eventId: string;
  deviceId: string;
  principalId: string;
  tenant: string;
  origin: string;
  locale: PushLocale;
  endpointHash: string;
  sealedSubscription: string;
  scopeKind: "account" | "workspace";
  scopeId: string;
  payload: string;
  attempts: number;
};

const deviceColumns = `id,principal_id AS "principalId",tenant,origin,locale,
  endpoint_hash AS "endpointHash",sealed_subscription AS "sealedSubscription",
  created_at AS "createdAt",updated_at AS "updatedAt"`;
const identityColumns = `public_key AS "publicKey",sealed_private_key AS "sealedPrivateKey",
  created_at AS "createdAt"`;

// Revalidate at lease time and immediately before sending. No event content or
// subscription secrets are copied into the queue.
const eligible = `d.id=q.delivery_id AND s.id=q.device_id
  AND e.id=d.event_id AND p.id=s.principal_id AND p.is_active=1
  AND s.principal_id=d.recipient_id AND s.tenant=q.tenant
  AND ((d.scope_kind='workspace' AND s.tenant<>'' AND s.tenant=d.scope_id)
    OR (d.scope_kind='account' AND d.scope_id=d.recipient_id))
  AND e.created_at>=s.created_at AND d.created_at>=s.created_at
  AND d.read_at IS NULL AND d.archived_at IS NULL AND d.resolved_at IS NULL
  AND (e.expires_at IS NULL OR e.expires_at>?)`;
const joins = `FROM web_push_outbox q
  JOIN notification_deliveries d ON d.id=q.delivery_id
  JOIN notification_events e ON e.id=d.event_id
  JOIN web_push_devices s ON s.id=q.device_id
  JOIN identity_principal p ON p.id=s.principal_id`;
const leasedColumns = `q.delivery_id AS "deliveryId",d.event_id AS "eventId",q.device_id AS "deviceId",
  s.principal_id AS "principalId",s.tenant,s.origin,s.locale,
  s.endpoint_hash AS "endpointHash",s.sealed_subscription AS "sealedSubscription",
  d.scope_kind AS "scopeKind",d.scope_id AS "scopeId",e.payload,q.attempts`;

export class WebPushStore {
  constructor(private readonly db: D1Database) {}

  async getIdentity(): Promise<PushIdentity | null> {
    return this.db
      .prepare(
        `SELECT ${identityColumns} FROM web_push_identity WHERE id='installation'`,
      )
      .first<PushIdentity>();
  }

  async insertIdentityIfAbsent(identity: PushIdentity): Promise<PushIdentity> {
    await this.db
      .prepare(
        `INSERT INTO web_push_identity(id,public_key,sealed_private_key,created_at)
      VALUES ('installation',?,?,?) ON CONFLICT(id) DO NOTHING`,
      )
      .bind(identity.publicKey, identity.sealedPrivateKey, identity.createdAt)
      .run();
    const result = await this.getIdentity();
    if (!result) throw new Error("Web Push identity unavailable.");
    return result;
  }

  async getDevice(
    principalId: string,
    tenant: string,
    origin: string,
    endpointHash: string,
  ): Promise<PushDevice | null> {
    return this.db
      .prepare(
        `SELECT ${deviceColumns} FROM web_push_devices
      WHERE principal_id=? AND tenant=? AND origin=? AND endpoint_hash=?`,
      )
      .bind(principalId, tenant, origin, endpointHash)
      .first<PushDevice>();
  }

  // An endpoint can only be refreshed or rebound by its original principal
  // and origin. Limit storage per principal and origin to 20 devices.
  async saveDevice(device: PushDevice): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO web_push_devices
      (id,principal_id,tenant,origin,locale,endpoint_hash,sealed_subscription,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?
      WHERE EXISTS (SELECT 1 FROM web_push_devices WHERE endpoint_hash=? AND principal_id=? AND origin=?)
        OR (SELECT COUNT(*) FROM web_push_devices WHERE principal_id=? AND origin=?)<20
      ON CONFLICT(endpoint_hash) DO UPDATE SET
        tenant=excluded.tenant,locale=excluded.locale,sealed_subscription=excluded.sealed_subscription,
        created_at=CASE WHEN web_push_devices.tenant<>excluded.tenant THEN excluded.created_at ELSE web_push_devices.created_at END,
        updated_at=excluded.updated_at
      WHERE web_push_devices.principal_id=excluded.principal_id AND web_push_devices.origin=excluded.origin`,
      )
      .bind(
        device.id,
        device.principalId,
        device.tenant,
        device.origin,
        device.locale,
        device.endpointHash,
        device.sealedSubscription,
        device.createdAt,
        device.updatedAt,
        device.endpointHash,
        device.principalId,
        device.origin,
        device.principalId,
        device.origin,
      )
      .run();
    return result.meta.changes > 0;
  }

  async revokeDevice(
    principalId: string,
    origin: string,
    endpointHash: string,
  ): Promise<void> {
    await this.db
      .prepare(
        "DELETE FROM web_push_devices WHERE principal_id=? AND origin=? AND endpoint_hash=?",
      )
      .bind(principalId, origin, endpointHash)
      .run();
  }

  async lease(
    now: number,
    token: string,
    limit = 50,
    leaseMs = 60_000,
  ): Promise<LeasedPush[]> {
    if (
      !token ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1
    )
      throw new Error("Invalid Web Push lease.");
    // Claim a bounded due batch first. Discard stale entries only from this
    // claim, keeping maintenance proportional to the batch size.
    await this.db
      .prepare(
        `UPDATE web_push_outbox SET lease_token=?,lease_until=?,attempts=attempts+1
      WHERE (delivery_id,device_id) IN (
        SELECT delivery_id,device_id FROM web_push_outbox
        WHERE next_retry<=? AND lease_until<=?
        ORDER BY next_retry,delivery_id,device_id LIMIT ?)
      AND next_retry<=? AND lease_until<=?`,
      )
      .bind(token, now + leaseMs, now, now, limit, now, now)
      .run();
    await this.db
      .prepare(
        `DELETE FROM web_push_outbox AS claimed
      WHERE claimed.lease_token=? AND (claimed.attempts>5 OR NOT EXISTS (
        SELECT 1 ${joins} WHERE ${eligible}
        AND q.delivery_id=claimed.delivery_id AND q.device_id=claimed.device_id))`,
      )
      .bind(token, now)
      .run();
    return (
      await this.db
        .prepare(
          `SELECT ${leasedColumns} ${joins}
      WHERE q.lease_token=? AND q.lease_until>? AND ${eligible}
      ORDER BY q.next_retry,q.delivery_id,q.device_id`,
        )
        .bind(token, now, now)
        .all<LeasedPush>()
    ).results;
  }

  async getLeased(
    deliveryId: string,
    deviceId: string,
    token: string,
    now: number,
  ): Promise<LeasedPush | null> {
    return this.db
      .prepare(
        `SELECT ${leasedColumns} ${joins}
      WHERE q.delivery_id=? AND q.device_id=? AND q.lease_token=? AND q.lease_until>? AND ${eligible}`,
      )
      .bind(deliveryId, deviceId, token, now, now)
      .first<LeasedPush>();
  }

  async ack(
    deliveryId: string,
    deviceId: string,
    token: string,
  ): Promise<void> {
    await this.db
      .prepare(
        "DELETE FROM web_push_outbox WHERE delivery_id=? AND device_id=? AND lease_token=?",
      )
      .bind(deliveryId, deviceId, token)
      .run();
  }

  async retry(
    deliveryId: string,
    deviceId: string,
    token: string,
    nextRetry: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE web_push_outbox SET next_retry=?,lease_token=NULL,lease_until=0
      WHERE delivery_id=? AND device_id=? AND lease_token=?`,
      )
      .bind(nextRetry, deliveryId, deviceId, token)
      .run();
  }

  async removeInvalid(
    deliveryId: string,
    deviceId: string,
    token: string,
  ): Promise<void> {
    await this.db
      .prepare(
        `DELETE FROM web_push_devices WHERE id=? AND EXISTS (
      SELECT 1 FROM web_push_outbox WHERE delivery_id=? AND device_id=? AND lease_token=?)`,
      )
      .bind(deviceId, deliveryId, deviceId, token)
      .run();
  }
}
