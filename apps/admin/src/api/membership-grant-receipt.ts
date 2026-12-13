import { z } from "zod";

const assignmentTenantSchema = z.object({ id: z.string() });
export const membershipGrantReceiptSchema = z.object({
  data: z.object({
    id: z.string(),
    attributes: z.object({
      email: z.string(),
      displayName: z.string(),
      isActive: z.boolean(),
      globalRoles: z.array(z.string()),
      deletionPending: z.boolean().optional(),
      account: z
        .object({
          isBanned: z.boolean(),
          twoFactorEnabled: z.boolean(),
          emailVerified: z.boolean().optional(),
        })
        .nullish(),
    }),
    relationships: z.object({
      memberships: z.array(
        z.object({
          id: z.string(),
          role: z.enum(["tenant_admin", "agency_admin", "operator", "viewer"]),
          attributes: z.object({ isActive: z.boolean() }),
          relationships: z.object({
            tenant: assignmentTenantSchema.optional(),
            agency: assignmentTenantSchema,
          }),
        }),
      ),
    }),
  }),
});
