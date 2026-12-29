import { describe, expect, it } from "vitest";
import {
  allowsBookingWorkspaceSelection,
  bookingOrganizationPickerHref,
} from "./booking-organization-link";

describe("bookingOrganizationPickerHref", () => {
  it("does not offer same-origin selection on an unknown branded hostname", () => {
    expect(
      bookingOrganizationPickerHref(
        "clinic.example.test",
        "tenantId=42&tab=reservations",
      ),
    ).toBeUndefined();
  });

  it("offers same-origin selection when the caller allows it", () => {
    expect(
      bookingOrganizationPickerHref(
        "localhost",
        "tenantId=42&tab=reservations",
        true,
      ),
    ).toBe("/#/bookings?tab=reservations");
  });

  it.each([
    "clinic.savia-preview.hefesoft.com",
    "savia-preview.hefesoft.com",
    "savia.hefesoft.com",
    "clinic.customer-domain.test",
  ])("does not offer another organization from %s", (hostname) => {
    expect(
      bookingOrganizationPickerHref(
        hostname,
        "tenantId=42&tab=reservations",
        true,
      ),
    ).toBeUndefined();
  });

  it.each(["localhost", "127.0.0.1", "[::1]", "branch.account.workers.dev"])(
    "allows same-origin selection on %s",
    (hostname) => expect(allowsBookingWorkspaceSelection(hostname)).toBe(true),
  );
});
