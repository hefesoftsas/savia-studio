// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { prepareStudioDrawer, StudioDrawer } from "../studio-drawer";

it("allows closing during a slow load, retrying a failed import and reopening with fresh content", async () => {
  const load = vi.fn();
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_, fail) => {
    reject = fail;
  });
  vi.doMock("@/components/ui/drawer", () => {
    load();
    return pending;
  });
  const close = vi.fn();
  const view = (name: string) => (
    <StudioDrawer
      title={name}
      className="record-drawer"
      onClose={close}
      header={({ DrawerHeader, DrawerTitle, DrawerDescription }) => (
        <DrawerHeader>
          <DrawerTitle>{name}</DrawerTitle>
          <DrawerDescription>Record editor</DrawerDescription>
        </DrawerHeader>
      )}
    >
      <input aria-label="Field" defaultValue={name} />
    </StudioDrawer>
  );
  prepareStudioDrawer();
  const first = render(view("First"));
  expect(screen.getByRole("status")).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  first.unmount();
  const second = render(view("Second"));
  expect(screen.queryByRole("textbox")).toBeNull();
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  reject(new Error("Temporary import failure"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(load).toHaveBeenCalledOnce();
  vi.doUnmock("@/components/ui/drawer");
  fireEvent.click(screen.getByRole("button", { name: /Reintentar|Retry/ }));
  expect(await screen.findByRole("textbox")).toHaveValue("Second");
  second.unmount();
  const third = render(view("Third"));
  expect(screen.getByRole("textbox")).toHaveValue("Third");
  expect(screen.queryByRole("status")).toBeNull();
  third.unmount();
});
