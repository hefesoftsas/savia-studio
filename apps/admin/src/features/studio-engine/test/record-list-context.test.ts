// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { resetRecordListViewport } from "../record-list-context";

it("returns a virtualized list to the top when its page or filters change", () => {
  const viewport = document.createElement("div");
  viewport.scrollTop = 640;
  const onScroll = vi.fn();
  viewport.addEventListener("scroll", onScroll);

  resetRecordListViewport("page=1", "page=2", viewport);

  expect(viewport.scrollTop).toBe(0);
  expect(onScroll).toHaveBeenCalledOnce();
});

it("leaves the viewport untouched when the list context has not changed", () => {
  const viewport = document.createElement("div");
  viewport.scrollTop = 640;

  resetRecordListViewport("filters=active", "filters=active", viewport);

  expect(viewport.scrollTop).toBe(640);
});
