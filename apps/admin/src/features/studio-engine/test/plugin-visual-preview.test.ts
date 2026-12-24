import { describe, expect, it } from "vitest";
import {
  readVisualMove,
  readVisualSelection,
  withVisualInspector,
} from "../plugin-visual-preview";
import type { VisualTarget } from "../plugin-visual-source-types";

const source = {} as Window;
const session = "disposable";
const target = (id: string, group?: string): VisualTarget => ({
  id,
  group,
  tag: "h1",
  text: "Private label",
  line: 8,
  file: "src/private.tsx",
  renderFile: "src/private.tsx",
  renderLine: 10,
  style: {},
});
const targets = [
  target("one", "a"),
  target("two", "a"),
  target("three", "b"),
  target("four"),
];
const drop = (data: Record<string, unknown> = {}, origin = "null") =>
  ({
    source,
    origin,
    data: {
      type: "savia-visual-move",
      session,
      id: "one",
      to: "two",
      position: "after",
      ...data,
    },
  }) as MessageEvent;

describe("visual selection protocol", () => {
  it("keeps renderer paths and source outside the capability payload", () => {
    const html = withVisualInspector("<body></body>", [
      ...targets,
      { ...target("table"), tag: "table", textEditable: false },
      target("</script><svg/onload=alert(1)>"),
    ]);
    expect(html).not.toContain("src/private.tsx");
    expect(html).not.toContain("Private label");
    expect(html).not.toContain("</script><svg");
    const data = JSON.parse(html.match(/id="visual-elements">([^<]+)</)![1]);
    expect(new Map(data).get("table")).toMatchObject({
      container: true,
      style: true,
    });
  });
  it("only resolves drops for the expected frame, session and compiler group", () => {
    expect(
      readVisualMove(drop({ sourceText: "ignored" }), source, session, targets),
    ).toEqual({
      kind: "move",
      id: "one",
      to: "two",
      position: "after",
    });
    for (const event of [
      drop({ to: "one" }),
      drop({ to: "three" }),
      drop({ id: "four" }),
      drop({ id: "forged" }),
      drop({ position: "inside" }),
      drop({ session: "old" }),
      drop({ type: "savia-visual-pick" }),
      drop({}, "https://other.invalid"),
    ])
      expect(readVisualMove(event, source, session, targets)).toBeUndefined();
    expect(
      readVisualMove(drop(), {} as Window, session, targets),
    ).toBeUndefined();
    expect(
      readVisualSelection(drop(), source, session, targets),
    ).toBeUndefined();
    expect(
      readVisualMove(drop(), source, session, targets.slice(0, 1)),
    ).toBeUndefined();
  });
});
