import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDeferredMenu } from "./use-deferred-menu";

afterEach(cleanup);
const open = { detail: 0 } as React.MouseEvent;
it("loads on intent, shows a failed activation and allows a retry", async () => {
  const menu = () => null;
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(menu);
  const { result } = renderHook(() => useDeferredMenu(load));
  expect(load).not.toHaveBeenCalled();
  act(() => result.current.triggerProps!.onFocus());
  expect(load).toHaveBeenCalledOnce();
  expect(result.current.opening).toBe(false);
  act(() => result.current.triggerProps!.onClick(open));
  await waitFor(() => expect(result.current.failed).toBe(true));
  act(() => result.current.triggerProps!.onClick(open));
  await waitFor(() => expect(result.current.Menu).toBe(menu));
  expect(result.current.failed).toBe(false);
  expect(result.current.triggerProps).toBeUndefined();
});

it.each(["outside", "disabled", "Tab"])(
  "ignores a late import after %s",
  async (reason) => {
    let finish!: (value: string) => void;
    const load = () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      });
    const { result, rerender } = renderHook(
      (disabled: boolean) => useDeferredMenu(load, disabled),
      { initialProps: false },
    );
    act(() => result.current.triggerProps!.onClick(open));
    expect(result.current.opening).toBe(true);
    if (reason === "disabled") rerender(true);
    else
      act(() => {
        document.dispatchEvent(
          reason === "Tab"
            ? new KeyboardEvent("keydown", { key: "Tab" })
            : new Event("pointerdown"),
        );
      });
    await act(async () => {
      finish("late");
    });
    expect(result.current.Menu).toBeUndefined();
    expect(result.current.opening).toBe(false);
  },
);
