import { assertPreviewTrial, quoteForForm } from "./preview-trial";
import { purgeExpiredQuoteAuthorizations } from "./agent-cleanup";
import { dialectFor, serializeBatchOn } from "@savia/db/dialect";
import { quoteAgentLinks, quoterDirectoryPath } from "./agent-links";
import { historyDatabase } from "@savia/studio-server/record-history-storage";
import { HTTPException } from "hono/http-exception";
import { getObject, createRecord } from "@savia/studio-server/services";
import {
  validateRecord,
  type StudioObject,
} from "@savia/studio-shared/metadata";
import { z } from "@hono/zod-openapi";
import {
  createPublicLinkToken,
  isPublicLinkActive,
  isPublicLinkToken,
  normalizePublicLinkExpiry,
  persistPublicLinkShortUrl,
  publicLinkUrl,
} from "../public-links/lifecycle";
import {
  captchaConfiguration,
  captchaIdentity,
  verifyCaptcha,
  type CaptchaOptions,
} from "./captcha";
export type PublicFormField = {
  name: string;
  label: string;
  type: "text" | "number" | "email" | "date" | "boolean" | "select";
  required: boolean;
  options?: { value: string; label: string }[];
};
export type PublicQuotePresentation = {
  renderer: "provider-quote-wizard";
  entry: "wizard" | "direct";
  products: Array<{ flowId: string; label: string }>;
};

/** Safe plate-lookup projection: fixed vehicle fields, never raw provider output. */
export type PublicVehicleLookup = {
  plate: string;
  referenceCode?: string;
  productionYear?: number;
  declaredValue?: number;
  accessoriesValue?: number;
};

export interface PublicQuoteAdapter {
  reference?(submissionId: string, createdAt: string): string;
  publish(input: {
    db: D1Database;
    tenant: string;
    tenantId: number;
    object: StudioObject;
  }): Promise<{ fields: PublicFormField[]; snapshot: unknown }>;
  validate(input: {
    snapshot: unknown;
    values: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  execute(input: {
    db: D1Database;
    tenant: string;
    tenantId: number;
    objectName: string;
    submissionId: string;
    reference?: string;
    snapshot: unknown;
    values: Record<string, unknown>;
    returnResult: boolean;
  }): Promise<unknown>;
  assertAvailable?(input: {
    db: D1Database;
    tenant: string;
    tenantId: number;
    objectName: string;
    snapshot: unknown;
  }): Promise<void | { vehicleLookupEnabled: boolean }>;
  presentation?(input: {
    objectName: string;
    snapshot: unknown;
  }): Promise<PublicQuotePresentation>;
  lookupVehicle?(input: {
    db: D1Database;
    tenant: string;
    tenantId: number;
    objectName: string;
    snapshot: unknown;
    plate: string;
  }): Promise<PublicVehicleLookup>;
  quoteStatus?(input: {
    db: D1Database;
    tenant: string;
    tenantId: number;
    objectName: string;
    snapshot: unknown;
    submission: string;
  }): Promise<{
    items: {
      flowId: string;
      label: string;
      provider: string;
      status: "waiting" | "quoting" | "done" | "unavailable";
      result?: unknown;
    }[];
  }>;
}
export type PublicFormOptions = CaptchaOptions & {
  shortener?: { shorten(destination: string): Promise<string> };
  quote?: PublicQuoteAdapter;
  saviaRequest?: {
    fetch(request: Request): Promise<Response> | Response;
  };
  rateLimiter?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
};
export const tenantIdSchema = z.coerce.number().int().nonnegative().safe();
export const objectNameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);

/**
 * Optional per-link logo, stored as an inline data URL so no extra R2
 * binding or public asset route is needed. PNG, JPEG and WebP only,
 * checked by file signature (not the claimed MIME type), max 512 KiB
 * of decoded bytes to keep the public definition light.
 */
export const MAX_PUBLIC_FORM_LOGO_BYTES = 512 * 1024;
export const MAX_PUBLIC_FORM_LOGO_CHARS = 720_000;
const logoDataUrlPattern =
  /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

function logoBytesFromDataUrl(value: string): Uint8Array | null {
  const match = logoDataUrlPattern.exec(value);
  if (!match) return null;
  const binary = match[2];
  if (value.length > MAX_PUBLIC_FORM_LOGO_CHARS) return null;
  let text: string;
  try {
    // atob is available in Workers, browsers and Node; Buffer is not
    // guaranteed under the worker compatibility flags.
    text = atob(binary);
  } catch {
    return null;
  }
  if (text.length === 0 || text.length > MAX_PUBLIC_FORM_LOGO_BYTES)
    return null;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

function isPublicLogoBytes(bytes: Uint8Array, mime: string): boolean {
  const starts = (signature: number[]) =>
    signature.every((value, index) => bytes[index] === value);
  if (mime === "image/png")
    return (
      bytes.length >= 16 &&
      starts([137, 80, 78, 71, 13, 10, 26, 10]) &&
      String.fromCharCode(...bytes.slice(12, 16)) === "IHDR"
    );
  if (mime === "image/jpeg")
    return (
      bytes.length >= 4 &&
      starts([255, 216, 255]) &&
      bytes[bytes.length - 2] === 255 &&
      bytes[bytes.length - 1] === 217
    );
  if (mime === "image/webp")
    return (
      bytes.length >= 16 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
    );
  return false;
}

export const publicFormLogoSchema = z
  .string()
  .max(MAX_PUBLIC_FORM_LOGO_CHARS)
  .refine((value) => {
    const match = logoDataUrlPattern.exec(value);
    if (!match) return false;
    const bytes = logoBytesFromDataUrl(value);
    return !!bytes && isPublicLogoBytes(bytes, match[1]);
  }, "Upload a PNG, JPEG, or WebP logo.");

export function normalizePublicFormLogo(
  value: string | undefined | null,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = publicFormLogoSchema.safeParse(value);
  if (!parsed.success) reject("Upload a PNG, JPEG, or WebP logo.");
  return parsed.data;
}
export const publishSchema = z
  .object({
    tenantId: tenantIdSchema,
    objectName: objectNameSchema,
    kind: z.enum(["record", "quote"]),
    expiresAt: z.string().datetime().optional(),
    dailyLimit: z.number().int().min(1).max(1000).default(25),
    returnResult: z.boolean().default(false),
    logoImage: publicFormLogoSchema.optional(),
    publicTitle: z
      .string()
      // OpenAPI also feeds MCP discovery. Keep Unicode property checks on
      // the server so clients never receive a JavaScript-only pattern.
      .regex(/^[^<>]+$/)
      .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value), {
        message: "Use a title without control or formatting characters.",
      })
      .trim()
      .min(1)
      .max(80)
      .optional(),
    agentEnabled: z.boolean().optional(),
    discoverable: z.boolean().optional(),
  })
  .strict();
export const submissionSchema = z
  .object({
    submissionId: z.string().uuid(),
    token: z.string().min(1).max(2048),
    values: z.record(
      z.string().max(48),
      z.union([
        z.string().max(10000),
        z.number().finite(),
        z.boolean(),
        z.null(),
      ]),
    ),
  })
  .strict();
export type PublicFormRow = {
  id: string;
  token: string;
  tenant_id: string;
  object_name: string;
  kind: "record" | "quote";
  title: string;
  description: string | null;
  fields: string;
  snapshot: string;
  daily_limit: number;
  return_result: number;
  agent_enabled?: number;
  discoverable?: number;
  logo_image?: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  short_code?: string | null;
  short_url?: string | null;
};
type SubmissionRow = {
  fingerprint: string;
  captcha_hash: string;
  agent_code_hash: string | null;
  agent_expires_at: string | null;
  pending_authorization: number;
  state: string;
  response: string | null;
};
function reject(
  message: string,
  status: 400 | 403 | 404 | 409 | 422 | 429 | 503 = 422,
): never {
  throw new HTTPException(status, { message });
}
export function tenantKey(tenantId: number) {
  return `tenant:${tenantId}`;
}
function tenantIdFromKey(key: string) {
  return Number(key.slice("tenant:".length));
}
export function managedForm(row: PublicFormRow, publicOrigin?: string) {
  const active = isPublicLinkActive(row.expires_at, row.revoked_at);
  return {
    ...(publicOrigin
      ? {
          url: publicLinkUrl(publicOrigin, "/public/forms/" + row.token),
        }
      : {}),
    ...(publicOrigin && row.short_url && active
      ? { shortUrl: row.short_url }
      : publicOrigin && row.short_code && active
        ? { shortUrl: publicLinkUrl(publicOrigin, "/s/" + row.short_code) }
        : {}),
    ...(row.kind === "quote" && row.agent_enabled && row.return_result
      ? {
          agentEnabled: true,
          discoverable: Boolean(row.discoverable),
          ...(active && publicOrigin
            ? {
                ...quoteAgentLinks(publicOrigin, row.token),
                ...(row.discoverable
                  ? {
                      directoryUrl: publicLinkUrl(
                        publicOrigin,
                        quoterDirectoryPath,
                      ),
                    }
                  : {}),
              }
            : {}),
        }
      : {}),
    id: row.id,
    token: row.token,
    path: "/public/forms/" + row.token,
    tenantId: tenantIdFromKey(row.tenant_id),
    objectName: row.object_name,
    kind: row.kind,
    title: row.title,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    dailyLimit: row.daily_limit,
    returnResult: Boolean(row.return_result),
    ...(row.logo_image ? { logoImage: row.logo_image } : {}),
    createdAt: row.created_at,
  };
}
export async function persistPublicFormShortUrl(
  db: D1Database,
  id: string,
  shortUrl: string,
) {
  return persistPublicLinkShortUrl(db, { type: "form", id }, shortUrl);
}
export async function availableObject(
  db: D1Database,
  tenant: string,
  name: string,
  quoteAdapter = false,
) {
  const tenantId = Number(tenant.slice("tenant:".length));
  const active = tenant.startsWith("tenant:")
    ? await db
        .prepare("SELECT 1 FROM tenants WHERE id=? AND is_active=1")
        .bind(tenantId)
        .first()
    : null;
  if (!active) reject("Public form unavailable.", 404);
  const object = await getObject(db, tenant, name);
  if (
    !quoteAdapter &&
    (object.config.studio?.collection ||
      object.config.studio?.business ||
      (await db
        .prepare(
          "SELECT 1 FROM crm_collection_bindings WHERE tenant_id=? AND object_name=?",
        )
        .bind(tenant, name)
        .first()))
  )
    reject("Bound collections cannot accept public submissions.", 422);
  return object;
}
const forbiddenName =
  /(?:password|secret|credential|token|api_?key|authorization|cookie)/i;
const safeTypes: Record<string, PublicFormField["type"]> = {
  Textbox: "text",
  Textarea: "text",
  Email: "email",
  Phone: "text",
  Url: "text",
  Number: "number",
  Currency: "number",
  DateControl: "date",
  Toggle: "boolean",
  Dropdown: "select",
};
export function projectRecordForm(object: StudioObject) {
  const fields: PublicFormField[] = [];
  const safeFields: StudioObject["config"]["fields"] = {};
  for (const [name, field] of (
    object.config.fieldOrder ?? Object.keys(object.config.fields)
  ).map((name) => [name, object.config.fields[name]] as const)) {
    const config = field.config ?? {};
    const type = safeTypes[field.type];
    const conditionalSection =
      config.section &&
      object.config.studio?.sections?.some(
        (section) => section.id === config.section && section.visibleWhen,
      );
    const unsupported =
      !type ||
      forbiddenName.test(name) ||
      field.hidden ||
      field.readOnly ||
      Boolean(conditionalSection) ||
      Boolean(
        field.computedValue || field.validate?.length || field.rules?.length,
      ) ||
      config.format === "password" ||
      [
        "collectionOptions",
        "relation",
        "collectionRelation",
        "formula",
        "jsonSchema",
        "lookup",
        "remoteOptions",
        "optionsWhen",
        "visibleWhen",
        "requiredWhen",
        "dateTime",
        "multiple",
      ].some((key) => Boolean(config[key as keyof typeof config]));
    if (unsupported) {
      if (field.required || config.requiredWhen)
        reject(
          "Required fields cannot be exposed safely. Simplify the public form first.",
        );
      continue;
    }
    const options =
      type === "select"
        ? field.options?.map((option) => ({
            value: String(option.value),
            label: String(option.label),
          }))
        : undefined;
    if (type === "select" && !options?.length) {
      if (field.required) reject("Required select fields need static options.");
      continue;
    }
    fields.push({
      name,
      label: field.label,
      type,
      required: Boolean(field.required),
      ...(options ? { options } : {}),
    });
    safeFields[name] = {
      type: field.type,
      label: field.label,
      required: field.required,
      ...(field.options
        ? {
            options: field.options.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          }
        : {}),
      config: Object.fromEntries(
        [
          "format",
          "minimum",
          "maximum",
          "integer",
          "minLength",
          "maxLength",
          "pattern",
        ]
          .filter((key) => config[key as keyof typeof config] !== undefined)
          .map((key) => [key, config[key as keyof typeof config]]),
      ),
    } as typeof field;
  }
  if (!fields.length) reject("No supported public fields are available.");
  return {
    fields,
    snapshot: {
      name: object.name,
      label: object.label,
      config: { fields: safeFields },
    },
  };
}
function validateValues(
  fields: PublicFormField[],
  values: Record<string, unknown>,
) {
  const names = new Set(fields.map((field) => field.name));
  if (
    Object.keys(values).some(
      (name) =>
        !names.has(name) ||
        ["__proto__", "constructor", "prototype"].includes(name),
    )
  )
    reject("Unknown public field.");
  for (const field of fields) {
    const value = values[field.name];
    const empty = value === undefined || value === null || value === "";
    if (empty) {
      if (field.required) reject("Complete all required fields.");
      continue;
    }
    if (
      field.type === "number"
        ? typeof value !== "number" || !Number.isFinite(value)
        : field.type === "boolean"
          ? typeof value !== "boolean"
          : typeof value !== "string"
    )
      reject("Invalid public field type.");
    if (
      field.type === "select" &&
      !field.options?.some((option) => option.value === value)
    )
      reject("Invalid selection.");
    if (
      field.type === "email" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))
    )
      reject("Invalid email address.");
    if (
      field.type === "date" &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ||
        Number.isNaN(Date.parse(String(value))) ||
        new Date(String(value)).toISOString().slice(0, 10) !== value)
    )
      reject("Invalid date.");
  }
}
export async function canPublishAgentQuotes(db: D1Database, tenantId: number) {
  return Boolean(
    await db
      .prepare(
        "SELECT 1 FROM tenants WHERE id=? AND kind='commercial' AND is_active=1 AND purge_token IS NULL",
      )
      .bind(tenantId)
      .first(),
  );
}

export async function publishPublicForm(
  db: D1Database,
  options: PublicFormOptions,
  owner: string,
  input: z.infer<typeof publishSchema>,
) {
  captchaConfiguration(options);
  let expiresAt: string | null;
  try {
    expiresAt = normalizePublicLinkExpiry(input.expiresAt);
  } catch {
    return reject("Expiry must be in the future.");
  }
  if (
    input.kind !== "quote" &&
    (input.publicTitle || input.agentEnabled || input.discoverable)
  )
    reject("Only quotations support public titles and agent access.");
  if (input.agentEnabled && !options.publicOrigin)
    reject("A public origin is required for agent access.", 503);
  if (input.agentEnabled && !input.returnResult)
    reject("Allow price results before enabling agent access.");
  if (input.discoverable && (!input.agentEnabled || !input.publicTitle))
    reject("Listing requires agent access and an explicit public title.");
  if (input.agentEnabled && !(await canPublishAgentQuotes(db, input.tenantId)))
    reject("Agent access requires an active organization.", 403);
  const tenant = tenantKey(input.tenantId);
  const object = await availableObject(
    db,
    tenant,
    input.objectName,
    input.kind === "quote",
  );
  if (input.kind === "quote" && !options.quote)
    reject("Public quotations are unavailable.", 503);
  const projected =
    input.kind === "record"
      ? projectRecordForm(object)
      : await options.quote!.publish({
          db,
          tenant,
          tenantId: input.tenantId,
          object,
        });
  const id = crypto.randomUUID(),
    token = createPublicLinkToken();
  const logoImage = normalizePublicFormLogo(input.logoImage ?? null);
  await db
    .prepare(
      "INSERT INTO public_forms(id,token,tenant_id,object_name,kind,title,description,fields,snapshot,daily_limit,return_result,logo_image,expires_at,created_by,created_at,agent_enabled,discoverable) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(
      id,
      token,
      tenant,
      input.objectName,
      input.kind,
      input.publicTitle ?? object.label,
      input.publicTitle ? null : (object.description ?? null),
      JSON.stringify(projected.fields),
      JSON.stringify(projected.snapshot),
      input.dailyLimit,
      input.kind === "quote" && input.returnResult ? 1 : 0,
      logoImage,
      expiresAt,
      owner,
      new Date().toISOString(),
      input.agentEnabled ? 1 : 0,
      input.discoverable ? 1 : 0,
    )
    .run();
  const row = (await db
    .prepare("SELECT * FROM public_forms WHERE id=?")
    .bind(id)
    .first<PublicFormRow>())!;
  const result = managedForm(row, options.publicOrigin);
  if (options.shortener && result.url) {
    try {
      const shortUrl = await options.shortener.shorten(result.url);
      const persistedShortUrl = await persistPublicFormShortUrl(
        db,
        id,
        shortUrl,
      );
      return { ...result, shortUrl: persistedShortUrl };
    } catch {
      // Publishing remains available when the optional third-party provider is down.
    }
  }
  return result;
}
export async function activePublicForm(
  db: D1Database,
  token: string,
  options: PublicFormOptions = {},
) {
  if (!isPublicLinkToken(token)) reject("Public form unavailable.", 404);
  const row = await db
    .prepare(
      "SELECT * FROM public_forms WHERE token=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
    )
    .bind(token, new Date().toISOString())
    .first<PublicFormRow>();
  if (!row) reject("Public form unavailable.", 404);
  if (!isPublicLinkActive(row.expires_at, row.revoked_at))
    reject("Public form unavailable.", 404);
  await availableObject(
    db,
    row.tenant_id,
    row.object_name,
    row.kind === "quote",
  );
  await assertPreviewTrial(db, row, options);
  return row;
}
export async function digest(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
export class PublicSubmissionReplayConflict extends HTTPException {
  readonly code = "PUBLIC_SUBMISSION_ALREADY_REGISTERED";

  constructor(message: string) {
    super(409, { message });
  }
}

export class PublicSubmissionPendingConflict extends HTTPException {
  readonly code = "PUBLIC_SUBMISSION_PENDING";

  constructor() {
    super(409, {
      message:
        "Submission is still being processed. Retry the same submission.",
    });
  }
}

export class PublicSubmissionDailyLimitError extends HTTPException {
  readonly code = "PUBLIC_SUBMISSION_DAILY_LIMIT";
  readonly retryAfter: string;

  constructor(day: string) {
    super(429, { message: "Daily submission limit reached." });
    this.retryAfter = new Date(
      Date.parse(`${day}T00:00:00Z`) + 86_400_000,
    ).toUTCString();
  }
}

type QuoteReservation = {
  codeHash: string;
  seal(values: Record<string, unknown>, expiresAt: string): Promise<string>;
};
const existingSubmission = `SELECT fingerprint,captcha_hash,state,response,agent_code_hash,agent_expires_at,
  CASE WHEN agent_payload IS NULL THEN 0 ELSE 1 END AS pending_authorization
  FROM public_form_submissions WHERE form_id=? AND submission_id=?`;

function replay(
  existing: SubmissionRow,
  fingerprint: string,
  captchaHash: string,
  recoverPendingRecord: boolean,
  legacyLocalHash?: string,
  agent?: QuoteReservation,
) {
  if (
    existing.fingerprint !== fingerprint ||
    (existing.captcha_hash !== captchaHash &&
      existing.captcha_hash !== legacyLocalHash)
  )
    throw new PublicSubmissionReplayConflict(
      "Submission identifier already used.",
    );
  if (agent || existing.agent_code_hash) {
    if (
      agent &&
      existing.agent_code_hash === agent.codeHash &&
      existing.state === "reserved" &&
      existing.pending_authorization &&
      existing.agent_expires_at &&
      existing.agent_expires_at > new Date().toISOString()
    )
      return { expiresAt: existing.agent_expires_at };
    throw new PublicSubmissionReplayConflict(
      "Authorization already used or expired.",
    );
  }
  if (existing.state === "reserved" && recoverPendingRecord)
    throw new PublicSubmissionPendingConflict();
  if (existing.state !== "complete" || !existing.response)
    throw new PublicSubmissionReplayConflict(
      "Submission already accepted. Do not send it again.",
    );
  return JSON.parse(existing.response);
}
export async function submitPublicForm(
  db: D1Database,
  options: PublicFormOptions,
  link: PublicFormRow,
  input: z.infer<typeof submissionSchema>,
  ip: string,
  agent?: QuoteReservation,
) {
  if (
    agent &&
    (link.kind !== "quote" || !link.agent_enabled || !link.return_result)
  )
    reject("Public form unavailable.", 404);
  const configuration = captchaConfiguration(options);
  const fields = JSON.parse(link.fields) as PublicFormField[],
    snapshot = JSON.parse(link.snapshot);
  validateValues(fields, input.values);
  let values: Record<string, unknown>;
  if (link.kind === "record") {
    const validation = validateRecord(snapshot as StudioObject, input.values);
    if (Object.keys(validation.errors).length)
      reject("Values do not match the published form.");
    values = validation.data;
  } else {
    const quote = quoteForForm(options, link);
    if (!quote) reject("Public quotations are unavailable.", 503);
    await quote.assertAvailable?.({
      db,
      tenant: link.tenant_id,
      tenantId: tenantIdFromKey(link.tenant_id),
      objectName: link.object_name,
      snapshot,
    });
    values = await quote.validate({ snapshot, values: input.values });
  }
  const identity = captchaIdentity(options, input.token);
  const sortedValues = Object.keys(input.values)
    .sort()
    .map((key) => [key, input.values[key]]);
  const fingerprint = await digest(
      JSON.stringify(
        identity.proof === undefined
          ? sortedValues
          : [sortedValues, identity.proof],
      ),
    ),
    proofHash = await digest(identity.key);
  // Local development uses a fixed proof value, so only real challenges must
  // remain unique across unrelated submissions.
  const legacyLocalHash =
    configuration.provider === "disabled" ? proofHash : undefined;
  const captchaHash = legacyLocalHash
    ? await digest(`local:${link.id}:${input.submissionId}:${proofHash}`)
    : proofHash;
  const existing = await db
    .prepare(existingSubmission)
    .bind(link.id, input.submissionId)
    .first<SubmissionRow>();
  if (existing)
    return replay(
      existing,
      fingerprint,
      captchaHash,
      link.kind === "record",
      legacyLocalHash,
      agent,
    );
  try {
    await verifyCaptcha(options, {
      token: input.token,
      submissionId: input.submissionId,
      formId: link.id,
      ip,
    });
  } catch (error) {
    // Anonymous diagnostics: form id and status only, never tokens or values.
    console.error(
      JSON.stringify({
        event: "public-form-captcha-failed",
        formId: link.id,
        status: error instanceof HTTPException ? error.status : "unexpected",
      }),
    );
    throw error;
  }
  // Hosted deployments can run without scheduled API maintenance. Only
  // verified new submissions may sweep expired grants for this tenant.
  if (link.agent_enabled)
    await purgeExpiredQuoteAuthorizations(db, link.tenant_id);
  const now = new Date().toISOString(),
    day = now.slice(0, 10),
    ipHash = await digest(configuration.secretKey + ":" + ip);
  const expiresAt = agent
    ? new Date(
        Math.min(
          Date.parse(now) + 15 * 60_000,
          link.expires_at ? Date.parse(link.expires_at) : Infinity,
        ),
      ).toISOString()
    : null;
  const payload =
    agent && expiresAt ? await agent.seal(values, expiresAt) : null;
  // Every reservation counts, including cancelled or unsuccessful submissions.
  const reservationStatement = db
    .prepare(
      `INSERT INTO public_form_submissions(form_id,submission_id,tenant_id,ip_hash,day,fingerprint,captcha_hash,state,created_at,agent_code_hash,agent_expires_at,agent_payload)
 SELECT ?,?,?,?,?,?,?,'reserved',?,?,?,? WHERE
 EXISTS(SELECT 1 FROM public_forms WHERE id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) )
 AND EXISTS(SELECT 1 FROM tenants WHERE id=? AND is_active=1)
 AND (SELECT count(*) FROM public_form_submissions WHERE form_id=? AND day=?)<?
 AND (SELECT count(*) FROM public_form_submissions WHERE tenant_id=? AND day=?)<1000
 AND (SELECT count(*) FROM public_form_submissions WHERE ip_hash=? AND day=?)<20
 ON CONFLICT DO NOTHING RETURNING submission_id`,
    )
    .bind(
      link.id,
      input.submissionId,
      link.tenant_id,
      ipHash,
      day,
      fingerprint,
      captchaHash,
      now,
      agent?.codeHash ?? null,
      expiresAt,
      payload,
      link.id,
      now,
      tenantIdFromKey(link.tenant_id),
      link.id,
      day,
      link.daily_limit,
      link.tenant_id,
      day,
      ipHash,
      day,
    );
  // SQLite serializes writes. PostgreSQL must acquire the lock before its
  // snapshot, or concurrent inserts can all take the final slot. Each UTC day
  // has overlapping form, workspace and cross-workspace IP budgets. Hold the
  // lock for this insert only, never for verification or provider calls.
  const reservation =
    dialectFor(db).name === "postgres"
      ? (
          await db.batch([
            serializeBatchOn(reservationStatement, "public-forms:quota:" + day),
          ])
        )[0].results[0]
      : await reservationStatement.first();
  if (!reservation) {
    const repeated = await db
      .prepare(existingSubmission)
      .bind(link.id, input.submissionId)
      .first<SubmissionRow>();
    if (repeated)
      return replay(
        repeated,
        fingerprint,
        captchaHash,
        link.kind === "record",
        legacyLocalHash,
        agent,
      );
    await activePublicForm(db, link.token, options);
    if (
      configuration.provider !== "disabled" &&
      (await db
        .prepare("SELECT 1 FROM public_form_submissions WHERE captcha_hash=?")
        .bind(captchaHash)
        .first())
    )
      reject("Verification was already used. Complete a new challenge.", 403);
    if (
      agent &&
      (await db
        .prepare(
          "SELECT 1 FROM public_form_submissions WHERE form_id=? AND agent_code_hash=?",
        )
        .bind(link.id, agent.codeHash)
        .first())
    )
      throw new PublicSubmissionReplayConflict(
        "Authorization already registered.",
      );
    throw new PublicSubmissionDailyLimitError(day);
  }
  if (agent) return { expiresAt };
  return executeReservedSubmission(
    db,
    options,
    link,
    input.submissionId,
    values,
    now,
  );
}

/** Only after a quota reservation or a successful, single-use agent claim. */
export async function executeReservedSubmission(
  db: D1Database,
  options: PublicFormOptions,
  link: PublicFormRow,
  submissionId: string,
  values: Record<string, unknown>,
  now: string,
) {
  const snapshot = JSON.parse(link.snapshot);
  try {
    await activePublicForm(db, link.token, options);
    const quote = quoteForForm(options, link);
    let result: unknown;
    if (link.kind === "record") {
      const current = await availableObject(
        db,
        link.tenant_id,
        link.object_name,
      );
      const stillPublic = new Set(
        projectRecordForm(current).fields.map((field) => field.name),
      );
      if (Object.keys(values).some((field) => !stillPublic.has(field)))
        reject("The form changed. Request a new link.", 409);
      await createRecord(
        historyDatabase(db, link.tenant_id, {
          kind: "public-form",
          id: link.id,
          causeId: submissionId,
        }),
        link.tenant_id,
        link.object_name,
        values,
        {
          idempotencyKey: "public-form:" + link.id + ":" + submissionId,
        },
      );
    } else
      result = await quote!.execute({
        db,
        tenant: link.tenant_id,
        tenantId: tenantIdFromKey(link.tenant_id),
        objectName: link.object_name,
        submissionId,
        reference: quote!.reference?.(submissionId, now),
        snapshot,
        values,
        returnResult: Boolean(link.return_result),
      });
    const response = {
      ok: true as const,
      reference:
        link.kind === "quote"
          ? (quote?.reference?.(submissionId, now) ?? submissionId)
          : submissionId,
      ...(link.return_result && result !== undefined ? { result } : {}),
    };
    await db
      .prepare(
        "UPDATE public_form_submissions SET state='complete',response=? WHERE form_id=? AND submission_id=?",
      )
      .bind(JSON.stringify(response), link.id, submissionId)
      .run();
    return response;
  } catch (error) {
    await db
      .prepare(
        "UPDATE public_form_submissions SET state='failed' WHERE form_id=? AND submission_id=?",
      )
      .bind(link.id, submissionId)
      .run();
    // Anonymous diagnostics: form id, kind, and status only.
    console.error(
      JSON.stringify({
        event: "public-form-submit-failed",
        formId: link.id,
        kind: link.kind,
        status: error instanceof HTTPException ? error.status : "unexpected",
      }),
    );
    // Curated HTTP statuses keep their meaning (validation, provider, policy):
    // every message thrown in this flow is a safe, fixed string. Anything
    // else (raw provider errors) stays a sanitized 503.
    if (error instanceof HTTPException) throw error;
    reject(
      "Submission could not be completed. Contact the form owner before trying again.",
      503,
    );
  }
}
