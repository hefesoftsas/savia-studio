import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApiClient } from "./api/api-client";
import { fetchTenantWorkspaces } from "./api/tenant-workspaces-client";
import { beginLogout } from "./auth/logout-progress";
import { rotateSessionScope } from "./auth/session-generation";
import { initialStudioStartup } from "./studio-startup";

vi.mock("./route-pages", () => {
  throw new Error("Catalog warmup must not import the route loaders");
});

const permissions = {
  canManageIdentity: false,
  canReadDocuments: true,
  canExecuteCommands: true,
  memberships: [{ tenantId: 18, role: "tenant_admin" }],
};
const get = vi.fn();
const client = { get } as unknown as ApiClient;
const path = "/#/studio?tenantId=18&object=contacts";
beforeEach(() => {
  history.replaceState(null, "", path);
  get.mockReset().mockResolvedValue({ data: [] });
});
afterEach(() => {
  history.replaceState(null, "", "/");
  vi.clearAllMocks();
  rotateSessionScope("principal-change");
});

it("starts one shared catalog request and never fetches records", async () => {
  history.replaceState(
    null,
    "",
    "/?utm_source=internal#/studio?tenantId=18&object=contacts",
  );
  let resolve!: (value: unknown) => void;
  get.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const start = initialStudioStartup()!;
  start(client, permissions);
  start(client, permissions);
  const sidebar = fetchTenantWorkspaces(client);
  expect(get).toHaveBeenCalledExactlyOnceWith("/v1/tenant-workspaces");
  resolve({ data: [] });
  await expect(sidebar).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(1);
});
it.each([
  "/#/my-day",
  "/#/studio",
  "/#/studio?tenantId=0",
  "/public/pages/example#/studio?tenantId=18",
  "/?code=callback#/studio?tenantId=18",
])("ignores %s", (url) => {
  history.replaceState(null, "", url);
  expect(initialStudioStartup()).toBeUndefined();
});
it.each(["role", "tenant", "logout", "principal", "route", "offline"])(
  "skips an ineligible entry after a change in %s",
  async (change) => {
    const start = initialStudioStartup()!;
    const finish = change === "logout" ? beginLogout() : undefined;
    if (change === "principal") rotateSessionScope("principal-change");
    if (change === "route") history.replaceState(null, "", "/#/my-day");
    if (change === "offline")
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      start(client, {
        ...permissions,
        memberships: [
          {
            tenantId: change === "tenant" ? 19 : 18,
            role: change === "role" ? "operator" : "agency_admin",
          },
        ],
      });
      expect(get).not.toHaveBeenCalled();
    } finally {
      finish?.();
      vi.restoreAllMocks();
    }
  },
);
it("leaves failed reads retryable", async () => {
  get.mockRejectedValueOnce(new Error("interrupted"));
  initialStudioStartup()!(client, {
    ...permissions,
    canManageIdentity: true,
    memberships: [],
  });
  await expect(fetchTenantWorkspaces(client)).rejects.toThrow("interrupted");
  await expect(fetchTenantWorkspaces(client)).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(2);
});
