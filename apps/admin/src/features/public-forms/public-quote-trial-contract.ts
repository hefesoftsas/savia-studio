import { z } from "zod";

/** A separate contract for explicitly simulated public trial results. */
const trialPrice = z.object({
  provider: z.string().trim().min(1).max(160),
  product: z.string().trim().min(1).max(240),
  premium: z.number().finite().positive().max(1e12),
  currency: z.literal("COP"),
});

const trialQuote = z.object({
  provider: trialPrice.shape.provider,
  product: trialPrice.shape.product,
  premiumTotal: trialPrice.shape.premium,
  currency: z.literal("COP"),
  simulated: z.literal(true),
});

export const trialQuoteResultSchema = z.object({
  simulated: z.literal(true),
  quotes: z.array(trialQuote).min(1).max(20),
  unavailable: z.number().int().nonnegative(),
});

export const trialAgentStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("ready") }),
  z.object({ state: z.literal("processing") }),
  z.object({ state: z.literal("failed") }),
  z.object({ state: z.literal("cancelled") }),
  z.object({
    state: z.literal("complete"),
    simulated: z.literal(true),
    prices: z.array(trialPrice).min(1).max(20),
    unavailable: z.number().int().nonnegative(),
  }),
]);

export function parseTrialPrivateStatus(value: unknown) {
  return z
    .object({
      state: z.enum(["ready", "pending", "complete", "failed"]).optional(),
      items: z.array(z.unknown()).optional(),
      receipt: z.object({ result: trialQuoteResultSchema }).optional(),
    })
    .parse(value);
}
