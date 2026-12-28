import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { ApiClient, ApiClientError } from "@/api/api-client";
import { PagesPage } from "./pages-page";
import { PagesClient, type PageDocument } from "./client";
import { publishPageChange, subscribePageChanges } from "./page-events";
vi.mock("./editor", () => ({
  PageEditor: ({ initialValue, onChange, readOnly, onPendingUpload }: any) => (
    <>
      <button onClick={() => onPendingUpload?.(true)}>Start upload</button>
      <textarea
        aria-label="Document body"
        readOnly={readOnly}
        defaultValue={initialValue?.[0]?.children?.[0]?.text ?? ""}
        onChange={(event) =>
          onChange([{ type: "p", children: [{ text: event.target.value }] }])
        }
      />
    </>
  ),
}));
afterEach(cleanup);
const boundRecordRoute =
  "/pages?domain=%2Fv1%2Fstudio%2F1&collection=tasks&record=task-1";

it("looks up the bound page again after a previous page has been deleted", async () => {
  let current: PageDocument | undefined;
  let creations = 0;
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        current = {
          ...body,
          id: `bound-${++creations}`,
          rootId: `bound-${creations}`,
          ownerId: "user",
          parentId: null,
          version: 1,
          isShared: false,
          role: "owner",
          updatedAt: "2026-10-01T10:00:00Z",
          content: [],
        };
        return Response.json({ data: current });
      }
      if (path === "/v1/pages")
        return Response.json({ data: current ? [current] : [] });
      return current
        ? Response.json({ data: current })
        : Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
    },
  });
  const router = createMemoryRouter(
    [
      {
        path: "/pages/:pageId?",
        element: <PagesPage services={{ apiClient: api }} />,
      },
    ],
    { initialEntries: [boundRecordRoute] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByRole("textbox", { name: "Document body" });
  expect(creations).toBe(1);
  current = undefined;
  await act(async () => {
    await router.navigate("/pages");
  });
  await act(async () => {
    await router.navigate(boundRecordRoute);
  });
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/pages/bound-2"),
  );
  expect(creations).toBe(2);
});

it("reopens the same record note after its initial response is lost", async () => {
  const attempts: unknown[] = [];
  const note: PageDocument = {
    id: "bound-note",
    rootId: "bound-note",
    parentId: null,
    ownerId: "user",
    kind: "page",
    title: "Task note",
    version: 1,
    role: "owner",
    isShared: false,
    updatedAt: "2026-10-01T10:00:00Z",
    binding: {
      domain: "/v1/studio/1",
      collection: "tasks",
      recordId: "task-1",
    },
    content: [{ type: "p", children: [{ text: "Existing notes" }] }],
  };
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/pages" && init?.method === "POST") {
        attempts.push(JSON.parse(String(init.body)));
        if (attempts.length === 1)
          return Response.json({ error: "Unavailable" }, { status: 503 });
        return Response.json({ data: note });
      }
      return Response.json({
        data: path === "/v1/pages/bound-note" ? note : [],
      });
    },
  });
  const router = createMemoryRouter(
    [
      {
        path: "/pages/:pageId?",
        element: <PagesPage services={{ apiClient: api }} />,
      },
    ],
    { initialEntries: [boundRecordRoute] },
  );
  render(<RouterProvider router={router} />);

  const reopen = await screen.findByRole("button", { name: "Reopen" });
  expect(attempts).toHaveLength(1);
  fireEvent.click(reopen);

  expect(
    await screen.findByRole("textbox", { name: "Document body" }),
  ).toHaveValue("Existing notes");
  expect(router.state.location.pathname).toBe("/pages/bound-note");
  expect(attempts).toEqual([
    { title: "tasks · task-1", binding: note.binding },
    { title: "tasks · task-1", binding: note.binding },
  ]);
});

function setup(
  role = "owner",
  conflict = false,
  beforeWrite?: (
    commit: (title?: string) => Response,
  ) => Promise<Response | void>,
  readFailure?: (path: string) => Response | undefined,
  beforeRead?: (path: string) => Promise<void>,
  getAccessToken: () => Promise<string | null> = async () => null,
) {
  let page = {
    id: "one",
    parentId: null,
    rootId: "one",
    ownerId: "user",
    title: "My project",
    version: 1,
    updatedAt: "2026-10-01T10:00:00Z",
    role,
    binding: null,
    content: [{ type: "p", children: [{ text: "Original" }] }],
  };
  const writes: any[] = [];
  const reads: string[] = [];
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken },
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        const commit = (title = body.title.trim()) => {
          if (conflict || body.version !== page.version)
            return Response.json(
              { error: { code: "VERSION_CONFLICT", message: "Conflict" } },
              { status: 409 },
            );
          page = { ...page, ...body, title, version: page.version + 1 };
          return Response.json({ data: page });
        };
        return (await beforeWrite?.(commit)) ?? commit();
      }
      if (init?.method === "GET") {
        reads.push(url.pathname);
        await beforeRead?.(url.pathname);
        const failure = readFailure?.(url.pathname);
        if (failure) return failure;
      }
      return Response.json({
        data: url.pathname === "/v1/pages" ? [page] : page,
      });
    },
  });
  const router = createMemoryRouter(
    [
      {
        path: "/pages/:pageId?",
        element: <PagesPage services={{ apiClient: api }} />,
      },
      { path: "/elsewhere", element: <p>Other screen</p> },
    ],
    { initialEntries: ["/elsewhere", "/pages/one"] },
  );
  render(<RouterProvider router={router} />);
  return { api, reads, writes, router };
}

it("retries the page list without interrupting a save or reopening the editor", async () => {
  let failList = false;
  let finishSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const { api, reads, writes } = setup(
    "owner",
    false,
    () => pendingSave,
    (path) =>
      failList && path === "/v1/pages"
        ? Response.json({ error: "List unavailable" }, { status: 503 })
        : undefined,
  );
  const body = await screen.findByRole("textbox", { name: "Document body" });
  try {
    fireEvent.change(body, { target: { value: "Draft still saving" } });
    await waitFor(() => expect(writes).toHaveLength(1), { timeout: 2000 });
    failList = true;
    act(() => publishPageChange({ api }));
    const retry = await screen.findByRole("button", {
      name: "Retry page list",
    });
    failList = false;
    fireEvent.click(retry);

    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(reads.filter((path) => path === "/v1/pages")).toHaveLength(3);
    expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Document body" })).toBe(body);
    expect(body).toHaveValue("Draft still saving");
    expect(writes).toHaveLength(1);
  } finally {
    await act(async () => finishSave());
  }
  await screen.findByText("Saved");
});

it.each([401, 403])(
  "hides an open document and suppresses pending autosave after a %s index denial",
  async (status) => {
    let denyIndex = false;
    const { api, reads, writes } = setup("owner", false, undefined, (path) =>
      denyIndex && path === "/v1/pages"
        ? Response.json({ error: "Access denied" }, { status })
        : undefined,
    );
    const body = await screen.findByRole("textbox", { name: "Document body" });
    fireEvent.change(body, { target: { value: "Draft from the old scope" } });

    denyIndex = true;
    act(() => publishPageChange({ api }));

    await screen.findByRole("button", { name: "Retry page list" });
    expect(screen.queryByRole("textbox", { name: "Document body" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeVisible();

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(writes).toEqual([]);

    denyIndex = false;
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(
      await screen.findByRole("textbox", { name: "Document body" }),
    ).toBeVisible();
    expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(2);
  },
);

it("does not dispatch a save queued before an index denial", async () => {
  let denyIndex = false;
  let finishFirstSave!: () => void;
  const firstSave = new Promise<void>((resolve) => {
    finishFirstSave = resolve;
  });
  const { api, writes } = setup(
    "owner",
    false,
    () => firstSave,
    (path) =>
      denyIndex && path === "/v1/pages"
        ? Response.json({ error: "Access denied" }, { status: 403 })
        : undefined,
  );
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "First draft" } });
  await waitFor(() => expect(writes).toHaveLength(1), { timeout: 2000 });
  fireEvent.change(body, { target: { value: "Queued draft" } });
  await new Promise((resolve) => setTimeout(resolve, 700));

  denyIndex = true;
  act(() => publishPageChange({ api }));
  await screen.findByRole("button", { name: "Retry page list" });
  expect(screen.queryByRole("textbox", { name: "Document body" })).toBeNull();

  await act(async () => {
    finishFirstSave();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(writes).toHaveLength(1);
});

it("stops a page save waiting for an access token when the session changes", async () => {
  let blockToken = false;
  let waitingForToken = false;
  let finishToken!: (token: string) => void;
  const pendingToken = new Promise<string>((resolve) => {
    finishToken = resolve;
  });
  const { writes } = setup(
    "owner",
    false,
    undefined,
    undefined,
    undefined,
    async () => {
      if (!blockToken) return null;
      waitingForToken = true;
      return pendingToken;
    },
  );
  const body = await screen.findByRole("textbox", { name: "Document body" });
  blockToken = true;
  fireEvent.change(body, {
    target: { value: "Draft from the previous session" },
  });
  await waitFor(() => expect(waitingForToken).toBe(true), { timeout: 2000 });
  expect(writes).toHaveLength(0);

  await act(async () => {
    window.dispatchEvent(new Event("savia:principal-changed"));
    finishToken("new-session-token");
  });
  expect(writes).toHaveLength(0);
});

it("ignores an in-flight document read after an index denial", async () => {
  let denyIndex = false;
  let releaseDocumentRead!: () => void;
  let documentReads = 0;
  const blockedDocumentRead = new Promise<void>((resolve) => {
    releaseDocumentRead = resolve;
  });
  const { api, reads } = setup(
    "owner",
    false,
    undefined,
    (path) =>
      denyIndex && path === "/v1/pages"
        ? Response.json({ error: "Access denied" }, { status: 403 })
        : undefined,
    async (path) => {
      if (path === "/v1/pages/one" && documentReads++ === 0)
        await blockedDocumentRead;
    },
  );
  await waitFor(() =>
    expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(1),
  );

  denyIndex = true;
  act(() => publishPageChange({ api }));
  await screen.findByRole("button", { name: "Retry page list" });
  releaseDocumentRead();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(1);
  expect(screen.queryByRole("textbox", { name: "Document body" })).toBeNull();
  expect(screen.getByRole("button", { name: "Reopen" })).toBeVisible();
});

it("ignores Pages index denials from another ApiClient", async () => {
  const { api } = setup();
  const body = await screen.findByRole("textbox", { name: "Document body" });

  const otherApi = new ApiClient({
    baseUrl: "https://other.savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher: async () =>
      Response.json({ error: "Access denied" }, { status: 403 }),
  });
  await expect(new PagesClient(otherApi).list("", true)).rejects.toThrow();

  expect(screen.getByRole("textbox", { name: "Document body" })).toBe(body);
});

it("autosaves a document using its current version and updates the saved status", async () => {
  const { writes } = setup();
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Document body" }),
    { target: { value: "New note" } },
  );
  await waitFor(() => expect(writes).toHaveLength(1), { timeout: 2000 });
  expect(writes[0]).toMatchObject({
    version: 1,
    content: [{ type: "p", children: [{ text: "New note" }] }],
  });
  await screen.findByText("Saved");
});
it("preserves the draft after a conflict and offers recovery instead of silently overwriting", async () => {
  setup("owner", true);
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Document body" }),
    { target: { value: "Keep this draft" } },
  );
  await screen.findByText(/Changes could not be saved/);
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveValue(
    "Keep this draft",
  );
  expect(screen.getByRole("button", { name: "Download draft" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
});

it("retries the latest page draft with the acknowledged version after an outage", async () => {
  const { writes } = setup(
    "owner",
    false,
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "Offline" }, { status: 503 }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: "Still offline" }, { status: 503 }),
      ),
  );
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "Draft before outage" } });

  const retry = await screen.findByRole("button", { name: "Retry save" });
  expect(body).toHaveValue("Draft before outage");
  expect(writes).toHaveLength(1);
  fireEvent.click(retry);
  const retryAgain = await screen.findByRole("button", { name: "Retry save" });
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);

  fireEvent.change(body, { target: { value: "Draft kept editing" } });
  fireEvent.click(retryAgain);
  await screen.findByText("Saved");

  expect(writes).toHaveLength(3);
  expect(writes[2]).toMatchObject({
    version: 1,
    content: [{ type: "p", children: [{ text: "Draft kept editing" }] }],
  });
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
});

it.each([false, true])(
  "recovers an acknowledged-on-server save with further edits: %s",
  async (hasFurtherEdits) => {
    let attempts = 0;
    const { api, reads, writes } = setup("owner", false, async (commit) => {
      if (++attempts !== 1) return;
      commit();
      return Response.json(
        { error: "Save response unavailable" },
        { status: 503 },
      );
    });
    const title = await screen.findByRole("textbox", { name: "Heading" });
    const body = screen.getByRole("textbox", { name: "Document body" });
    fireEvent.change(title, { target: { value: "  Updated title  " } });
    fireEvent.change(body, { target: { value: "First draft" } });
    const retry = await screen.findByRole("button", { name: "Retry save" });
    if (hasFurtherEdits)
      fireEvent.change(body, { target: { value: "Latest draft" } });
    const notified = vi.fn();
    const unsubscribe = subscribePageChanges(notified);
    try {
      fireEvent.click(retry);
      await screen.findByText("Saved");
      expect(notified).toHaveBeenCalledWith({
        api,
        page: expect.objectContaining({ id: "one", title: "Updated title" }),
      });
      expect(new PagesClient(api).cachedList()).toEqual([
        expect.objectContaining({ id: "one", title: "Updated title" }),
      ]);
    } finally {
      unsubscribe();
    }

    expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(2);
    expect(writes.map(({ version }) => version)).toEqual(
      hasFurtherEdits ? [1, 1, 2] : [1, 1],
    );
    expect(writes.at(-1)).toMatchObject({
      content: [
        {
          type: "p",
          children: [
            { text: hasFurtherEdits ? "Latest draft" : "First draft" },
          ],
        },
      ],
    });
  },
);

it("recovers an acknowledged-on-server save after HTTP 408 without a duplicate write", async () => {
  let attempts = 0;
  const { reads, writes } = setup("owner", false, async (commit) => {
    if (++attempts !== 1) return;
    commit();
    return Response.json({ error: "Request timed out" }, { status: 408 });
  });
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "Committed draft" } });

  fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));

  await screen.findByText("Saved");
  expect(writes.map(({ version }) => version)).toEqual([1, 1]);
  expect(writes[1]).toMatchObject({
    content: [{ type: "p", children: [{ text: "Committed draft" }] }],
  });
  expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(2);
});

it("keeps a draft when the server saved a different revision during a lost save response", async () => {
  let attempts = 0;
  const { reads, writes } = setup("owner", false, async (commit) => {
    if (++attempts !== 1) return;
    commit("Another editor's title");
    return Response.json(
      { error: "Save response unavailable" },
      { status: 503 },
    );
  });
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "Local changes" } });
  fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));

  await screen.findByText(/Changes could not be saved/);
  expect(body).toHaveValue("Local changes");
  expect(screen.getByRole("button", { name: "Download draft" })).toBeVisible();
  expect(reads.filter((path) => path === "/v1/pages/one")).toHaveLength(2);
  expect(writes.map(({ version }) => version)).toEqual([1, 1]);
});

it("checks the saved revision without waiting for an older document read", async () => {
  let holdRead = false;
  let heldReadStarted = false;
  let releaseRead!: () => void;
  const heldRead = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  let attempts = 0;
  const { api, writes } = setup(
    "owner",
    false,
    async (commit) => {
      if (++attempts !== 1) return;
      commit();
      return Response.json(
        { error: "Save response unavailable" },
        { status: 503 },
      );
    },
    undefined,
    async (path) => {
      if (!holdRead || path !== "/v1/pages/one") return;
      holdRead = false;
      heldReadStarted = true;
      await heldRead;
    },
  );
  const body = await screen.findByRole("textbox", { name: "Document body" });
  holdRead = true;
  const olderRead = new PagesClient(api).get("one", true);
  try {
    await waitFor(() => expect(heldReadStarted).toBe(true));
    fireEvent.change(body, { target: { value: "Confirmed draft" } });
    fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));

    await screen.findByText("Saved");
    expect(writes.map(({ version }) => version)).toEqual([1, 1]);
  } finally {
    releaseRead();
    await olderRead;
  }
});

it("keeps shared reader documents read-only", async () => {
  setup("reader");
  expect(
    await screen.findByRole("textbox", { name: "Document body" }),
  ).toHaveAttribute("readonly");
  expect(
    screen.queryByRole("button", { name: "Share" }),
  ).not.toBeInTheDocument();
});

it("lets a reader export the page as Markdown from page options", async () => {
  setup("reader");
  const user = userEvent.setup();
  const createDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "createObjectURL",
  );
  const revokeDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "revokeObjectURL",
  );
  const clickDescriptor = Object.getOwnPropertyDescriptor(
    HTMLAnchorElement.prototype,
    "click",
  );
  const createObjectURL = vi.fn(() => "blob:markdown-export");
  const click = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(HTMLAnchorElement.prototype, "click", {
    configurable: true,
    value: click,
  });
  try {
    await user.click(
      await screen.findByRole("button", { name: "Page options" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Export as Markdown" }),
    );
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledOnce();
  } finally {
    if (createDescriptor)
      Object.defineProperty(URL, "createObjectURL", createDescriptor);
    else Reflect.deleteProperty(URL, "createObjectURL");
    if (revokeDescriptor)
      Object.defineProperty(URL, "revokeObjectURL", revokeDescriptor);
    else Reflect.deleteProperty(URL, "revokeObjectURL");
    if (clickDescriptor)
      Object.defineProperty(
        HTMLAnchorElement.prototype,
        "click",
        clickDescriptor,
      );
    else Reflect.deleteProperty(HTMLAnchorElement.prototype, "click");
  }
});

it("preserves a dirty draft when using browser Back", async () => {
  const { router } = setup("owner", true);
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Document body" }),
    { target: { value: "Do not lose this" } },
  );
  await act(async () => {
    await router.navigate(-1);
  });
  expect(screen.getByRole("textbox", { name: "Document body" })).toHaveValue(
    "Do not lose this",
  );
  expect(router.state.location.pathname).toBe("/pages/one");
});
it("saves a reversion made while an earlier save is still pending", async () => {
  let resolveWrite!: () => void;
  const pending = new Promise<void>((resolve) => {
    resolveWrite = resolve;
  });
  const { writes } = setup("owner", false, () => pending);
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "Intermediate" } });
  await waitFor(() => expect(writes).toHaveLength(1), { timeout: 2000 });
  fireEvent.change(body, { target: { value: "Original" } });
  await act(async () => resolveWrite());
  await waitFor(() => expect(writes).toHaveLength(2), { timeout: 2000 });
  expect(writes[1]).toMatchObject({
    version: 2,
    content: [{ type: "p", children: [{ text: "Original" }] }],
  });
  await screen.findByText("Saved");
});

it("clears dirty status when the draft is reverted before autosave", async () => {
  const { writes } = setup();
  const body = await screen.findByRole("textbox", { name: "Document body" });
  fireEvent.change(body, { target: { value: "Temporary edit" } });
  await screen.findByText("Unsaved changes");
  fireEvent.change(body, { target: { value: "Original" } });
  await screen.findByText("Saved");
  expect(writes).toHaveLength(0);
});

it("blocks navigation while an attachment is uploading", async () => {
  const { router } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "Start upload" }));
  await act(async () => {
    await router.navigate(-1);
  });
  expect(router.state.location.pathname).toBe("/pages/one");
  expect(screen.getByRole("textbox", { name: "Document body" })).toBeVisible();
});

function renderPagesHome(fetcher: typeof fetch, initialEntries = ["/pages"]) {
  const api = new ApiClient({
    baseUrl: "https://savia.test",
    tokenSource: { getAccessToken: async () => null },
    fetcher,
  });
  const router = createMemoryRouter(
    [
      {
        path: "/pages/:pageId?",
        element: <PagesPage services={{ apiClient: api }} />,
      },
      { path: "/elsewhere", element: <p>Another workspace area</p> },
    ],
    { initialEntries },
  );
  render(<RouterProvider router={router} />);
  return { api, router };
}

it("shows the empty state only after a successful retry of the page list", async () => {
  let available = false;
  renderPagesHome(async (input) => {
    if (!available && new URL(String(input)).pathname === "/v1/pages")
      return Response.json({ error: "Unavailable" }, { status: 503 });
    return Response.json({ data: [] });
  });
  const retry = await screen.findByRole("button", { name: "Retry page list" });
  expect(
    screen.queryByText("A place for your ideas and projects"),
  ).not.toBeInTheDocument();
  available = true;
  fireEvent.click(retry);
  expect(
    await screen.findByText("A place for your ideas and projects"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Retry page list" }),
  ).not.toBeInTheDocument();
});

it.each([
  ["a Studio record note", boundRecordRoute],
  ["a new folder", "/pages?create=folder"],
  ["a new page", "/pages?create=page"],
])(
  "keeps the Pages home usable after leaving a pending route for %s",
  async (_label, route) => {
    let complete!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const created: PageDocument = {
      id: "created-page",
      rootId: "created-page",
      parentId: null,
      ownerId: "user",
      title: "Created in the background",
      kind: "page",
      role: "owner",
      version: 1,
      isShared: false,
      updatedAt: "2026-10-01T10:00:00Z",
      binding: null,
      content: [],
    };
    const start = vi.fn();
    const { router } = renderPagesHome(
      async (_input, init) => {
        if (init?.method !== "POST") return Response.json({ data: [] });
        start();
        return pending;
      },
      ["/pages", route],
    );

    try {
      await waitFor(() => expect(start).toHaveBeenCalledOnce());
      const newPage = screen.getByRole("button", { name: "New page" });
      expect(newPage).toBeDisabled();

      await act(async () => {
        await router.navigate(-1);
      });

      expect(router.state.location.pathname).toBe("/pages");
      expect(router.state.location.search).toBe("");
      expect(screen.getByRole("button", { name: "New page" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "New folder" })).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Pages options" }),
      ).toBeEnabled();
      expect(
        await screen.findByText("A place for your ideas and projects"),
      ).toBeVisible();

      await act(async () => {
        await router.navigate(1);
      });
      expect(screen.getByRole("button", { name: "New page" })).toBeDisabled();
      expect(start).toHaveBeenCalledOnce();
      await act(async () => {
        await router.navigate(-1);
      });
      expect(screen.getByRole("button", { name: "New page" })).toBeEnabled();
    } finally {
      await act(async () => complete(Response.json({ data: created })));
    }
    await screen.findByRole("link", { name: /^Created in the background/ });
    expect(router.state.location.pathname).toBe("/pages");
    expect(screen.getByRole("button", { name: "New page" })).toBeEnabled();
    expect(start).toHaveBeenCalledOnce();
  },
);

it.each([
  ["/pages", "page"],
  ["/elsewhere", "folder"],
])(
  "opens the result of a finished $1 creation when going forward from %s",
  async (previousRoute, kind) => {
    const route = `/pages?create=${kind}`;
    const created = {
      id: "created-once",
      rootId: "created-once",
      parentId: null,
      ownerId: "user",
      title: "Created while away",
      kind,
      role: "owner",
      version: 1,
      isShared: false,
      updatedAt: "2026-10-01T10:00:00Z",
      binding: null,
      content: [],
    };
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const create = vi.fn();
    const { api, router } = renderPagesHome(
      async (input, init) => {
        if (init?.method === "POST") {
          create();
          await pending;
          const id =
            create.mock.calls.length === 1 ? created.id : "created-again";
          return Response.json(
            { data: { ...created, id, rootId: id } },
            { status: 201 },
          );
        }
        return Response.json({
          data:
            new URL(String(input)).pathname === "/v1/pages/created-once"
              ? created
              : [],
        });
      },
      [previousRoute, route],
    );

    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    await act(async () => router.navigate(-1));
    if (previousRoute === "/elsewhere") {
      await act(async () => router.navigate(1));
      expect(create).toHaveBeenCalledOnce();
      await act(async () => router.navigate(-1));
    }
    await act(async () => finish());
    await waitFor(() =>
      expect(new PagesClient(api).cachedDocument(created.id)?.title).toBe(
        created.title,
      ),
    );
    expect(router.state.location.pathname).toBe(previousRoute);

    await act(async () => router.navigate(1));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/pages/created-once"),
    );
    expect(create).toHaveBeenCalledOnce();

    await act(async () => router.navigate(route));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/pages/created-again"),
    );
    expect(create).toHaveBeenCalledTimes(2);
  },
);

it("retries a failed creation link using Reopen", async () => {
  const created: PageDocument = {
    id: "retried-folder",
    rootId: "retried-folder",
    parentId: null,
    ownerId: "user",
    title: "Retried folder",
    kind: "folder",
    role: "owner",
    version: 1,
    isShared: false,
    updatedAt: "2026-10-01T10:00:00Z",
    binding: null,
    content: [],
  };
  const create = vi.fn();
  const { router } = renderPagesHome(
    async (input, init) => {
      if (init?.method === "POST") {
        create();
        if (create.mock.calls.length === 1) {
          return Response.json({ error: "Unavailable" }, { status: 503 });
        }
        return Response.json({ data: created }, { status: 201 });
      }
      return Response.json({
        data:
          new URL(String(input)).pathname === "/v1/pages/retried-folder"
            ? created
            : [],
      });
    },
    ["/pages?create=folder"],
  );

  const alert = await screen.findByRole("alert");
  fireEvent.click(within(alert).getByRole("button", { name: "Reopen" }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/pages/retried-folder"),
  );
  expect(create).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

async function openPagesOptions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "Pages options" }),
  );
}

it("allows a single click outside Pages options to follow a folder link", async () => {
  const folder = {
    id: "projects",
    rootId: "projects",
    parentId: null,
    ownerId: "user",
    title: "Projects",
    role: "owner",
    version: 1,
    kind: "folder",
    content: [],
    binding: null,
    updatedAt: "2026-10-01T10:00:00Z",
  };
  const { router } = renderPagesHome(async (input) =>
    Response.json({
      data: new URL(String(input)).pathname === "/v1/pages" ? [folder] : folder,
    }),
  );
  const user = userEvent.setup();
  const link = await screen.findByRole("link", { name: /^Projects/ });
  await openPagesOptions(user);
  expect(await screen.findByRole("menu")).toBeVisible();
  expect(document.body).not.toHaveAttribute("data-scroll-locked");
  await user.click(link);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/pages/projects"),
  );
  expect(screen.queryByRole("menu")).toBeNull();
});

it("opens the archive actions from the keyboard and supports item navigation", async () => {
  renderPagesHome(async () => Response.json({ data: [] }));
  const user = userEvent.setup();
  const trigger = await screen.findByRole("button", { name: "Pages options" });
  trigger.focus();
  await user.keyboard("{ArrowUp}");
  const menu = await screen.findByRole("menu", { name: "Pages options" });
  expect(trigger).toHaveAttribute("aria-controls", menu.id);
  const [download, upload] = within(menu).getAllByRole("menuitem");
  expect(upload).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(download).toHaveFocus();
  await user.keyboard("i");
  expect(upload).toHaveFocus();
  await user.keyboard("{Home}");
  expect(download).toHaveFocus();
  await user.keyboard("{End}{Enter}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(
    await screen.findByRole("dialog", { name: "Import pages" }),
  ).toBeVisible();
});

it("closes the options on repeated activation and when keyboard focus leaves", async () => {
  renderPagesHome(async () => Response.json({ data: [] }));
  const user = userEvent.setup();
  const trigger = await screen.findByRole("button", { name: "Pages options" });
  await user.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  await user.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("menu")).toBeVisible();
  await user.tab();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("waits for a completed tap before opening archive actions", async () => {
  renderPagesHome(async () => Response.json({ data: [] }));
  const user = userEvent.setup();
  const trigger = await screen.findByRole("button", { name: "Pages options" });
  await user.pointer({ keys: "[TouchA>]", target: trigger });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.pointer({ keys: "[/TouchA]", target: trigger });
  expect(await screen.findByRole("menu")).toBeVisible();
});

it("opens Pages options without a fade and restores focus on Escape", async () => {
  renderPagesHome(async () => Response.json({ data: [] }));
  const user = userEvent.setup();
  await openPagesOptions(user);
  const menu = await screen.findByRole("menu");
  expect(menu).toHaveClass("animate-none!");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Pages options" })).toHaveFocus(),
  );
});

it.each([
  { button: "New page", kind: "page", leave: true, status: 201 },
  { button: "New folder", kind: "folder", leave: true, status: 503 },
  { button: "New folder", kind: "folder", leave: false, status: 201 },
] as const)(
  "handles $button (leave: $leave, HTTP $status) in its original location",
  async ({ button, kind, leave, status }) => {
    const parent: PageDocument = {
      id: "project",
      rootId: "project",
      parentId: null,
      ownerId: "user",
      title: "Projects",
      kind: "folder",
      role: "owner",
      version: 1,
      isShared: false,
      updatedAt: "2026-10-01T10:00:00Z",
      binding: null,
      content: [],
    };
    const created: PageDocument = {
      ...parent,
      id: "created-child",
      parentId: parent.id,
      title: "Created child",
      kind,
    };
    let complete!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const create = vi.fn();
    const { api, router } = renderPagesHome(
      async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === "/v1/pages" && init?.method === "POST") {
          create(JSON.parse(String(init.body)));
          return pending;
        }
        return Response.json({
          data:
            path === "/v1/pages/project"
              ? parent
              : path === "/v1/pages/created-child"
                ? created
                : [parent],
        });
      },
      ["/pages", "/pages/project"],
    );

    try {
      const action = await screen.findByRole("button", { name: button });
      await waitFor(() => expect(action).toBeEnabled(), { timeout: 2000 });
      fireEvent.click(action);
      await waitFor(() =>
        expect(create).toHaveBeenCalledWith(
          expect.objectContaining({ kind, parentId: "project" }),
        ),
      );

      if (leave) {
        await act(async () => {
          await router.navigate(-1);
        });
        const homeAction = await screen.findByRole("button", { name: button });
        expect(router.state.location.pathname).toBe("/pages");
        expect(homeAction).toBeEnabled();
        expect(
          await screen.findByRole("link", { name: /^Projects/ }),
        ).toBeVisible();
      } else {
        expect(action).toBeDisabled();
      }
    } finally {
      await act(async () =>
        complete(
          Response.json(
            status === 201 ? { data: created } : { error: "Unavailable" },
            { status },
          ),
        ),
      );
    }

    if (status === 201) {
      await waitFor(() =>
        expect(new PagesClient(api).cachedDocument(created.id)?.title).toBe(
          created.title,
        ),
      );
    }
    expect(router.state.location.pathname).toBe(
      leave ? "/pages" : "/pages/created-child",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(create).toHaveBeenCalledOnce();
  },
);

it.each([
  { state: "an active session", sessionEvent: undefined },
  { state: "logout", sessionEvent: "savia:session-cleared" },
  { state: "an account change", sessionEvent: "savia:principal-changed" },
])("handles delayed exports after $state", async ({ sessionEvent }) => {
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [],
    files: [],
  };
  let exported = false;
  let finishExport!: () => void;
  const pendingExport = new Promise<void>((resolve) => {
    finishExport = resolve;
  });
  renderPagesHome(async (input, init) => {
    if (new URL(String(input)).pathname === "/v1/pages/export") {
      exported = init?.method === undefined || init.method === "GET";
      await pendingExport;
      return Response.json({ data: archive });
    }
    return Response.json({ data: [] });
  });
  const createDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "createObjectURL",
  );
  const revokeDescriptor = Object.getOwnPropertyDescriptor(
    URL,
    "revokeObjectURL",
  );
  const clickDescriptor = Object.getOwnPropertyDescriptor(
    HTMLAnchorElement.prototype,
    "click",
  );
  const createObjectURL = vi.fn(() => "blob:pages-export");
  const click = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(HTMLAnchorElement.prototype, "click", {
    configurable: true,
    value: click,
  });
  try {
    const user = userEvent.setup();
    await openPagesOptions(user);
    await user.click(
      screen.getByRole("menuitem", { name: "Export all my pages" }),
    );
    await waitFor(() => expect(exported).toBe(true));
    await act(async () => {
      if (sessionEvent) window.dispatchEvent(new Event(sessionEvent));
      finishExport();
    });
    if (sessionEvent) {
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(screen.queryByText("Pages exported.")).not.toBeInTheDocument();
    } else {
      expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
      expect(click).toHaveBeenCalledOnce();
      expect(await screen.findByText("Pages exported.")).toBeVisible();
    }
  } finally {
    if (createDescriptor)
      Object.defineProperty(URL, "createObjectURL", createDescriptor);
    else Reflect.deleteProperty(URL, "createObjectURL");
    if (revokeDescriptor)
      Object.defineProperty(URL, "revokeObjectURL", revokeDescriptor);
    else Reflect.deleteProperty(URL, "revokeObjectURL");
    if (clickDescriptor)
      Object.defineProperty(
        HTMLAnchorElement.prototype,
        "click",
        clickDescriptor,
      );
    else Reflect.deleteProperty(HTMLAnchorElement.prototype, "click");
  }
});

it("imports new pages and refreshes the Pages navigation", async () => {
  let imported = false;
  let listRequests = 0;
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [
      {
        id: "source",
        parentId: null,
        title: "Imported idea",
        kind: "page",
        content: [],
      },
    ],
    files: [],
  };
  renderPagesHome(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/pages/import" && init?.method === "POST") {
      imported = JSON.parse(String(init.body)).format === "savia-pages";
      return Response.json({ data: { pages: 1, folders: 0, files: 0 } });
    }
    if (url.pathname === "/v1/pages") {
      listRequests++;
      return Response.json({
        data: imported
          ? [
              {
                id: "copy",
                parentId: null,
                rootId: "copy",
                title: "Imported idea",
                kind: "page",
                version: 1,
                updatedAt: "2026-10-02T10:00:00Z",
                ownerId: "user",
                role: "owner",
                isShared: false,
              },
            ]
          : [],
      });
    }
    return Response.json({ data: archive });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  await user.upload(
    screen.getByLabelText("Choose archive"),
    new File([JSON.stringify(archive)], "ideas.savia-pages.json", {
      type: "application/json",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  await screen.findByText("Imported idea");
  expect(imported).toBe(true);
  expect(listRequests).toBeGreaterThan(1);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Imported content as private copies. Pages: 1; folders: 0; attachments: 0.",
  );
});

it("discards an archive being read when the session changes", async () => {
  let importRequests = 0;
  let readStarted = false;
  let finishRead!: (contents: string) => void;
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [],
    files: [],
  };
  const freshArchive = { ...archive, exportedAt: "2026-10-03T10:00:00.000Z" };
  const importedArchives: unknown[] = [];
  renderPagesHome(async (input, init) => {
    if (
      new URL(String(input)).pathname === "/v1/pages/import" &&
      init?.method === "POST"
    ) {
      importRequests++;
      importedArchives.push(JSON.parse(String(init.body)));
      return Response.json({ data: { pages: 0, folders: 0, files: 0 } });
    }
    return Response.json({ data: [] });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  const file = new File([JSON.stringify(archive)], "old-session.json", {
    type: "application/json",
  });
  const reading = new Promise<string>((resolve) => {
    finishRead = resolve;
  });
  Object.defineProperty(file, "text", {
    value: () => {
      readStarted = true;
      return reading;
    },
  });
  await user.upload(screen.getByLabelText("Choose archive"), file);
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  await waitFor(() => expect(readStarted).toBe(true));
  act(() => window.dispatchEvent(new Event("savia:session-cleared")));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  expect(screen.queryByText(/Selected archive:/)).not.toBeInTheDocument();
  await user.upload(
    screen.getByLabelText("Choose archive"),
    new File([JSON.stringify(freshArchive)], "new-session.json", {
      type: "application/json",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  await waitFor(() => expect(importRequests).toBe(1));
  finishRead(JSON.stringify(archive));
  await act(async () => {
    await Promise.resolve();
  });

  expect(importedArchives).toEqual([freshArchive]);
  expect(screen.getByRole("status")).toHaveTextContent(/Pages: 0/);
});

it("discards an archive being read after page-index access is denied", async () => {
  let denyIndex = false;
  let finishRead!: (contents: string) => void;
  let importRequests = 0;
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [],
    files: [],
  };
  const { api } = renderPagesHome(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/v1/pages" && denyIndex)
      return Response.json({ error: "Access denied" }, { status: 403 });
    if (path === "/v1/pages/import" && init?.method === "POST") {
      importRequests++;
      return Response.json({ data: { pages: 0, folders: 0, files: 0 } });
    }
    return Response.json({ data: [] });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  const file = new File([JSON.stringify(archive)], "denied-session.json", {
    type: "application/json",
  });
  const reading = new Promise<string>((resolve) => {
    finishRead = resolve;
  });
  let readStarted = false;
  Object.defineProperty(file, "text", {
    value: () => {
      readStarted = true;
      return reading;
    },
  });
  await user.upload(screen.getByLabelText("Choose archive"), file);
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  await waitFor(() => expect(readStarted).toBe(true));
  denyIndex = true;
  act(() => publishPageChange({ api }));
  await screen.findByRole("button", { name: "Retry page list" });
  expect(screen.queryByText(/Selected archive:/)).not.toBeInTheDocument();
  finishRead(JSON.stringify(archive));
  await act(async () => {
    await Promise.resolve();
  });

  expect(importRequests).toBe(0);
  expect(screen.queryByText(/Pages imported/)).not.toBeInTheDocument();
});

it("rejects malformed and oversized archives before making an import request", async () => {
  let importRequests = 0;
  renderPagesHome(async (input, init) => {
    if (
      new URL(String(input)).pathname === "/v1/pages/import" &&
      init?.method === "POST"
    )
      importRequests++;
    return Response.json({ data: [] });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  const input = screen.getByLabelText("Choose archive");
  await user.upload(
    input,
    new File(["{"], "broken.savia-pages.json", { type: "application/json" }),
  );
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The archive is not valid JSON",
  );
  expect(importRequests).toBe(0);

  const oversized = new File(["{}"], "large.savia-pages.json", {
    type: "application/json",
  });
  Object.defineProperty(oversized, "size", {
    configurable: true,
    value: 50 * 1024 * 1024 + 1,
  });
  await user.upload(input, oversized);
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The archive exceeds the 50 MiB limit",
  );
  expect(importRequests).toBe(0);
});

it.each([
  ["UNAVAILABLE", "Could not import pages"],
  [
    "PAGE_IMPORT_UNCONFIRMED",
    "The import could not be confirmed. Check Pages before importing the archive again.",
  ],
])(
  "shows the import outcome for %s and allows reselection",
  async (code, message) => {
    let importRequests = 0;
    let listRequests = 0;
    const archive = {
      format: "savia-pages",
      version: 1,
      exportedAt: "2026-10-02T10:00:00.000Z",
      pages: [],
      files: [],
    };
    renderPagesHome(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/v1/pages") listRequests++;
      if (path === "/v1/pages/import" && init?.method === "POST") {
        importRequests++;
        if (importRequests === 1)
          return Response.json({ error: { code } }, { status: 503 });
        return Response.json({ data: { pages: 0, folders: 0, files: 0 } });
      }
      return Response.json({ data: [] });
    });
    const user = userEvent.setup();
    await openPagesOptions(user);
    await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
    const input = screen.getByLabelText("Choose archive");
    const file = new File([JSON.stringify(archive)], "retry.savia-pages.json", {
      type: "application/json",
    });
    await user.upload(input, file);
    const beforeImport = listRequests;
    await user.click(screen.getByRole("button", { name: "Import archive" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    if (code === "PAGE_IMPORT_UNCONFIRMED") {
      await waitFor(() => expect(listRequests).toBeGreaterThan(beforeImport));
    }
    expect(input).toHaveValue("");
    await user.upload(input, file);
    await user.click(screen.getByRole("button", { name: "Import archive" }));
    await screen.findByText(/Pages: 0; folders: 0; attachments: 0/);
    expect(importRequests).toBe(2);
  },
);

it("shows the size limit when the server rejects a large export", async () => {
  renderPagesHome(async (input) =>
    new URL(String(input)).pathname === "/v1/pages/export"
      ? Response.json(
          { error: { code: "ARCHIVE_TOO_LARGE", message: "too large" } },
          { status: 413 },
        )
      : Response.json({ data: [] }),
  );
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(
    screen.getByRole("menuitem", { name: "Export all my pages" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The archive exceeds the 50 MiB limit",
  );
});

it("explains when the server rejects an invalid Pages archive", async () => {
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [],
    files: [],
  };
  renderPagesHome(async (input, init) => {
    if (
      new URL(String(input)).pathname === "/v1/pages/import" &&
      init?.method === "POST"
    )
      return Response.json(
        { error: { code: "INVALID_ARCHIVE", message: "invalid" } },
        { status: 400 },
      );
    return Response.json({ data: [] });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  await user.upload(
    screen.getByLabelText("Choose archive"),
    new File([JSON.stringify(archive)], "valid.json", {
      type: "application/json",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This file is not a valid Pages archive",
  );
});

it("shows the archive size limit when the server rejects an import", async () => {
  const archive = {
    format: "savia-pages",
    version: 1,
    exportedAt: "2026-10-02T10:00:00.000Z",
    pages: [],
    files: [],
  };
  renderPagesHome(async (input, init) => {
    if (
      new URL(String(input)).pathname === "/v1/pages/import" &&
      init?.method === "POST"
    )
      return Response.json(
        { error: { code: "ARCHIVE_TOO_LARGE", message: "too large" } },
        { status: 413 },
      );
    return Response.json({ data: [] });
  });
  const user = userEvent.setup();
  await openPagesOptions(user);
  await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
  await user.upload(
    screen.getByLabelText("Choose archive"),
    new File([JSON.stringify(archive)], "valid.json", {
      type: "application/json",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Import archive" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The archive exceeds the 50 MiB limit",
  );
});

it("loads archive tools only on demand and retries a failed import", async () => {
  const load = vi.fn(() => {
    throw new Error("Archive module unavailable");
  });
  vi.doMock("./page-archive", load);
  try {
    const requests = vi.fn();
    renderPagesHome(async (input, init) => {
      requests(new URL(String(input)).pathname, init?.method);
      return Response.json({ data: [] });
    });
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "Pages options" });
    expect(load).not.toHaveBeenCalled();
    await openPagesOptions(user);
    await user.click(screen.getByRole("menuitem", { name: "Import pages" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not import pages",
    );
    expect(load).toHaveBeenCalledOnce();
    expect(
      requests.mock.calls.some(([path]) => path === "/v1/pages/import"),
    ).toBe(false);
    vi.doUnmock("./page-archive");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("dialog", { name: "Import pages" }),
    ).toBeVisible();
  } finally {
    vi.doUnmock("./page-archive");
  }
});
