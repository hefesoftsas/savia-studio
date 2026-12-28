import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { MemoryRouter, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { AppServices } from "@/app-services";
import { render } from "../studio-engine/test/locale-test-render";
import { getPersonalPluginRoutes } from "./route-registry";

const access = vi.hoisted(() => ({
  studio: undefined as boolean | undefined,
  agenda: vi.fn(),
}));
vi.mock("ra-core", async (original) => ({
  ...(await original<typeof import("ra-core")>()),
  useCanAccess: () => ({
    isPending: access.studio === undefined,
    canAccess: access.studio,
  }),
}));
vi.mock("./module-loader", () => ({
  loadWorkspaceModule: async () => ({
    MyDayPage() {
      access.agenda();
      return <input aria-label="Note" />;
    },
  }),
}));
vi.mock("@/route-pages", () => ({
  StudioPage: { withLoading: () => () => <h1>Task board</h1> },
}));

afterEach(() => {
  cleanup();
  access.studio = undefined;
  access.agenda.mockClear();
});

const services = {} as AppServices;
function openDay(search = "") {
  return (
    <MemoryRouter initialEntries={["/my-day" + search]}>
      <Routes>{getPersonalPluginRoutes(services)}</Routes>
    </MemoryRouter>
  );
}

it("preserves the open agenda and its draft when the task permission resolves", async () => {
  const { rerender } = render(openDay());
  const note = await screen.findByLabelText("Note");
  fireEvent.change(note, { target: { value: "Local draft" } });
  expect(screen.queryByRole("link", { name: "Tareas" })).toBeNull();
  access.studio = true;
  rerender(openDay());
  expect(await screen.findByRole("link", { name: "Tareas" })).toBeVisible();
  expect(screen.getByLabelText("Note")).toBe(note);
  expect(note).toHaveValue("Local draft");
});

it.each([true, false])(
  "waits for task permission on a direct link before mounting either view (allowed %s)",
  async (allowed) => {
    const search = "?tenantId=42&view=day-tasks";
    const { rerender } = render(openDay(search));
    await act(async () => {});
    expect(access.agenda).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading")).toBeNull();
    access.studio = allowed;
    rerender(openDay(search));
    if (allowed) {
      expect(await screen.findByRole("heading")).toHaveTextContent(
        "Task board",
      );
      expect(access.agenda).not.toHaveBeenCalled();
      expect(screen.getByRole("link", { name: "Tareas" })).toHaveAttribute(
        "href",
        "/my-day?view=day-tasks&tenantId=42",
      );
    } else {
      expect(await screen.findByLabelText("Note")).toBeVisible();
      expect(screen.queryByRole("link", { name: "Tareas" })).toBeNull();
      expect(screen.queryByRole("heading")).toBeNull();
    }
  },
);
