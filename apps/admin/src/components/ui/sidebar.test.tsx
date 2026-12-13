import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Sidebar,
  SidebarInput,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "./sidebar";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("@/i18n/core", () => ({
  useMessages: () => (message: string) => message,
}));

afterEach(cleanup);
beforeEach(() => vi.mocked(useIsMobile).mockReturnValue(false));

function SidebarState() {
  const { state } = useSidebar();
  return <output role="status">{state}</output>;
}

describe("sidebar controls", () => {
  it("focuses the mobile panel on open and lets the user focus search", async () => {
    vi.mocked(useIsMobile).mockReturnValue(true);
    const user = userEvent.setup();
    render(
      <SidebarProvider>
        <SidebarTrigger />
        <Sidebar>
          <SidebarInput type="search" aria-label="Search menu" />
        </Sidebar>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    expect(screen.getByRole("dialog", { name: "Sidebar" })).toHaveFocus();

    const search = screen.getByRole("searchbox", { name: "Search menu" });
    await user.click(search);
    expect(search).toHaveFocus();
  });

  it("does not render a resize handle or capture the shortcut without a sidebar", () => {
    render(
      <SidebarProvider controlsEnabled={false}>
        <SidebarState />
      </SidebarProvider>,
    );

    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(
      fireEvent.keyDown(window, { key: "b", ctrlKey: true, cancelable: true }),
    ).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("expanded");
  });

  it("restores the previous sidebar state and controls when enabled again", () => {
    const { rerender } = render(
      <SidebarProvider>
        <SidebarState />
      </SidebarProvider>,
    );

    expect(screen.getByRole("separator")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("collapsed");

    rerender(
      <SidebarProvider controlsEnabled={false}>
        <SidebarState />
      </SidebarProvider>,
    );
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("collapsed");

    rerender(
      <SidebarProvider>
        <SidebarState />
      </SidebarProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("collapsed");
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("expanded");
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });
});

it("only mounts positioning controls for collapsed desktop navigation", async () => {
  const view = (open: boolean) => (
    <SidebarProvider open={open}>
      <SidebarMenuButton tooltip="Projects">
        <span aria-hidden>Icon</span>
      </SidebarMenuButton>
    </SidebarProvider>
  );
  const { rerender } = render(view(true));
  const trigger = () => document.querySelector('[data-sidebar="menu-button"]')!;
  expect(trigger()).not.toHaveAttribute("data-state");
  rerender(view(false));
  expect(trigger()).toHaveAccessibleName("Projects");
  await waitFor(() =>
    expect(trigger()).toHaveAttribute("data-state", "closed"),
  );
  const user = userEvent.setup();
  await user.tab();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Projects");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();
  vi.mocked(useIsMobile).mockReturnValue(true);
  rerender(view(false));
  expect(trigger()).not.toHaveAttribute("data-state");
});
