import { type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { encryptSecret } from "@savia/studio-server/integrations";
import { actorFromContext } from "../auth/middleware";
import { tenantMcpRequests } from "../tenant-mcp/scope";
import { WebPushStore } from "./store";
import {
  deviceContext,
  endpointHash,
  endpointSchema,
  installationIdentity,
  openSigningKey,
  subscriptionSchema,
  validSubscriptionKeys,
} from "./subscription";

const statusBody = z.strictObject({ endpoint: endpointSchema.optional() });
const subscribeBody = z.strictObject({
  subscription: subscriptionSchema,
  locale: z.enum(["es", "en", "pt"]),
});
const unsubscribeBody = z.strictObject({ endpoint: endpointSchema });
const invalid = {
  error: {
    code: "INVALID_PUSH_SUBSCRIPTION",
    message: "Invalid push subscription.",
  },
};
const unavailable = {
  error: {
    code: "PUSH_UNAVAILABLE",
    message: "Device notifications are unavailable.",
  },
};
const prefix = "/api/notifications/push";

function notificationTenant(context: Context): string {
  const tenant = context.get("tenant");
  if (typeof tenant !== "string")
    throw new Error("Missing notification session");
  return tenant;
}

// Registered after notification authentication, the tenant host guard and
// session resolution. Device capabilities never appear in URLs or responses.
export function registerWebPush(
  app: OpenAPIHono,
  db: D1Database,
  secret?: string,
) {
  const store = new WebPushStore(db);
  app.use(prefix + "/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const actor = actorFromContext(c);
    const request = c.req.raw;
    const site = request.headers.get("Sec-Fetch-Site");
    if (
      actor.impersonation ||
      (actor.credential && actor.credential.kind !== "interactive") ||
      tenantMcpRequests.has(request) ||
      request.headers.get("Origin") !== new URL(request.url).origin ||
      (site && site !== "same-origin")
    ) {
      return c.json(
        {
          error: {
            code: "PUSH_SESSION_REQUIRED",
            message: "Use the current browser session.",
          },
        },
        403,
      );
    }
    if (
      request.headers
        .get("Content-Type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      return c.json(invalid, 415);
    await next();
  });
  app.use(prefix + "/*", bodyLimit({ maxSize: 4096 }));

  app.post(prefix + "/status", async (c) => {
    const input = statusBody.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json(invalid, 400);
    const disabled = {
      data: { available: false, publicKey: null, subscribed: false },
    };
    if (!secret || secret.length < 32) return c.json(disabled);
    try {
      const identity = await installationIdentity(store, secret);
      // Fail closed if this deployment can no longer open its signing key.
      await openSigningKey(identity, secret);
      const device =
        input.data.endpoint &&
        (await store.getDevice(
          actorFromContext(c).principal.id,
          notificationTenant(c),
          new URL(c.req.url).origin,
          await endpointHash(input.data.endpoint),
        ));
      return c.json({
        data: {
          available: true,
          publicKey: identity.publicKey,
          subscribed: Boolean(device),
        },
      });
    } catch {
      return c.json(unavailable, 503);
    }
  });

  app.post(prefix + "/subscribe", async (c) => {
    const input = subscribeBody.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json(invalid, 400);
    const { subscription, locale } = input.data;
    if (
      (subscription.expirationTime !== null &&
        subscription.expirationTime <= Date.now()) ||
      !(await validSubscriptionKeys(subscription.keys))
    )
      return c.json(invalid, 400);
    if (!secret || secret.length < 32) return c.json(unavailable, 503);
    try {
      const identity = await installationIdentity(store, secret);
      await openSigningKey(identity, secret);
      const target = {
        principalId: actorFromContext(c).principal.id,
        tenant: notificationTenant(c),
        origin: new URL(c.req.url).origin,
        endpointHash: await endpointHash(subscription.endpoint),
      };
      const now = Date.now();
      const saved = await store.saveDevice({
        ...target,
        id: crypto.randomUUID(),
        locale,
        createdAt: now,
        updatedAt: now,
        sealedSubscription: await encryptSecret(
          JSON.stringify(subscription),
          secret,
          deviceContext(target),
        ),
      });
      if (!saved)
        return c.json(
          {
            error: {
              code: "PUSH_DEVICE_CONFLICT",
              message: "Cannot register this device.",
            },
          },
          409,
        );
      return c.json({ data: { subscribed: true } });
    } catch {
      return c.json(unavailable, 503);
    }
  });

  app.post(prefix + "/unsubscribe", async (c) => {
    const input = unsubscribeBody.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!input.success) return c.json(invalid, 400);
    try {
      await store.revokeDevice(
        actorFromContext(c).principal.id,
        new URL(c.req.url).origin,
        await endpointHash(input.data.endpoint),
      );
      return c.json({ data: { subscribed: false } });
    } catch {
      return c.json(unavailable, 503);
    }
  });
}
