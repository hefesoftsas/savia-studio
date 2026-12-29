import { StrictMode } from "react";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { ApiClient } from "@/api/api-client";
import type { AppServices } from "@/app-services";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import { PagesSidebar } from "./pages-sidebar";
import { PagesPage } from "./pages-page";
import { PagesClient, type PageDocument } from "./client";
import { publishPageChange } from "./page-events";

vi.mock("./editor", () => ({
  PageEditor: () => <textarea aria-label="Document body" />,
}));
afterEach(cleanup);
function setup(
  route: string | string[] = "/pages/project",
  indexFailure?: () => Response | void,
  deleteResponse?: () => Promise<Response>,
) {
  const common = {
    ownerId: "owner",
    version: 1,
    updatedAt: "2026-10-01T10:00:00Z",
    isShared: false,
    role: "owner" as const,
    content: [],
  };
  const documents: PageDocument[] = [
    {
      ...common,
      id: "project",
      rootId: "project",
      parentId: null,
      title: "Projects",
      kind: "folder",
    },
    {
      ...common,
      id: "notes",
      rootId: "project",
      parentId: "project",
      title: "Launch notes",
      kind: "page",
    },
  ];
  const reads: string[] = [];
  const creates: unknown[] = [];
  const deletes: string[] = [];
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "GET") reads.push(url.pathname);
      if (init?.method === "GET" && url.pathname === "/v1/pages") {
        const failure = indexFailure?.();
        if (failure) return failure;
      }
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        creates.push(body);
        const document = {
          ...common,
          ...body,
          id: "new",
          parentId: body.parentId ?? null,
          rootId: body.parentId ? "project" : "new",
        };
        documents.push(document);
        return Response.json({ data: document });
      }
      const id = url.pathname.split("/").at(-1);
      if (init?.method === "DELETE") {
        deletes.push(`${id}?${url.searchParams.toString()}`);
        if (deleteResponse) {
          const response = await deleteResponse();
          if (!response.ok) return response;
        }
        const index = documents.findIndex((page) => page.id === id);
        if (index !== -1) documents.splice(index, 1);
        return Response.json({ data: { deleted: true } });
      }
      const document = documents.find((page) => page.id === id);
      if (init?.method === "PUT" && document) {
        Object.assign(document, JSON.parse(String(init.body)), {
          version: document.version + 1,
        });
        return Response.json({ data: document });
      }
      return Response.json({ data: id === "pages" ? documents : document });
    },
  });
  const services = { apiClient: api } as AppServices;
  const router = createMemoryRouter(
    [
      {
        element: (
          <AppServicesProvider services={services}>
            <PagesSidebar onNavigate={() => {}} />
            <Outlet />
          </AppServicesProvider>
        ),
        children: [
          {
            path: "/pages/:pageId?",
            element: <PagesPage services={services} />,
          },
        ],
      },
    ],
    { initialEntries: Array.isArray(route) ? route : [route] },
  );
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  return { router, creates, deletes, api, reads };
}
it("keeps provider reads out of the page index until a document is open", async () => {
  const { router, reads } = setup("/pages");
  await screen.findByRole("heading", {
    name: /Tus páginas|Your pages|Suas páginas/i,
  });
  expect(reads).not.toContain("/v1/personal-integrations/providers");
  expect(reads).not.toContain("/v1/personal-integrations/connections");
  await act(async () => {
    await router.navigate("/pages/notes");
  });
  await screen.findByLabelText("Document body");
  await waitFor(() =>
    expect(reads).toContain("/v1/personal-integrations/providers"),
  );
  expect(reads).toContain("/v1/personal-integrations/connections");
  await act(async () => {
    await router.navigate("/pages");
  });
  const count = reads.filter((path) =>
    path.startsWith("/v1/personal-integrations/"),
  ).length;
  fireEvent.focus(window);
  expect(
    reads.filter((path) => path.startsWith("/v1/personal-integrations/")),
  ).toHaveLength(count);
});

it.each(["sidebar", "document pane"] as const)(
  "does not redirect after deleting from the %s if browser history moved elsewhere",
  async (entryPoint) => {
    let resolveDelete!: (response: Response) => void;
    const pendingDelete = new Promise<Response>((resolve) => {
      resolveDelete = resolve;
    });
    const { router, deletes } = setup(
      ["/pages/project", "/pages/notes"],
      undefined,
      () => pendingDelete,
    );

    if (entryPoint === "sidebar") {
      await screen.findByRole("link", { name: "Launch notes" });
      await userEvent.click(
        screen.getByRole("button", { name: "Delete Launch notes" }),
      );
    } else {
      await screen.findByRole("textbox", { name: "Document body" });
      await userEvent.click(
        screen.getByRole("button", { name: "Page options" }),
      );
      await userEvent.click(
        screen.getByRole("menuitem", { name: "Delete page" }),
      );
    }
    await userEvent.click(screen.getByRole("button", { name: "Delete page" }));
    await waitFor(() => expect(deletes).toEqual(["notes?version=1"]));

    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/pages/project"),
    );

    await act(async () => {
      resolveDelete(Response.json({ data: { deleted: true } }));
      await pendingDelete;
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("link", { name: "Launch notes" }),
      ).not.toBeInTheDocument(),
    );
    expect(router.state.location.pathname).toBe("/pages/project");
  },
);
it("uses the latest saved version when deleting from an open sidebar dialog", async () => {
  const { api, deletes, router } = setup("/pages/notes");
  await screen.findByRole("link", { name: "Launch notes" });
  await userEvent.click(
    screen.getByRole("button", { name: "Delete Launch notes" }),
  );
  await new PagesClient(api).save("notes", {
    title: "Launch notes",
    content: [],
    version: 1,
  });
  await userEvent.click(screen.getByRole("button", { name: "Delete page" }));
  await waitFor(() => expect(deletes).toEqual(["notes?version=2"]));
  await waitFor(() => expect(router.state.location.pathname).toBe("/pages"));
});
it("does not submit a prepared deletion after ownership changes", async () => {
  const { api, deletes } = setup("/pages/notes");
  await userEvent.click(
    await screen.findByRole("button", { name: "Delete Launch notes" }),
  );
  const confirm = await screen.findByRole("button", { name: "Delete page" });
  const page = await new PagesClient(api).get("notes");
  act(() => publishPageChange({ api, page: { ...page, role: "editor" } }));
  await userEvent.click(confirm);
  await screen.findByRole("alert");
  expect(deletes).toEqual([]);
});
it("confirms sidebar deletion and removes the page only after confirmation", async () => {
  const { deletes } = setup("/pages/project");
  await userEvent.click(
    await screen.findByRole("button", { name: "Expand Projects" }),
  );
  await screen.findByRole("link", { name: "Launch notes" });
  await userEvent.click(
    screen.getByRole("button", { name: "Delete Launch notes" }),
  );
  expect(screen.getByRole("dialog", { name: "Delete page" })).toBeVisible();
  expect(deletes).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Delete Launch notes" }),
    ).toHaveFocus(),
  );
  expect(screen.getByRole("link", { name: "Launch notes" })).toBeVisible();
  expect(deletes).toEqual([]);
  await userEvent.click(
    screen.getByRole("button", { name: "Delete Launch notes" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Delete page" }));
  await waitFor(() => expect(deletes).toEqual(["notes?version=1"]));
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: "Launch notes" }),
    ).not.toBeInTheDocument(),
  );
});
it("keeps a collapsible folder tree in the main navigation and shows folder contents without an editor", async () => {
  const { router } = setup("/pages/notes");
  const collapse = await screen.findByRole("button", {
    name: "Collapse Projects",
  });
  expect(
    await screen.findByRole("textbox", { name: "Document body" }),
  ).toBeVisible();
  await userEvent.click(collapse);
  expect(
    screen.queryByRole("link", { name: "Launch notes" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Expand Projects" }),
  );
  expect(screen.getByRole("link", { name: "Launch notes" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await userEvent.click(screen.getAllByRole("link", { name: "Projects" })[0]);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/pages/project"),
  );
  expect(await screen.findByRole("region", { name: "Contents" })).toBeVisible();
  expect(
    screen.queryByRole("textbox", { name: "Document body" }),
  ).not.toBeInTheDocument();
});
it("creates one persisted folder from the sidebar and updates its title in navigation after saving", async () => {
  const { router, creates } = setup("/pages?create=folder");
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/pages/new"),
  );
  expect(creates).toEqual([{ title: "Untitled folder", kind: "folder" }]);
  fireEvent.change(await screen.findByRole("textbox", { name: "Heading" }), {
    target: { value: "Research" },
  });
  await waitFor(
    () => expect(screen.getByRole("link", { name: "Research" })).toBeVisible(),
    { timeout: 2500 },
  );
  expect(
    screen.queryByRole("textbox", { name: "Document body" }),
  ).not.toBeInTheDocument();
});

it("loads one shared index and keeps it local after an autosave", async () => {
  const { api, reads } = setup("/pages/notes");
  await screen.findByRole("textbox", { name: "Document body" });
  await screen.findByRole("link", { name: "Launch notes" });
  expect(reads.filter((path) => path === "/v1/pages")).toHaveLength(1);
  await new PagesClient(api).save("notes", {
    title: "Updated notes",
    content: [],
    version: 1,
  });
  await screen.findByRole("link", { name: "Updated notes" });
  expect(reads.filter((path) => path === "/v1/pages")).toHaveLength(1);
});

it("keeps the sidebar links available when an index refresh fails temporarily", async () => {
  let offline = false;
  const { api } = setup("/pages/notes", () => {
    if (offline) return Response.json({ error: "Offline" }, { status: 503 });
  });
  const link = await screen.findByRole("link", { name: "Launch notes" });
  link.focus();
  offline = true;
  act(() => publishPageChange({ api }));

  await screen.findAllByRole("alert");
  expect(screen.getByRole("link", { name: "Launch notes" })).toBe(link);
  expect(link).toHaveFocus();
});
