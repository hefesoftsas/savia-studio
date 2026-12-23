import { describe, expect, it, vi } from "vitest";
import {
  operationalStudioTenants,
  selectStudioTenant,
  type StudioTenant,
} from "./studio-tenants";

const tenants: StudioTenant[] = [
  {
    id: "tenant:0",
    tenantId: 0,
    label: "Platform",
    kind: "platform",
    apiBasePath: "/v1/studio/0",
  },
  {
    id: "tenant:7",
    tenantId: 7,
    label: "North",
    kind: "tenant",
    apiBasePath: "/v1/studio/7",
  },
];

describe("Studio tenant selection", () => {
  it("selects an explicitly requested tenant, including reserved tenant zero", () => {
    expect(selectStudioTenant(tenants, 0)?.id).toBe("tenant:0");
    expect(selectStudioTenant(tenants, 7)?.id).toBe("tenant:7");
  });

  it("does not invent a tenant when the requested id is absent", () => {
    expect(selectStudioTenant(tenants, 9)).toBeUndefined();
  });

  it("includes the reserved workspace only for an opted-in loopback development app", () => {
    vi.stubEnv("VITE_SAVIA_LOCAL_STUDIO_WORKSPACE", "1");
    vi.stubEnv("DEV", true);
    vi.stubGlobal("location", { hostname: "127.0.0.1" });
    try {
      expect(operationalStudioTenants(tenants)).toEqual(tenants);
      vi.stubGlobal("location", { hostname: "savia.example.test" });
      expect(operationalStudioTenants(tenants)).toEqual([tenants[1]]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("only enables configured HTTPS origins in a self-hosted build", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_SAVIA_LOCAL_STUDIO_WORKSPACE", "1");
    vi.stubEnv("VITE_SAVIA_LOCAL_STUDIO_ORIGINS", "https://nas.local:15443");
    try {
      for (const origin of [
        "https://nas.local",
        "https://nas.local.example:15443",
        "http://nas.local:15443",
      ]) {
        vi.stubGlobal("location", new URL(origin));
        expect(operationalStudioTenants(tenants)).toEqual([tenants[1]]);
      }
      vi.stubGlobal("location", new URL("https://nas.local:15443"));
      expect(operationalStudioTenants(tenants)).toEqual(tenants);
      vi.stubEnv("VITE_SAVIA_LOCAL_STUDIO_WORKSPACE", "0");
      expect(operationalStudioTenants(tenants)).toEqual([tenants[1]]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("omits the reserved platform workspace from operational Studio catalogs", () => {
    expect(operationalStudioTenants(tenants)).toEqual([tenants[1]]);
  });
});
