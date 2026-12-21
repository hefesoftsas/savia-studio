import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteLoading } from "./route-loading";

describe("RouteLoading", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("cancels the delay when navigation finishes early", () => {
    const view = render(<RouteLoading />);
    act(() => vi.advanceTimersByTime(900));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renders page skeleton with empty sections and label", () => {
    render(<RouteLoading label="Cargando Savia…" />);

    act(() => vi.advanceTimersByTime(999));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.getByText("Cargando Savia…")).toBeVisible();
    const skeletons = document.querySelectorAll("[data-slot='skeleton']");
    expect(skeletons.length).toBeGreaterThanOrEqual(10);
  });

  it("renders compact mode when compact is true", () => {
    render(<RouteLoading compact label="Cargando…" />);

    act(() => vi.advanceTimersByTime(999));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.getByText("Cargando…")).toBeVisible();
    const skeletons = document.querySelectorAll("[data-slot='skeleton']");
    expect(skeletons.length).toBe(0);
  });
});
