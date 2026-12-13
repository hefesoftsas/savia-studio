import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RunAutomation } from "./run-automation";
import type { RequestFlow } from "./types";
import type { SaviaRequestApi } from "./savia-request-api";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("runs only after the delay, stops on failure and cancels on unmount", async () => {
  vi.useFakeTimers();
  const run = vi
    .fn()
    .mockResolvedValueOnce({ status: "success", steps: [] })
    .mockResolvedValue({ status: "failed", steps: [] });
  const { unmount } = render(
    <RunAutomation
      api={{ run } as unknown as SaviaRequestApi}
      flow={{ id: "one" } as RequestFlow}
      mode="mock"
      run={null}
      environment="test"
      disabled={false}
      input={() => ({ city: "sample" })}
      refresh={async () => {}}
    />,
  );
  fireEvent.click(screen.getByText("Programar simulaciones"));
  expect(run).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(5 * 60000));
  expect(run).toHaveBeenCalledWith(
    "one",
    "mock",
    { city: "sample" },
    expect.objectContaining({ environment: "test" }),
  );
  await act(() => vi.advanceTimersByTimeAsync(10 * 60000));
  expect(run).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("Programar simulaciones"));
  unmount();
  await vi.advanceTimersByTimeAsync(5 * 60000);
  expect(run).toHaveBeenCalledTimes(2);
});

it("requires confirmation before scheduling real repeats and stops a blocked job", async () => {
  vi.useFakeTimers();
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValue(true);
  const run = vi.fn().mockResolvedValue({ status: "success", steps: [] });
  const props = {
    api: { run } as unknown as SaviaRequestApi,
    flow: { id: "one" } as RequestFlow,
    mode: "live" as const,
    environment: "test" as const,
    run: null,
    disabled: false,
    input: () => ({ city: "sample" }),
    refresh: async () => {},
  };
  try {
    const { rerender } = render(<RunAutomation {...props} />);
    fireEvent.click(screen.getByText("Programar envíos reales"));
    await act(() => vi.advanceTimersByTimeAsync(300000));
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Programar envíos reales"));
    expect(screen.getByText("Detener programación")).toBeInTheDocument();
    rerender(<RunAutomation {...props} blockSchedule />);
    await act(() => vi.advanceTimersByTimeAsync(300000));
    expect(screen.getByText("Programar envíos reales")).toBeDisabled();
    expect(run).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally {
    confirm.mockRestore();
  }
});
