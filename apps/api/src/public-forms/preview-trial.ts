import { z } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import type {
  PublicFormField,
  PublicFormOptions,
  PublicFormRow,
  PublicQuoteAdapter,
} from "./service";

// Only a trusted Preview publication may opt into the fixture. There is no
// request flag, public publishing option or fallback from a real quotation.
const snapshot = z
  .object({
    previewTrial: z.literal(true),
    version: z.literal(1),
    tenant: z.string(),
    objectName: z.string(),
    pluginId: z.string().min(1),
    pluginVersion: z.string().min(1),
  })
  .strict();

export const previewTrialFields: PublicFormField[] = [
  {
    name: "vehicle",
    label: "¿Qué vehículo quieres probar?",
    type: "select",
    required: true,
    options: [
      { value: "compact", label: "Auto compacto" },
      { value: "suv", label: "Camioneta" },
      { value: "electric", label: "Auto eléctrico" },
    ],
  },
  {
    name: "use",
    label: "¿Qué uso le darías?",
    type: "select",
    required: true,
    options: [
      { value: "private", label: "Personal" },
      { value: "work", label: "Trabajo" },
    ],
  },
  {
    name: "protection",
    label: "¿Qué protección quieres comparar?",
    type: "select",
    required: true,
    options: [
      { value: "basic", label: "Esencial" },
      { value: "full", label: "Amplia" },
    ],
  },
];

const choices = z
  .object({
    vehicle: z.enum(["compact", "suv", "electric"]),
    use: z.enum(["private", "work"]),
    protection: z.enum(["basic", "full"]),
  })
  .strict();

function unavailable(): never {
  throw new HTTPException(404, { message: "Public form unavailable." });
}

// A damaged marker must also stay out of the live adapter.
export function isPreviewTrial(form: PublicFormRow) {
  if (form.kind !== "quote") return false;
  const value: unknown = JSON.parse(form.snapshot);
  return (
    value !== null &&
    typeof value === "object" &&
    Object.hasOwn(value, "previewTrial")
  );
}

export async function assertPreviewTrial(
  db: D1Database,
  form: PublicFormRow,
  options: PublicFormOptions,
) {
  if (!isPreviewTrial(form)) return;
  const marker = snapshot.safeParse(JSON.parse(form.snapshot));
  if (
    !marker.success ||
    options.publicOrigin !== "https://savia-preview.hefesoft.com" ||
    !options.quote ||
    form.discoverable ||
    !form.expires_at ||
    !form.return_result ||
    marker.data.tenant !== form.tenant_id ||
    marker.data.objectName !== form.object_name ||
    form.fields !== JSON.stringify(previewTrialFields)
  )
    unavailable();
  const { pluginId, pluginVersion } = marker.data;
  const enabled = await db
    .prepare(
      `SELECT 1 FROM tenants t
     JOIN studio_extension_installations i ON i.tenant_id='tenant:' || t.id
     WHERE t.kind='commercial' AND t.is_active=1 AND t.purge_token IS NULL
       AND i.tenant_id=? AND i.id=? AND i.enabled=1 AND i.version=?`,
    )
    .bind(form.tenant_id, pluginId, pluginVersion)
    .first();
  if (!enabled) unavailable();
}

function validate(values: unknown) {
  const parsed = choices.safeParse(values);
  if (!parsed.success)
    throw new HTTPException(422, { message: "Invalid trial selection." });
  return parsed.data;
}

const providers = ["Demo Norte", "Demo Sur"] as const;
const products = ["Esencial · Simulación", "Amplia · Simulación"] as const;
function simulate(values: z.infer<typeof choices>) {
  const full = values.protection === "full";
  const base =
    { compact: 640000, suv: 870000, electric: 930000 }[values.vehicle] +
    (values.use === "work" ? 110000 : 0) +
    (full ? 380000 : 0);
  return {
    simulated: true,
    unavailable: 0,
    quotes: providers.map((provider, index) => ({
      provider,
      product: products[full ? 1 : 0],
      premiumTotal: base + index * 55000,
      currency: "COP",
      simulated: true,
    })),
  };
}

const trial: PublicQuoteAdapter = {
  async assertAvailable() {
    return { vehicleLookupEnabled: false };
  },
  async publish() {
    return unavailable();
  },
  async validate({ values }) {
    return validate(values);
  },
  async execute({ values }) {
    return simulate(validate(values));
  },
  async quoteStatus() {
    return { items: [] };
  },
};

export function quoteForForm(options: PublicFormOptions, form: PublicFormRow) {
  return isPreviewTrial(form) ? trial : options.quote;
}

// Keep the live price filter unchanged. Only the exact fixed demo offers
// may reach an agent, even if a stored receipt has unexpected contents.
const receipt = z.object({
  result: z.object({
    simulated: z.literal(true),
    quotes: z
      .array(
        z.object({
          simulated: z.literal(true),
          provider: z.enum(providers),
          product: z.enum(products),
          currency: z.literal("COP"),
          premiumTotal: z.number().int().positive().max(2000000),
        }),
      )
      .length(2),
  }),
});
export function trialPrices(response: string) {
  const { result } = receipt.parse(JSON.parse(response));
  const matches = choices.shape.vehicle.options.some((vehicle) =>
    choices.shape.use.options.some((use) =>
      choices.shape.protection.options.some((protection) =>
        simulate({ vehicle, use, protection }).quotes.every(
          (offer, i) =>
            offer.provider === result.quotes[i].provider &&
            offer.product === result.quotes[i].product &&
            offer.premiumTotal === result.quotes[i].premiumTotal,
        ),
      ),
    ),
  );
  if (!matches) unavailable();
  return {
    state: "complete" as const,
    simulated: true as const,
    unavailable: 0,
    prices: result.quotes.map(
      ({ provider, product, premiumTotal, currency }) => ({
        provider,
        product,
        premium: premiumTotal,
        currency,
      }),
    ),
  };
}
