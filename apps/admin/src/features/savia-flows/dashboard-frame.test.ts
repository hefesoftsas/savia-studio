import { afterEach, expect, it, vi } from "vitest";
import { STUDIO_TENANTS_CHANGED } from "@/api/tenant-workspaces-client";
import type { ApiClient } from "@/api/api-client";
import { attachDashboardFrame } from "./dashboard-frame";

afterEach(() => {
  window.dispatchEvent(new Event(STUDIO_TENANTS_CHANGED));
  document.body.replaceChildren();
  vi.useRealTimers();
});

function setup(
  requestResponse = vi.fn(async () =>
    Response.json({ user: { sub: "current" } }),
  ),
) {
  const slot = document.createElement("div");
  slot.dataset.flowsDashboardCache = "";
  const host = document.createElement("div");
  document.body.append(slot, host);
  // jsdom does not implement state-preserving moves. Simulate the element
  // lifecycle here. The Chromium journey checks actual Document identity.
  for (const container of [slot, host])
    Object.assign(container, {
      moveBefore: (frame: Node) => container.append(frame),
    });
  const api = { requestResponse } as unknown as ApiClient;
  const tenant = {
    id: "tenant:7",
    tenantId: 7,
    label: "Seven",
    kind: "tenant" as const,
    apiBasePath: "/v1/studio/7",
  };
  const mount = (selected = tenant) =>
    attachDashboardFrame(
      host,
      selected,
      api,
      "Flows",
      () => ({ mode: "light", colorTheme: "emerald", variables: {} }),
      vi.fn(),
    );
  const detach = mount();
  const frame = host.querySelector("iframe")!;
  const location = {
    origin: window.location.origin,
    pathname: "/flows-ui/org/tenant%3A7/dashboard",
  };
  Object.defineProperty(frame, "contentWindow", {
    value: { location, postMessage: vi.fn() },
    configurable: true,
  });
  frame.dispatchEvent(new Event("load"));
  const child = frame.contentWindow!;
  const post = vi.mocked(child.postMessage);
  const channel = (post.mock.calls[0][0] as { channel: string }).channel;
  const read = (id: string, overrides: Record<string, unknown> = {}) => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: child,
        data: {
          namespace: "savia-flows",
          channel,
          id,
          type: "request",
          method: "GET",
          path: "/auth/user",
          headers: [["content-type", "application/json"]],
          ...overrides,
        },
      }),
    );
  };
  return {
    host,
    slot,
    frame,
    mount,
    detach,
    location,
    tenant,
    read,
    post,
    requestResponse,
  };
}

it("restores a matching dashboard once, then expires it", () => {
  vi.useFakeTimers();
  const { host, slot, frame, mount, detach } = setup();
  detach();
  expect(slot.firstChild).toBe(frame);
  const leave = mount();
  expect(host.firstChild).toBe(frame);
  leave();
  vi.advanceTimersByTime(15000);
  expect(frame.isConnected).toBe(false);
});

it("drops a dashboard when the authorized catalog changes", () => {
  const { frame, detach, mount, host, tenant } = setup();
  detach();
  const leave = mount({ ...tenant });
  expect(host.firstChild).not.toBe(frame);
  expect(frame.isConnected).toBe(false);
  leave();
});

it.each([
  STUDIO_TENANTS_CHANGED,
  "savia:principal-changed",
  "savia:active-tenant-changed",
])("evicts on %s", (event) => {
  const { frame, detach } = setup();
  detach();
  window.dispatchEvent(new Event(event));
  expect(frame.isConnected).toBe(false);
});

it.each([
  "/flows-ui/org/tenant:7/native-flows/123",
  "/flows-ui/org/tenant:8/dashboard",
])("never parks %s", (path) => {
  const { location, frame, detach } = setup();
  location.pathname = path;
  detach();
  expect(frame.isConnected).toBe(false);
});

it("hands one tenant-bound user read to the first authenticated iframe request", async () => {
  const { requestResponse, read, post, detach } = setup();
  expect(requestResponse).toHaveBeenCalledWith(
    "/v1/savia-flows/auth/user?tenant=tenant%3A7",
    expect.objectContaining({ method: "GET", redirect: "manual" }),
  );
  await Promise.resolve();
  read("ignored", { channel: "other" });
  read("first");
  await vi.waitFor(() =>
    expect(
      post.mock.calls.some(
        ([message]) => message.id === "first" && message.status === 200,
      ),
    ).toBe(true),
  );
  expect(requestResponse).toHaveBeenCalledTimes(1);
  read("next");
  expect(requestResponse).toHaveBeenCalledTimes(2);
  detach();
});

it.each([
  STUDIO_TENANTS_CHANGED,
  "savia:principal-changed",
  "savia:identity-changed",
  "savia:session-cleared",
  "savia:active-tenant-changed",
  "pagehide",
])("discards the startup response on %s", async (event) => {
  const { requestResponse, read, detach } = setup();
  await Promise.resolve();
  window.dispatchEvent(new Event(event));
  read("fresh");
  expect(requestResponse).toHaveBeenCalledTimes(2);
  detach();
});

it("expires the initial user read without retaining it on the parked frame", async () => {
  vi.useFakeTimers();
  const { requestResponse, read, detach, mount } = setup();
  await Promise.resolve();
  vi.advanceTimersByTime(5000);
  read("late");
  expect(requestResponse).toHaveBeenCalledTimes(2);
  await vi.runAllTimersAsync();
  detach();
  const leave = mount();
  expect(requestResponse).toHaveBeenCalledTimes(2);
  leave();
});

it("does not reuse failed or conditional reads", async () => {
  const { requestResponse, read, detach } = setup(
    vi.fn(async () => new Response(null, { status: 403 })),
  );
  await Promise.resolve();
  read("retry");
  expect(requestResponse).toHaveBeenCalledTimes(2);
  detach();
  const next = setup();
  await Promise.resolve();
  next.read("custom", {
    headers: [
      ["content-type", "application/json"],
      ["if-none-match", "opaque"],
    ],
  });
  next.read("fresh");
  expect(next.requestResponse).toHaveBeenCalledTimes(3);
  next.detach();
});

it("does not replay a late initial response after the iframe has requested a fresh read", async () => {
  let resolve!: (value: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  const request = vi
    .fn(async () => Response.json({ user: { sub: "fresh" } }))
    .mockReturnValueOnce(pending);
  const { read, detach } = setup(request);
  read("first");
  expect(request).toHaveBeenCalledTimes(2);
  resolve(Response.json({ user: { sub: "late" } }));
  await pending;
  read("second");
  expect(request).toHaveBeenCalledTimes(3);
  detach();
});

function dashboardRequest(org = "tenant:7") {
  return vi.fn(async (url = "") =>
    url.includes("/auth/user")
      ? Response.json({
          user: { sub: "user", name: "Seven", organization: { id: org } },
        })
      : Response.json({ stats: { workflows: 3 } }),
  );
}

const dashboard = { path: "/tenant:7/dashboard" };
it("shares statistics once after the same frame consumes the matching user", async () => {
  const request = dashboardRequest();
  const { read, post, detach } = setup(request);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request).toHaveBeenLastCalledWith(
    "/v1/savia-flows/tenant:7/dashboard?tenant=tenant%3A7",
    expect.objectContaining({ method: "GET" }),
  );
  read("user");
  read("stats", dashboard);
  await vi.waitFor(() =>
    expect(
      post.mock.calls.some(([msg]) => msg.id === "stats" && msg.status === 200),
    ).toBe(true),
  );
  expect(request).toHaveBeenCalledTimes(2);
  read("repeat", dashboard);
  expect(request).toHaveBeenCalledTimes(3);
  detach();
});

it.each(["out of order", "session change", "conditional", "mutation"])(
  "drops startup stats on %s",
  async (reason) => {
    const request = dashboardRequest();
    const { read, detach } = setup(request);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    if (reason !== "out of order") read("user");
    if (reason === "session change")
      window.dispatchEvent(new Event("savia:session-cleared"));
    if (reason === "conditional")
      read("custom", { ...dashboard, headers: [["if-none-match", "opaque"]] });
    if (reason === "mutation")
      read("save", { path: "/tenant:7/workflows", method: "POST" });
    const count = request.mock.calls.length;
    read("stats", dashboard);
    expect(request).toHaveBeenCalledTimes(count + 1);
    detach();
  },
);

it("does not start a dashboard read for a different organization", async () => {
  const request = dashboardRequest("tenant:8");
  const { read, post, detach } = setup(request);
  await Promise.resolve();
  read("user");
  await vi.waitFor(() =>
    expect(post.mock.calls.some(([msg]) => msg.id === "user")).toBe(true),
  );
  expect(request).toHaveBeenCalledTimes(1);
  detach();
});

it("hands off a pending statistics read and lets the frame cancel it", async () => {
  const request = dashboardRequest();
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  request
    .mockResolvedValueOnce(
      Response.json({
        user: { sub: "user", name: "Seven", organization: { id: "tenant:7" } },
      }),
    )
    .mockReturnValueOnce(pending);
  const { read, detach } = setup(request);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const init = (request.mock.calls[1] as unknown as [string, RequestInit])[1];
  read("user");
  read("stats", dashboard);
  expect(request).toHaveBeenCalledTimes(2);
  expect(init.signal?.aborted).toBe(false);
  read("stats", { type: "cancel" });
  expect(init.signal?.aborted).toBe(true);
  resolve(Response.json({}));
  detach();
});

it("retries only statistics when the speculative read fails", async () => {
  const request = dashboardRequest();
  request
    .mockResolvedValueOnce(
      Response.json({
        user: { sub: "user", name: "Seven", organization: { id: "tenant:7" } },
      }),
    )
    .mockRejectedValueOnce(new Error("offline"));
  const { read, detach } = setup(request);
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  read("user");
  expect(request).toHaveBeenCalledTimes(2);
  read("stats", dashboard);
  expect(request).toHaveBeenCalledTimes(3);
  detach();
});
