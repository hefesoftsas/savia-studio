import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPluginProject } from "../plugin-ide-project";
import { analyzeVisualSource } from "../plugin-visual-source-analysis";
import { inspectVisualSource } from "../plugin-visual-source";

const { workers, WorkerFixture } = vi.hoisted(() => {
  const workers: WorkerFixture[] = [];
  class WorkerFixture {
    onmessage?: (event: MessageEvent) => void;
    onerror?: () => void;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
  }
  return { workers, WorkerFixture };
});

vi.mock("../plugin-visual-source-worker?worker", () => ({
  default: WorkerFixture,
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  workers.length = 0;
  vi.useRealTimers();
});

it("terminates the isolated worker after a successful inspection", async () => {
  const files = createPluginProject();
  const result = inspectVisualSource(files);
  expect(workers[0].postMessage).toHaveBeenCalledWith({
    id: 1,
    kind: "inspectVisual",
    files,
  });
  workers[0].onmessage?.(
    new MessageEvent("message", {
      data: { id: 1, analysis: analyzeVisualSource(files) },
    }),
  );
  const inspection = await result;
  expect(inspection.targets.map((target) => target.tag)).toEqual([
    "section",
    "h2",
    "p",
    "button",
  ]);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});

it("stops work on abort, including a signal already aborted", async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(
    inspectVisualSource(createPluginProject(), abort.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(workers).toHaveLength(0);
  const active = new AbortController();
  const result = inspectVisualSource(createPluginProject(), active.signal);
  const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
  active.abort();
  await rejected;
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  workers[0].onmessage?.(
    new MessageEvent("message", { data: { id: 1, error: "late" } }),
  );
});

it("terminates the worker on timeout or failure", async () => {
  const result = expect(
    inspectVisualSource(createPluginProject()),
  ).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(30_000);
  await result;
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  const next = expect(
    inspectVisualSource(createPluginProject()),
  ).rejects.toThrow("failed");
  workers[1].onerror?.();
  await next;
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});
