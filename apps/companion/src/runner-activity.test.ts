import { describe, expect, it } from "vitest";
import {
  activityRows as mergeRows,
  inventoryRows,
  elapsedTime,
  jobLabel,
  recordActivity,
  type Activity,
} from "./runner-activity";
import type { RunnerJob } from "./runner-api";

const activityRows = (history: Activity[], jobs: RunnerJob[]) =>
  mergeRows(history, inventoryRows(jobs));
const job = { id: "local", kind: "savia.ai.chat" };
const remote = (state: RunnerJob["state"], id = job.id): RunnerJob => ({
  ...job,
  id,
  state,
  createdAt: new Date(100).toISOString(),
  result: null,
});

describe("Runner activity", () => {
  it("preserves a completed trace across stale and empty inventories", () => {
    let history = recordActivity([], { ...job, phase: "processing" }, 1000);
    history = recordActivity(
      history,
      { ...job, phase: "inference", model: "gpt-6-luna" },
      1200,
    );
    history = recordActivity(
      history,
      { ...job, phase: "tools", count: 2 },
      1400,
    );
    history = recordActivity(
      history,
      { ...job, phase: "retrying", attempt: 1 },
      2000,
    );
    history = recordActivity(history, { ...job, phase: "succeeded" }, 4000);
    const rows = activityRows(history, [remote("running")]);
    expect(rows).toEqual(activityRows(history, []));
    expect(rows).toMatchObject([
      {
        state: "succeeded",
        trace: {
          startedAt: 1000,
          endedAt: 4000,
          model: "gpt-6-luna",
          steps: [
            { label: "Runner claimed" },
            { label: "Runner using model" },
            { label: "Runner tool requests", count: 2 },
            { label: "retrying", count: 1 },
            { label: "Runner delivered" },
          ],
        },
      },
    ]);
  });

  it("distinguishes a missed confirmation from a failed task, and accepts a later receipt", () => {
    const history = recordActivity([], { ...job, phase: "unconfirmed" });
    expect(activityRows(history, [remote("running")])[0].state).toBe(
      "unconfirmed",
    );
    expect(activityRows(history, [remote("succeeded")])[0].state).toBe(
      "succeeded",
    );
    const failed = recordActivity([], { ...job, phase: "failed" });
    expect(activityRows(failed, [remote("interrupted")])[0].state).toBe(
      "failed",
    );
  });

  it("allows recovery of an interrupted diagnostic and starts a fresh trace for the same ID", () => {
    const diagnostic = { ...job, kind: "diagnostic" };
    const history = recordActivity(
      [],
      { ...diagnostic, phase: "unconfirmed" },
      100,
    );
    const jobs = [
      { ...remote("interrupted"), ...diagnostic, canResume: true as const },
    ];
    expect(activityRows(history, jobs)[0]).toMatchObject({
      resume: true,
      state: "interrupted",
    });
    const fresh = recordActivity(
      history,
      { ...diagnostic, phase: "processing" },
      500,
    );
    expect(activityRows(fresh, jobs)[0]).toMatchObject({
      resume: false,
      state: "running",
    });
    expect(fresh[0].startedAt).toBe(500);
    expect(fresh[0].steps).toHaveLength(1);
  });

  it("keeps running and queued jobs first, regardless of server clock skew", () => {
    const jobs = [
      remote("queued", "waiting"),
      remote("succeeded", "finished"),
      remote("running", "active"),
    ];
    expect(activityRows([], jobs).map(({ id }) => id)).toEqual([
      "active",
      "waiting",
      "finished",
    ]);
  });

  it("keeps bounded local metadata and excludes server-supplied copy, model input and results", () => {
    let history: Activity[] = [];
    for (let i = 0; i < 15; i++) {
      const data = {
        id: String(i),
        kind: "private title",
        input: "private input",
        lease: "private lease",
      };
      for (let step = 0; step < 42; step++)
        history = recordActivity(
          history,
          { ...data, phase: "processing" },
          step,
        );
    }
    expect(history).toHaveLength(10);
    expect(history[0].steps).toHaveLength(32);
    expect(history[0].label).toBe("Runner other job");
    expect(jobLabel("toString")).toBe("Runner other job");
    const rows = activityRows(history, [
      {
        ...remote("succeeded", "14"),
        kind: "diagnostic",
        progress: "private progress",
        result: {
          platform: "macos",
          arch: "private details",
          version: "private version",
        },
        error: { code: "private code", message: "private message" },
      },
    ]);
    expect(rows).toHaveLength(10);
    expect(JSON.stringify(rows)).not.toContain("private");
    expect(
      activityRows([], [{ ...remote("succeeded"), createdAt: "bogus" }]),
    ).toEqual([]);
  });

  it("formats elapsed time and tolerates a clock adjustment", () => {
    expect(elapsedTime(61000)).toBe("01:01");
    expect(elapsedTime(-123)).toBe("00:00");
    expect(elapsedTime(3600900)).toBe("60:00");
  });
});
