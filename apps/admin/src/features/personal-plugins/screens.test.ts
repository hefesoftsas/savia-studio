import { expect, it } from "vitest";
import { KNOWN_CANONICAL_HOSTS } from "@savia/tenant-host";
import { workspaceScreenVersion, workspaceScreenVisible } from "./screens";

const options = {
  bookingTenantIds: [10, 20, 30],
  moduleVersions: { bookings: "2.1.0", pages: "2.3.0" },
  bookingModuleVersions: { 10: "2.1.0", 20: "2.2.0", 40: "9.9.9" },
  pages: true,
  "companion-recordings": true,
};

it("selects the requested organization's release only for an authorized picker destination", () => {
  const version = (search: string) =>
    workspaceScreenVersion("bookings", options, search, "localhost");
  expect(version("?tenantId=20&tab=settings")).toBe("2.2.0");
  expect(version("?tenantId=30")).toBe("2.0.0");
  for (const search of [
    "",
    "?tenantId=20&tenantId=10",
    "?tenantId=020",
    "?tenantId=40",
  ])
    expect(version(search)).toBe("2.1.0");
  expect(
    workspaceScreenVersion("pages", options, "?tenantId=20", "localhost"),
  ).toBe("2.3.0");
});

it("keeps the scoped release on dedicated hosts and ignores selectors on canonical hosts", () => {
  const scoped = { ...options, bookingModuleVersions: undefined };
  expect(
    workspaceScreenVersion(
      "bookings",
      scoped,
      "?tenantId=20",
      "tenant.example.org",
    ),
  ).toBe("2.1.0");
  expect(
    workspaceScreenVersion(
      "bookings",
      options,
      "?tenantId=20",
      KNOWN_CANONICAL_HOSTS[0],
    ),
  ).toBe("2.1.0");
});

it("only exposes Office when the current workspace has an enabled release", () => {
  const active = {
    ...options,
    moduleVersions: { ...options.moduleVersions, "office-suite": "2.0.0" },
  };
  expect(workspaceScreenVisible("office-suite", active)).toBe(true);
  expect(workspaceScreenVisible("office-suite", options, active)).toBe(false);
  expect(workspaceScreenVisible("office-suite", undefined, active)).toBe(false);
});
