import { z } from "@hono/zod-openapi";
import { base64url } from "jose";
import {
  decryptSecret,
  encryptSecret,
} from "@savia/studio-server/integrations";
import type { PushDevice, PushIdentity, WebPushStore } from "./store";

// Endpoints are both capabilities and outbound request targets. Accept only
// known Web Push service routes, and validate again before each delivery.
function isPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.href !== value ||
      value.includes("#")
    )
      return false;
    if (/^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname))
      return (
        /^\/w(?:ns)?\/?$/i.test(url.pathname) && url.searchParams.has("token")
      );
    if (value.includes("?")) return false;
    switch (url.hostname) {
      case "fcm.googleapis.com":
        return /^\/(?:fcm\/send|wp)\/[^/]+$/.test(url.pathname);
      case "updates.push.services.mozilla.com":
        return /^\/wpush\/(?:v[12]\/)?[^/]+$/.test(url.pathname);
      case "web.push.apple.com":
        return /^\/[^/]+$/.test(url.pathname);
      default:
        return false;
    }
  } catch {
    return false;
  }
}

export const endpointSchema = z.string().max(2048).refine(isPushEndpoint);
export const subscriptionSchema = z.strictObject({
  endpoint: endpointSchema,
  expirationTime: z.number().positive().nullable().default(null),
  keys: z.strictObject({
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  }),
});

export async function validSubscriptionKeys(keys: {
  p256dh: string;
  auth: string;
}) {
  try {
    const point = base64url.decode(keys.p256dh);
    const secret = base64url.decode(keys.auth);
    if (
      point[0] !== 4 ||
      base64url.encode(point) !== keys.p256dh ||
      base64url.encode(secret) !== keys.auth
    )
      return false;
    await crypto.subtle.importKey(
      "raw",
      new Uint8Array(point),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    return true;
  } catch {
    return false;
  }
}

export async function endpointHash(endpoint: string) {
  const raw = new TextEncoder().encode(endpoint);
  return base64url.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", raw)),
  );
}

export function deviceContext(
  device: Pick<
    PushDevice,
    "principalId" | "tenant" | "origin" | "endpointHash"
  >,
) {
  return JSON.stringify([
    "savia-web-push-device-v1",
    device.principalId,
    device.tenant,
    device.origin,
    device.endpointHash,
  ]);
}

// Persist the application server key once for all Workers of this installation.
// Concurrent first opens must return the same public key, even on different edges.
export async function installationIdentity(
  store: WebPushStore,
  secret: string,
) {
  const existing = await store.getIdentity();
  if (existing) return existing;
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKey = base64url.encode(
    new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)),
  );
  const { d } = await crypto.subtle.exportKey("jwk", keys.privateKey);
  if (!d) throw new Error("Unable to create the Web Push identity.");
  const sealedPrivateKey = await encryptSecret(
    d,
    secret,
    "savia-web-push-key-v1:" + publicKey,
  );
  return store.insertIdentityIfAbsent({
    publicKey,
    sealedPrivateKey,
    createdAt: Date.now(),
  });
}

export function openSigningKey(identity: PushIdentity, secret: string) {
  return decryptSecret(
    identity.sealedPrivateKey,
    secret,
    "savia-web-push-key-v1:" + identity.publicKey,
  );
}
