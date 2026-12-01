import { Hono } from "hono";
import { expect, it, vi } from "vitest";
import type { ApiContext } from "../context";
import { requestNativeFlows } from "../nodes/savia/native-flow-client";
import { saviaNativeFlowsRoutes } from "./savia-native-flows";

vi.mock("../auth", () => ({
  jwtMiddleware: (_context: unknown, next: () => Promise<void>) => next(),
}));
vi.mock("../utils/auth-context", () => ({
  getAuthContext: () => ({
    userId: "manager",
    organizationId: "tenant:101",
    isApiKey: false,
  }),
}));
vi.mock("../nodes/savia/native-flow-client", () => ({
  requestNativeFlows: vi.fn(),
}));

it("passes a catalog cursor and the current tenant to the native host", async () => {
  const request = vi.mocked(requestNativeFlows);
  request.mockResolvedValue(
    Response.json({ data: [{ id: "older" }], nextCursor: null }),
  );
  const app = new Hono<ApiContext>();
  app.route("/:organizationId/savia/native", saviaNativeFlowsRoutes);
  const cursor = "encoded+/=";
  const query = new URLSearchParams({ tenant: "tenant:101", cursor });
  const base = "/tenant:101/savia/native";
  const response = await app.request(`${base}/workflows?${query}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    data: [{ id: "older" }],
    nextCursor: null,
  });
  expect(request).toHaveBeenCalledWith(
    undefined,
    { method: "GET", path: "/workflows", cursor },
    { principalId: "manager", tenant: "tenant:101" },
  );
  expect((await app.request(`${base}/objects?${query}`)).status).toBe(404);
  expect(
    (await app.request(`${base}/workflows?${query}&cursor=duplicate`)).status,
  ).toBe(404);
  expect(request).toHaveBeenCalledTimes(1);
});
