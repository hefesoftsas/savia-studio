import { lazy, Suspense } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TenantListPage } from "./features/tenants";
import { UserListPage } from "./features/users";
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

it("skips agenda prefetch on a direct task link regardless of parameter order", () => {
  const opens = (hash: string) =>
    routeModules.opensMyDayAgenda({ pathname: "/", hash });
  expect(opens("#/my-day?view=day-tasks")).toBe(false);
  expect(opens("#/my-day?tenantId=42&view=day-tasks")).toBe(false);
  expect(opens("#/my-day?view=calendar&tenantId=42")).toBe(true);
  expect(opens("#/my-day?tenantId=42")).toBe(true);
  expect(opens("#/my-day")).toBe(true);
  expect(opens("#/")).toBe(true);
  expect(routeLoader("/my-day?tenantId=42&view=day-tasks")).toBe(
    StudioPage.preload,
  );
  expect(routeLoader("/my-day?view=calendar")).toBe(routeLoader("/my-day"));
  expect(routeLoader("/users?view=day-tasks")).toBe(UserListPage.preload);
});

it("resolves page details but leaves unrelated routes and docs alone", () => {
  expect(routeLoader("/users")).toBe(UserListPage.preload);
  expect(routeLoader("/tenants")).toBe(TenantListPage.preload);
  expect(routeLoader("/users/principal-one")).toBeUndefined();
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
  fireEvent.keyDown(screen.getByText("External"), { key: "Enter" });
  fireEvent.focus(target);
  fireEvent.keyDown(target, { key: "Tab" });
  expect(load).not.toHaveBeenCalled();
  fireEvent.keyDown(target, { key: "Enter" });
  expect(load).toHaveBeenCalledOnce();
  fireEvent.pointerDown(target, { button: 0 });
  expect(load).toHaveBeenCalledTimes(2);
  view.rerender(<Shell disabled />);
  fireEvent.keyDown(target, { key: "Enter" });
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
  fireEvent.keyDown(screen.getByText("Connections"), { key: "Enter" });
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

it("keeps the current record's cancel action available while the detail code loads", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const mounted = vi.fn();
  const Page = preloadablePage(async () => {
    await pending;
    return {
      default: ({ title }: { title: string; onClose: () => void }) => {
        mounted(title);
        return <h1>{title}</h1>;
      },
    };
  });
  const Detail = Page.withPlaceholder(({ title, onClose }) => (
    <button onClick={onClose}>Cancel {title}</button>
  ));
  const stale = vi.fn();
  const active = vi.fn();
  const view = render(<Detail title="First" onClose={stale} />);
  view.rerender(<Detail title="Second" onClose={active} />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel Second" }));
  expect(active).toHaveBeenCalledOnce();
  expect(stale).not.toHaveBeenCalled();
  view.unmount();
  finish();
  await Page.preload();
  expect(mounted).not.toHaveBeenCalled();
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

it("retains the route fallback for a suspended child and forwards only current page props", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const pageProps = vi.fn();
  const Child = lazy(async () => {
    await pending;
    return { default: ({ id }: { id: string }) => <h1>{id}</h1> };
  });
  const page = preloadablePage(async () => ({
    default: (props: { id: string }) => {
      pageProps(props);
      return <Child {...props} />;
    },
  }));
  const view = render(
    <page.Route
      pageProps={{ id: "first" }}
      fallback={<div role="status">Opening</div>}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Opening");
  await vi.waitFor(() =>
    expect(pageProps).toHaveBeenCalledWith({ id: "first" }),
  );
  view.rerender(
    <page.Route
      pageProps={{ id: "next" }}
      fallback={<div role="status">Loading next</div>}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Loading next");
  finish();
  expect(await screen.findByRole("heading")).toHaveTextContent("next");
  expect(pageProps).toHaveBeenLastCalledWith({ id: "next" });
  expect(screen.queryByRole("status")).toBeNull();
});

it("never mounts an abandoned route or its data consumer when the import finishes", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const read = vi.fn();
  const page = preloadablePage(async () => {
    await pending;
    return {
      default: ({ id }: { id: string }) => {
        read(id);
        return <h1>{id}</h1>;
      },
    };
  });
  const view = render(
    <page.Route pageProps={{ id: "old" }} fallback="Pending" />,
  );
  const request = page.preload();
  view.unmount();
  finish();
  await request;
  expect(read).not.toHaveBeenCalled();
  render(<page.Route pageProps={{ id: "new" }} fallback="Pending" />);
  expect(screen.getByRole("heading")).toHaveTextContent("new");
  expect(read).toHaveBeenCalledExactlyOnceWith("new");
});
