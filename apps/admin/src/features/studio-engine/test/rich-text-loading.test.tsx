// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RichTextValue } from "../rich-text-field";

const loadRenderer = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error("Renderer unavailable");
  }),
);
vi.mock("../rich-text-markdown", loadRenderer);

it("skips empty values and keeps escaped text readable if the renderer is offline", async () => {
  const { container, rerender, unmount } = render(<RichTextValue value="  " />);
  expect(loadRenderer).not.toHaveBeenCalled();
  const source = "<img src=x onerror=alert(1)> **notes**";
  await act(async () => {
    rerender(<RichTextValue value={source} />);
  });
  await vi.waitFor(() => expect(loadRenderer).toHaveBeenCalledOnce());
  expect(container.textContent).toBe(source);
  expect(container.querySelector("img")).toBeNull();
  rerender(<RichTextValue value="Revised" />);
  expect(container.textContent).toBe("Revised");
  unmount();
});
