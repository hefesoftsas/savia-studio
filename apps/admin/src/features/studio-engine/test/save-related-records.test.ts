import { afterEach, expect, it, vi } from "vitest";
import { saveRelatedRecords } from "../save-related-records";
import { api, createStudioRequest } from "../api";
const { workspace, runtime } = vi.hoisted(() => {
  const workspace = {
    store: {
      enqueueBundle: vi.fn(),
      enqueueBundleWithInput: vi.fn(),
      observeBundleReceipt: vi.fn(),
    },
    syncNow: vi.fn(),
    requestSync: vi.fn(),
    request: vi.fn(),
  };
  return {
    workspace,
    request: workspace.request,
    runtime: { localWorkspace: workspace as typeof workspace | undefined },
  };
});
vi.mock("../api", () => ({
  api: vi.fn(),
  createStudioRequest: vi.fn(() => workspace.request),
}));
vi.mock("../runtime", () => ({ getStudioRuntime: () => runtime }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  runtime.localWorkspace = workspace;
});
it("commits the form offline without HTTP writes or waiting for synchronization", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const definitions = [{ id: "relation" }];
  vi.mocked(api).mockResolvedValue({ data: definitions });
  workspace.store.enqueueBundle.mockResolvedValue({
    id: "p",
    _version: 2,
    _localPending: true,
  });
  workspace.syncNow.mockImplementation(() => new Promise(() => {}));
  const result = await saveRelatedRecords(
    "parents",
    { name: "Changed" },
    { id: "p", _version: 1 },
    [],
    "stable-key",
  );
  expect(result).toMatchObject({ id: "p", _localPending: true });
  expect(api).toHaveBeenCalledExactlyOnceWith("/collection-relations");
  expect(workspace.store.enqueueBundle).toHaveBeenCalledWith(
    "parents",
    {
      record: { data: { name: "Changed" }, id: "p", version: 1 },
      relations: [],
    },
    definitions,
    "stable-key",
  );
  expect(workspace.syncNow).not.toHaveBeenCalled();
  expect(workspace.requestSync).toHaveBeenCalledOnce();
});
it("waits for the local transaction and propagates overlap failures", async () => {
  vi.mocked(api).mockResolvedValue({ data: [] });
  let reject!: (error: Error) => void;
  workspace.store.enqueueBundle.mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const save = saveRelatedRecords("parents", {}, undefined, [], "key");
  await vi.waitFor(() =>
    expect(workspace.store.enqueueBundle).toHaveBeenCalledOnce(),
  );
  expect(workspace.requestSync).not.toHaveBeenCalled();
  reject(new Error("Resolve this record's pending form first"));
  await expect(save).rejects.toThrow("pending form");
  expect(workspace.requestSync).not.toHaveBeenCalled();
});
it("retains the online atomic endpoint outside local workspaces", async () => {
  runtime.localWorkspace = undefined;
  vi.mocked(api).mockResolvedValue({ data: { id: "p" } });
  await expect(
    saveRelatedRecords("parents", {}, undefined, [], "key"),
  ).resolves.toMatchObject({ id: "p" });
  expect(api).toHaveBeenCalledWith(
    "/record-bundles/parents",
    "POST",
    { record: { data: {} }, relations: [] },
    { headers: { "Idempotency-Key": "key" } },
  );
});
it("forwards the exact remote bundle receipt before returning the parent", async () => {
  runtime.localWorkspace = undefined;
  const receipt = {
    data: { id: "p", _version: 2 },
    related: [{ relationId: "relation", records: [{ id: "c", _version: 1 }] }],
  };
  const events: string[] = [];
  const receive = vi.fn(() => events.push("receipt"));
  const controller = new AbortController();
  vi.mocked(api).mockResolvedValue(receipt);

  const saved = await saveRelatedRecords("parents", {}, undefined, [], "key", {
    signal: controller.signal,
    receive,
  }).then((result) => {
    events.push("returned");
    return result;
  });

  expect(saved).toBe(receipt.data);
  expect(events).toEqual(["receipt", "returned"]);
  expect(receive).toHaveBeenCalledExactlyOnceWith(receipt);
});
it("recovers a committed remote bundle after the write response is lost", async () => {
  runtime.localWorkspace = undefined;
  const receipt = {
    data: { id: "p", _version: 1 },
    related: [{ relationId: "children", records: [{ id: "c", _version: 1 }] }],
  };
  const body = {
    record: { data: { name: "Parent" } },
    relations: [
      { relationId: "children", rows: [{ data: { name: "Child" } }] },
    ],
  };
  const controller = new AbortController();
  const receive = vi.fn();
  vi.mocked(api).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  workspace.request.mockResolvedValueOnce(receipt);

  await expect(
    saveRelatedRecords(
      "parents",
      body.record.data,
      undefined,
      body.relations,
      "key",
      {
        signal: controller.signal,
        receive,
      },
    ),
  ).resolves.toBe(receipt.data);

  expect(api).toHaveBeenCalledOnce();
  expect(createStudioRequest).toHaveBeenCalledExactlyOnceWith(runtime);
  expect(workspace.request).toHaveBeenCalledExactlyOnceWith(
    "/record-bundles/parents?receipt=only",
    "POST",
    body,
    {
      headers: { "Idempotency-Key": "key" },
      signal: controller.signal,
    },
  );
  expect(receive).toHaveBeenCalledExactlyOnceWith(receipt);
});
it("retains the original failure if receipt-only recovery fails", async () => {
  runtime.localWorkspace = undefined;
  const failed = Object.assign(new Error("Bad gateway"), { status: 502 });
  vi.mocked(api).mockRejectedValueOnce(failed);
  workspace.request.mockRejectedValueOnce(
    Object.assign(new Error("Missing receipt"), { status: 404 }),
  );

  await expect(
    saveRelatedRecords("parents", {}, undefined, [], "key"),
  ).rejects.toBe(failed);
  expect(api).toHaveBeenCalledOnce();
  expect(workspace.request).toHaveBeenCalledOnce();
});
it.each([
  Object.assign(new Error("Missing required field"), { status: 422 }),
  new DOMException("The Studio session changed", "AbortError"),
])(
  "does not look up receipts for rejected or canceled saves ($message)",
  async (failure) => {
    runtime.localWorkspace = undefined;
    vi.mocked(api).mockRejectedValueOnce(failure);
    await expect(
      saveRelatedRecords("parents", {}, undefined, [], "key"),
    ).rejects.toBe(failure);
    expect(workspace.request).not.toHaveBeenCalled();
  },
);
it("forwards a local bundle acknowledgment while retaining the observer", async () => {
  const receipt = {
    data: { id: "p", _version: 2 },
    related: [{ relationId: "relation", records: [{ id: "c", _version: 1 }] }],
  };
  const receive = vi.fn();
  const unsubscribe = vi.fn();
  const controller = new AbortController();
  let acknowledge!: (value: typeof receipt) => void;
  vi.mocked(api).mockResolvedValue({ data: [] });
  workspace.store.observeBundleReceipt.mockImplementation((key, onReceipt) => {
    expect(key).toBe("key");
    expect(onReceipt).toBe(receive);
    acknowledge = onReceipt;
    return unsubscribe;
  });
  workspace.store.enqueueBundle.mockImplementation(async () => {
    expect(workspace.store.observeBundleReceipt).toHaveBeenCalledOnce();
    acknowledge(receipt);
    return { id: "p", _version: 2, _localPending: true };
  });

  const saved = await saveRelatedRecords("parents", {}, undefined, [], "key", {
    signal: controller.signal,
    receive,
  });

  expect(saved).toMatchObject({ id: "p", _localPending: true });
  expect(receive).toHaveBeenCalledExactlyOnceWith(receipt);
  expect(unsubscribe).not.toHaveBeenCalled();
});
it("unsubscribes a local bundle receipt observer when enqueue fails", async () => {
  const receive = vi.fn();
  const unsubscribe = vi.fn();
  const controller = new AbortController();
  vi.mocked(api).mockResolvedValue({ data: [] });
  workspace.store.observeBundleReceipt.mockReturnValue(unsubscribe);
  workspace.store.enqueueBundleWithInput.mockRejectedValue(
    new Error("enqueue failed"),
  );

  await expect(
    saveRelatedRecords("parents", {}, undefined, [], "key", {
      signal: controller.signal,
      receive,
      setRecovery: vi.fn(),
    }),
  ).rejects.toThrow("enqueue failed");

  expect(workspace.store.enqueueBundleWithInput).toHaveBeenCalledOnce();
  expect(workspace.store.enqueueBundle).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledOnce();
});
it("defers a receipt-only lookup using the exact enriched local bundle input", async () => {
  const controller = new AbortController();
  const receive = vi.fn();
  const setRecovery = vi.fn();
  const receipt = {
    data: { id: "parent-id", _version: 2 },
    related: [
      { relationId: "relation", records: [{ id: "child-id", _version: 1 }] },
    ],
  };
  const staged = {
    data: { id: "parent-id", _version: 1, _localPending: true },
    input: {
      record: { clientId: "parent-id", data: { name: "Normalized" } },
      relations: [
        {
          relationId: "relation",
          previousIds: [],
          rows: [{ clientId: "child-id", data: { name: "Child" } }],
        },
      ],
    },
  };
  vi.mocked(api).mockResolvedValue({ data: [] });
  workspace.store.enqueueBundleWithInput.mockResolvedValue(staged);
  workspace.request.mockResolvedValue(receipt);

  const saved = await saveRelatedRecords("parents", {}, undefined, [], "key", {
    signal: controller.signal,
    receive,
    setRecovery,
  });

  expect(saved).toBe(staged.data);
  expect(workspace.store.enqueueBundleWithInput).toHaveBeenCalledOnce();
  expect(workspace.store.enqueueBundle).not.toHaveBeenCalled();
  expect(setRecovery).toHaveBeenCalledOnce();
  expect(createStudioRequest).toHaveBeenCalledExactlyOnceWith(runtime);
  expect(workspace.request).not.toHaveBeenCalled();
  const lookup = setRecovery.mock.calls[0][0];
  await expect(lookup()).resolves.toBe(receipt);
  expect(createStudioRequest).toHaveBeenCalledOnce();
  expect(workspace.request).toHaveBeenCalledWith(
    "/record-bundles/parents?receipt=only",
    "POST",
    staged.input,
    {
      headers: { "Idempotency-Key": "key" },
      signal: controller.signal,
    },
  );
  expect(receive).not.toHaveBeenCalled();
});
it("preserves the offline restriction outside local workspaces", async () => {
  runtime.localWorkspace = undefined;
  vi.stubGlobal("navigator", { onLine: false });
  await expect(
    saveRelatedRecords("parents", {}, undefined, [], "key"),
  ).rejects.toThrow("necesita conexión");
  expect(api).not.toHaveBeenCalled();
});
