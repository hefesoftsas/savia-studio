// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LocalWorkspace } from "@/local-data/workspaces";
import { CustomPluginFrame } from "../custom-plugin-frame";
import { clearOfflineStoreScreens } from "../offline-store-screen";
import { setStudioRuntime } from "../runtime";

const connection = vi.hoisted(() => ({ online: true }));
vi.mock("@/offline/use-online-status", () => ({
  useOnlineStatus: () => connection.online,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  connection.online = true;
  setStudioRuntime({ embedded: false });
});

function setup() {
  const saved = new Map<string, Response>();
  const cache = {
    keys: async () => [...saved.keys()],
    put: vi.fn(async (key: string, value: Response) => {
      saved.set(key, value);
    }),
    match: async (key: string) => saved.get(key)?.clone(),
    delete: async (key: string) => saved.delete(key),
  };
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("caches", {
    open: async () => cache,
    delete: async () => saved.clear(),
  });
  const html = "<!doctype html><title>Offline records fixture</title>";
  const transport = vi.fn(async () => Response.json({ data: { html } }));
  const lease = vi.fn(async () => true);
  const read = vi.fn(async () => Response.json({ data: [{ id: "own-record" }] }));
  const workspace = {
    scope: "tenant/workspace scope",
    canOpenOfflineScreen: lease,
    offlineScreenTransport: read,
    store: {
      status: async () => ({ pending: 0, conflicts: 0, errors: 0 }),
      subscribeQueryChanges: () => () => {},
      subscribe: () => () => {},
    },
  } as unknown as LocalWorkspace;
  const runtime = {
    embedded: true,
    localWorkspace: workspace,
    apiBasePath: "/workspace",
    pluginTransport: transport,
  };
  const fixture = (version = "1.0.31") => (
    <CustomPluginFrame
      pluginId="custom.offline-records"
      installationVersion={version}
      title="Offline records"
      screen={{ object: "case_records", view: "records" }}
      offlineScreen
    />
  );
  const open = (version?: string) => render(fixture(version));
  return { open, fixture, html, cache, transport, lease, read, runtime };
}

it("reopens the visited package after remount and limits the frame to replica reads", async () => {
  const { open, fixture, html, cache, transport, lease, read, runtime } =
    setup();
  setStudioRuntime(runtime);
  const first = open();
  await waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1));
  expect(transport).toHaveBeenCalledWith(
    expect.stringMatching(
      /^\/api\/plugin-store\/custom\.offline-records\/shell\?.*offline=1&version=1\.0\.31$/,
    ),
    expect.anything(),
  );
  first.unmount();
  transport.mockClear();
  connection.online = false;
  const cached = open();
  await waitFor(() =>
    expect(screen.getByTitle("Offline records").getAttribute("srcdoc")).toBe(
      html,
    ),
  );
  expect(lease).toHaveBeenCalledWith("case_records");
  const frame = screen.getByTitle<HTMLIFrameElement>("Offline records");
  expect(frame.getAttribute("src")).toBeNull();
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-downloads");
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  for (const [id, path, method, consistency] of [
    ["server", "/records/case_records", "GET", undefined],
    ["read", "/records/case_records", "GET", "local-first"],
    ["write", "/records/case_records", "POST", "local-first"],
    ["file", "/file/secret/download", "GET", "local-first"],
  ]) {
    fireEvent(
      window,
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: {
          ns: "savia-plugin",
          type: "request",
          id,
          path,
          method,
          consistency,
        },
      }),
    );
  }
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "read",
        ok: true,
        data: { data: [{ id: "own-record" }] },
      }),
      "*",
    ),
  );
  for (const id of ["server", "write", "file"]) {
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ id, ok: false, errorCode: "network_error" }),
      "*",
    );
  }
  expect(read).toHaveBeenCalledTimes(1);
  expect(transport).not.toHaveBeenCalled();
  fireEvent(
    window,
    new MessageEvent("message", {
      source: frame.contentWindow,
      data: { ns: "savia-plugin", type: "ready" },
    }),
  );
  connection.online = true;
  cached.rerender(fixture());
  expect(frame.isConnected).toBe(false);
  expect(screen.getByTitle("Offline records").getAttribute("srcdoc")).toBeNull();
});

it("refuses saved packages after a version, workspace or authorization change", async () => {
  const { open, cache, lease, runtime } = setup();
  setStudioRuntime(runtime);
  const first = open();
  await waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1));
  first.unmount();
  connection.online = false;
  const missing = /Open this screen online before using it offline/;
  const updated = open("1.0.32");
  await screen.findByText(missing);
  updated.unmount();

  setStudioRuntime({
    ...runtime,
    localWorkspace: { ...runtime.localWorkspace, scope: "other principal" },
  });
  const other = open();
  await screen.findByText(missing);
  other.unmount();

  setStudioRuntime(runtime);
  lease.mockResolvedValue(false);
  const revoked = open();
  await screen.findByText(missing);
  revoked.unmount();

  await clearOfflineStoreScreens();
  lease.mockResolvedValue(true);
  open();
  await screen.findByText(missing);
});

it("keeps a ready network frame during an authorized outage while blocking writes", async () => {
  const { open, fixture, cache, lease, transport, runtime } = setup();
  setStudioRuntime(runtime);
  const view = open();
  await waitFor(() => expect(cache.put).toHaveBeenCalledTimes(1));
  const frame = screen.getByTitle<HTMLIFrameElement>("Offline records");
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  const message = (data: object) =>
    fireEvent(
      window,
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: { ns: "savia-plugin", ...data },
      }),
    );
  message({ type: "ready" });
  transport.mockClear();
  connection.online = false;
  view.rerender(fixture());
  expect(frame.hasAttribute("inert")).toBe(true);
  await waitFor(() => expect(lease).toHaveBeenCalledWith("case_records"));
  await waitFor(() => expect(frame.hasAttribute("inert")).toBe(false));
  expect(screen.getByTitle("Offline records")).toBe(frame);
  expect(frame.getAttribute("srcdoc")).toBeNull();
  message({
    type: "request",
    id: "offline-write",
    path: "/records/case_records",
    method: "POST",
  });
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "offline-write",
      ok: false,
      errorCode: "network_error",
    }),
    "*",
  );
  expect(transport).not.toHaveBeenCalled();
  connection.online = true;
  view.rerender(fixture());
  expect(screen.getByTitle("Offline records")).toBe(frame);
  lease.mockResolvedValue(false);
  connection.online = false;
  view.rerender(fixture());
  await screen.findByText(/Open this screen online before using it offline/);
  expect(frame.isConnected).toBe(false);
});
