import { describe, expect, it } from "vitest";
import { bookingOrganizationPickerHref } from "./booking-organization-link";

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

  it("keeps the canonical picker for a known branded hostname", () => {
    expect(
      bookingOrganizationPickerHref(
        "clinic.savia-preview.hefesoft.com",
        "tenantId=42&tab=reservations",
      ),
    ).toBe("https://savia-preview.hefesoft.com/#/bookings?tab=reservations");
  });
});
