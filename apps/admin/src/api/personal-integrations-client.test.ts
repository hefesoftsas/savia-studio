import { expect, it, vi } from "vitest";
import { PersonalIntegrationsClient } from "./personal-integrations-client";

it("coalesces calendar events only within the same connection version", async () => {
  type EventResponse = {
    data: Array<{ id: string; title: string | null }>;
  };
  const pending: Array<(response: EventResponse) => void> = [];
  const get = vi.fn(
    () =>
      new Promise<EventResponse>((resolve) => {
        pending.push(resolve);
      }),
  );
  const client = new PersonalIntegrationsClient({ get } as never);
  const input = {
    provider: "google_calendar" as const,
    from: "2026-10-05T00:00:00.000Z",
    to: "2026-10-06T00:00:00.000Z",
  };

  const oldConnectionRequest = client.listEvents({
    ...input,
    connectionVersion: "old-connection",
  });
  const duplicateOldConnectionRequest = client.listEvents({
    ...input,
    connectionVersion: "old-connection",
  });
  const newConnectionRequest = client.listEvents({
    ...input,
    connectionVersion: "new-connection",
  });

  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenNthCalledWith(
    1,
    "/v1/personal-integrations/events?provider=google_calendar&from=2026-10-05T00%3A00%3A00.000Z&to=2026-10-06T00%3A00%3A00.000Z",
  );
  expect(get).toHaveBeenNthCalledWith(
    2,
    "/v1/personal-integrations/events?provider=google_calendar&from=2026-10-05T00%3A00%3A00.000Z&to=2026-10-06T00%3A00%3A00.000Z",
  );

  const oldEvents = [{ id: "old-event", title: "Old account" }];
  pending[0]({ data: oldEvents });
  await expect(oldConnectionRequest).resolves.toEqual(oldEvents);
  await expect(duplicateOldConnectionRequest).resolves.toEqual(oldEvents);

  const duplicateNewConnectionRequest = client.listEvents({
    ...input,
    connectionVersion: "new-connection",
  });
  expect(get).toHaveBeenCalledTimes(2);

  const newEvents = [{ id: "new-event", title: "New account" }];
  pending[1]({ data: newEvents });
  await expect(newConnectionRequest).resolves.toEqual(newEvents);
  await expect(duplicateNewConnectionRequest).resolves.toEqual(newEvents);
});

it("bypasses the short-lived connection cache on realtime refresh", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({
      data: [{ id: "old", attributes: { status: "connected" } }],
    })
    .mockResolvedValueOnce({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  expect(await client.listConnections()).toHaveLength(1);
  expect(await client.listConnections()).toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(1);
  expect(await client.listConnections(true)).toEqual([]);
  expect(get).toHaveBeenCalledTimes(2);
});

it("does not reuse connection requests across authenticated identities", async () => {
  let resolveFirst!: (value: {
    data: Array<{ id: string; attributes: never }>;
  }) => void;
  const get = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    )
    .mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  const first = client.listConnections();

  window.dispatchEvent(new Event("savia:principal-changed"));
  await expect(client.listConnections()).resolves.toEqual([]);
  resolveFirst({
    data: [
      {
        id: "old-user",
        attributes: {
          provider: "google_calendar",
          status: "connected",
        } as never,
      },
    ],
  });
  await expect(first).rejects.toMatchObject({ name: "AbortError" });

  await expect(client.listConnections()).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(2);
});

it("does not serve cached personal data during a refresh or after an access denial", async () => {
  const denied = Object.assign(new Error("Denied"), { status: 403 });
  let rejectRead!: (error: unknown) => void;
  const get = vi
    .fn()
    .mockResolvedValueOnce({
      data: [
        { id: "a", attributes: { provider: "gmail", status: "connected" } },
      ],
    })
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectRead = reject;
        }),
    )
    .mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  expect(await client.listConnections()).toHaveLength(1);
  const refresh = client.listConnections(true);
  const regular = client.listConnections();
  rejectRead(denied);
  await expect(refresh).rejects.toBe(denied);
  await expect(regular).rejects.toBe(denied);
  await expect(client.listConnections()).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(3);
});

it("prevents an older read from restoring accounts after the catalog denies access", async () => {
  const denied = Object.assign(new Error("Denied"), { status: 401 });
  let finish!: (response: unknown) => void;
  const get = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(denied)
    .mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  const old = client.listConnections();
  await expect(client.listProviders()).rejects.toBe(denied);
  finish({ data: [{ id: "old", attributes: { provider: "gmail" } }] });
  await expect(old).rejects.toMatchObject({ name: "AbortError" });
  await expect(client.listConnections()).resolves.toEqual([]);
});

it("uses the replacement inventory when a pre-disconnect read finishes last", async () => {
  let finish!: (response: unknown) => void;
  const get = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({
    get,
    delete: vi.fn().mockResolvedValue(undefined),
  } as never);
  const old = client.listConnections();
  await client.disconnect("gmail");
  const current = client.listConnections(true);
  finish({
    data: [
      { id: "old", attributes: { provider: "gmail", status: "connected" } },
    ],
  });
  await expect(old).resolves.toEqual([]);
  await expect(current).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(2);
});

it("aborts outstanding inventory requests on logout, including transports that ignore the signal", async () => {
  let finish!: (response: unknown) => void;
  const get = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  const old = client.listConnections();
  const signal = get.mock.calls[0][1].signal;
  window.dispatchEvent(new Event("savia:session-cleared"));
  expect(signal.aborted).toBe(true);
  finish({ data: [{ id: "old", attributes: { provider: "gmail" } }] });
  await expect(old).rejects.toMatchObject({ name: "AbortError" });
  await expect(client.listConnections()).resolves.toEqual([]);
  expect(get.mock.calls[1][1].signal.aborted).toBe(false);
});

it.each(["complete", "disconnect"] as const)(
  "does not publish a late %s into a new user's session",
  async (action) => {
    let finish!: (result: unknown) => void;
    const send = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const get = vi.fn().mockResolvedValue({ data: [] });
    const client = new PersonalIntegrationsClient({
      get,
      post: send,
      delete: send,
    } as never);
    const changed = vi.fn();
    window.addEventListener("savia:personal-integrations-changed", changed);
    try {
      const request =
        action === "complete"
          ? client.complete("gmail", "opaque")
          : client.disconnect("gmail");
      window.dispatchEvent(new Event("savia:principal-changed"));
      await client.listConnections();
      finish({
        data: {
          id: "old",
          attributes: { provider: "gmail", status: "connected" },
        },
      });
      await expect(request).rejects.toMatchObject({ name: "AbortError" });
      await client.listConnections();
      expect(get).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledOnce();
      expect(changed).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(
        "savia:personal-integrations-changed",
        changed,
      );
    }
  },
);

it("requests an issue preview without retaining the returned metadata", async () => {
  const preview = {
    provider: "linear" as const,
    url: "https://linear.app/acme/issue/ENG-7",
    identifier: "ENG-7",
    title: "Fix the dashboard",
    status: "Todo",
    assignee: null,
  };
  const post = vi.fn().mockResolvedValue({ data: preview });
  const client = new PersonalIntegrationsClient({ post } as never);

  await expect(client.previewIssue(preview.url)).resolves.toEqual(preview);
  expect(post).toHaveBeenCalledWith("/v1/personal-integrations/issue-preview", {
    url: preview.url,
  });
});

it("lists collaboration channels with provider and cursor pagination", async () => {
  const page = {
    data: [
      {
        id: "channel-1",
        name: "launch",
        teamId: "team-1",
        teamName: "Product",
      },
    ],
    pagination: { nextCursor: "cursor-2" },
  };
  const get = vi.fn().mockResolvedValue(page);
  const client = new PersonalIntegrationsClient({ get } as never);

  await expect(
    client.listCollaborationChannels({
      provider: "microsoft_teams",
      cursor: "cursor/2",
    }),
  ).resolves.toEqual({
    channels: page.data,
    nextCursor: "cursor-2",
  });
  expect(get).toHaveBeenCalledWith(
    "/v1/personal-integrations/collaboration/channels?provider=microsoft_teams&cursor=cursor%2F2",
  );
});

it("sends a reviewed record message to its selected collaboration channel", async () => {
  const result = { provider: "slack", messageId: "message-1" } as const;
  const post = vi.fn().mockResolvedValue({ data: result });
  const client = new PersonalIntegrationsClient({ post } as never);
  const input = {
    provider: "slack" as const,
    channelId: "channel-1",
    title: "Renewal",
    summary: "Customer requested a quote",
    url: "https://savia.example/admin?object=deals&view=records&record=1",
    context: {
      apiBasePath: "/v1/studio/7",
      collection: "deals",
      recordId: "1",
      fields: ["name", "status"],
    },
    requestId: "attempt-1",
  };

  await expect(client.shareRecordToChat(input)).resolves.toEqual(result);
  expect(post).toHaveBeenCalledWith(
    "/v1/personal-integrations/collaboration/messages",
    input,
  );
});

it("requests the native booking agenda with range and time zone", async () => {
  const booking = { id: "booking-1", tenantId: 7 };
  const get = vi.fn().mockResolvedValue({ data: [booking] });
  const client = new PersonalIntegrationsClient({ get } as never);

  await expect(
    client.listBookingAgenda({
      from: "2026-01-03T00:00:00.000Z",
      to: "2026-01-04T00:00:00.000Z",
      timeZone: "America/Bogota",
    }),
  ).resolves.toEqual([booking]);
  expect(get).toHaveBeenCalledWith(
    "/v1/personal-integrations/bookings?from=2026-01-03T00%3A00%3A00.000Z&to=2026-01-04T00%3A00%3A00.000Z&timeZone=America%2FBogota",
  );
});

it.each([
  ["missing data", {}],
  ["null data", { data: null }],
  ["non-array data", { data: { id: "booking-1" } }],
])(
  "rejects a successful booking agenda reply with %s",
  async (_case, reply) => {
    const get = vi.fn().mockResolvedValue(reply);
    const client = new PersonalIntegrationsClient({ get } as never);

    await expect(
      client.listBookingAgenda({
        from: "2026-01-03T00:00:00.000Z",
        to: "2026-01-04T00:00:00.000Z",
        timeZone: "America/Bogota",
      }),
    ).rejects.toThrow("Invalid booking agenda response");
  },
);

it("preserves an empty booking agenda", async () => {
  const get = vi.fn().mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);

  await expect(
    client.listBookingAgenda({
      from: "2026-01-03T00:00:00.000Z",
      to: "2026-01-04T00:00:00.000Z",
      timeZone: "America/Bogota",
    }),
  ).resolves.toEqual([]);
});

it("creates a video call with the confirmed calendar connection", async () => {
  const created = {
    id: "event-1",
    title: "Planning",
    startsAt: "2026-10-05T14:00:00.000Z",
    endsAt: "2026-10-05T14:30:00.000Z",
    webLink: null,
    conference: {
      provider: "google_meet",
      joinUrl: "https://meet.google.com/abc-defg-hij",
      status: "ready",
    },
  };
  const post = vi.fn().mockResolvedValue({ data: created });
  const client = new PersonalIntegrationsClient({ post } as never);

  await expect(
    client.createCalendarEvent({
      provider: "google_calendar",
      connectionId: "calendar-connection-1",
      connectionUpdatedAt: "2026-10-03T10:00:00.000Z",
      title: "Planning",
      startsAt: created.startsAt,
      endsAt: created.endsAt,
      videoCall: true,
    }),
  ).resolves.toEqual(created);
  expect(post).toHaveBeenCalledWith("/v1/personal-integrations/events", {
    provider: "google_calendar",
    connectionId: "calendar-connection-1",
    connectionUpdatedAt: "2026-10-03T10:00:00.000Z",
    title: "Planning",
    startsAt: created.startsAt,
    endsAt: created.endsAt,
    videoCall: true,
  });
});

it.each([undefined, "2026-10-03T10:00:00.000Z"])(
  "sends confirmed deletion with an encoded event ID and connection version %s",
  async (connectionUpdatedAt) => {
    const remove = vi.fn().mockResolvedValue({ data: { deleted: true } });
    const client = new PersonalIntegrationsClient({ delete: remove } as never);

    await client.deleteCalendarEvent({
      provider: "outlook",
      eventId: "event/part?other&value",
      connectionId: "calendar-connection-1",
      connectionUpdatedAt,
    });

    expect(remove).toHaveBeenCalledWith(
      "/v1/personal-integrations/events/outlook/event%2Fpart%3Fother%26value",
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmed: true,
          connectionId: "calendar-connection-1",
          connectionUpdatedAt,
        }),
      },
    );
  },
);

it("invalidates cached connections and notifies Pages after a successful connection", async () => {
  const connection = {
    id: "jira-1",
    attributes: {
      provider: "jira",
      status: "connected",
      externalAccountLabel: "acme",
      scopes: [],
      lastValidatedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const get = vi
    .fn()
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValue({
      data: [connection],
    });
  const post = vi.fn().mockResolvedValue({ data: connection });
  const client = new PersonalIntegrationsClient({ get, post } as never);
  const changed = vi.fn();
  window.addEventListener("savia:personal-integrations-changed", changed);

  await client.listConnections();
  await client.complete("jira", "nango-connection-1");

  expect(changed).toHaveBeenCalledTimes(1);
  await expect(client.listConnections()).resolves.toHaveLength(1);
  expect(get).toHaveBeenCalledTimes(2);
  window.removeEventListener("savia:personal-integrations-changed", changed);
});

it("invalidates cached connections and notifies Pages after disconnect", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce({
      data: [
        {
          id: "linear-1",
          attributes: { provider: "linear", status: "connected" },
        },
      ],
    })
    .mockResolvedValue({ data: [] });
  const remove = vi.fn().mockResolvedValue(undefined);
  const client = new PersonalIntegrationsClient({
    get,
    delete: remove,
  } as never);
  const changed = vi.fn();
  window.addEventListener("savia:personal-integrations-changed", changed);

  await client.listConnections();
  await client.disconnect("linear");

  expect(changed).toHaveBeenCalledTimes(1);
  await expect(client.listConnections()).resolves.toEqual([]);
  expect(get).toHaveBeenCalledTimes(2);
  window.removeEventListener("savia:personal-integrations-changed", changed);
});

it("keeps loaded personal connections on a same-principal profile update", async () => {
  const get = vi.fn().mockResolvedValue({ data: [] });
  const client = new PersonalIntegrationsClient({ get } as never);
  await client.listConnections();
  window.dispatchEvent(new Event("savia:identity-changed"));
  await client.listConnections();
  expect(get).toHaveBeenCalledTimes(1);
});
