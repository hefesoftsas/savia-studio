import {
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
  return { release, promise };
});
vi.mock("./editor", async (importOriginal) => {
  await gate.promise;
  return importOriginal<typeof import("./editor")>();
});

afterEach(() => {
  gate.release();
  cleanup();
});

it("preserves a title edit and the original body while the editor loads", async () => {
  const page = {
    id: "one",
    parentId: null,
    rootId: "one",
    ownerId: "user",
    title: "My project",
    version: 1,
    updatedAt: "2026-10-01T10:00:00Z",
    role: "owner",
    kind: "page",
    binding: null,
    content: [{ type: "p", children: [{ text: "Original" }] }],
  };
  const writes: unknown[] = [];
  const apiClient = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        return Response.json({ data: { ...page, ...body, version: 2 } });
      }
      return Response.json({
        data:
          path === "/v1/pages" ? [page] : path === "/v1/pages/one" ? page : [],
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
    { initialEntries: ["/pages/one"] },
  );
  render(<RouterProvider router={router} />);
  fireEvent.change(await screen.findByDisplayValue(page.title), {
    target: { value: "Updated title" },
  });
  expect(screen.queryByRole("textbox", { name: "Page content" })).toBeNull();
  gate.release();
  const editor = await screen.findByRole(
    "textbox",
    { name: "Page content" },
    { timeout: 6000 },
  );
  expect(editor.textContent).toContain("Original");
  await waitFor(() => expect(writes).toHaveLength(1), { timeout: 2000 });
  expect(writes[0]).toMatchObject({
    title: "Updated title",
    content: page.content,
    version: 1,
  });
  await screen.findByText("Saved");
  expect(screen.getByDisplayValue("Updated title")).toBeTruthy();
}, 10000);
