// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { prepareTouchDrawer } from "../studio-drawer";

afterEach(() => vi.unstubAllGlobals());

it("only schedules idle work on touch, cancels on exit and honors data saving", () => {
  const idle = vi.fn().mockReturnValue(42);
  const cancel = vi.fn();
  const connection = { saveData: false };
  vi.stubGlobal("navigator", { onLine: true, connection });
  vi.stubGlobal("requestIdleCallback", idle);
  vi.stubGlobal("cancelIdleCallback", cancel);
  const media = { matches: false };
  vi.stubGlobal("matchMedia", () => media);
  expect(prepareTouchDrawer()).toBeUndefined();
  media.matches = true;
  connection.saveData = true;
  expect(prepareTouchDrawer()).toBeUndefined();
  expect(idle).not.toHaveBeenCalled();
  connection.saveData = false;
  const cleanup = prepareTouchDrawer();
  expect(idle).toHaveBeenCalledOnce();
  cleanup?.();
  expect(cancel).toHaveBeenCalledWith(42);
});
