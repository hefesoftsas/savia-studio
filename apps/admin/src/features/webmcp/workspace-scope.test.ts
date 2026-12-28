import { expect, it } from "vitest";
import { resolveWorkspace } from "./workspace-scope";

const shared = { isDedicated: false, isPlatformAdmin: false, id: null };
const memberships = [
  { tenantId: 13, role: "viewer" },
  { agencyId: 23, role: "tenant_admin" },
];

it("resolves a module workspace through the current memberships without picking an arbitrary default", () => {
  const resolve = (query: string) =>
    resolveWorkspace(shared, undefined, memberships, query);
  expect(resolve("")).toEqual({ tenantId: undefined, mismatch: false });
  expect(resolve("?tenantId=23")).toEqual({ tenantId: 23, mismatch: false });
  for (const query of [
    "?tenantId=13&tenantId=23",
    "?tenantId=3",
    "?tenantId=undefined",
    "?tenantId=023",
  ])
    expect(resolve(query).mismatch).toBe(true);
  expect(
    resolveWorkspace(shared, undefined, memberships.slice(0, 1), "").tenantId,
  ).toBe(13);
});

it("rejects a mismatch between a dedicated host, the URL and Studio's resolved workspace", () => {
  const host = { ...shared, isDedicated: true, id: 13 };
  expect(resolveWorkspace(host, undefined, memberships, "")).toEqual({
    tenantId: 13,
    mismatch: false,
  });
  expect(resolveWorkspace(host, 23, memberships, "").mismatch).toBe(true);
  expect(resolveWorkspace(host, 13, memberships, "?tenantId=23").mismatch).toBe(
    true,
  );
  expect(
    resolveWorkspace(shared, 23, memberships, "?tenantId=13").mismatch,
  ).toBe(true);
  expect(
    resolveWorkspace({ ...host, id: null }, 13, memberships, "").mismatch,
  ).toBe(true);
});

it("requires a selected workspace for the platform and preserves an explicit zero ID", () => {
  const host = { ...shared, isPlatformAdmin: true };
  expect(
    resolveWorkspace(host, undefined, memberships.slice(0, 1), "").tenantId,
  ).toBeUndefined();
  expect(resolveWorkspace(host, 0, [], "?tenantId=0")).toEqual({
    tenantId: 0,
    mismatch: false,
  });
});
