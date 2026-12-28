// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentControls } from "./agent-controls";
import { builtins } from "./agent-library";

describe("composer agent commands", () => {
  let container: HTMLDivElement;
  let root: Root;
  const apply = vi.fn();
  const send = vi.fn();

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    apply.mockClear();
    send.mockClear();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function mount(initial: string) {
    function Composer() {
      const [draft, setDraft] = useState(initial);
      return createElement(
        "form",
        {
          className: "chat-composer",
          onSubmit: (event) => {
            event.preventDefault();
            send();
          },
        },
        createElement(AgentControls, {
          locale: "en",
          library: builtins("en"),
          activeSkills: [],
          draft,
          setDraft,
          apply,
          open: () => {},
          disabled: false,
        }),
        createElement("textarea", {
          value: draft,
          onChange: (event) =>
            setDraft((event.target as HTMLTextAreaElement).value),
        }),
      );
    }
    act(() => root.render(createElement(Composer)));
    const textarea = container.querySelector("textarea")!;
    act(() => {
      textarea.focus();
      textarea.setSelectionRange(initial.length, initial.length);
      textarea.dispatchEvent(new Event("select", { bubbles: true }));
    });
    return textarea;
  }

  it("selects a skill and removes its command without submitting", () => {
    const textarea = mount("Review /skill:source-review");
    expect(container.querySelector('[role="option"]')?.textContent).toContain(
      "source-review",
    );
    act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(apply).toHaveBeenCalledWith(undefined, ["builtin-skill-research"]);
    expect(textarea.value).toBe("Review ");
    expect(send).not.toHaveBeenCalled();
  });

  it("applies an agent with its default skills", () => {
    const textarea = mount("@planner");
    act(() =>
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(apply).toHaveBeenCalledWith("builtin-agent-planner", [
      "builtin-skill-planning",
    ]);
    expect(textarea.value).toBe("");
  });

  it("allows unrelated handles and paths to be submitted", () => {
    mount("Contact @Paul about /foo and /skill:missing");
    act(() =>
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
  });
});
