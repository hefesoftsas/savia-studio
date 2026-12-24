// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createChatDOM } from "@savia/plugin-ui/chat-dom";

it("uses the host document, protects composing input and serializes sends", async () => {
  const doc = document.implementation.createHTMLDocument();
  const chat = createChatDOM(doc);
  const panel = chat.panel("Support");
  const log = chat.log("Conversation");
  const tools = doc.createElement("button");
  const send = vi.fn();
  const change = vi.fn();
  const { root, input, button } = chat.composer({
    label: "Question",
    sendLabel: "Send",
    maxLength: 6,
    tools,
    onChange: change,
    onSend: send,
  });
  log.append(chat.message("user"), chat.message("assistant"));
  panel.append(log, root);
  expect(panel.querySelectorAll(".sv-chat-message")).toHaveLength(2);
  expect(panel.ownerDocument).toBe(doc);
  expect(root.contains(tools)).toBe(true);
  input.value = " Test ";
  input.dispatchEvent(new Event("input"));
  expect(change).toHaveBeenCalledWith(input.value);
  const enter = (options = {}) =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", ...options }),
    );
  enter({ shiftKey: true });
  enter({ isComposing: true });
  enter({ repeat: true });
  expect(send).not.toHaveBeenCalled();
  enter();
  button.click();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("Test");
  await Promise.resolve();
  input.value = "Too long";
  enter();
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps the phone return key available for new lines and sends on tap", () => {
  const media = { matches: true };
  vi.stubGlobal("matchMedia", () => media);
  try {
    const onSend = vi.fn();
    const { input, button } = createChatDOM(document).composer({
      value: "A question",
      label: "Question",
      sendLabel: "Send",
      onChange: vi.fn(),
      onSend,
    });
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
    button.click();
    expect(onSend).toHaveBeenCalledWith("A question");
  } finally {
    vi.unstubAllGlobals();
  }
});
