import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import type { PersonalIntegrationConnection } from "@/api/personal-integrations-client";
import { rotateSessionScope } from "@/auth/session-scope";
import { usePersonalConnectionAction } from "./use-personal-connection-action";

vi.mock("@/i18n/core", () => ({
  useMessages: () => (key: string) => key,
}));

const connection: PersonalIntegrationConnection = {
  id: "saved",
  provider: "github",
  status: "connected",
  externalAccountLabel: null,
  scopes: [],
  lastValidatedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fixture() {
  let onEvent: ((event: unknown) => void | Promise<void>) | undefined;
  const close = vi.fn();
  const openConnectUI = vi.fn(
    (options: { onEvent(event: unknown): void | Promise<void> }) => {
      onEvent = options.onEvent;
      return { close };
    },
  );
  const client = {
    createConnectSession: vi.fn(async () => ({
      token: "secret",
      connectUrl: "https://connect.example",
      apiUrl: "https://api.example",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    })),
    complete: vi.fn(async () => connection),
    disconnect: vi.fn(async () => {}),
  };
  const onCommitted = vi.fn();
  const nangoFactory = () => ({ openConnectUI });
  return {
    client,
    onCommitted,
    nangoFactory,
    openConnectUI,
    close,
    emit: (event: unknown) => {
      void onEvent?.(event);
    },
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("personal connection actions", () => {
  it("accepts a synchronous SDK event and uses the latest commit callback", async () => {
    const f = fixture();
    const completion = deferred<PersonalIntegrationConnection>();
    f.client.complete.mockReturnValueOnce(completion.promise);
    const close = vi.fn();
    const nangoFactory = () => ({
      openConnectUI: ({
        onEvent,
      }: {
        onEvent(event: unknown): void | Promise<void>;
      }) => {
        onEvent({ type: "connect", payload: { connectionId: "sync" } });
        onEvent({ type: "close" });
        return { close };
      },
    });
    const nextCommit = vi.fn();
    const { result, rerender } = renderHook(
      ({ onCommitted }) =>
        usePersonalConnectionAction({
          ...f,
          nangoFactory,
          enabled: true,
          onCommitted,
        }),
      { initialProps: { onCommitted: f.onCommitted } },
    );
    await act(async () => result.current.begin("github"));
    rerender({ onCommitted: nextCommit });
    await act(async () => completion.resolve(connection));
    expect(f.client.complete).toHaveBeenCalledExactlyOnceWith("github", "sync");
    expect(f.onCommitted).not.toHaveBeenCalled();
    expect(nextCommit).toHaveBeenCalledExactlyOnceWith("github", connection);
    expect(close).toHaveBeenCalledOnce();
  });

  it("locks synchronously, completes once, and ignores close after connect", async () => {
    const f = fixture();
    const completion = deferred<PersonalIntegrationConnection>();
    f.client.complete.mockReturnValue(completion.promise);
    const { result } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => {
      result.current.begin("github", "reconnect_required");
      result.current.begin("jira");
    });
    expect(f.client.createConnectSession).toHaveBeenCalledTimes(1);
    expect(f.client.createConnectSession).toHaveBeenCalledWith("github", true);
    expect(f.openConnectUI).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionToken: "secret",
        baseURL: "https://connect.example",
        apiURL: "https://api.example",
      }),
    );
    act(() => {
      f.emit({ type: "connect", payload: { connectionId: "opaque" } });
      f.emit({ type: "connect", payload: { connectionId: "replay" } });
      f.emit({ type: "close" });
      f.emit({ type: "error" });
    });
    expect(f.client.complete).toHaveBeenCalledTimes(1);
    expect(f.client.complete).toHaveBeenCalledWith("github", "opaque");
    expect(result.current.actionProvider).toBe("github");
    await act(async () => completion.resolve(connection));
    expect(f.onCommitted).toHaveBeenCalledExactlyOnceWith("github", connection);
    expect(result.current.feedback).toBe(
      "La cuenta quedó conectada de forma segura.",
    );
    expect(result.current.actionProvider).toBeUndefined();
    expect(f.close).toHaveBeenCalledOnce();
    act(() => f.emit({ type: "connect", payload: { connectionId: "late" } }));
    expect(f.client.complete).toHaveBeenCalledOnce();
  });

  it("ignores events after close and rejects missing IDs without exposing errors", async () => {
    const f = fixture();
    const { result } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => result.current.begin("github"));
    act(() => f.emit({ type: "close" }));
    expect(result.current.feedback).toBe(
      "La ventana de conexión se cerró sin cambios.",
    );
    act(() => f.emit({ type: "connect", payload: { connectionId: "late" } }));
    expect(f.client.complete).not.toHaveBeenCalled();
    await act(async () => result.current.begin("github"));
    act(() => f.emit({ type: "connect", payload: { connectionId: " " } }));
    expect(result.current.feedback).toBe(
      "Nango no informó una conexión válida.",
    );
    expect(f.client.complete).not.toHaveBeenCalled();
    await act(async () => result.current.begin("github"));
    act(() => f.emit({ type: "error", payload: { errorMessage: "secret" } }));
    expect(result.current.feedback).toBe(
      "No fue posible completar la autorización de la cuenta.",
    );
  });

  it("disables pending work on tab exit and ignores late session and completion results", async () => {
    const f = fixture();
    const session =
      deferred<Awaited<ReturnType<typeof f.client.createConnectSession>>>();
    f.client.createConnectSession.mockReturnValueOnce(session.promise);
    const { result, rerender } = renderHook(
      ({ enabled }) => usePersonalConnectionAction({ ...f, enabled }),
      { initialProps: { enabled: true } },
    );
    act(() => {
      void result.current.begin("github");
    });
    rerender({ enabled: false });
    await act(async () =>
      session.resolve({
        token: "old",
        connectUrl: "",
        apiUrl: "",
        expiresAt: "",
      }),
    );
    expect(f.openConnectUI).not.toHaveBeenCalled();
    expect(result.current.actionProvider).toBeUndefined();
    rerender({ enabled: true });
    const completion = deferred<PersonalIntegrationConnection>();
    f.client.complete.mockReturnValueOnce(completion.promise);
    await act(async () => result.current.begin("github"));
    act(() => f.emit({ type: "connect", payload: { connectionId: "id" } }));
    rerender({ enabled: false });
    await act(async () => completion.resolve(connection));
    expect(f.onCommitted).not.toHaveBeenCalled();
    expect(f.close).toHaveBeenCalledOnce();
  });

  it("closes on logout and unmount, and blocks stale callbacks and begins", async () => {
    const f = fixture();
    const { result, unmount } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => result.current.begin("github"));
    act(() => rotateSessionScope("logout"));
    expect(f.close).toHaveBeenCalledOnce();
    act(() => {
      f.emit({ type: "connect", payload: { connectionId: "old" } });
      result.current.begin("jira");
    });
    expect(f.client.complete).not.toHaveBeenCalled();
    expect(f.client.createConnectSession).toHaveBeenCalledOnce();
    unmount();

    const next = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => next.result.current.begin("github"));
    next.unmount();
    expect(f.close).toHaveBeenCalledTimes(2);
    act(() =>
      f.emit({ type: "connect", payload: { connectionId: "unmounted" } }),
    );
    expect(f.client.complete).not.toHaveBeenCalled();
  });

  it("returns confirmed disconnects and translates failures without exposing details", async () => {
    const f = fixture();
    const { result } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => result.current.begin("github", "connected"));
    expect(f.client.disconnect).toHaveBeenCalledWith("github");
    expect(f.onCommitted).toHaveBeenCalledWith("github", null);
    expect(result.current.feedback).toBe("La cuenta quedó desconectada.");
    f.client.disconnect.mockRejectedValueOnce(new Error("secret"));
    await act(async () => result.current.begin("github", "connected"));
    expect(result.current.feedback).toBe(
      "Ocurrió un error inesperado al gestionar la integración.",
    );
    f.client.disconnect.mockRejectedValueOnce(
      new ApiClientError(503, "MAINTENANCE", "secret"),
    );
    await act(async () => result.current.begin("github", "connected"));
    expect(result.current.feedback).toBe(
      "Savia está en mantenimiento. Inténtalo de nuevo en unos minutos.",
    );
    expect(f.onCommitted).toHaveBeenCalledOnce();
  });

  it("does not open an authorization window with an expired session", async () => {
    const f = fixture();
    f.client.createConnectSession.mockResolvedValueOnce({
      token: "expired",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      connectUrl: "",
      apiUrl: "",
    });
    const { result } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => result.current.begin("github"));
    expect(f.openConnectUI).not.toHaveBeenCalled();
    expect(result.current.actionProvider).toBeUndefined();
    expect(result.current.feedback).toMatch(/caducó/);
    expect(f.onCommitted).not.toHaveBeenCalled();
  });

  it("expires an abandoned UI and ignores later events", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.client.createConnectSession.mockResolvedValueOnce({
      token: "token",
      connectUrl: "",
      apiUrl: "",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    });
    const { result } = renderHook(() =>
      usePersonalConnectionAction({ ...f, enabled: true }),
    );
    await act(async () => result.current.begin("github"));
    act(() => vi.advanceTimersByTime(30_000));
    expect(result.current.actionProvider).toBeUndefined();
    expect(f.close).toHaveBeenCalledOnce();
    act(() => f.emit({ type: "connect", payload: { connectionId: "late" } }));
    expect(f.client.complete).not.toHaveBeenCalled();
  });
});
