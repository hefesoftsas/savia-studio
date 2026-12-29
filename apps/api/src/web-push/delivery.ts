import {
  encryptNotification,
  vapidHeaders,
  type PushSubscription,
} from "@block65/webcrypto-web-push";
import { decryptSecret } from "@savia/studio-server/integrations";
import { parseStoredNotice } from "@savia/studio-server/notifications/types";
import {
  canonicalHostForApi,
  tenantSlugFromApiRequest,
} from "../auth/tenant-host-guard";
import { createNotificationPolicy } from "../notifications";
import { resolveTenantSlug } from "../tenant-slugs";
import { WebPushStore, type LeasedPush } from "./store";
import {
  deviceContext,
  endpointHash,
  openSigningKey,
  subscriptionSchema,
} from "./subscription";

export type PushConfiguration = {
  secret?: string;
  publicOrigin?: string;
  fetcher?: typeof fetch;
};

// Keep provider credentials in memory for a limited time and reuse a token for
// the same audience (not the subscription endpoint). Never cache private keys.
const tokens = new Map<string, { until: number; authorization: string }>();
async function authorizationFor(
  subscription: PushSubscription,
  vapid: { subject: string; publicKey: string; privateKey: string },
) {
  const audience = new URL(subscription.endpoint).origin;
  const key = JSON.stringify([vapid.subject, vapid.publicKey, audience]);
  const existing = tokens.get(key);
  if (existing && existing.until > Date.now()) return existing.authorization;
  const { headers } = await vapidHeaders(subscription, vapid);
  if (tokens.size >= 16) tokens.clear();
  tokens.set(key, {
    until: Date.now() + 30 * 60_000,
    authorization: headers.authorization,
  });
  return headers.authorization;
}

async function currentOrigin(db: D1Database, job: LeasedPush, origin: string) {
  if (job.origin === origin) return true;
  const url = new URL(job.origin);
  if (url.protocol !== "https:" || url.origin !== job.origin) return false;
  const slug = tenantSlugFromApiRequest(
    new Request(url),
    canonicalHostForApi(origin),
  );
  if (!slug) return false;
  const tenant = await resolveTenantSlug(db, slug);
  return tenant !== null && job.tenant === "tenant:" + tenant.id;
}

function retryAfter(attempt: number, header: string | null) {
  const now = Date.now();
  const hint = !header
    ? 0
    : /^\d+$/.test(header)
      ? now + Number(header) * 1000
      : Date.parse(header);
  const delay = 30_000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 5000);
  return Math.max(now + delay, Math.min(now + 3600_000, hint || 0));
}

async function loadSubscription(job: LeasedPush, secret: string) {
  const raw = await decryptSecret(
    job.sealedSubscription,
    secret,
    deviceContext(job),
  );
  const subscription = subscriptionSchema.safeParse(JSON.parse(raw));
  if (
    !subscription.success ||
    (await endpointHash(subscription.data.endpoint)) !== job.endpointHash
  )
    return null;
  return subscription.data;
}

// Enqueueing is transactional with inbox delivery. Only an encrypted event
// reference and language leave Savia. Never forward a record or message body.
export async function deliverWebPush(
  db: D1Database,
  config: PushConfiguration,
) {
  const { secret, publicOrigin, fetcher = fetch } = config;
  if (!secret || secret.length < 32 || !publicOrigin) return;
  const deviceSecret = secret;
  const site = new URL(publicOrigin);
  if (site.protocol !== "https:") return;
  const pending = await db
    .prepare(
      "SELECT 1 FROM web_push_outbox WHERE next_retry<=? AND lease_until<=? LIMIT 1",
    )
    .bind(Date.now(), Date.now())
    .first();
  if (!pending) return;
  const store = new WebPushStore(db);
  const identity = await store.getIdentity();
  if (!identity) return;
  const vapid = {
    subject: site.origin + "/",
    publicKey: identity.publicKey,
    privateKey: await openSigningKey(identity, secret),
  };
  const token = crypto.randomUUID();
  const jobs = await store.lease(Date.now(), token, 12);
  const policy = createNotificationPolicy(db);

  async function deliver(job: LeasedPush) {
    const lease = [job.deliveryId, job.deviceId, token] as const;
    const retry = (header: string | null = null) =>
      job.attempts >= 5
        ? store.ack(...lease)
        : store.retry(...lease, retryAfter(job.attempts, header));
    try {
      const event = parseStoredNotice({
        scope_kind: job.scopeKind,
        scope_id: job.scopeId,
        payload: job.payload,
      });
      if (
        !event ||
        !/^ntf_(?:[a-f0-9]{16}){1,2}$/.test(job.eventId) ||
        !(await currentOrigin(db, job, site.origin)) ||
        !(await policy.canReadScope(job.principalId, event.scope)) ||
        !(await policy.canReadSource(
          job.principalId,
          event.scope,
          event.source,
        ))
      )
        return store.ack(...lease);

      const subscription = await loadSubscription(job, deviceSecret);
      if (
        !subscription ||
        (subscription.expirationTime !== null &&
          subscription.expirationTime <= Date.now())
      )
        return store.removeInvalid(...lease);

      const message = JSON.stringify({
        v: 1,
        locale: job.locale,
        noticeId: job.eventId,
      });
      const authorization = await authorizationFor(subscription, vapid);
      const body = await encryptNotification(
        subscription,
        new TextEncoder().encode(message),
      );
      // A concurrent read, logout or device refresh invalidates the lease.
      if (!(await store.getLeased(...lease, Date.now())))
        return store.ack(...lease);
      const response = await fetcher(subscription.endpoint, {
        method: "POST",
        body,
        headers: {
          authorization,
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: "300",
          topic: job.eventId.slice(4),
          urgency: "normal",
        },
        signal: AbortSignal.timeout(4500),
        // Workers supports manual redirects. Never forward the authorization
        // or encrypted payload to a location supplied by a push service.
        redirect: "manual",
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404 || response.status === 410)
        return store.removeInvalid(...lease);
      if (
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500
      )
        return retry(response.headers.get("Retry-After"));
      return store.ack(...lease);
    } catch {
      // Network and storage exceptions may contain capabilities. Never log them.
      return retry();
    }
  }

  for (let index = 0; index < jobs.length; index += 4)
    await Promise.all(jobs.slice(index, index + 4).map(deliver));
}
