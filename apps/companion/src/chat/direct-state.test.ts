import { describe, it, expect } from "vitest";
import {
  duration,
  fresh,
  issue,
  needsReview,
  notification,
  reduce,
  selectionValid,
  type Catalog,
  type Notice,
  type Session,
} from "./direct-state";

const choice = (id: string) => ({ id, label: id, description: "" });
const catalog: Catalog = {
  agent: "codex",
  model: "model",
  agents: [choice("codex"), choice("role:worker")],
  models: [choice("model"), choice("model2")],
  skills: [choice("local")],
};
const event = (
  session: Session,
  notice: Notice,
  connection = "test",
  now = 20,
) => reduce(session, { type: "event", connection, now, notice });
const ready = () =>
  event(reduce(fresh(), { type: "connect", connection: "test" }), {
    type: "ready",
    catalog,
  });
const running = () => reduce(ready(), { type: "send", text: "one", now: 10 });

describe("native desktop agent sessions", () => {
  it("accepts only advertised selections and keeps an invalidated selection visible", () => {
    const s = ready();
    expect(selectionValid(s.catalog, s.selected)).toBe(true);
    const picked = reduce(s, { type: "select", change: { skills: ["local"] } });
    const refreshed = event(picked, {
      type: "catalog",
      catalog: { ...catalog, skills: [] },
    });
    expect(refreshed.selected.skills).toEqual(["local"]);
    expect(selectionValid(refreshed.catalog, refreshed.selected)).toBe(false);
    expect(
      reduce(refreshed, { type: "send", text: "do not forward", now: 1 }),
    ).toEqual(refreshed);
    expect(selectionValid(s.catalog, { ...s.selected, agent: "unknown" })).toBe(
      false,
    );
  });
  it("ties every event to the connection and drops private or malformed records", () => {
    const s = running();
    const notice = { type: "text", text: "stale" } as const;
    expect(event(s, notice, "former")).toBe(s);
    expect(
      notification.safeParse({ type: "reasoning", text: "hidden" }).success,
    ).toBe(false);
    expect(
      notification.safeParse({ type: "permission", detail: "missing key" })
        .success,
    ).toBe(false);
    expect(
      notification.safeParse({
        type: "activity",
        id: "x",
        kind: "file",
        status: "running",
        title: "Read",
        detail: "notes.md",
        output: "private",
      }).data,
    ).not.toHaveProperty("output");
    expect(issue(new Error("raw CLI failure"))).toBe("unavailable");
  });
  it("updates matching steps in place, keeps independent reviews, and never carries approval text into replies", () => {
    const step = {
      type: "activity",
      id: "read",
      kind: "file",
      title: "Read",
      detail: "notes.md",
      status: "running",
    } as const;
    let s = event(running(), step);
    for (const key of ["a", "a", "b"])
      s = event(s, {
        type: "permission",
        kind: "file",
        key,
        detail: "one-time preview",
      });
    expect(s.requests.map((r) => r.key)).toEqual(["a", "b"]);
    s = event(s, { type: "dismiss", key: "a" });
    expect(s.requests.map((r) => r.key)).toEqual(["b"]);
    s = event(s, { ...step, status: "done" }, "test", 50);
    expect(s.turns[0].steps).toEqual([{ ...step, status: "done", at: 20 }]);
    s = event(event(s, { type: "text", text: "A" }), {
      type: "text",
      text: "B",
    });
    s = event(s, { type: "done" });
    expect(s.turns[0].text).toBe("AB");
    expect(s.requests).toHaveLength(0);
    expect(JSON.stringify(s)).not.toContain("one-time preview");
    expect(needsReview(s.turns, s.selected)).toBe(false);
    expect(needsReview(s.turns, { ...s.selected, model: "model2" })).toBe(true);
    expect(needsReview(s.turns, { ...s.selected, agent: "role:worker" })).toBe(
      true,
    );
    expect(event(s, { type: "text", text: "extra" })).toBe(s);
  });
  it("preserves partial text on cancellation and ignores late events", () => {
    let s = event(running(), { type: "text", text: "partial" });
    s = event(s, {
      type: "activity",
      id: "native",
      kind: "agent",
      status: "running",
      title: "Task",
      detail: "",
    });
    s = reduce(s, { type: "stopping" });
    expect(event(s, { type: "done" })).toBe(s);
    s = event(s, { type: "closed", reason: "stopped" });
    expect(s.phase).toBe("ended");
    expect(s.turns[0]).toMatchObject({
      text: "partial",
      result: "stopped",
      steps: [{ status: "stoppedStep" }],
    });
    expect(event(s, { type: "text", text: "extra" })).toBe(s);
    expect(reduce(s, { type: "reset" })).toEqual(fresh());
  });
  it("distinguishes a failed turn, a startup failure and a disconnected CLI", () => {
    const s = event(running(), { type: "failed", reason: "auth" });
    expect(s.phase).toBe("ready");
    expect(s.turns[0].issue).toBe("auth");
    const connecting = reduce(fresh(), { type: "connect", connection: "test" });
    expect(
      event(connecting, { type: "closed", reason: "permission" }),
    ).toMatchObject({ error: "permission", phase: "ended" });
    expect(
      event(running(), { type: "closed", reason: "timeout" }).turns[0].issue,
    ).toBe("timeout");
    expect(duration(73252)).toBe("1:13");
  });
  it("does not turn missing tool results into successes or trust an unsuccessful target switch", () => {
    let s = event(running(), {
      type: "activity",
      id: "step",
      kind: "agent",
      title: "Task",
      detail: "",
      status: "running",
    });
    s = event(s, { type: "done" });
    expect(s.turns[0].steps[0].status).toBe("unconfirmed");
    s = reduce(s, { type: "select", change: { model: "model2" } });
    s = reduce(s, { type: "send", text: "second request", now: 40 });
    s = event(s, { type: "failed", reason: "selection" });
    expect(needsReview(s.turns, s.selected)).toBe(true);
  });
  it("keeps listening for verified background requests after a root reply, until disconnect", () => {
    const pending = {
      type: "permission",
      key: "review-1",
      kind: "file",
      detail: "request",
      delegated: true,
    } as const;
    let s = event(running(), { type: "text", text: "Delegated" });
    s = event(s, pending);
    s = event(s, { type: "watching" });
    expect(s.phase).toBe("ready");
    expect(s.requests).toEqual([pending]);
    expect(reduce(s, { type: "send", text: "too soon", now: 40 })).toBe(s);
    s = event(s, { type: "dismiss", key: pending.key });
    expect(event(s, { ...pending, delegated: false })).toBe(s);
    s = event(s, { ...pending, key: "review-2" });
    expect(s.requests).toHaveLength(1);
    s = event(s, { type: "dismiss", key: "review-2" });
    s = event(s, { type: "text", text: "\n\nUpdate" });
    expect(s.turns[0]).toMatchObject({
      text: "Delegated\n\nUpdate",
      result: "observed",
    });
    const closed = event(s, { type: "closed", reason: "closed" });
    expect(event(closed, pending)).toBe(closed);
    expect(event(closed, { type: "text", text: "late" })).toBe(closed);
    expect(
      reduce(s, { type: "send", text: "follow-up", now: 50 }).turns,
    ).toHaveLength(2);
  });
});
