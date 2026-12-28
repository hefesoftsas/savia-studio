import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { dependencies } from "virtual:savia-workspace-modules";
import { render } from "../studio-engine/test/locale-test-render";

const widget = vi.hoisted(() => ({
  load: vi.fn<() => Promise<void>>(),
  mount: vi.fn<(title: string) => void>(),
  unavailable: false,
}));
vi.mock("../studio-engine/custom-plugin-frame", async () => {
  await widget.load();
  return {
    CustomPluginFrame({ title }: { title: string }) {
      widget.mount(title);
      if (widget.unavailable) throw new Error("Widget unavailable");
      return <span>{title}</span>;
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("defers the published frame import until mount and isolates failures to the current widget", async () => {
  let release!: () => void;
  widget.load.mockReturnValue(
    new Promise<void>((resolve) => (release = resolve)),
  );
  const { CustomPluginFrame: Frame } = (await dependencies[
    "@/features/studio-engine/custom-plugin-frame"
  ]()) as typeof import("./workspace-plugin-frame");
  expect(widget.load).not.toHaveBeenCalled();
  const dashboard = (title: string) => (
    <>
      <input aria-label="Notes" defaultValue="Local draft" />
      <Frame pluginId="custom.test" title={title} src="/widget" />
    </>
  );
  const { rerender } = render(dashboard("First"));
  const notes = screen.getByLabelText("Notes");
  expect(screen.getByRole("status", { name: "First" })).toBeVisible();
  await waitFor(() => expect(widget.load).toHaveBeenCalledTimes(1));
  rerender(dashboard("Current"));
  await act(async () => release());
  expect(await screen.findByText("Current")).toBeVisible();
  expect(widget.mount).not.toHaveBeenCalledWith("First");

  vi.spyOn(console, "error").mockImplementation(() => {});
  widget.unavailable = true;
  rerender(dashboard("Latest"));
  expect(await screen.findByRole("alert")).toBeVisible();
  widget.unavailable = false;
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Latest")).toBeVisible();
  expect(screen.getByLabelText("Notes")).toBe(notes);
  expect(widget.load).toHaveBeenCalledTimes(1);
});
