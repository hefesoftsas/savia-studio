import { afterEach, expect, it, vi } from "vitest";
import { screenSteps } from "./screen-guide";
import { pluginRect } from "./plugin-guide";
afterEach(() => vi.restoreAllMocks());
it("keeps the tour within the plugin frame and rejects invalid rectangles", () => {
  const frame = new DOMRect(100, 200, 400, 300);
  expect(pluginRect(frame, [-50, -60, 900, 900])?.toJSON()).toEqual(
    frame.toJSON(),
  );
  expect(pluginRect(frame, [0, 0, Infinity, 20])).toBeNull();
  expect(pluginRect(frame, [800, 20, 10, 30])).toBeNull();
});
it("targets operations tabs and skips hidden actions", async () => {
  const root = document.createElement("main");
  root.innerHTML =
    '<h1>Operaciones</h1><nav class="op-tabs"></nav><input type="search" hidden><button aria-label="Crear tarea"></button>';
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    new DOMRect(),
  ] as unknown as DOMRectList);
  const result = await screenSteps(root, "/studio", "?view=operations", "es");
  expect(result.map((s) => s.target.tagName)).toEqual(["H1", "NAV", "BUTTON"]);
  expect(result[0].text).toContain("Seguimiento");
});
