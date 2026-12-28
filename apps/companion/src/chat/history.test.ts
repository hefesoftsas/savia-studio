import { describe, expect, it, vi } from "vitest";
import { ChatStorage } from "./history";
import { addPrompt, defaults, emptyLibrary, newThread } from "./conversation";
import type { native } from "../client";

const data = {
  ...emptyLibrary(),
  threads: [addPrompt(newThread(defaults()), "alpha", [])],
};

describe("native chat history write queue", () => {
  it("uses the observed revision, serializes slow writes and clears after the last one", async () => {
    let finish!: () => void;
    const deferred = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ data: null, revision: null })
      .mockImplementationOnce(async () => {
        await deferred;
        return "first";
      })
      .mockResolvedValueOnce("second")
      .mockResolvedValueOnce(undefined);
    const store = new ChatStorage(invoke as typeof native);
    expect((await store.read()).remembered).toBe(false);
    const first = store.write(data);
    const second = store.write({
      ...data,
      threads: [
        ...data.threads,
        addPrompt(newThread(defaults(), true), "private", []),
      ],
    });
    const clear = store.write(null);
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(2);
    finish();
    await Promise.all([first, second, clear]);
    expect(invoke.mock.calls).toEqual([
      ["chat_history_load"],
      ["chat_history_save", { expectedRevision: null, data }],
      ["chat_history_save", { expectedRevision: "first", data }],
      ["chat_history_clear", { expectedRevision: "second" }],
    ]);
  });

  it("rejects malformed data and refuses writes before a successful load", async () => {
    const invoke = vi.fn().mockResolvedValue({
      revision: "initial",
      data: { ...data, version: 9 },
    });
    const store = new ChatStorage(invoke as typeof native);
    await expect(store.read()).rejects.toBe("CHAT_HISTORY_CORRUPT");
    await expect(store.write(data)).rejects.toBe("CHAT_HISTORY_UNAVAILABLE");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("does not change revision after a failed update or save without an explicit write", async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ revision: "initial", data })
      .mockRejectedValueOnce("CHAT_HISTORY_CONFLICT")
      .mockResolvedValueOnce("next");
    const store = new ChatStorage(invoke as typeof native);
    expect((await store.read()).data).toEqual(data);
    expect(invoke).toHaveBeenCalledTimes(1);
    await expect(store.write(data)).rejects.toBe("CHAT_HISTORY_CONFLICT");
    await store.write(data);
    expect(invoke.mock.calls[2]).toEqual([
      "chat_history_save",
      { expectedRevision: "initial", data },
    ]);
  });
});
