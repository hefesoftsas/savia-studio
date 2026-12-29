import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useGetIdentity } from "ra-core";
import { ImpersonationBanner } from "./impersonation-banner";
import {
  getPrincipalGeneration,
  getSessionGeneration,
} from "@/auth/session-generation";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import type { AppServices } from "@/app-services";

vi.mock("ra-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ra-core")>();
  return {
    ...actual,
    useGetIdentity: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ImpersonationBanner", () => {
  it("renders nothing when not impersonating", () => {
    vi.mocked(useGetIdentity).mockReturnValue({
      data: {
        id: "admin-1",
        fullName: "Admin",
        email: "admin@example.test",
      },
      isPending: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    const { container } = render(<ImpersonationBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("shows impersonated user and calls DELETE /v1/identity/impersonation on exit", async () => {
    const request = vi.fn().mockResolvedValue({
      data: {
        id: "admin-1",
        kind: "identity-principal",
        attributes: {
          email: "admin@example.test",
          displayName: "Admin",
          isActive: true,
          globalRoles: [],
        },
        relationships: { memberships: [] },
      },
    });
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, hash: "#/studio", reload },
    });

    vi.mocked(useGetIdentity).mockReturnValue({
      data: {
        id: "lawyer-1",
        fullName: "Ana Abogada",
        email: "ana@example.test",
        impersonation: {
          sessionId: "sess-1",
          tenantId: 101,
          expiresAt: "2026-12-28T21:00:00.000Z",
          actor: {
            id: "admin-1",
            email: "admin@example.test",
            displayName: "Savia Admin",
          },
        },
      },
      isPending: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    render(
      <AppServicesProvider
        services={{ apiClient: { request } } as unknown as AppServices}
      >
        <ImpersonationBanner />
      </AppServicesProvider>,
    );

    expect(screen.getByText(/Ana Abogada/)).toBeInTheDocument();
    expect(screen.getByText(/Savia Admin/)).toBeInTheDocument();

    const before = getSessionGeneration();
    const boundary = getPrincipalGeneration();
    const replace = vi.spyOn(window.history, "replaceState");
    fireEvent.click(screen.getByRole("button", { name: /Exit view/i }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/v1/identity/impersonation", {
        method: "DELETE",
      }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(replace).toHaveBeenCalledWith(
      null,
      "",
      window.location.pathname + "#/users",
    );
    expect(replace).toHaveBeenCalledBefore(reload);
    expect(getSessionGeneration()).toBe(before + 1);
    // Remounting React Admin here can initiate a second OAuth authorization.
    expect(getPrincipalGeneration()).toBe(boundary);
  });

  it("rechecks an idle impersonation at its server expiry", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
    vi.mocked(useGetIdentity).mockReturnValue({
      data: {
        id: "member",
        fullName: "Member",
        impersonation: {
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
          actor: { displayName: "Admin" },
        },
      },
    } as never);
    render(<ImpersonationBanner />);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("rechecks the owner when history restores a cached workspace", () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
    vi.mocked(useGetIdentity).mockReturnValue({
      data: { id: "member" },
    } as never);
    render(<ImpersonationBanner />);
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: false }),
    );
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads when another tab broadcasts an impersonation change", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
    vi.mocked(useGetIdentity).mockReturnValue({
      data: {
        id: "admin-1",
        fullName: "Admin",
        email: "admin@example.test",
      },
      isPending: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    render(<ImpersonationBanner />);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "savia:impersonation-changed",
        newValue: "12345",
      }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});
