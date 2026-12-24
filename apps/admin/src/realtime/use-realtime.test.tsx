import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import { useRealtimeTopics } from "./use-realtime";
import { rotateSessionScope } from "@/auth/session-scope";
import { beginLogout } from "@/auth/logout-progress";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static OPEN = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event?: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  sent: string[] = [];
  url: string;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.onclose?.();
  }
}

function servicesWith(post: ReturnType<typeof vi.fn>) {
  return { apiClient: { post } } as never;
}

function Probe({
  onEvent,
  onConnected,
}: {
  onEvent?: (event: { topic: string; type: string }) => void;
  onConnected?: () => void;
}) {
  const { status, lastEvent } = useRealtimeTopics({
    topics: ["users"],
    onEvent: onEvent as never,
    onConnected,
  });
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="last">{lastEvent ? lastEvent.type : "none"}</span>
    </div>
  );
}

afterEach(() => {
  cleanup();
  MockWebSocket.instances = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("useRealtimeTopics", () => {
  it("does not request tickets when the host cannot upgrade WebSockets", async () => {
    vi.stubEnv("VITE_SAVIA_REALTIME_DISABLED", "true");
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi.fn();
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe />
      </AppServicesProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status")).toHaveTextContent("unavailable"),
    );
    expect(post).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("keeps an idle realtime socket quiet", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi
      .fn()
      .mockResolvedValue({ data: { room: "platform", ticket: "ticket" } });
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe />
      </AppServicesProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const socket = MockWebSocket.instances[0];
    await act(async () => {
      socket.onopen?.();
      socket.onmessage?.({ data: JSON.stringify({ v: 1, type: "connected" }) });
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(socket.sent).toEqual([]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("status")).toHaveTextContent("live");
  });

  it("connects with a ticket and forwards change events", async () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi.fn().mockResolvedValue({
      data: {
        room: "platform",
        ticket: "ticket-1",
        topics: ["users"],
        expiresAt: new Date(Date.now() + 15000).toISOString(),
      },
    });
    const onConnected = vi.fn();
    const onEvent = vi.fn();
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe onEvent={onEvent} onConnected={onConnected} />
      </AppServicesProvider>,
    );

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/v1/realtime/ticket",
        { topics: ["users"] },
        { signal: expect.any(AbortSignal) },
      ),
    );
    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });
    const socket = MockWebSocket.instances[0];
    expect(socket.url).toContain("/v1/realtime/subscribe?room=platform");
    expect(socket.url).toContain("ticket=ticket-1");

    await act(async () => {
      socket.onopen?.();
      socket.onmessage?.({
        data: JSON.stringify({ v: 1, type: "connected" }),
      });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("live");
    expect(onConnected).toHaveBeenCalledTimes(1);

    await act(async () => {
      socket.onmessage?.({
        data: JSON.stringify({ v: 1, topic: "users", type: "created" }),
      });
    });
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ topic: "users", type: "created" }),
    );
    expect(screen.getByTestId("last")).toHaveTextContent("created");
  });

  it("ignores events for other topics and malformed payloads", async () => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi.fn().mockResolvedValue({
      data: {
        room: "platform",
        ticket: "ticket-1",
        topics: ["users"],
        expiresAt: new Date(Date.now() + 15000).toISOString(),
      },
    });
    const onEvent = vi.fn();
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe onEvent={onEvent} />
      </AppServicesProvider>,
    );

    await waitFor(() => {
      expect(MockWebSocket.instances).toHaveLength(1);
    });
    const socket = MockWebSocket.instances[0];
    await act(async () => {
      socket.onopen?.();
      socket.onmessage?.({
        data: JSON.stringify({ v: 1, type: "connected" }),
      });
      socket.onmessage?.({
        data: JSON.stringify({ v: 1, topic: "tenants", type: "created" }),
      });
      socket.onmessage?.({ data: "not-json" });
    });
    expect(onEvent).not.toHaveBeenCalled();
    expect(screen.getByTestId("last")).toHaveTextContent("none");
  });

  it("backs off repeated short-lived connections instead of resetting on open", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi
      .fn()
      .mockResolvedValue({ data: { room: "platform", ticket: "ticket" } });
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe />
      </AppServicesProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      MockWebSocket.instances[0].onopen?.();
      MockWebSocket.instances[0].close();
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(MockWebSocket.instances).toHaveLength(2);
    await act(async () => {
      MockWebSocket.instances[1].onopen?.();
      MockWebSocket.instances[1].close();
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(MockWebSocket.instances).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(MockWebSocket.instances).toHaveLength(3);
  });

  it("waits at least Retry-After on capacity errors", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const post = vi.fn().mockRejectedValue({ status: 429 });
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe />
      </AppServicesProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_999);
    });
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["principal", 60_000, 64_500],
    ["principal", 90_000, 90_000],
    ["principal", undefined, 114_000],
    ["room", 60_000, 114_000],
  ] as const)(
    "bounds jitter only for explicit principal deadlines (scope %s, delay %s)",
    async (scope, delay, retryMs) => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0.9);
      vi.stubGlobal("WebSocket", MockWebSocket);
      const post = vi
        .fn()
        .mockRejectedValueOnce({
          status: 429,
          code: "REALTIME_LIMIT",
          details: { error: { scope } },
          retryAt: delay === undefined ? undefined : Date.now() + delay,
        })
        .mockResolvedValue({ data: { room: "platform", ticket: "fresh" } });
      render(
        <AppServicesProvider services={servicesWith(post)}>
          <Probe />
        </AppServicesProvider>,
      );
      await act(async () => vi.advanceTimersByTimeAsync(retryMs - 1));
      expect(post).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(post).toHaveBeenCalledTimes(2);
      expect(MockWebSocket.instances).toHaveLength(1);
    },
  );

  it("stops retrying permanent authorization failures", async () => {
    vi.useFakeTimers();
    const post = vi.fn().mockRejectedValue({ status: 403 });
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <Probe />
      </AppServicesProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(screen.getByTestId("status")).toHaveTextContent("unavailable");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("degrades without crashing outside AppServicesProvider", () => {
    function BareProbe() {
      const { status } = useRealtimeTopics({ topics: ["records"] });
      return <span data-testid="bare-status">{status}</span>;
    }
    render(<BareProbe />);
    expect(screen.getByTestId("bare-status")).toHaveTextContent("unavailable");
  });
});

describe("Realtime availability", () => {
  it("treats realtime-unavailable (503) as offline instead of retrying", async () => {
    vi.useFakeTimers();
    const post = vi.fn().mockRejectedValue({ status: 503 });
    function UnavailableProbe() {
      const { status } = useRealtimeTopics({ topics: ["users"] });
      return <span data-testid="unavailable-status">{status}</span>;
    }
    render(
      <AppServicesProvider services={servicesWith(post)}>
        <UnavailableProbe />
      </AppServicesProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("unavailable-status")).toHaveTextContent(
      "unavailable",
    );
    expect(post).toHaveBeenCalledTimes(1);
  });
});

it("refreshes after reconnecting to recover missed changes", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi.fn().mockResolvedValue({
    data: { room: "platform", ticket: "ticket", topics: ["users"] },
  });
  const connected = vi.fn();
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe onConnected={connected} />
    </AppServicesProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const first = MockWebSocket.instances[0];
  await act(async () => {
    first.onmessage?.({ data: JSON.stringify({ type: "connected" }) });
    first.onmessage?.({ data: JSON.stringify({ type: "connected" }) });
  });
  expect(connected).toHaveBeenCalledTimes(1);
  await act(async () => {
    first.onclose?.();
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(MockWebSocket.instances).toHaveLength(2);
  await act(async () => {
    MockWebSocket.instances[1].onmessage?.({
      data: JSON.stringify({ type: "connected" }),
    });
  });
  expect(connected).toHaveBeenCalledTimes(2);
});

it("shares one room socket across components and filters their topics", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockResolvedValue({ data: { room: "principal:self", ticket: "shared" } });
  const account = vi.fn();
  const notifications = vi.fn();
  const personalIntegrations = vi.fn();
  const assistantThreads = vi.fn();
  const requestPages = vi.fn();
  function Subscriber({
    topic,
    listener,
  }: {
    topic: string;
    listener: () => void;
  }) {
    useRealtimeTopics({ topics: [topic], onEvent: listener });
    return null;
  }
  const services = servicesWith(post);
  const { rerender, unmount } = render(
    <AppServicesProvider services={services}>
      <Subscriber topic="account" listener={account} />
      <Subscriber topic="notifications" listener={notifications} />
      <Subscriber topic="assistant-threads" listener={assistantThreads} />
      <Subscriber topic="request-pages" listener={requestPages} />
    </AppServicesProvider>,
  );
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    "/v1/realtime/ticket",
    {
      topics: [
        "account",
        "assistant-threads",
        "notifications",
        "personal-integrations",
        "request-pages",
      ],
    },
    { signal: expect.any(AbortSignal) },
  );
  const first = MockWebSocket.instances[0];
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "account", type: "updated" }),
    }),
  );
  expect(account).toHaveBeenCalledOnce();
  expect(notifications).not.toHaveBeenCalled();
  expect(assistantThreads).not.toHaveBeenCalled();
  rerender(
    <AppServicesProvider services={services}>
      <Subscriber topic="account" listener={account} />
      <Subscriber topic="notifications" listener={notifications} />
      <Subscriber
        topic="personal-integrations"
        listener={personalIntegrations}
      />
      <Subscriber topic="assistant-threads" listener={assistantThreads} />
      <Subscriber topic="request-pages" listener={requestPages} />
    </AppServicesProvider>,
  );
  await act(async () => Promise.resolve());
  expect(post).toHaveBeenCalledTimes(1);
  expect(MockWebSocket.instances).toHaveLength(1);
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "notifications", type: "updated" }),
    }),
  );
  expect(notifications).toHaveBeenCalledOnce();
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "personal-integrations", type: "updated" }),
    }),
  );
  expect(personalIntegrations).toHaveBeenCalledOnce();
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "assistant-threads", type: "updated" }),
    }),
  );
  expect(assistantThreads).toHaveBeenCalledOnce();
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "request-pages", type: "updated" }),
    }),
  );
  expect(requestPages).toHaveBeenCalledOnce();
  expect(account).toHaveBeenCalledOnce();
  expect(notifications).toHaveBeenCalledOnce();
  rerender(
    <AppServicesProvider services={services}>
      <Subscriber topic="account" listener={account} />
      <Subscriber topic="notifications" listener={notifications} />
      <Subscriber topic="assistant-threads" listener={assistantThreads} />
      <Subscriber topic="request-pages" listener={requestPages} />
    </AppServicesProvider>,
  );
  await act(async () => Promise.resolve());
  expect(post).toHaveBeenCalledTimes(1);
  expect(MockWebSocket.instances).toHaveLength(1);
  await act(async () =>
    first.onmessage?.({
      data: JSON.stringify({ topic: "personal-integrations", type: "updated" }),
    }),
  );
  expect(personalIntegrations).toHaveBeenCalledOnce();
  expect(account).toHaveBeenCalledOnce();
  expect(notifications).toHaveBeenCalledOnce();
  unmount();
});

it("does not share tickets between tenants or between tenant and personal rooms", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockResolvedValue({ data: { room: "room", ticket: "ticket" } });
  function Subscriber({
    tenantId,
    topic,
  }: {
    tenantId?: number;
    topic: string;
  }) {
    useRealtimeTopics({ topics: [topic], tenantId });
    return null;
  }
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Subscriber tenantId={1} topic="records" />
      <Subscriber tenantId={2} topic="records" />
      <Subscriber topic="account" />
    </AppServicesProvider>,
  );
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
  expect(post.mock.calls.map((call) => call[1])).toEqual(
    expect.arrayContaining([
      { topics: ["records"], tenantId: 1 },
      { topics: ["records"], tenantId: 2 },
      {
        topics: [
          "account",
          "assistant-threads",
          "notifications",
          "personal-integrations",
          "request-pages",
        ],
      },
    ]),
  );
});

it("disconnects pooled sockets when the authenticated session is cleared", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockResolvedValue({ data: { room: "platform", ticket: "ticket" } });
  const onEvent = vi.fn();
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe onEvent={onEvent} />
    </AppServicesProvider>,
  );
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
  const socket = MockWebSocket.instances[0];
  await act(async () =>
    window.dispatchEvent(new Event("savia:session-cleared")),
  );
  expect(screen.getByTestId("status")).toHaveTextContent("unavailable");
  await act(async () =>
    socket.onmessage?.({
      data: JSON.stringify({ topic: "users", type: "updated" }),
    }),
  );
  expect(onEvent).not.toHaveBeenCalled();
});

it("cancels pending realtime tickets and does not reconnect during logout", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const ticket = { data: { room: "platform", ticket: "old-ticket" } };
  let finishTicket!: (result: typeof ticket) => void;
  let signal: AbortSignal | undefined;
  const post = vi.fn((_path, _body, init?: RequestInit) => {
    signal ??= init?.signal ?? undefined;
    return new Promise<typeof ticket>((resolve) => {
      finishTicket = resolve;
    });
  });
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe />
    </AppServicesProvider>,
  );
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  let finishLogout!: () => void;
  try {
    await act(async () => {
      finishLogout = beginLogout();
    });
    expect(screen.getByTestId("status")).toHaveTextContent("unavailable");
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      finishTicket(ticket);
      rotateSessionScope("logout");
    });
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(post).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    finishLogout?.();
  }
});

it("labels topic replacement separately from recovery for existing subscribers", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi.fn().mockResolvedValue({
    data: {
      room: "platform",
      ticket: "ticket",
      topics: ["users", "tenants"],
      expiresAt: "future",
    },
  });
  const services = servicesWith(post);
  const connected = vi.fn();
  function TopicProbe({
    topics,
    onConnected,
  }: {
    topics: string[];
    onConnected?: (reason: string) => void;
  }) {
    useRealtimeTopics({ topics, onConnected });
    return null;
  }
  function View({ extra }: { extra: boolean }) {
    return (
      <AppServicesProvider services={services}>
        <TopicProbe topics={["users"]} onConnected={connected} />
        {extra ? <TopicProbe topics={["tenants"]} /> : null}
      </AppServicesProvider>
    );
  }
  const { rerender } = render(<View extra={false} />);
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
  await act(async () => {
    MockWebSocket.instances[0].onmessage?.({
      data: JSON.stringify({ type: "connected" }),
    });
  });
  expect(connected).toHaveBeenLastCalledWith("initial");
  rerender(<View extra />);
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
  await act(async () => {
    MockWebSocket.instances[1].onmessage?.({
      data: JSON.stringify({ type: "connected" }),
    });
  });
  expect(connected).toHaveBeenLastCalledWith("subscription-change");
});

it("replaces pooled sockets and ignores old hints when the principal changes", async () => {
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockResolvedValue({ data: { room: "platform", ticket: "ticket" } });
  const onEvent = vi.fn();
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe onEvent={onEvent} />
    </AppServicesProvider>,
  );
  await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
  const old = MockWebSocket.instances[0];
  await act(async () => {
    rotateSessionScope("principal-change");
  });
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  await act(async () => {
    old.onmessage?.({
      data: JSON.stringify({ topic: "users", type: "updated" }),
    });
  });
  expect(onEvent).not.toHaveBeenCalled();
});

it("preserves the ticket retry deadline across route changes only within the same room", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockRejectedValueOnce({ status: 429, retryAt: Date.now() + 75_000 })
    .mockResolvedValue({ data: { room: "tenant:1", ticket: "fresh" } });
  const services = servicesWith(post);
  function Room({ tenantId, topic }: { tenantId: number; topic: string }) {
    useRealtimeTopics({ tenantId, topics: [topic] });
    return null;
  }
  const view = (tenantId: number, topic: string) => (
    <AppServicesProvider services={services}>
      <Room tenantId={tenantId} topic={topic} />
    </AppServicesProvider>
  );
  const { rerender } = render(view(1, "records"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(post).toHaveBeenCalledOnce();
  rerender(view(2, "records"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(post).toHaveBeenCalledTimes(2);
  rerender(view(1, "studio"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(73999);
  });
  expect(post).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(post).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenLastCalledWith(
    "/v1/realtime/ticket",
    { tenantId: 1, topics: ["studio"] },
    expect.anything(),
  );
});

it.each([
  ["REALTIME_LIMIT", "principal", true],
  ["REALTIME_LIMIT", undefined, false],
  ["REALTIME_LIMIT", "room", false],
  ["OTHER_LIMIT", "principal", false],
] as const)(
  "shares a ticket cooldown only for an explicit principal limit (%s, %s)",
  async (code, scope, shared) => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockWebSocket);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: { code, scope, message: "Limited" } },
          { status: 429, headers: { "Retry-After": "75" } },
        ),
      )
      .mockImplementation(async () =>
        Response.json({ data: { room: "tenant:42", ticket: "new" } }),
      );
    const apiClient = new ApiClient({
      baseUrl: "https://savia.test",
      tokenSource: { getAccessToken: async () => "test" },
      fetcher,
    });
    function Topic({ topic }: { topic: string }) {
      useRealtimeTopics({ topics: [topic], tenantId: 42 });
      return null;
    }
    const view = (topic: string) => (
      <AppServicesProvider services={{ apiClient } as never}>
        <Topic topic={topic} />
      </AppServicesProvider>
    );
    const { rerender } = render(view("notifications"));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(fetcher).toHaveBeenCalledOnce();
    rerender(view("records"));
    await act(async () => vi.advanceTimersByTimeAsync(74999));
    expect(fetcher).toHaveBeenCalledTimes(shared ? 1 : 2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      topics: ["records"],
      tenantId: 42,
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  },
);

it("a concurrent shorter principal limit cannot shorten the longest deadline", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", MockWebSocket);
  const limited = (delay: number) => ({
    status: 429,
    code: "REALTIME_LIMIT",
    details: { error: { scope: "principal" } },
    retryAt: Date.now() + delay,
  });
  const post = vi
    .fn()
    .mockRejectedValueOnce(limited(100000))
    .mockRejectedValueOnce(limited(60000))
    .mockResolvedValue({ data: { room: "platform", ticket: "new" } });
  const services = servicesWith(post);
  function Pair() {
    useRealtimeTopics({ topics: ["notifications"] });
    useRealtimeTopics({ topics: ["records"], tenantId: 42 });
    return null;
  }
  const { rerender } = render(
    <AppServicesProvider services={services}>
      <Pair />
    </AppServicesProvider>,
  );
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(post).toHaveBeenCalledTimes(2);
  rerender(
    <AppServicesProvider services={services}>
      <Probe />
    </AppServicesProvider>,
  );
  await act(async () => vi.advanceTimersByTimeAsync(99999));
  expect(post).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(post).toHaveBeenCalledTimes(3);
});

it("does not apply another principal's ticket cooldown or retry after disposal", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockRejectedValueOnce({
      status: 429,
      code: "REALTIME_LIMIT",
      details: { error: { scope: "principal" } },
    })
    .mockResolvedValue({ data: { room: "platform", ticket: "fresh" } });
  const { unmount } = render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe />
    </AppServicesProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    rotateSessionScope("principal-change");
  });
  expect(post).toHaveBeenCalledTimes(2);
  unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120000);
  });
  expect(post).toHaveBeenCalledTimes(2);
});

describe("tenant startup subscriptions", () => {
  function fixture(waitForRoute = false, request = false) {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockWebSocket);
    const post = vi
      .fn()
      .mockResolvedValue({ data: { room: "tenant", ticket: "test" } });
    const services = servicesWith(post);
    const event = vi.fn();
    function Subscriber({
      tenantId,
      topics,
    }: {
      tenantId: number;
      topics: string[];
    }) {
      useRealtimeTopics({
        tenantId,
        topics,
        onEvent: event,
        waitForRoute:
          waitForRoute &&
          (topics.includes("records") || topics.includes("integrations")),
      });
      return null;
    }
    const view = (
      tenantId: number,
      sidebar = false,
      workflows = false,
      integrations = request,
    ) => (
      <AppServicesProvider services={services}>
        <Subscriber tenantId={tenantId} topics={["settings"]} />
        {sidebar && (
          <Subscriber tenantId={tenantId} topics={["studio", "records"]} />
        )}
        {integrations && (
          <Subscriber tenantId={tenantId} topics={["integrations"]} />
        )}
        {workflows && <Subscriber tenantId={tenantId} topics={["workflows"]} />}
      </AppServicesProvider>
    );
    const { rerender, unmount } = render(view(42));
    return {
      post,
      event,
      unmount,
      update: (
        tenantId: number,
        sidebar = false,
        workflows = false,
        integrations = request,
      ) => rerender(view(tenantId, sidebar, workflows, integrations)),
    };
  }

  async function liveTenant() {
    const view = fixture();
    view.update(42, true);
    await act(async () => {});
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onmessage?.({ data: '{"type":"connected"}' }));
    view.update(42);
    await act(async () => {});
    return { ...view, socket };
  }

  it("reuses the live socket on a quick return but never dispatches removed topics", async () => {
    const { socket, post, update, event } = await liveTenant();
    const hint = (topic: string) =>
      socket.onmessage?.({ data: JSON.stringify({ type: "updated", topic }) });
    await act(async () => {
      hint("records");
      hint("settings");
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(event).toHaveBeenCalledOnce();
    expect(event).toHaveBeenCalledWith({ type: "updated", topic: "settings" });
    update(42, true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13_000);
      hint("records");
    });
    expect(event).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledOnce();
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("replaces the socket immediately for a topic outside the live subscription", async () => {
    const { update, post } = await liveTenant();
    update(42, false, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 42,
      topics: ["settings", "workflows"],
    });
    await act(async () => vi.advanceTimersByTimeAsync(13_000));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("cancels the delay when the last listener leaves", async () => {
    const { unmount, socket, post } = await liveTenant();
    const close = vi.spyOn(socket, "close");
    unmount();
    await act(async () => {});
    expect(close).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(13_000));
    expect(post).toHaveBeenCalledOnce();
  });

  it("narrows a live tenant subscription after twelve seconds away", async () => {
    const { post } = await liveTenant();
    await act(async () => vi.advanceTimersByTimeAsync(11_999));
    expect(post).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 42,
      topics: ["settings"],
    });
  });

  it("does not extend the first deadline when a different subset remains", async () => {
    const { post, update } = fixture();
    update(42, true, true);
    await act(async () => {});
    const socket = MockWebSocket.instances[0];
    await act(async () => socket.onmessage?.({ data: '{"type":"connected"}' }));
    update(42, true);
    await act(async () => vi.advanceTimersByTimeAsync(8000));
    expect(post).toHaveBeenCalledOnce();
    update(42);
    await act(async () => vi.advanceTimersByTimeAsync(3999));
    expect(post).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 42,
      topics: ["settings"],
    });
  });

  it("requests only current topics when the retained socket disconnects", async () => {
    const { socket, post } = await liveTenant();
    await act(async () => socket.close());
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(post).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(13_000));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 42,
      topics: ["settings"],
    });
  });

  it("does not retry a policy close while a smaller subscription is pending", async () => {
    const { socket, post } = await liveTenant();
    await act(async () => socket.onclose?.({ code: 1008 }));
    await act(async () => vi.advanceTimersByTimeAsync(120000));
    expect(post).toHaveBeenCalledOnce();
  });

  it("closes immediately on tenant switch and cancels the delayed ticket", async () => {
    const { post, socket, update, unmount } = await liveTenant();
    const close = vi.spyOn(socket, "close");
    update(21);
    await act(async () => {});
    expect(close).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(13_000));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 21,
      topics: ["settings"],
    });
    unmount();
  });

  it("drops the delayed tenant ticket on principal rotation", async () => {
    const { socket, post } = await liveTenant();
    const close = vi.spyOn(socket, "close");
    await act(async () => rotateSessionScope("principal-change"));
    expect(close).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(13_000));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 42,
      topics: ["settings"],
    });
  });

  it.each([true, false])(
    "keeps the Studio workspace in the original window until bridge mount or timeout (early bridge %s)",
    async (early) => {
      vi.useFakeTimers();
      vi.stubGlobal("WebSocket", MockWebSocket);
      const post = vi
        .fn()
        .mockResolvedValue({ data: { room: "tenant", ticket: "test" } });
      const services = servicesWith(post);
      const topics = [
        "integrations",
        "records",
        "settings",
        "studio",
        "workflows",
      ];
      function Room({ loading = false, settings = false }) {
        useRealtimeTopics({
          tenantId: 42,
          topics: settings ? ["settings"] : topics,
          waitForRoute: loading,
        });
        return null;
      }
      const view = (workspace: boolean, bridge: boolean) => (
        <AppServicesProvider services={services}>
          <Room settings />
          {workspace && <Room loading />}
          {bridge && <Room />}
        </AppServicesProvider>
      );
      const { rerender } = render(view(false, false));
      await act(async () => vi.advanceTimersByTimeAsync(180));
      rerender(view(true, false));
      await act(async () => vi.advanceTimersByTimeAsync(240));
      expect(post).not.toHaveBeenCalled();
      if (early) {
        rerender(view(true, true));
        await act(async () => {});
      } else {
        await act(async () => vi.advanceTimersByTimeAsync(79));
        expect(post).not.toHaveBeenCalled();
        await act(async () => vi.advanceTimersByTimeAsync(1));
      }
      expect(post).toHaveBeenCalledExactlyOnceWith(
        "/v1/realtime/ticket",
        { tenantId: 42, topics },
        { signal: expect.any(AbortSignal) },
      );
      rerender(view(true, true));
      await act(async () => vi.advanceTimersByTimeAsync(600));
      expect(post).toHaveBeenCalledOnce();
    },
  );

  it("waits for the route listener without issuing an intermediate sidebar ticket", async () => {
    const { post, update } = fixture(true);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    update(42, true);
    await act(async () => vi.advanceTimersByTimeAsync(350));
    expect(post).not.toHaveBeenCalled();
    update(42, true, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["records", "settings", "studio", "workflows"] },
      { signal: expect.any(AbortSignal) },
    );
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(post).toHaveBeenCalledOnce();
  });

  it("joins Request and a sidebar arriving after the former 200 ms cutoff in one ticket", async () => {
    const { post, update } = fixture(true, true);
    await act(async () => vi.advanceTimersByTimeAsync(320));
    expect(post).not.toHaveBeenCalled();
    update(42, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/v1/realtime/ticket",
      {
        tenantId: 42,
        topics: ["integrations", "records", "settings", "studio"],
      },
      { signal: expect.any(AbortSignal) },
    );
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(post).toHaveBeenCalledOnce();
  });

  it("limits Request to the original tenant startup deadline", async () => {
    const { post, update } = fixture(true, true);
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(post).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post.mock.calls[0][1]).toEqual({
      tenantId: 42,
      topics: ["integrations", "settings"],
    });
    update(43, false, false, false);
    await act(async () => vi.advanceTimersByTimeAsync(430));
    update(43, false, false, true);
    await act(async () => vi.advanceTimersByTimeAsync(69));
    expect(post).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post.mock.calls[1][1]).toEqual({
      tenantId: 43,
      topics: ["integrations", "settings"],
    });
  });

  it("does not delay integration listeners without a startup hint", async () => {
    const { post } = fixture(false, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledOnce();
  });

  it("removes Request topics if the route leaves before the first ticket", async () => {
    const { post, update } = fixture(true, true);
    await act(async () => vi.advanceTimersByTimeAsync(50));
    update(42, false, false, false);
    await act(async () => vi.advanceTimersByTimeAsync(450));
    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["settings"] },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("shares the original deadline with a sidebar that mounts after 320 ms", async () => {
    const { post, update } = fixture(true);
    await act(async () => vi.advanceTimersByTimeAsync(320));
    expect(post).not.toHaveBeenCalled();
    update(42, true);
    await act(async () => vi.advanceTimersByTimeAsync(179));
    expect(post).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledExactlyOnceWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["records", "settings", "studio"] },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("bounds the total wait from branding and requests only mounted topics", async () => {
    const { post, update } = fixture(true);
    await act(async () => vi.advanceTimersByTimeAsync(190));
    update(42, true);
    await act(async () => vi.advanceTimersByTimeAsync(309));
    expect(post).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["records", "settings", "studio"] },
      { signal: expect.any(AbortSignal) },
    );
    update(42, true, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("cancels a pending sidebar ticket on tenant change and unmount", async () => {
    const { post, update, unmount } = fixture(true);
    update(42, true);
    await act(async () => vi.advanceTimersByTimeAsync(300));
    update(21, true);
    await act(async () => vi.advanceTimersByTimeAsync(300));
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(post).not.toHaveBeenCalled();
  });

  it("combines a settings-only startup with the sidebar as soon as it mounts", async () => {
    const { post, update } = fixture();
    await act(async () => vi.advanceTimersByTimeAsync(320));
    expect(post).not.toHaveBeenCalled();
    update(42, true);
    await act(async () => {});
    expect(post).toHaveBeenCalledWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["records", "settings", "studio"] },
      { signal: expect.any(AbortSignal) },
    );
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(post).toHaveBeenCalledOnce();
    update(42);
    await act(async () => {});
    expect(post).toHaveBeenLastCalledWith(
      "/v1/realtime/ticket",
      { tenantId: 42, topics: ["settings"] },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("discards the old principal's timer even when the tenant stays the same", async () => {
    const { post } = fixture();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await act(async () => {
      rotateSessionScope("principal-change");
    });
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(post).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(post).toHaveBeenCalledOnce();
  });

  it("bounds the wait and discards pending rooms on tenant change and unmount", async () => {
    const { post, update, unmount } = fixture();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    update(21);
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(post).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(
      "/v1/realtime/ticket",
      { tenantId: 21, topics: ["settings"] },
      { signal: expect.any(AbortSignal) },
    );
    update(13);
    await act(async () => {});
    unmount();
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(post).toHaveBeenCalledOnce();
  });
});

it.each([false, true])(
  "honors a late principal limit after unmount only within the same session (rotated %s)",
  async (rotated) => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", MockWebSocket);
    let rejectTicket!: (error: unknown) => void;
    const pending = new Promise<never>((_, reject) => {
      rejectTicket = reject;
    });
    const post = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ data: { room: "tenant:42", ticket: "new" } });
    const services = servicesWith(post);
    function Tenant() {
      useRealtimeTopics({ topics: ["records"], tenantId: 42 });
      return null;
    }
    const first = render(
      <AppServicesProvider services={services}>
        <Probe />
      </AppServicesProvider>,
    );
    await act(async () => vi.advanceTimersByTimeAsync(0));
    first.unmount();
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(post.mock.calls[0][2].signal.aborted).toBe(true);
    if (rotated) rotateSessionScope("principal-change");
    await act(async () => {
      rejectTicket({
        status: 429,
        code: "REALTIME_LIMIT",
        details: { error: { scope: "principal" } },
        retryAt: Date.now() + 75000,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    render(
      <AppServicesProvider services={services}>
        <Tenant />
      </AppServicesProvider>,
    );
    await act(async () => vi.advanceTimersByTimeAsync(74999));
    expect(post).toHaveBeenCalledTimes(rotated ? 2 : 1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      topics: ["records"],
      tenantId: 42,
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  },
);

it("shares the server deadline across rooms and remounts, then catches up once", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubGlobal("WebSocket", MockWebSocket);
  const post = vi
    .fn()
    .mockRejectedValueOnce({
      status: 429,
      code: "REALTIME_LIMIT",
      details: { error: { scope: "principal" } },
      retryAt: Date.now() + 95000,
    })
    .mockResolvedValue({ data: { room: "platform", ticket: "fresh" } });
  const services = servicesWith(post);
  const connected = vi.fn();
  function Tenant() {
    useRealtimeTopics({ tenantId: 1, topics: ["records"] });
    return null;
  }
  const tree = (active: boolean) => (
    <AppServicesProvider services={services}>
      {active ? <Probe onConnected={connected} /> : <Tenant />}
    </AppServicesProvider>
  );
  const { rerender } = render(tree(true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  rerender(tree(false));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  rerender(tree(true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(93999);
  });
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(post).toHaveBeenCalledTimes(2);
  await act(async () => {
    for (let i = 0; i < 2; i++)
      MockWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ type: "connected" }),
      });
  });
  expect(connected).toHaveBeenCalledExactlyOnceWith("recovered");
});

it("respects a short retry deadline and cancels the previous principal's cooldown", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.spyOn(Math, "random").mockReturnValue(0);
  const post = vi
    .fn()
    .mockRejectedValueOnce({
      status: 429,
      code: "REALTIME_LIMIT",
      details: { error: { scope: "principal" } },
      retryAt: Date.now() + 3000,
    })
    .mockRejectedValueOnce({
      status: 429,
      code: "REALTIME_LIMIT",
      details: { error: { scope: "principal" } },
      retryAt: Date.now() + 90000,
    })
    .mockResolvedValue({ data: { room: "platform", ticket: "fresh" } });
  render(
    <AppServicesProvider services={servicesWith(post)}>
      <Probe />
    </AppServicesProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2999);
  });
  expect(post).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(post).toHaveBeenCalledTimes(2);
  await act(async () => {
    rotateSessionScope("principal-change");
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90000);
  });
  expect(post).toHaveBeenCalledTimes(3);
  expect(MockWebSocket.instances).toHaveLength(1);
});
