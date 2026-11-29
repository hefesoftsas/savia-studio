import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import { PageSaveQueue } from "./save-queue";

describe("page autosave", () => {
  it("serializes edits and uses the acknowledged version for the newer draft", async () => {
    let release!: () => void;
    const calls: Array<[string, number]> = [];
    const queue = new PageSaveQueue(3, async (draft: string, version) => {
      calls.push([draft, version]);
      if (calls.length === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return { version: version + 1 };
    });
    const first = queue.save("first");
    const second = queue.save("second");
    expect(calls).toEqual([["first", 3]]);
    release();
    await Promise.all([first, second]);
    expect(calls).toEqual([
      ["first", 3],
      ["second", 4],
    ]);
  });
  it("stops queued writes after a conflict instead of overwriting newer server data", async () => {
    let calls = 0;
    const queue = new PageSaveQueue(3, async () => {
      calls++;
      throw new ApiClientError(409, "VERSION_CONFLICT", "conflict");
    });
    await expect(queue.save("draft")).rejects.toThrow("conflict");
    await expect(queue.save("newer draft")).rejects.toThrow("conflict");
    await expect(queue.retry("newer draft")).rejects.toThrow("conflict");
    expect(calls).toBe(1);
  });

  it("restarts a failed chain only with the latest draft and acknowledged version", async () => {
    const calls: Array<[string, number]> = [];
    const queue = new PageSaveQueue(3, async (draft: string, version) => {
      calls.push([draft, version]);
      if (draft === "offline") throw new TypeError("Network unavailable");
      return { version: version + 1 };
    });
    await expect(queue.save("confirmed")).resolves.toEqual({ version: 4 });
    const offline = queue.save("offline");
    const queued = queue.save("superseded");
    const failures = await Promise.allSettled([offline, queued]);
    expect(failures.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);

    const retry = queue.retry("latest draft");
    expect(queue.retry("latest draft")).toBe(retry);
    await expect(retry).resolves.toEqual({ version: 5 });
    expect(calls).toEqual([
      ["confirmed", 3],
      ["offline", 4],
      ["latest draft", 4],
    ]);
  });

  it("keeps uncertain writes across further failures until the saved version can be checked", async () => {
    const responseLost = new TypeError("Response lost");
    const conflict = new ApiClientError(409, "VERSION_CONFLICT", "New version");
    const first = { version: 4, text: "first draft" };
    const latest = { version: 5, text: "latest draft" };
    const write = vi
      .fn<(text: string, version: number) => Promise<typeof first>>()
      .mockRejectedValueOnce(responseLost)
      .mockRejectedValueOnce(responseLost)
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce(latest);
    const confirm = vi.fn();
    const readCurrent = vi
      .fn()
      .mockRejectedValueOnce(new Error("Read unavailable"))
      .mockResolvedValueOnce({ page: first, confirm });
    const queue = new PageSaveQueue(3, write, {
      readCurrent,
      fingerprint: async (draft) =>
        typeof draft === "string" ? draft : draft.text,
    });

    await expect(queue.save(first.text)).rejects.toBe(responseLost);
    await expect(queue.retry(latest.text)).rejects.toBe(responseLost);
    await expect(queue.retry(latest.text)).rejects.toBe(responseLost);
    await expect(queue.retry(latest.text)).resolves.toBe(latest);
    expect(confirm).toHaveBeenCalledOnce();
    expect(write.mock.calls).toEqual([
      [first.text, 3],
      [latest.text, 3],
      [latest.text, 3],
      [latest.text, 3],
      [latest.text, 4],
    ]);
  });
});
