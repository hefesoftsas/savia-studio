import { normalizeCanonicalHost } from "@savia/tenant-host";
import {
  normalizeBookingRouteQuery,
  readBookingRouteQuery,
} from "@savia/tenant-host/bookings-route";

/** Deployments without tenant DNS can select a workspace on the same origin. */
export function allowsBookingWorkspaceSelection(hostname: string): boolean {
  const host = normalizeCanonicalHost(hostname);
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(host) ||
    host.endsWith(".workers.dev")
  );
}

export function bookingOrganizationPickerHref(
  hostname: string,
  search: string,
  allowSameOriginSelection = false,
) {
  if (
    !allowSameOriginSelection ||
    !allowsBookingWorkspaceSelection(hostname) ||
    readBookingRouteQuery(new URLSearchParams(search)).tenantId === null
  )
    return undefined;
  const query = normalizeBookingRouteQuery(search, { includeTenantId: false });
  return `/#/bookings${query ? `?${query}` : ""}`;
}
