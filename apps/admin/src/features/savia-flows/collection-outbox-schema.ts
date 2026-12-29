import { z } from "zod";

export const diagnosticSchema = z.object({
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  oldestPendingAgeMs: z.number().nonnegative().nullable(),
  oldestFailedAgeMs: z.number().nonnegative().nullable(),
  failures: z.array(
    z.object({
      id: z.string().max(128),
      collection: z.string().max(256),
      operation: z.enum(["created", "updated", "deleted", "restored"]),
      attempts: z.number().int().nonnegative(),
      ageMs: z.number().nonnegative(),
      reviewable: z.boolean().optional().default(false),
      cause: z.object({
        category: z.enum([
          "admission_rejected",
          "transport_unavailable",
          "unknown",
        ]),
        httpStatus: z.number().int().min(400).max(599).optional(),
      }),
    }),
  ),
  nextCursor: z.string().max(256).nullable(),
  recovery: z.enum(["blocked", "review"]).optional().default("blocked"),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;
