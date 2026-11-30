import { describe, expect, it, vi } from "vitest";
import { IdentityClient } from "./identity-client";
import { createIdentityUserDataProvider } from "./identity-user-data-provider";

describe("identity user data provider", () => {
  it("returns the platform administrator when the internal tenant is selected", async () => {
    const list = vi.fn().mockResolvedValue([
      {
        id: "principal-platform",
        kind: "identity-principal",
        attributes: {
          email: "admin@savia.test",
          displayName: "Savia Administrator",
          isActive: true,
          globalRoles: ["platform_admin"],
          account: { role: "admin", isBanned: false, twoFactorEnabled: false },
        },
        relationships: {
          memberships: [
            {
              id: "membership-platform",
              role: "tenant_admin",
              attributes: { isActive: true },
              relationships: {
                tenant: { id: "0" },
                agency: { id: "0" },
              },
            },
          ],
        },
      },
    ]);
    const provider = createIdentityUserDataProvider({
      list,
    } as unknown as IdentityClient);

    const result = await provider.getList("users", {
      pagination: { page: 1, perPage: 20 },
      sort: { field: "displayName", order: "ASC" },
      filter: { tenantId: 0 },
    });

    expect(result.data.map((user) => user.id)).toEqual(["principal-platform"]);
    expect(result.total).toBe(1);
  });

  it("returns only users assigned to the selected tenant", async () => {
    const list = vi.fn().mockResolvedValue([
      {
        id: "principal-101",
        kind: "identity-principal",
        attributes: {
          email: "one@example.test",
          displayName: "Persona Uno",
          isActive: true,
          globalRoles: [],
          account: { role: "user", isBanned: false, twoFactorEnabled: false },
        },
        relationships: {
          memberships: [
            {
              id: "membership-101",
              role: "viewer",
              attributes: { isActive: true },
              relationships: {
                tenant: { id: "101" },
                agency: { id: "101" },
              },
            },
          ],
        },
      },
      {
        id: "principal-102",
        kind: "identity-principal",
        attributes: {
          email: "two@example.test",
          displayName: "Persona Dos",
          isActive: true,
          globalRoles: [],
          account: { role: "user", isBanned: false, twoFactorEnabled: false },
        },
        relationships: {
          memberships: [
            {
              id: "membership-102",
              role: "viewer",
              attributes: { isActive: true },
              relationships: {
                tenant: { id: "102" },
                agency: { id: "102" },
              },
            },
          ],
        },
      },
    ]);
    const provider = createIdentityUserDataProvider({
      list,
    } as unknown as IdentityClient);

    const result = await provider.getList("users", {
      pagination: { page: 1, perPage: 20 },
      sort: { field: "displayName", order: "ASC" },
      filter: { tenantId: 101 },
    });

    expect(result.data.map((user) => user.id)).toEqual(["principal-101"]);
    expect(result.total).toBe(1);
  });

  it("filters transfer candidates before pagination while keeping unassigned active users", async () => {
    const list = vi.fn().mockResolvedValue([
      {
        id: "principal-platform",
        kind: "identity-principal",
        attributes: {
          email: "admin@savia.test",
          displayName: "A Platform Admin",
          isActive: true,
          globalRoles: ["platform_admin"],
          account: { role: "admin", isBanned: false, twoFactorEnabled: false },
        },
        relationships: { memberships: [] },
      },
      {
        id: "principal-inactive",
        kind: "identity-principal",
        attributes: {
          email: "inactive@example.test",
          displayName: "B Inactive",
          isActive: false,
          globalRoles: [],
          account: { role: "user", isBanned: false, twoFactorEnabled: false },
        },
        relationships: { memberships: [] },
      },
      {
        id: "principal-active",
        kind: "identity-principal",
        attributes: {
          email: "active@example.test",
          displayName: "C Active Unassigned",
          isActive: true,
          globalRoles: [],
          account: { role: "user", isBanned: false, twoFactorEnabled: false },
        },
        relationships: { memberships: [] },
      },
    ]);
    const provider = createIdentityUserDataProvider({
      list,
    } as unknown as IdentityClient);

    const result = await provider.getList("users", {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "displayName", order: "ASC" },
      filter: { platformAdmin: false, isActive: true },
    });

    expect(result.data.map((user) => user.id)).toEqual(["principal-active"]);
    expect(result.total).toBe(1);
  });

  it.each([false, true])(
    "forwards credentials and roles with the correct provisioning scope (platform admin: %s)",
    async (platformAdmin) => {
      const provision = vi.fn().mockResolvedValue({
        id: "principal-1",
        kind: "identity-principal",
        attributes: {
          email: "agency.admin@savia.test",
          displayName: "Agency Admin",
          isActive: true,
          globalRoles: [],
          account: {
            role: "user",
            isBanned: false,
            twoFactorEnabled: false,
          },
        },
        relationships: { memberships: [] },
      });
      const provider = createIdentityUserDataProvider({
        provision,
      } as unknown as IdentityClient);

      await provider.create("users", {
        data: {
          email: "agency.admin@savia.test",
          firstName: "Agency",
          lastName: "Admin",
          temporaryPassword: "Temporary-password-123",
          accessRoleIds: ["custom-test"],
          platformAdmin,
          tenantId: 101,
          agencyRole: "agency_admin",
        },
      });

      expect(provision).toHaveBeenCalledWith({
        email: "agency.admin@savia.test",
        firstName: "Agency",
        lastName: "Admin",
        temporaryPassword: "Temporary-password-123",
        accessRoleIds: ["custom-test"],
        platformAdmin,
        ...(!platformAdmin
          ? { membership: { tenantId: 101, role: "agency_admin" } }
          : {}),
      });
    },
  );

  it("returns an id fallback when deleting without previousData", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const provider = createIdentityUserDataProvider({
      remove,
    } as unknown as IdentityClient);

    const result = await provider.delete("users", {
      id: "principal-9",
      previousData: undefined,
    });

    expect(remove).toHaveBeenCalledWith("principal-9");
    expect(result.data).toMatchObject({ id: "principal-9" });
  });

  it("returns previousData when deleting with a record in context", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const provider = createIdentityUserDataProvider({
      remove,
    } as unknown as IdentityClient);
    const previousData = { id: "principal-7", displayName: "Persona Siete" };

    const result = await provider.delete("users", {
      id: "principal-7",
      previousData,
    });

    expect(result.data).toEqual(previousData);
  });
});
