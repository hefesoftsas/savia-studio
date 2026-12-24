import { z } from "zod";

/** Agent addresses may be copied only when they are safe public URLs. */
export function isPublicAgentUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return (
      (url.protocol === "https:" || (local && url.protocol === "http:")) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export const publicAgentAuthorizationSchema = z.object({
  authorizationCode: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.string().datetime({ offset: true }),
  agentUrl: z.string().refine(isPublicAgentUrl),
  agentMcpUrl: z.string().refine(isPublicAgentUrl),
});

const agentPrice = z.object({
  provider: z.string().trim().min(1).max(160),
  product: z.string().trim().min(1).max(240),
  premium: z.number().finite().positive().max(1e12),
  currency: z.literal("COP"),
});

export const publicAgentStatusSchema = z.object({
  state: z.enum(["ready", "processing", "complete", "failed", "cancelled"]),
  prices: z.array(agentPrice).max(20).optional(),
  unavailable: z.number().int().nonnegative().optional(),
});

const currentPrivatePrice = z
  .object({
    insurer: z.string().trim().min(1).max(160).optional(),
    provider: z.string().trim().min(1).max(160).optional(),
    product: z.string().trim().min(1).max(240),
    premiumTotal: z.number().finite().positive().max(1e12),
    currency: z.literal("COP"),
    simulated: z.literal(false).optional(),
    expiresAt: z
      .string()
      .datetime({ offset: true })
      .refine((value) => Date.parse(value) > Date.now())
      .optional(),
  })
  .refine((quote) => Boolean(quote.insurer || quote.provider));

/** The private form receipt is available only to the submitting browser. */
export const publicAgentPrivateStatusSchema = z.object({
  state: z.enum(["ready", "pending", "complete", "failed"]).optional(),
  items: z.array(z.unknown()).optional(),
  receipt: z
    .object({
      result: z
        .object({
          quotes: z.array(z.unknown()).max(20),
          unavailable: z.number().int().nonnegative().optional(),
        })
        .transform((result) => {
          const quotes = result.quotes.flatMap((item) => {
            const offer = currentPrivatePrice.safeParse(item);
            return offer.success ? [offer.data] : [];
          });
          return {
            quotes,
            unavailable:
              (result.unavailable ?? 0) + result.quotes.length - quotes.length,
          };
        }),
    })
    .optional(),
});

export type PublicAgentAuthorization = z.infer<
  typeof publicAgentAuthorizationSchema
>;
export type PublicAgentStatus = z.infer<typeof publicAgentStatusSchema>;
