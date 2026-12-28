import { afterEach, describe, expect, it, vi } from "vitest";
import {
  claimRunnerJob,
  completeRunnerJob,
  createRunnerDiagnostic,
  fetchRunnerAsset,
  failRunnerJob,
  MAX_RUNNER_ASSET_BYTES,
  listRunnerJobs,
  runnerWebOrigin,
  processNextRegisteredRunnerJob,
  processNextRunnerJob,
  renewRunnerJob,
  reportRunnerProgress,
  uploadRunnerArtifact,
  type RunnerActivityEvent,
  type RunnerTaskApi,
  type RunnerTaskContext,
} from "./runner-api";

function activityApi(): RunnerTaskApi {
  return {
    claimRunnerJob: async () => ({
      data: {
        id: "job-activity",
        kind: "diagnostic",
        capability: "diagnostic",
        lease: "private-lease",
        input: { secret: "private-input" },
      },
    }),
    completeRunnerJob: async () => null,
    failRunnerJob: async () => null,
    renewRunnerJob: async () => null,
    reportRunnerProgress: async () => null,
    fetchRunnerAsset: async () => new Uint8Array([1]),
    uploadRunnerArtifact: async (_origin, _token, _job, artifact) => ({
      index: artifact.index,
      name: artifact.name,
      size: artifact.bytes.byteLength,
      sha256: "0".repeat(64),
    }),
  };
}

describe("Runner API boundary", () => {
  afterEach(() => vi.useRealTimers());
  it("uses the configured admin port only for its matching API origin", () => {
    vi.stubEnv("VITE_SAVIA_RUNNER_ORIGIN", "http://127.0.0.1:28788");
    vi.stubEnv("VITE_SAVIA_RUNNER_WEB_ORIGIN", "http://127.0.0.1:15174");
    try {
      expect(runnerWebOrigin("http://127.0.0.1:28788")).toBe(
        "http://127.0.0.1:15174",
      );
      expect(runnerWebOrigin("http://127.0.0.1:28789")).toBe(
        "http://127.0.0.1:28789",
      );
      vi.stubEnv("VITE_SAVIA_RUNNER_WEB_ORIGIN", "http://localhost:15174");
      expect(runnerWebOrigin("http://127.0.0.1:28788")).toBe(
        "http://127.0.0.1:28788",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("opens local development sections in the admin app and preserves hosted origins", () => {
    expect(runnerWebOrigin("http://127.0.0.1:8787")).toBe(
      "http://127.0.0.1:5173",
    );
    expect(runnerWebOrigin("https://workspace.example:8787")).toBe(
      "https://workspace.example:8787",
    );
  });
  it("uses the runner routes with bearer auth and the agreed request bodies", async () => {
    const requests: Request[] = [];
    const send: typeof fetch = async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json({ data: init?.method === "GET" ? [] : null });
    };
    await listRunnerJobs("https://savia.example", "runner-token", send);
    await createRunnerDiagnostic("https://savia.example", "runner-token", send);
    await claimRunnerJob("https://savia.example", "runner-token", send);
    await completeRunnerJob(
      "https://savia.example",
      "runner-token",
      {
        id: "job-1",
        lease: "lease-secret",
        result: { platform: "macos", arch: "aarch64", version: "1.0.0" },
      },
      send,
    );
    expect(requests.map(({ url, method }) => [url, method])).toEqual([
      ["https://savia.example/v1/companion/runner/jobs?sections=1", "GET"],
      ["https://savia.example/v1/companion/runner/jobs", "POST"],
      ["https://savia.example/v1/companion/runner/claim", "POST"],
      ["https://savia.example/v1/companion/runner/jobs/job-1/complete", "POST"],
    ]);
    expect(
      requests.map((request) => request.headers.get("authorization")),
    ).toEqual(Array(4).fill("Bearer runner-token"));
    expect(requests[1].body).toBeNull();
    expect(requests[2].body).toBeNull();
    expect(await requests[3].json()).toEqual({
      lease: "lease-secret",
      result: { platform: "macos", arch: "aarch64", version: "1.0.0" },
    });
    expect(requests[3].redirect).toBe("error");
  });

  it("observes section changes on subsequent inventory refreshes", async () => {
    const sections = ["pages", "companion-recordings"];
    const send: typeof fetch = async () =>
      Response.json({ data: [], sections: [...sections] });
    const first = await listRunnerJobs("https://savia.example", "token", send);
    sections.splice(0, sections.length, "my-day", "bookings");
    const second = await listRunnerJobs("https://savia.example", "token", send);

    expect(first.sections).toEqual(["pages", "companion-recordings"]);
    expect(second.sections).toEqual(["my-day", "bookings"]);
  });

  it("keeps legacy inventories usable when the server omits sections", async () => {
    const inventory = await listRunnerJobs(
      "https://savia.example",
      "token",
      async () => Response.json({ data: [] }),
    );

    expect(inventory).toEqual({ data: [] });
    expect(inventory.sections).toBeUndefined();
  });

  it("accepts only well-formed public renewal state and an explicit due flag", async () => {
    const expiresAt = "2027-02-01T00:00:00.000Z";
    const code = "abcd1234abcd1234";
    const read = async (credentialRenewal: unknown) =>
      (
        await listRunnerJobs("https://savia.example", "token", async () =>
          Response.json({ data: [], credentialRenewal }),
        )
      ).credentialRenewal;
    const enabled = { state: "enabled", expiresAt, code, due: false };
    expect(await read({ ...enabled, privateField: "omit" })).toEqual(enabled);
    expect(await read({ ...enabled, due: true })).toEqual({
      ...enabled,
      due: true,
    });
    expect(await read({ ...enabled, state: "pending", due: true })).toEqual({
      state: "pending",
      expiresAt,
      code,
    });
    expect(await read({ ...enabled, state: "available" })).toEqual({
      state: "available",
      expiresAt,
    });
    for (const invalid of [
      null,
      { ...enabled, code: code.repeat(4) },
      { ...enabled, expiresAt: "never" },
      { ...enabled, due: "true" },
      { ...enabled, state: "unknown" },
    ])
      expect(await read(invalid)).toBeUndefined();
  });

  it("rejects unsafe job identifiers before sending", async () => {
    let called = false;
    await expect(
      completeRunnerJob(
        "https://savia.example",
        "token",
        {
          id: "../other",
          lease: "lease",
          result: { platform: "linux", arch: "x64", version: "1.0.0" },
        },
        async () => {
          called = true;
          return Response.json({ data: null });
        },
      ),
    ).rejects.toThrow("Invalid runner job identifier");
    expect(called).toBe(false);
  });

  it("completes a claimed diagnostic before the current cycle exits", async () => {
    const completed: unknown[] = [];
    let finishMetadata!: (value: {
      platform: "linux";
      arch: string;
      version: string;
    }) => void;
    const metadata = new Promise<{
      platform: "linux";
      arch: string;
      version: string;
    }>((resolve) => {
      finishMetadata = resolve;
    });
    const cycle = processNextRunnerJob(
      "https://savia.example",
      "token",
      () => metadata,
      {
        claimRunnerJob: async () => ({
          data: { id: "job-2", kind: "diagnostic", lease: "lease-2" },
        }),
        completeRunnerJob: async (_origin, _token, body) => {
          completed.push(body);
          return {
            data: {
              id: "job-2",
              kind: "diagnostic",
              state: "succeeded",
              createdAt: "now",
              result: body.result,
            },
          };
        },
      },
    );
    finishMetadata({ platform: "linux", arch: "x86_64", version: "1.0.0" });
    await expect(cycle).resolves.toBe(true);
    expect(completed).toEqual([
      {
        id: "job-2",
        lease: "lease-2",
        result: { platform: "linux", arch: "x86_64", version: "1.0.0" },
      },
    ]);
  });

  it("advertises capabilities and reports lease progress, renewals, and failures", async () => {
    const requests: Request[] = [];
    const send: typeof fetch = async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json({ data: null });
    };
    await claimRunnerJob(
      "https://savia.example",
      "token",
      ["procurement.submit"],
      send,
    );
    await renewRunnerJob(
      "https://savia.example",
      "token",
      {
        id: "job-3",
        lease: "lease-3",
      },
      send,
    );
    await reportRunnerProgress(
      "https://savia.example",
      "token",
      {
        id: "job-3",
        lease: "lease-3",
        progress: { stage: "submitted" },
      },
      send,
    );
    await failRunnerJob(
      "https://savia.example",
      "token",
      {
        id: "job-3",
        lease: "lease-3",
        error: { code: "HANDLER_FAILED", message: "The handler failed." },
      },
      send,
    );
    expect(requests.map(({ url }) => url)).toEqual([
      "https://savia.example/v1/companion/runner/claim",
      "https://savia.example/v1/companion/runner/jobs/job-3/renew",
      "https://savia.example/v1/companion/runner/jobs/job-3/progress",
      "https://savia.example/v1/companion/runner/jobs/job-3/fail",
    ]);
    expect(await requests[0].json()).toEqual({
      capabilities: ["procurement.submit"],
    });
    expect(await requests[1].json()).toEqual({ lease: "lease-3" });
    expect(await requests[2].json()).toEqual({
      lease: "lease-3",
      progress: { stage: "submitted" },
    });
    expect(await requests[3].json()).toEqual({
      lease: "lease-3",
      error: { code: "HANDLER_FAILED", message: "The handler failed." },
    });
  });

  it("fetches only opaque asset references through the leased job route", async () => {
    const requests: Request[] = [];
    const send: typeof fetch = async (url, init) => {
      requests.push(new Request(url, init));
      return new Response(new TextEncoder().encode("source"), {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "private, no-store",
        },
      });
    };
    const bytes = await fetchRunnerAsset(
      "https://savia.example",
      "runner-token",
      { id: "job-asset", lease: "lease-asset" },
      "source-1",
      send,
    );
    expect(new TextDecoder().decode(bytes)).toBe("source");
    expect(requests[0].url).toBe(
      "https://savia.example/v1/companion/runner/jobs/job-asset/assets",
    );
    expect(requests[0].method).toBe("POST");
    expect(requests[0].headers.get("authorization")).toBe(
      "Bearer runner-token",
    );
    expect(await requests[0].json()).toEqual({
      lease: "lease-asset",
      assetId: "source-1",
    });
    let called = false;
    await expect(
      fetchRunnerAsset(
        "https://savia.example",
        "runner-token",
        { id: "job-asset", lease: "lease-asset" },
        "https://untrusted.example/file",
        async () => {
          called = true;
          return new Response("should not be called");
        },
      ),
    ).rejects.toThrow("Invalid Runner asset identifier");
    expect(called).toBe(false);
  });

  it("rejects unsafe binary asset responses before buffering them", async () => {
    await expect(
      fetchRunnerAsset(
        "https://savia.example",
        "runner-token",
        { id: "job-asset", lease: "lease-asset" },
        "source-1",
        async () =>
          new Response(null, {
            status: 200,
            headers: {
              "content-type": "application/octet-stream",
              "cache-control": "private, no-store",
              "content-length": String(MAX_RUNNER_ASSET_BYTES + 1),
            },
          }),
      ),
    ).rejects.toThrow("Runner asset exceeds the 16 MiB limit.");
    await expect(
      fetchRunnerAsset(
        "https://savia.example",
        "runner-token",
        { id: "job-asset", lease: "lease-asset" },
        "source-1",
        async () =>
          new Response(new Uint8Array([1]), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
      ),
    ).rejects.toThrow("expected safety headers");
  });

  it("allows an explicitly raised asset cap without changing the default", async () => {
    const bytes = new Uint8Array(MAX_RUNNER_ASSET_BYTES + 1);
    const send: typeof fetch = async () =>
      new Response(bytes, {
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "private, no-store",
        },
      });
    const args = [
      "https://savia.example",
      "runner-token",
      { id: "job-asset", lease: "lease-asset" },
      "source-1",
    ] as const;

    await expect(fetchRunnerAsset(...args, send)).rejects.toThrow(
      "Runner asset exceeds the 16 MiB limit.",
    );
    await expect(
      fetchRunnerAsset(...args, send, undefined, 25 * 1024 * 1024),
    ).resolves.toHaveLength(MAX_RUNNER_ASSET_BYTES + 1);
    await expect(
      fetchRunnerAsset(...args, send, undefined, 25 * 1024 * 1024 + 1),
    ).rejects.toThrow("Invalid Runner asset size limit");
  });

  it("passes an opt-in size cap through the task context", async () => {
    let requestedLimit: number | undefined;
    await processNextRegisteredRunnerJob(
      "https://savia.example",
      "runner-token",
      {
        "procurement.rup-inspection": {
          capability: "procurement.rup-inspection",
          run: async (_input, context) => {
            await context.fetchAsset("source-1", 25 * 1024 * 1024);
            return null;
          },
        },
      },
      {
        claimRunnerJob: async () => ({
          data: {
            id: "2f33aa80-82ad-497f-82d5-703a3250c651",
            lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
            kind: "procurement.rup-inspection",
            capability: "procurement.rup-inspection",
            state: "running",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        completeRunnerJob: async () => null,
        renewRunnerJob: async () => null,
        reportRunnerProgress: async () => null,
        failRunnerJob: async () => null,
        fetchRunnerAsset: async (
          _origin,
          _token,
          _job,
          _assetId,
          _signal,
          maxBytes,
        ) => {
          requestedLimit = maxBytes;
          return new Uint8Array([1]);
        },
      },
    );
    expect(requestedLimit).toBe(25 * 1024 * 1024);
  });

  it("uploads a bounded binary artifact with lease and encoded filename headers", async () => {
    const bytes = new TextEncoder().encode("docx bytes");
    const sha256 = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    let request: Request | undefined;
    const send: typeof fetch = async (url, init) => {
      request = new Request(url, init);
      return Response.json(
        {
          data: {
            index: 7,
            name: "propuesta ñ.docx",
            size: bytes.byteLength,
            sha256,
          },
        },
        { status: 200 },
      );
    };
    await expect(
      uploadRunnerArtifact(
        "https://savia.example",
        "runner-token",
        {
          id: "2f33aa80-82ad-497f-82d5-703a3250c651",
          lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
        },
        { index: 7, name: "propuesta ñ.docx", bytes },
        send,
      ),
    ).resolves.toEqual({
      index: 7,
      name: "propuesta ñ.docx",
      size: bytes.byteLength,
      sha256,
    });
    expect(request?.url).toBe(
      "https://savia.example/v1/companion/runner/jobs/2f33aa80-82ad-497f-82d5-703a3250c651/artifacts/7",
    );
    expect(request?.method).toBe("PUT");
    expect(request?.redirect).toBe("error");
    expect(request?.headers.get("authorization")).toBe("Bearer runner-token");
    expect(request?.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(request?.headers.get("x-savia-runner-lease")).toBe(
      "2f33aa80-82ad-497f-82d5-703a3250c652",
    );
    expect(request?.headers.get("x-savia-runner-filename")).toBe(
      "propuesta%20%C3%B1.docx",
    );
    expect(new Uint8Array(await request!.arrayBuffer())).toEqual(bytes);
  });

  it("rejects invalid artifact metadata, empty or oversized bytes, and mismatched receipts", async () => {
    const send: typeof fetch = async () => Response.json({ data: {} });
    const common = {
      origin: "https://savia.example",
      token: "runner-token",
      job: {
        id: "2f33aa80-82ad-497f-82d5-703a3250c651",
        lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
      },
    } as const;
    for (const artifact of [
      { index: -1, name: "x.bin", bytes: new Uint8Array([1]) },
      { index: 256, name: "x.bin", bytes: new Uint8Array([1]) },
      { index: 1.5, name: "x.bin", bytes: new Uint8Array([1]) },
      { index: 1, name: "../x.bin", bytes: new Uint8Array([1]) },
      { index: 1, name: "x.bin", bytes: new Uint8Array() },
      {
        index: 1,
        name: "x.bin",
        bytes: new Uint8Array(MAX_RUNNER_ASSET_BYTES + 1),
      },
    ]) {
      await expect(
        uploadRunnerArtifact(
          common.origin,
          common.token,
          common.job,
          artifact,
          send,
        ),
      ).rejects.toThrow();
    }
    await expect(
      uploadRunnerArtifact(
        common.origin,
        common.token,
        common.job,
        { index: 1, name: "x.bin", bytes: new Uint8Array([1]) },
        send,
      ),
    ).rejects.toThrow("invalid artifact receipt");
  });

  it("dispatches only the registered kind and records handler failure", async () => {
    const finished: unknown[] = [];
    const processed = await processNextRegisteredRunnerJob(
      "https://savia.example",
      "token",
      {
        "procurement.submit": {
          capability: "procurement.submit",
          async run(input, context) {
            expect(input).toEqual({ requestId: "request-9" });
            await context.reportProgress({ stage: "validating" });
            const asset = await context.fetchAsset("source-9");
            expect(new TextDecoder().decode(asset)).toBe("source bytes");
            await context.uploadArtifact({
              index: 2,
              name: "result.docx",
              bytes: new TextEncoder().encode("result bytes"),
            });
            throw new Error("private upstream detail");
          },
        },
      },
      {
        claimRunnerJob: async (_origin, _token, capabilities) => {
          finished.push(capabilities);
          return {
            data: {
              id: "job-9",
              kind: "procurement.submit",
              capability: "procurement.submit",
              input: { requestId: "request-9" },
              lease: "lease-9",
            },
          };
        },
        completeRunnerJob: async () => {
          throw new Error("should not complete a failed task");
        },
        renewRunnerJob: async (_origin, _token, job) => {
          finished.push({ renewed: job.id });
          return { data: { expiresAt: "later" } };
        },
        reportRunnerProgress: async (_origin, _token, progress) => {
          finished.push(progress.progress);
          return {
            data: {
              id: progress.id,
              state: "running",
              progress: progress.progress,
            },
          };
        },
        failRunnerJob: async (_origin, _token, failure) => {
          finished.push(failure.error);
          return { data: null };
        },
        fetchRunnerAsset: async (_origin, _token, _job, assetId) => {
          finished.push(assetId);
          return new TextEncoder().encode("source bytes");
        },
        uploadRunnerArtifact: async (_origin, _token, _job, artifact) => {
          finished.push({ uploaded: artifact.name, index: artifact.index });
          return {
            index: artifact.index,
            name: artifact.name,
            size: artifact.bytes.byteLength,
            sha256: "0".repeat(64),
          };
        },
      },
    );
    expect(processed).toBe(true);
    expect(finished).toEqual([
      ["procurement.submit"],
      { stage: "validating" },
      "source-9",
      { uploaded: "result.docx", index: 2 },
      {
        code: "HANDLER_FAILED",
        message: "The registered task handler failed.",
      },
    ]);
  });

  it("retries only the exact receipt after an ambiguous network failure", async () => {
    vi.useFakeTimers();
    const claim = vi.fn(async () => ({
      data: {
        id: "receipt",
        kind: "diagnostic",
        capability: "diagnostic",
        lease: "one-lease",
      },
    }));
    const run = vi.fn(async () => ({ accepted: true }));
    const complete = vi
      .fn()
      .mockRejectedValueOnce("RUNNER_COMPLETION_TRANSIENT")
      .mockResolvedValueOnce({ data: null });
    const activity = vi.fn();
    const events: RunnerActivityEvent[] = [];
    const work = processNextRegisteredRunnerJob(
      "https://savia.example",
      "token",
      { diagnostic: { capability: "diagnostic", run } },
      {
        claimRunnerJob: claim,
        completeRunnerJob: complete,
        renewRunnerJob: vi.fn(),
        failRunnerJob: vi.fn(),
        reportRunnerProgress: vi.fn(),
        fetchRunnerAsset: vi.fn(),
      },
      activity,
      (event) => events.push(event),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(await work).toBe(true);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]).toEqual(complete.mock.calls[0]);
    expect(activity.mock.calls.flat()).toEqual([
      "processing",
      "delivering",
      "retrying",
    ]);
    expect(events).toEqual([
      { id: "receipt", kind: "diagnostic", phase: "processing" },
      { id: "receipt", kind: "diagnostic", phase: "delivering" },
      { id: "receipt", kind: "diagnostic", phase: "retrying", attempt: 1 },
      { id: "receipt", kind: "diagnostic", phase: "delivering" },
      { id: "receipt", kind: "diagnostic", phase: "succeeded" },
    ]);
  });

  it("reports only safe identifiers and phases around asset operations", async () => {
    const events: RunnerActivityEvent[] = [];
    const api = activityApi();
    const complete = vi.spyOn(api, "completeRunnerJob");
    const run = vi.fn(async (_input: unknown, context: RunnerTaskContext) => {
      await context.fetchAsset("private-asset");
      await context.uploadArtifact({
        index: 0,
        name: "private-file",
        bytes: new Uint8Array([1]),
      });
      return { secret: "private-output" };
    });
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "private-token",
        { diagnostic: { capability: "diagnostic", run } },
        api,
        undefined,
        (event) => events.push(event),
      ),
    ).resolves.toBe(true);
    expect(events).toEqual(
      [
        "processing",
        "fetching",
        "processing",
        "uploading",
        "processing",
        "delivering",
        "succeeded",
      ].map((phase) => ({ id: "job-activity", kind: "diagnostic", phase })),
    );
    expect(JSON.stringify(events)).not.toContain("private");
    expect(run).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("reports confirmed failures and unconfirmed failure delivery without exposing errors", async () => {
    const api = activityApi();
    const events: RunnerActivityEvent[] = [];
    const registry = {
      diagnostic: {
        capability: "diagnostic",
        run: async () => {
          throw new Error("private failure");
        },
      },
    };
    const process = () =>
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "private-token",
        registry,
        api,
        undefined,
        (event) => events.push(event),
      );
    await expect(process()).resolves.toBe(true);
    api.failRunnerJob = async () => {
      throw new Error("private transport error");
    };
    await expect(process()).rejects.toThrow("private transport error");
    expect(events.map(({ phase }) => phase)).toEqual([
      "processing",
      "failed",
      "processing",
      "unconfirmed",
    ]);
    expect(JSON.stringify(events)).not.toContain("private");
  });

  it("reports unknown completion without failing or rerunning the handler", async () => {
    const api = activityApi();
    const complete = vi
      .spyOn(api, "completeRunnerJob")
      .mockRejectedValue(new Error("private error"));
    const fail = vi.spyOn(api, "failRunnerJob");
    const run = vi.fn(async () => null);
    const events: RunnerActivityEvent[] = [];
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "private-token",
        { diagnostic: { capability: "diagnostic", run } },
        api,
        undefined,
        (event) => events.push(event),
      ),
    ).rejects.toThrow("private error");
    expect(events.map(({ phase }) => phase)).toEqual([
      "processing",
      "delivering",
      "unconfirmed",
    ]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();
    expect(JSON.stringify(events)).not.toContain("private");
  });

  it("marks exhausted delivery retries unconfirmed after the backoff", async () => {
    vi.useFakeTimers();
    const api = activityApi();
    const complete = vi
      .spyOn(api, "completeRunnerJob")
      .mockRejectedValue("RUNNER_COMPLETION_TRANSIENT");
    const fail = vi.spyOn(api, "failRunnerJob");
    const run = vi.fn(async () => null);
    const events: RunnerActivityEvent[] = [];
    const work = processNextRegisteredRunnerJob(
      "https://savia.example",
      "token",
      { diagnostic: { capability: "diagnostic", run } },
      api,
      undefined,
      (event) => events.push(event),
    );
    const rejection = expect(work).rejects.toBe("RUNNER_COMPLETION_TRANSIENT");
    await vi.advanceTimersByTimeAsync(20_000);
    await rejection;
    expect(
      events
        .filter(({ phase }) => phase === "retrying")
        .map(({ attempt }) => attempt),
    ).toEqual([1, 2, 3, 4]);
    expect(events.at(-1)?.phase).toBe("unconfirmed");
    expect(run).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(5);
    expect(fail).not.toHaveBeenCalled();
  });

  it("keeps observer failures independent of execution and delivery", async () => {
    const api = activityApi();
    const complete = vi.spyOn(api, "completeRunnerJob");
    const run = vi.fn(async () => null);
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "token",
        { diagnostic: { capability: "diagnostic", run } },
        api,
        () => {
          throw new Error("observer failed");
        },
        async () => {
          throw new Error("async observer failed");
        },
      ),
    ).resolves.toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("emits no activity when there is no work", async () => {
    const api = activityApi();
    api.claimRunnerJob = vi.fn(async () => ({ data: null }));
    const onEvent = vi.fn();
    const registry = {
      diagnostic: { capability: "diagnostic", run: async () => null },
    };
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "token",
        registry,
        api,
        undefined,
        onEvent,
      ),
    ).resolves.toBe(false);
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "token",
        {},
        api,
        undefined,
        onEvent,
      ),
    ).resolves.toBe(false);
    expect(api.claimRunnerJob).toHaveBeenCalledTimes(1);
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("leaves a successful handler result retryable when completion transport fails", async () => {
    const failures: unknown[] = [];
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "token",
        {
          "procurement.submit": {
            capability: "procurement.submit",
            async run() {
              return { accepted: true };
            },
          },
        },
        {
          claimRunnerJob: async () => ({
            data: {
              id: "job-10",
              kind: "procurement.submit",
              capability: "procurement.submit",
              lease: "lease-10",
            },
          }),
          completeRunnerJob: async () => {
            throw new Error("temporary network issue");
          },
          renewRunnerJob: async () => ({ data: { expiresAt: "later" } }),
          reportRunnerProgress: async () => ({ data: null }),
          failRunnerJob: async (_origin, _token, failure) => {
            failures.push(failure);
            return { data: null };
          },
          fetchRunnerAsset: async () => new Uint8Array(),
        },
      ),
    ).rejects.toThrow("temporary network issue");
    expect(failures).toEqual([]);
  });

  it("renews opted-in long tasks every 45 seconds and aborts them after renewal fails", async () => {
    vi.useFakeTimers();
    const failures: unknown[] = [];
    let renewals = 0;
    let assetRequests = 0;
    let artifactRequests = 0;
    const cycle = processNextRegisteredRunnerJob(
      "https://savia.example",
      "token",
      {
        "procurement.proposal": {
          capability: "procurement.proposal",
          renewWhileRunning: true,
          async run(_input, context) {
            await new Promise<void>((resolve) => {
              context.signal.addEventListener("abort", () => resolve(), {
                once: true,
              });
            });
            await expect(context.fetchAsset("asset-1")).rejects.toThrow(
              "lease is no longer active",
            );
            await expect(
              context.uploadArtifact({
                index: 0,
                name: "proposal.docx",
                bytes: new Uint8Array([1]),
              }),
            ).rejects.toThrow("lease is no longer active");
            return { cancelled: true };
          },
        },
      },
      {
        claimRunnerJob: async () => ({
          data: {
            id: "2f33aa80-82ad-497f-82d5-703a3250c651",
            kind: "procurement.proposal",
            capability: "procurement.proposal",
            lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
          },
        }),
        completeRunnerJob: async () => ({ data: null }),
        renewRunnerJob: async () => {
          renewals++;
          throw new Error("lease expired");
        },
        reportRunnerProgress: async () => ({ data: null }),
        failRunnerJob: async (_origin, _token, failure) => {
          failures.push(failure);
          return { data: null };
        },
        fetchRunnerAsset: async () => {
          assetRequests++;
          return new Uint8Array();
        },
        uploadRunnerArtifact: async () => {
          artifactRequests++;
          return {
            index: 0,
            name: "proposal.docx",
            size: 1,
            sha256: "0".repeat(64),
          };
        },
      },
    );
    await vi.advanceTimersByTimeAsync(45_000);
    await expect(cycle).resolves.toBe(true);
    expect(renewals).toBe(1);
    expect(assetRequests).toBe(0);
    expect(artifactRequests).toBe(0);
    expect(failures).toEqual([
      {
        id: "2f33aa80-82ad-497f-82d5-703a3250c651",
        lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
        error: {
          code: "LEASE_RENEWAL_FAILED",
          message: "The Runner lease could not be renewed.",
        },
      },
    ]);
  });

  it("clears the long-task heartbeat when the handler finishes", async () => {
    vi.useFakeTimers();
    let renewals = 0;
    await expect(
      processNextRegisteredRunnerJob(
        "https://savia.example",
        "token",
        {
          "procurement.proposal": {
            capability: "procurement.proposal",
            renewWhileRunning: true,
            async run() {
              return { complete: true };
            },
          },
        },
        {
          claimRunnerJob: async () => ({
            data: {
              id: "2f33aa80-82ad-497f-82d5-703a3250c651",
              kind: "procurement.proposal",
              capability: "procurement.proposal",
              lease: "2f33aa80-82ad-497f-82d5-703a3250c652",
            },
          }),
          completeRunnerJob: async () => ({ data: null }),
          renewRunnerJob: async () => {
            renewals++;
            return { data: { expiresAt: "later" } };
          },
          reportRunnerProgress: async () => ({ data: null }),
          failRunnerJob: async () => ({ data: null }),
          fetchRunnerAsset: async () => new Uint8Array(),
        },
      ),
    ).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(renewals).toBe(0);
  });
});
