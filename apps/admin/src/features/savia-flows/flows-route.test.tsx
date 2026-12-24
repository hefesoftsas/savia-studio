import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { AppServices } from "@/app-services";
import { beginLogout } from "@/auth/logout-progress";
import { FlowsRoute } from "./flows-route";

const gate = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    ready,
    release,
    requested: vi.fn(),
    access: { isPending: true, canAccess: true },
  };
});
vi.mock("ra-core", async (original) => ({
  ...(await original<typeof import("ra-core")>()),
  useCanAccess: () => gate.access,
}));
vi.mock("./savia-flows-page", async (original) => {
  gate.requested();
  await gate.ready;
  return original<typeof import("./savia-flows-page")>();
});

afterEach(() => {
  gate.release();
  cleanup();
  vi.unstubAllEnvs();
});

it("starts a single authorized catalog read before the host finishes loading", async () => {
  const get = vi.fn().mockResolvedValue({ data: [] });
  const services = { apiClient: { get } } as unknown as AppServices;
  const view = () => (
    <MemoryRouter initialEntries={["/savia-flows?tenantId=18"]}>
      <FlowsRoute services={services} />
    </MemoryRouter>
  );
  const { rerender, container } = render(view());
  await waitFor(() => expect(gate.requested).toHaveBeenCalledOnce());
  expect(get).not.toHaveBeenCalled();
  gate.access = { isPending: false, canAccess: false };
  rerender(view());
  expect(get).not.toHaveBeenCalled();
  vi.stubEnv("VITE_SAVIA_FLOWS_DISABLED", "true");
  gate.access = { isPending: false, canAccess: true };
  rerender(view());
  expect(get).not.toHaveBeenCalled();
  let finish!: () => void;
  act(() => {
    finish = beginLogout();
  });
  try {
    vi.stubEnv("VITE_SAVIA_FLOWS_DISABLED", "false");
    rerender(view());
    expect(get).not.toHaveBeenCalled();
  } finally {
    act(() => finish());
  }
  expect(get).toHaveBeenCalledExactlyOnceWith("/v1/tenant-workspaces");
  expect(container.querySelector("iframe")).toBeNull();
  await act(async () => {
    gate.release();
    await import("./savia-flows-page");
  });
  await waitFor(() =>
    expect(container.querySelector('p[role="status"]')).toBeTruthy(),
  );
  expect(get).toHaveBeenCalledTimes(1);
});

it.each([
  ["es", "es"],
  ["pt-BR", "pt"],
  ["en", "en"],
])(
  "forwards the workspace language %s to Flows",
  async (language, expected) => {
    gate.release();
    const { readSaviaFlowsTheme } = await import("./savia-flows-page");
    const root = document.documentElement;
    const original = root.lang;
    try {
      root.lang = language;
      expect(readSaviaFlowsTheme().locale).toBe(expected);
    } finally {
      root.lang = original;
    }
  },
);
