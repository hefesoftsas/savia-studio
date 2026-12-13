import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationContextProvider, useNotify } from "ra-core";
import { Notification } from "./notification";

const { mutation, takeMutation } = vi.hoisted(() => {
  const mutation = vi.fn();
  return { mutation, takeMutation: vi.fn(() => mutation) };
});
vi.mock("ra-core", async (load) => ({
  ...(await load<typeof import("ra-core")>()),
  useTakeUndoableMutation: () => takeMutation,
  useTranslate: () => (key: string) => key,
}));
vi.mock("./use-theme", () => ({ useTheme: () => ({ theme: "light" }) }));

function Sender() {
  const notify = useNotify();
  return (
    <button
      onClick={() => notify("Saved", { type: "success", undoable: true })}
    >
      Save
    </button>
  );
}
afterEach(() => {
  cleanup();
  vi.doUnmock("./toast");
  vi.clearAllMocks();
});

it("can undo without waiting for the renderer and protects the pending change", async () => {
  vi.doMock("./toast", () => {
    throw new Error("Offline");
  });
  render(
    <NotificationContextProvider>
      <Sender />
      <Notification />
    </NotificationContextProvider>,
  );
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText("savia.errors.retry");
  const leave = () =>
    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(leave()).toBe(false);
  fireEvent.click(screen.getByText("ra.action.undo"));
  expect(mutation).toHaveBeenCalledExactlyOnceWith({ isUndo: true });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(leave()).toBe(true);
});

it("keeps the message and undo in the original queue if the renderer fails", async () => {
  const fail = vi.fn(() => {
    throw new Error("Unavailable");
  });
  vi.doMock("./toast", fail);
  render(
    <NotificationContextProvider>
      <Sender />
      <Notification />
    </NotificationContextProvider>,
  );
  await vi.dynamicImportSettled();
  expect(fail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Save"));
  expect(screen.getByRole("alert").textContent).toContain("Saved");
  const retry = await screen.findByText("savia.errors.retry");
  expect(takeMutation).not.toHaveBeenCalled();
  vi.doUnmock("./toast");
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  const undo = await screen.findByText("ra.action.undo");
  expect(takeMutation).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(undo);
  expect(mutation).toHaveBeenCalledExactlyOnceWith({ isUndo: true });
});

it("shows a feature error issued before the host mounts", async () => {
  const { toast } = await import("./toast");
  const id = toast.error("Feature failed");
  render(
    <NotificationContextProvider>
      <Notification />
    </NotificationContextProvider>,
  );
  await waitFor(() => expect(screen.getByText("Feature failed")).toBeDefined());
  act(() => {
    toast.dismiss(id);
  });
});
