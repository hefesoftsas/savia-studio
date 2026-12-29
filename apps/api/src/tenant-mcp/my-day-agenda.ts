import { z } from "@hono/zod-openapi";
import type { Tool } from "./catalog";
import { object } from "./tool-input";

const maxRangeMs = 62 * 86400000;
const maxResults = 100;
// Require seconds and an explicit UTC offset. Limit fractions to milliseconds
// so that the normalized bounds have the same precision as stored bookings.
const instantPattern =
  "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?(?:Z|[+-]\\d{2}:\\d{2})$";
const instant = z.iso
  .datetime({ offset: true })
  .regex(new RegExp(instantPattern));
const range = z
  .strictObject({ from: instant, to: instant })
  .refine(({ from, to }) => {
    const duration = Date.parse(to) - Date.parse(from);
    return Number.isFinite(duration) && duration > 0 && duration <= maxRangeMs;
  });

type BookingRow = {
  service: string;
  startsAt: string;
  endsAt: string;
  status: "confirmed";
};

/** Bound by the catalog to the authenticated principal and workspace. */
export function myDayAgendaTool(
  db: D1Database,
  tenantId: number,
  principalId: string,
): Tool {
  const date = {
    type: "string",
    pattern: instantPattern,
    maxLength: 29,
    description: "ISO date and time with seconds and an explicit UTC offset.",
  };
  return {
    id: "my-day:bookings:read",
    name: "savia_list_my_day_bookings",
    description:
      "List your confirmed Savia appointments in this workspace overlapping the requested range. Supply from and to as ISO timestamps with offsets, up to 62 days apart. Results are limited to 100 and indicate truncation.",
    group: "My Day",
    write: false,
    method: "GET",
    path: "",
    inputSchema: object({ from: date, to: date }, ["from", "to"]),
    async execute(input) {
      const parsed = range.safeParse(input);
      if (!parsed.success)
        throw Object.assign(new Error("Invalid booking range."), {
          status: 422,
        });
      const from = new Date(parsed.data.from).toISOString();
      const to = new Date(parsed.data.to).toISOString();
      const rows = await db
        .prepare(
          `SELECT b.service_name AS service, b.starts_at AS "startsAt",
                  b.ends_at AS "endsAt", b.status
           FROM tenant_bookings b
           JOIN tenants t ON t.id = b.tenant_id
           WHERE b.tenant_id = ? AND b.principal_id = ?
             AND t.kind = 'commercial' AND t.is_active = 1
             AND b.status = 'confirmed'
             AND b.starts_at < ? AND b.ends_at > ?
             AND EXISTS (
               SELECT 1 FROM identity_tenant_membership m
               JOIN identity_principal p ON p.id = m.principal_id
               WHERE m.tenant_id = b.tenant_id AND m.principal_id = b.principal_id
                 AND m.is_active = 1 AND p.is_active = 1
             )
           ORDER BY b.starts_at, b.id
           LIMIT ?`,
        )
        .bind(tenantId, principalId, to, from, maxResults + 1)
        .all<BookingRow>();
      return {
        data: rows.results.slice(0, maxResults).map((row) => ({
          service: row.service,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: row.status,
        })),
        truncated: rows.results.length > maxResults,
      };
    },
  };
}
