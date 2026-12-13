import { Suspense } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as routeModules from "./route-modules";
import { preloadablePage } from "./preloadable-page";
import {
  routeLoader,
  StudioPage,
  StudioRecords,
  StudioRoot,
  prepareStudioModules,
  PagesPage,
  PersonalIntegrationsPage,
} from "./route-pages";
import { useRouteIntent } from "./use-route-intent";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shares an in-flight import and mounts a prepared page without a fallback", async () => {
  const importer = vi.fn(async () => ({
    default: ({ title }: { title: string }) => <h1>{title}</h1>,
  }));
  const Page = preloadablePage(importer);
  const pending = Page.preload();
  expect(Page.preload()).toBe(pending);
  await pending;
  const fallback = vi.fn(() => <span>Loading</span>);
  const Fallback = fallback;
  render(
    <Suspense fallback={<Fallback />}>
      <Page title="Ready" />
    </Suspense>,
  );
  expect(screen.getByRole("heading").textContent).toBe("Ready");
  expect(fallback).not.toHaveBeenCalled();
  expect(importer).toHaveBeenCalledTimes(1);
});

it("retries after a failed speculative import on actual navigation", async () => {
  const importer = vi
    .fn(async () => ({ default: () => <span>Loaded</span> }))
    .mockRejectedValueOnce(new Error("offline"));
  const Page = preloadablePage(importer);
  await expect(Page.preload()).rejects.toThrow("offline");
  render(
    <Suspense fallback="Loading">
      <Page />
    </Suspense>,
  );
  await screen.findByText("Loaded");
  expect(importer).toHaveBeenCalledTimes(2);
});

function Shell({ disabled = false }: { disabled?: boolean }) {
  return (
    <div {...useRouteIntent(disabled)}>
      <a href="#/my-integrations?tab=connections">
        <span>Connections</span>
      </a>
      <a href="https://example.com/#/my-integrations">External</a>
    </div>
  );
}

it("resolves page details but leaves unrelated routes and docs alone", () => {
  expect(routeLoader("/pages/42")).toBe(PagesPage.preload);
  expect(routeLoader("/savia-request/docs")).toBeUndefined();
  expect(routeLoader("/unknown")).toBeUndefined();
});

it("skips passing pointers and prepares a hovered link before click", () => {
  vi.useFakeTimers();
  const load = vi.fn().mockResolvedValue({});
  vi.spyOn(PersonalIntegrationsPage, "preload").mockImplementation(load);
  render(<Shell />);
  const target = screen.getByText("Connections");
  fireEvent.pointerOver(target);
  vi.advanceTimersByTime(30);
  fireEvent.pointerOut(target);
  vi.advanceTimersByTime(100);
  expect(load).not.toHaveBeenCalled();
  fireEvent.pointerOver(target);
  vi.advanceTimersByTime(100);
  expect(load).toHaveBeenCalledTimes(1);
});

it("supports keyboard and pointer presses and skips external or disabled links", () => {
  const load = vi.fn().mockResolvedValue({});
  vi.spyOn(PersonalIntegrationsPage, "preload").mockImplementation(load);
  const view = render(<Shell />);
  const target = screen.getByText("Connections");
  fireEvent.focus(screen.getByText("External"));
  expect(load).not.toHaveBeenCalled();
  fireEvent.focus(target);
  fireEvent.pointerDown(target, { button: 0 });
  expect(load).toHaveBeenCalledTimes(2);
  view.rerender(<Shell disabled />);
  fireEvent.focus(target);
  expect(load).toHaveBeenCalledTimes(2);
});

it.each([
  { onLine: false },
  { connection: { saveData: true } },
  { connection: { effectiveType: "2g" } },
])("skips constrained networks %o", (network) => {
  const load = vi.fn().mockResolvedValue({});
  vi.spyOn(PersonalIntegrationsPage, "preload").mockImplementation(load);
  render(<Shell />);
  vi.stubGlobal("navigator", network);
  fireEvent.focus(screen.getByText("Connections"));
  expect(load).not.toHaveBeenCalled();
});

it.each([true, false])(
  "starts Studio list imports together with local mode %s",
  (local) => {
    const pending = () => new Promise<never>(() => {});
    const replica = vi
      .spyOn(routeModules, "loadLocalWorkspaceRuntime")
      .mockImplementation(pending);
    const shell = vi.spyOn(StudioPage, "preload").mockImplementation(pending);
    const root = vi.spyOn(StudioRoot, "preload").mockImplementation(pending);
    const records = vi
      .spyOn(StudioRecords, "preload")
      .mockImplementation(pending);
    prepareStudioModules("?tenantId=18&object=contacts", local);
    if (local) expect(replica).toHaveBeenCalledBefore(root);
    else expect(replica).not.toHaveBeenCalled();
    expect(root).toHaveBeenCalledBefore(records);
    expect(shell).toHaveBeenCalledOnce();
    expect(root).toHaveBeenCalledOnce();
    expect(records).toHaveBeenCalledOnce();
  },
);

it.each([
  "?view=screens",
  "?object=contacts&view=admin",
  "?object=contacts&record=42",
])("leaves the table deferred for %s", (search) => {
  const pending = () => new Promise<never>(() => {});
  vi.spyOn(StudioPage, "preload").mockImplementation(pending);
  vi.spyOn(StudioRoot, "preload").mockImplementation(pending);
  const records = vi
    .spyOn(StudioRecords, "preload")
    .mockImplementation(pending);
  prepareStudioModules(search, false);
  expect(records).not.toHaveBeenCalled();
});

it("keeps a local placeholder during a shared panel import and commits the latest props", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const importer = vi.fn(async () => {
    await pending;
    return { default: ({ title }: { title: string }) => <h1>{title}</h1> };
  });
  const Page = preloadablePage(importer);
  const Panel = Page.withLoading(() => <p>Loading records</p>);
  const request = Page.preload();
  const view = render(<Panel title="First" />);
  expect(screen.getByText("Loading records")).toBeDefined();
  view.rerender(<Panel title="Second" />);
  finish();
  await request;
  expect((await screen.findByRole("heading")).textContent).toBe("Second");
  view.unmount();
  render(<Panel title="Third" />);
  expect(screen.getByRole("heading").textContent).toBe("Third");
  expect(importer).toHaveBeenCalledOnce();
});

it("does not mount a panel after leaving and retries a failed preload on the next visit", async () => {
  let reject!: (error: Error) => void;
  const first = new Promise<never>((_, fail) => {
    reject = fail;
  });
  const importer = vi
    .fn(async () => ({ default: () => <p>Ready</p> }))
    .mockReturnValueOnce(first);
  const Page = preloadablePage(importer);
  const Panel = Page.withLoading(() => <p>Loading records</p>);
  const view = render(<Panel />);
  const request = Page.preload();
  view.unmount();
  reject(new Error("Network unavailable"));
  await expect(request).rejects.toThrow("Network unavailable");
  render(<Panel />);
  await screen.findByText("Ready");
  expect(importer).toHaveBeenCalledTimes(2);
});
