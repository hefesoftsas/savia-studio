import { describe, expect, it } from "vitest";
import {
  appendRunnerHealthEvent,
  serializeRunnerHealthHistory,
} from "./runner-health";

describe("Runner health history", () => {
  it("keeps only bounded, categorized events without request details", () => {
    let history = [] as ReturnType<typeof appendRunnerHealthEvent>;
    for (let at = 0; at < 12; at++) {
      history = appendRunnerHealthEvent(
        history,
        at % 2 === 0 ? "offline" : "recovered",
        at,
      );
    }

    expect(history).toHaveLength(8);
    expect(history[0]).toEqual({ kind: "recovered", at: 11 });
    expect(JSON.stringify(history)).not.toMatch(/token|origin|job|private/i);
  });

  it("does not add repeated polling failures to the timeline", () => {
    const first = appendRunnerHealthEvent([], "offline", 10);
    expect(appendRunnerHealthEvent(first, "offline", 20)).toEqual(first);
    expect(appendRunnerHealthEvent(first, "recovered", 30)).toEqual([
      { kind: "recovered", at: 30 },
      { kind: "offline", at: 10 },
    ]);
  });

  it("exports only allowlisted event kinds and timestamps", () => {
    const serialized = serializeRunnerHealthHistory([
      {
        kind: "offline",
        at: 123,
        origin: "https://private.example",
        token: "secret-token",
        job: { id: "private-job", input: "confidential" },
      },
      { kind: "private_event", at: 456, email: "person@example.test" },
      { kind: "connected", at: Number.NaN },
      "not an event",
    ]);

    expect(JSON.parse(serialized)).toEqual({
      format: "savia-runner-health-v1",
      events: [{ kind: "offline", at: 123 }],
    });
    expect(serialized).not.toMatch(
      /private\.example|secret-token|private-job|confidential|person@example\.test/,
    );
  });
});
