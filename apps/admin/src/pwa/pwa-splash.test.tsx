import { act, render, screen, cleanup } from "@testing-library/react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { saviaBootHtml, saviaLoadingHtml } from "@savia/tenant-host/loading";
import { PwaSplash, PwaSpinner, PWA_SPLASH_MESSAGE } from "./pwa-splash";

describe("PwaSplash", () => {
  afterEach(cleanup);

  it("keeps the same unframed logo and caption from first paint through authentication", () => {
    render(<PwaSplash />);

    const status = screen.getByRole("status", { name: PWA_SPLASH_MESSAGE });
    expect(status).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", { name: PWA_SPLASH_MESSAGE });
    expect(bar).not.toHaveAttribute("aria-valuenow");
    expect(bar).not.toHaveAttribute("data-savia-startup");
    const mark = status.querySelector("img")!;
    expect(mark).toHaveAttribute("alt", "");
    expect(screen.queryByTestId("pwa-spinner")).toBeNull();
    for (const html of [saviaBootHtml, saviaLoadingHtml]) {
      const page = new DOMParser().parseFromString(html, "text/html");
      const splash = page.querySelector('[role="status"]')!;
      expect(splash.className).toBe(status.className);
      const progress = splash.querySelector('[role="progressbar"]')!;
      expect(progress.hasAttribute("data-savia-startup")).toBe(
        html === saviaBootHtml,
      );
      expect(progress.hasAttribute("aria-valuenow")).toBe(false);
      expect(splash.textContent?.trim()).toBe(PWA_SPLASH_MESSAGE);
      expect(splash.querySelector("img")?.getAttribute("src")).toBe(
        mark.getAttribute("src"),
      );
      expect(splash.hasAttribute("hidden")).toBe(html === saviaLoadingHtml);
    }
  });

  it("requests the current asset progress when React replaces the boot screen", () => {
    const resume = vi.fn();
    document.addEventListener("savia:boot-mounted", resume, { once: true });
    render(<PwaSplash startup />);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "data-savia-startup",
    );
    expect(resume).toHaveBeenCalledOnce();
  });

  it("delays the embedded plugin splash", () => {
    vi.useFakeTimers();
    try {
      render(<PwaSplash contained />);
      act(() => vi.advanceTimersByTime(999));
      expect(screen.queryByRole("status")).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole("status")).toHaveClass("savia-loading-contained");
      expect(screen.getByTestId("pwa-spinner")).toBeVisible();
      expect(screen.queryByRole("progressbar")).toBeNull();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("supports a custom message", () => {
    render(<PwaSplash message="Cargando…" />);

    expect(
      screen.getByRole("status", { name: "Cargando…" }),
    ).toBeInTheDocument();
  });

  it("replaces the mark with recovery actions if startup stalls", () => {
    vi.useFakeTimers();
    try {
      render(<PwaSplash recoveryHref="/sign-in" />);
      act(() => vi.advanceTimersByTime(15_000));
      expect(screen.getByRole("alert")).toBeVisible();
      expect(screen.getByRole("link")).toHaveAttribute("href", "/sign-in");
      expect(screen.getByRole("status").querySelector("img")).toBeNull();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});

describe("PwaSpinner", () => {
  afterEach(cleanup);

  it("renders a decorative ring with size class", () => {
    const { container } = render(<PwaSpinner size="xs" />);

    const spinner = screen.getByTestId("pwa-spinner");
    expect(spinner).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".savia-ring-xs")).not.toBeNull();
  });
});
