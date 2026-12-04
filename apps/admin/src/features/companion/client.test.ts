import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "@/api/api-client";
import { REQUEST_TIMEOUT_MS, RequestTimeoutError } from "@/api/request-timeout";
import { CompanionRecordingsClient } from "./client";
it("fetches private audio with the Savia token and explicit processing consent", async () => {
  const requests: Request[] = [];
  const api = new ApiClient({
    baseUrl: "https://api.savia.test",
    tokenSource: { getAccessToken: async () => "token" },
    fetcher: async (url, init) => {
      const r = new Request(url, init);
      requests.push(r);
      return r.method === "GET"
        ? new Response("ogg", { headers: { "content-type": "audio/ogg" } })
        : Response.json({});
    },
  });
  const client = new CompanionRecordingsClient(api);
  expect((await client.audio("sample")).type).toBe("audio/ogg");
  await client.generate("sample");
  expect(requests[0].headers.get("authorization")).toBe("Bearer token");
  expect(await requests[1].json()).toEqual({ consent: true });
  expect(requests[1].url).toBe(
    "https://api.savia.test/v1/companion/recordings/sample/notes",
  );
});
it.each([200, 403])(
  "releases an audio download with HTTP %i when the body stalls",
  async (status) => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const stream = new ReadableStream({
        start: (body) => body.enqueue(new Uint8Array([1])),
        cancel,
      });
      const client = new CompanionRecordingsClient(
        new ApiClient({
          baseUrl: "https://api.savia.test",
          tokenSource: { getAccessToken: async () => "token" },
          fetcher: async () => new Response(stream, { status }),
        }),
      );
      const rejected = vi.fn();
      const completed = vi.fn();
      void client.audio("sample").then(completed, rejected);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
      expect(completed).not.toHaveBeenCalled();
      expect(rejected).toHaveBeenCalledWith(
        status === 200
          ? expect.any(RequestTimeoutError)
          : expect.objectContaining({ status: 403 }),
      );
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  },
);
it("sends an explicitly selected transcription provider independently", async () => {
  let request: Request | undefined;
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => "token" },
      fetcher: async (url, init) => {
        request = new Request(url, init);
        return Response.json({});
      },
    }),
  );

  await client.generate(
    "sample",
    "es",
    false,
    "openrouter",
    "companion-runner",
  );

  expect(await request!.json()).toEqual({
    consent: true,
    language: "es",
    retranscribe: false,
    provider: "openrouter",
    transcriptionProvider: "companion-runner",
  });
});
it("does not automatically retry billable processing", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { error: { code: "UPSTREAM_TIMEOUT", message: "Unknown outcome" } },
        { status: 504 },
      ),
    );
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => "token" },
      fetcher,
    }),
  );
  await expect(client.generate("id")).rejects.toThrow("Unknown outcome");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("treats RECORDING_NOT_FOUND as success when retrying a lost delete response", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError("Network response was lost"))
    .mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: "RECORDING_NOT_FOUND",
            message: "Recording not found",
          },
        },
        { status: 404 },
      ),
    );
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => "token" },
      fetcher,
    }),
  );

  await expect(client.remove("already-deleted")).rejects.toThrow(
    "Network response was lost",
  );
  await expect(client.remove("already-deleted")).resolves.toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  [404, "RECORDING_NOT_FOUND_OTHER"],
  [403, "RECORDING_NOT_FOUND"],
  [503, "SERVICE_UNAVAILABLE"],
])(
  "propagates delete failures with HTTP %i and code %s",
  async (status, code) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { error: { code, message: "Delete failed" } },
          { status },
        ),
      );
    const client = new CompanionRecordingsClient(
      new ApiClient({
        baseUrl: "https://api.savia.test",
        tokenSource: { getAccessToken: async () => "token" },
        fetcher,
      }),
    );

    await expect(client.remove("recording")).rejects.toMatchObject({
      status,
      code,
      message: "Delete failed",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  },
);

it("sends uploads as binary bytes and preserves the filename", async () => {
  let request: Request | undefined;
  let uploadBody: Blob | undefined;
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => "token" },
      fetcher: async (url, init) => {
        request = new Request(url, init);
        uploadBody = init?.body as Blob;
        return Response.json({ id: "saved" });
      },
    }),
  );
  await client.upload(
    new File(["binary-audio"], "meeting one.mp3", { type: "audio/mpeg" }),
    "disk-attempt",
  );
  expect(request!.headers.get("content-type")).toBe("application/octet-stream");
  expect(new URL(request!.url).searchParams.get("name")).toBe(
    "meeting one.mp3",
  );
  expect(new URL(request!.url).searchParams.get("format")).toBe("mp3");
  expect(new URL(request!.url).searchParams.get("id")).toBe("disk-attempt");
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(uploadBody!);
  });
  expect(text).toBe("binary-audio");
});
it("sends the supplied recording identifier when importing cloud audio", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => "token" },
      fetcher,
    }),
  );

  await client.importFile("google_drive", "cloud-file", "cloud-attempt");

  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/v1/companion/recordings/import");
  const request = new Request(url, init);
  expect(request.headers.get("content-type")).toBe("application/json");
  expect(await request.json()).toEqual({
    id: "cloud-attempt",
    provider: "google_drive",
    fileId: "cloud-file",
    consent: true,
  });
});
it("waits for a cloud import beyond the default request deadline", async () => {
  vi.useFakeTimers();
  try {
    const recording = { id: "saved" };
    const fetcher = vi.fn<typeof fetch>(async () => {
      await new Promise((resolve) =>
        setTimeout(resolve, REQUEST_TIMEOUT_MS + 1),
      );
      return Response.json(recording);
    });
    const client = new CompanionRecordingsClient(
      new ApiClient({
        baseUrl: "https://api.savia.test",
        tokenSource: { getAccessToken: async () => "token" },
        fetcher,
      }),
    );
    const completed = vi.fn();
    const rejected = vi.fn();
    void client
      .importFile("google_drive", "cloud-file")
      .then(completed, rejected);

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);

    expect(completed).toHaveBeenCalledWith(recording);
    expect(rejected).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("aborts a stalled cloud import at the recording transfer deadline", async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const client = new CompanionRecordingsClient(
      new ApiClient({
        baseUrl: "https://api.savia.test",
        tokenSource: { getAccessToken: async () => "token" },
        fetcher,
      }),
    );
    const rejected = vi.fn();
    void client.importFile("onedrive_business", "cloud-file").catch(rejected);
    await vi.advanceTimersByTimeAsync(300_000 - 1);

    const signal = fetcher.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    expect(rejected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(signal?.aborted).toBe(true);
    expect(rejected).toHaveBeenCalledWith(
      expect.objectContaining({ code: "REQUEST_TIMEOUT" }),
    );
    expect(fetcher).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("returns only connected and enabled cloud drives", async () => {
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => null },
      fetcher: async (url) =>
        Response.json({
          data: String(url).endsWith("/providers")
            ? [
                {
                  id: "google_drive",
                  attributes: {
                    displayName: "Google Drive",
                    availability: "enabled",
                  },
                },
                {
                  id: "onedrive_personal",
                  attributes: {
                    displayName: "OneDrive Personal",
                    availability: "enabled",
                  },
                },
                {
                  id: "onedrive_business",
                  attributes: {
                    displayName: "OneDrive for Business",
                    availability: "unavailable",
                  },
                },
              ]
            : [
                {
                  id: "google-connection",
                  attributes: {
                    provider: "google_drive",
                    status: "connected",
                    externalAccountLabel: "me@example.com",
                    updatedAt: "2026-11-29T00:00:00Z",
                  },
                },
                {
                  attributes: {
                    provider: "onedrive_personal",
                    status: "reconnect_required",
                  },
                },
                {
                  attributes: {
                    provider: "onedrive_business",
                    status: "connected",
                  },
                },
              ],
        }),
    }),
  );
  expect(await client.connectedDrives()).toEqual([
    {
      provider: "google_drive",
      label: "Google Drive · me@example.com",
      connectionVersion: JSON.stringify([
        "google-connection",
        "2026-11-29T00:00:00Z",
      ]),
    },
  ]);
});
it("imports Opus container filenames with the Ogg format", async () => {
  let request: Request | undefined;
  const client = new CompanionRecordingsClient(
    new ApiClient({
      baseUrl: "https://api.savia.test",
      tokenSource: { getAccessToken: async () => null },
      fetcher: async (url, init) => {
        request = new Request(url, init);
        return Response.json({});
      },
    }),
  );
  await client.upload(
    new File(["opus"], "Meeting.opus", { type: "audio/ogg" }),
  );
  expect(new URL(request!.url).searchParams.get("format")).toBe("ogg");
});
