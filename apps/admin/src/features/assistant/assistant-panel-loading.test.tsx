import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { AssistantBar } from "./assistant-bar";

const panel = vi.hoisted(() => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release, mounted: vi.fn() };
});
vi.mock("./assistant-panel", async () => {
  await panel.pending;
  return {
    default: ({ open }: { open: boolean }) => {
      panel.mounted(open);
      return null;
    },
  };
});
vi.mock("./assistant-conversation", () => ({}));

afterEach(() => {
  panel.release();
  cleanup();
});

it("shows a closable sheet immediately and stays closed when the panel arrives late", async () => {
  const user = userEvent.setup();
  render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <AppLocaleProvider>
        <AssistantBar />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  const button = screen.getByRole("button", { name: "Abrir asistente" });
  fireEvent.click(button);
  expect(screen.getByRole("status")).toHaveTextContent("Cargando…");
  expect(panel.mounted).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(button).toHaveFocus());
  await act(async () => panel.release());
  await waitFor(() => expect(panel.mounted).toHaveBeenCalledWith(false));
  expect(panel.mounted).not.toHaveBeenCalledWith(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button).toHaveFocus();
});
