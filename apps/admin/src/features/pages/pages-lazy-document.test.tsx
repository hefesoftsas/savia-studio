import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { ApiClient } from "@/api/api-client";
import { PagesPage } from "./pages-page";

const gate = vi.hoisted(() => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, promise, requested: vi.fn(), render: vi.fn(() => null) };
});
vi.mock("./document-pane", async () => {
  gate.requested();
  await gate.promise;
  return { DocumentPane: gate.render };
});

afterEach(() => {
  gate.release();
  cleanup();
});

it("waits for Enter before warming a focused document and ignores a late import after returning to the list", async () => {
  const folder = {
    id: "one",
    parentId: null,
    rootId: "one",
    ownerId: "user",
    title: "My project",
    version: 1,
    updatedAt: "2026-10-01T10:00:00Z",
    role: "owner",
    kind: "folder",
    binding: null,
    content: [],
  };
  const read = vi.fn();
  const apiClient = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/pages/one") read();
      return Response.json({
        data:
          path === "/v1/pages"
            ? [folder]
            : path === "/v1/pages/one"
              ? folder
              : [],
      });
    },
  });
  const router = createMemoryRouter(
    [
      {
        path: "/pages/:pageId?",
        element: <PagesPage services={{ apiClient }} />,
      },
    ],
    { initialEntries: ["/pages"] },
  );
  const { container } = render(<RouterProvider router={router} />);
  await waitFor(() =>
    expect(container.querySelector(".pages-list a")).toBeTruthy(),
  );
  const link = container.querySelector(".pages-list a")!;
  expect(gate.requested).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.focus(link);
    fireEvent.keyDown(link, { key: "Tab" });
  });
  expect(gate.requested).not.toHaveBeenCalled();
  fireEvent.keyDown(link, { key: "Enter" });
  await waitFor(() => expect(gate.requested).toHaveBeenCalledOnce());
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(link);
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect((await screen.findByRole("status")).textContent).toMatch(/Loading/);
  await act(() => router.navigate(-1));
  await waitFor(() =>
    expect(container.querySelector(".pages-list a")).toBeTruthy(),
  );
  await act(async () => {
    gate.release();
    await import("./document-pane");
  });
  expect(gate.render).not.toHaveBeenCalled();
});
