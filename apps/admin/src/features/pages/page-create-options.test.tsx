import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PageCreateMenu } from "./pages-sidebar";

vi.mock("@/i18n/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/core")>()),
  useMessages: () => (key: string) => key,
}));

afterEach(cleanup);

it.each([undefined, "team & docs"])(
  "opens the first creation menu for parent %s and preserves both destinations",
  async (parentId) => {
    const onNavigate = vi.fn();
    render(
      <MemoryRouter>
        <PageCreateMenu parentId={parentId} onNavigate={onNavigate} />
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", {
      name: parentId ? "Add inside" : "New page",
    });
    fireEvent.focus(trigger);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-busy", "true");
    const folder = await screen.findByRole("menuitem", { name: "New folder" });
    const suffix = parentId ? "&parent=team+%26+docs" : "";
    expect(folder).toHaveAttribute("href", "/pages?create=folder" + suffix);
    expect(screen.getByRole("menuitem", { name: "New page" })).toHaveAttribute(
      "href",
      "/pages?create=page" + suffix,
    );
    fireEvent.click(folder);
    expect(onNavigate).toHaveBeenCalledOnce();
  },
);
