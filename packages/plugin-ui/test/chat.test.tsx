// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  Chat,
  ChatAttachment,
  ChatVoiceButton,
  ChatComposer,
  ChatLog,
  ChatMessage,
} from "@savia/plugin-ui/chat";

afterEach(cleanup);
it("supports plugin actions and renders untrusted strings as text", () => {
  const files = vi.fn();
  render(
    <Chat label="Support">
      <ChatLog conversationId="one" label="Messages" status="Working">
        <ChatMessage
          role="assistant"
          label="Agent"
          actions={<button>Save</button>}
        >
          {"<img src=x>"}
        </ChatMessage>
      </ChatLog>
      <ChatComposer
        label="Message"
        value=" "
        onChange={() => {}}
        onSend={() => {}}
        sendLabel="Send"
      >
        <ChatAttachment label="Attach" onFiles={files} accept=".pdf" />
      </ChatComposer>
    </Chat>,
  );
  expect(screen.getByRole("log")).toHaveTextContent("<img src=x>");
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Working");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  const input = document.querySelector("input[type=file]")!;
  const file = new File(["abc"], "sample.pdf");
  fireEvent.change(input, { target: { files: [file] } });
  expect(files).toHaveBeenCalledWith([file]);
});
it("preserves line breaks and input method composition and blocks duplicate submissions", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>((r) => {
    resolve = r;
  });
  const send = vi.fn(() => pending);
  const props = {
    label: "Message",
    sendLabel: "Send",
    value: " hello ",
    onChange: vi.fn(),
    onSend: send,
  };
  const { rerender } = render(<ChatComposer {...props} sendDisabled />);
  const field = screen.getByRole("textbox");
  fireEvent.keyDown(field, { key: "Enter" });
  rerender(<ChatComposer {...props} />);
  for (const option of [
    { shiftKey: true },
    { isComposing: true },
    { repeat: true },
  ])
    fireEvent.keyDown(field, { key: "Enter", ...option });
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.click(screen.getByRole("button"));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith("hello");
  resolve();
  await pending;
  fireEvent.click(screen.getByRole("button"));
  expect(send).toHaveBeenCalledTimes(2);
});
it("leaves older messages in view during updates and follows a new conversation", () => {
  const log = (id: string, text: string) => (
    <ChatLog conversationId={id} label="Support">
      {text}
    </ChatLog>
  );
  const { rerender } = render(log("1", "first"));
  const el = screen.getByRole("log");
  Object.defineProperties(el, {
    scrollHeight: { value: 800 },
    clientHeight: { value: 200 },
  });
  el.scrollTop = 20;
  fireEvent.scroll(el);
  rerender(log("1", "next"));
  expect(el.scrollTop).toBe(20);
  rerender(log("2", "new"));
  expect(el.scrollTop).toBe(800);
});

it("records once per session and discards an unfinished note on unmount", async () => {
  let signal: AbortSignal | undefined;
  let finish!: (file: File) => void;
  const record = vi.fn((s: AbortSignal) => {
    signal = s;
    return new Promise<File>((resolve) => {
      finish = resolve;
    });
  });
  const onVoice = vi.fn(),
    onError = vi.fn();
  const view = render(
    <ChatVoiceButton record={record} onVoice={onVoice} onError={onError} />,
  );
  const button = screen.getByRole("button", { name: "Grabar audio" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(record).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(signal?.aborted).toBe(true);
  finish(new File(["voice"], "note.webm"));
  await Promise.resolve();
  expect(onVoice).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
