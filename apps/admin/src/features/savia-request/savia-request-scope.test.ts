import { describe, expect, it } from "vitest";
import {
  adminMembershipScopes,
  isValidScope,
  resolveScope,
  scopeForTenantId,
  scopeLabel,
} from "./savia-request-scope";

describe("savia-request-scope", () => {
  it("defaults to the local workspace only for a local platform administrator", () => {
    const local = { localWorkspace: true, isPlatformAdmin: true };
    expect(resolveScope(local)).toBe("tenant:0");
    expect(resolveScope({ ...local, isPlatformAdmin: false })).toBeUndefined();
    expect(resolveScope({ ...local, localWorkspace: false })).toBeUndefined();
    expect(resolveScope({ ...local, override: "tenant:101" })).toBe(
      "tenant:101",
    );
    expect(resolveScope({ ...local, override: "tenant:00" })).toBeUndefined();
  });

  it("formats tenant scopes and labels", () => {
    expect(scopeForTenantId(101)).toBe("tenant:101");
    expect(scopeLabel("tenant:101")).toBe("Espacio 101");
    expect(scopeLabel("tenant:0")).toBe("Savia Local");
    expect(scopeLabel(undefined)).toBe("Elige un espacio de trabajo");
    expect(isValidScope("tenant:101")).toBe(true);
    expect(isValidScope("agency/../x")).toBe(false);
    expect(isValidScope("")).toBe(false);
    for (const invalid of [
      "agency:101",
      "tenant:-1",
      "tenant:01",
      "tenant:1.5",
      "tenant:9007199254740992",
      "random",
    ]) {
      expect(isValidScope(invalid)).toBe(false);
    }
    expect(isValidScope("tenant:0")).toBe(false);
  });

  it("accepts only canonical selections authorized for the caller", () => {
    expect(
      resolveScope({ isPlatformAdmin: true, override: "tenant:999" }),
    ).toBe("tenant:999");
    expect(
      resolveScope({
        isPlatformAdmin: false,
        memberships: [{ tenantId: 101, role: "tenant_admin" }],
        override: "tenant:101",
      }),
    ).toBe("tenant:101");
    expect(
      resolveScope({
        isPlatformAdmin: false,
        memberships: [{ tenantId: 101, role: "tenant_admin" }],
        override: "agency:999",
      }),
    ).toBeUndefined();
  });

  it("collects only administrator memberships", () => {
    expect(
      adminMembershipScopes([
        { tenantId: 202, role: "viewer" },
        { agencyId: 101, role: "agency_admin" },
        { tenantId: 303, role: "tenant_admin" },
        { agencyId: 101, role: "agency_admin" },
      ]),
    ).toEqual(["tenant:101", "tenant:303"]);
    expect(adminMembershipScopes(undefined)).toEqual([]);
  });

  it("prefers the dedicated host tenant", () => {
    expect(
      resolveScope({
        dedicatedTenantId: 101,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
        isPlatformAdmin: false,
        override: null,
      }),
    ).toBe("tenant:101");
  });

  it("auto-scopes tenant admins with a single membership", () => {
    expect(
      resolveScope({
        dedicatedTenantId: null,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
        isPlatformAdmin: false,
        override: null,
      }),
    ).toBe("tenant:101");
  });

  it("requires an explicit selection for administrators without a dedicated tenant", () => {
    expect(
      resolveScope({
        dedicatedTenantId: null,
        memberships: [],
        isPlatformAdmin: true,
        override: null,
      }),
    ).toBeUndefined();
    expect(
      resolveScope({
        dedicatedTenantId: null,
        memberships: [
          { agencyId: 101, role: "agency_admin" },
          { agencyId: 202, role: "agency_admin" },
        ],
        isPlatformAdmin: false,
        override: null,
      }),
    ).toBeUndefined();
  });

  it("honors overrides within the user's permissions", () => {
    expect(
      resolveScope({
        dedicatedTenantId: 101,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
        isPlatformAdmin: true,
        override: "tenant:999",
      }),
    ).toBe("tenant:101");
    expect(
      resolveScope({
        dedicatedTenantId: null,
        memberships: [{ agencyId: 101, role: "agency_admin" }],
        isPlatformAdmin: false,
        override: "tenant:999",
      }),
    ).toBeUndefined();
    expect(
      resolveScope({
        dedicatedTenantId: null,
        memberships: [],
        isPlatformAdmin: true,
        override: "agency/../x",
      }),
    ).toBeUndefined();
  });
});
