// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { render as renderLocalized } from "../studio-engine/test/locale-test-render";
const render: typeof renderLocalized = (ui, options) =>
  renderLocalized(ui, { ...options, locale: "en" });
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { OfficeDocumentsWidgetBody } from "./office-documents-widget";
import { AddWidgetDialog } from "./add-widget-dialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the five most recent caller documents from both storage sources", async () => {
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents")
        return {
          data: [
            {
              id: "saved-1",
              name: "Savia latest",
              updatedAt: "2026-10-03T12:00:00Z",
            },
            {
              id: "saved-2",
              name: "Savia older",
              updatedAt: "2026-10-01T12:00:00Z",
            },
            {
              id: "saved-3",
              name: "Savia oldest",
              updatedAt: "2026-09-28T12:00:00Z",
            },
          ],
        };
      if (path === "/v1/connected-office-documents")
        return {
          data: [
            {
              id: "drive-1",
              name: "Drive latest",
              provider: "google_drive",
              url: "https://drive.google.com/file/d/1",
              createdAt: "2026-10-03T13:00:00Z",
            },
            {
              id: "drive-2",
              name: "Drive older",
              provider: "onedrive_personal",
              url: "https://onedrive.live.com/file/2",
              createdAt: "2026-10-02T12:00:00Z",
            },
            {
              id: "drive-3",
              name: "Drive oldest",
              provider: "onedrive_business",
              url: "https://onedrive.office.com/file/3",
              createdAt: "2026-09-27T12:00:00Z",
            },
          ],
        };
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);

  expect(
    await screen.findByRole("link", { name: /Drive latest/ }),
  ).toHaveAttribute("href", "https://drive.google.com/file/d/1");
  expect(screen.getByRole("link", { name: /Savia latest/ })).toHaveAttribute(
    "href",
    "/office/?base=%2Fv1%2Foffice-documents&file=saved-1",
  );
  expect(screen.getByRole("link", { name: /Drive older/ })).toBeVisible();
  expect(screen.getByRole("link", { name: /Savia older/ })).toBeVisible();
  expect(screen.getByRole("link", { name: /Savia oldest/ })).toBeVisible();
  expect(screen.queryByText("Drive oldest")).not.toBeInTheDocument();
  expect(
    screen
      .getAllByRole("link")
      .filter(
        (link) =>
          link.textContent?.includes("Drive") ||
          link.textContent?.includes("Savia"),
      ),
  ).toHaveLength(5);
  expect(screen.getByRole("link", { name: "New document" })).toHaveAttribute(
    "href",
    "/#/office-suite",
  );
  expect(
    screen.getByRole("link", { name: "View all documents" }),
  ).toHaveAttribute("href", "/#/office-suite");
});

it("does not request documents while the office suite is disabled", async () => {
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: false } };
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);

  expect(
    await screen.findByText("Office suite is disabled for this workspace."),
  ).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});

it("reports unreadable settings without treating Office as disabled", async () => {
  const apiClient = { get: vi.fn(async () => ({ data: {} })) };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load recent documents.",
  );
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByText("Office suite is disabled for this workspace."),
  ).not.toBeInTheDocument();
});

it.each([
  {
    available: "/v1/office-documents",
    pending: "/v1/connected-office-documents",
    document: {
      id: "saved-1",
      name: "Available Savia document",
      updatedAt: "2026-10-03T12:00:00Z",
    },
  },
  {
    available: "/v1/connected-office-documents",
    pending: "/v1/office-documents",
    document: {
      id: "drive-1",
      name: "Available connected document",
      provider: "google_drive",
      url: "https://drive.google.com/file/d/1",
      createdAt: "2026-10-03T12:00:00Z",
    },
  },
])(
  "shows documents from $available before the other source settles",
  async ({ available, pending, document }) => {
    let failPending!: (error: Error) => void;
    const pendingRead = new Promise<never>((_resolve, reject) => {
      failPending = reject;
    });
    const apiClient = {
      get: vi.fn(async (path: string) => {
        if (path === "/v1/office-settings") return { data: { enabled: true } };
        if (path === available) return { data: [document] };
        if (path === pending) return pendingRead;
        throw new Error(`Unexpected API path: ${path}`);
      }),
    };

    render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
    const documentLink = { name: new RegExp(document.name) };
    let earlyLink!: HTMLElement;
    try {
      earlyLink = await screen.findByRole("link", documentLink);
      expect(earlyLink).toBeVisible();
      expect(screen.getByRole("status")).toHaveTextContent("Updating");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(
        screen.queryByText("No recent documents yet."),
      ).not.toBeInTheDocument();
    } finally {
      await act(async () => {
        failPending(new Error("Source unavailable"));
        await pendingRead.catch(() => undefined);
      });
    }

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "One document source could not be loaded. Showing available documents.",
    );
    expect(screen.getByRole("link", documentLink)).toBe(earlyLink);
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  },
);

it("does not claim an empty complete list if the other source fails", async () => {
  let failConnected!: (error: Error) => void;
  const connectedRead = new Promise<never>((_resolve, reject) => {
    failConnected = reject;
  });
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents") return { data: [] };
      if (path === "/v1/connected-office-documents") return connectedRead;
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);

  try {
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(3));
    expect(
      screen.getByRole("status", { name: "Loading recent documents" }),
    ).toBeVisible();
    expect(
      screen.queryByText("No recent documents yet."),
    ).not.toBeInTheDocument();
  } finally {
    await act(async () => {
      failConnected(new Error("Connected drive unavailable"));
      await connectedRead.catch(() => undefined);
    });
  }

  expect(
    await screen.findByText(
      "One document source could not be loaded. The list may be incomplete.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByText("No recent documents yet."),
  ).not.toBeInTheDocument();
});

it("reports total failure instead of rendering an empty success state", async () => {
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (
        path === "/v1/office-documents" ||
        path === "/v1/connected-office-documents"
      )
        throw new Error("document source unavailable");
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load recent documents.",
  );
  expect(
    screen.queryByText("No recent documents yet."),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("does not report an empty list after a partial read and a failed refresh", async () => {
  let savedUnavailable = false;
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents" && !savedUnavailable)
        return { data: [] };
      throw new Error("Document source unavailable");
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One document source could not be loaded. The list may be incomplete.",
  );

  savedUnavailable = true;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/Refresh failed:/)).toHaveTextContent(
    "Could not load recent documents.",
  );
  expect(
    screen.queryByText("No recent documents yet."),
  ).not.toBeInTheDocument();
});

it("retains the previously read documents when a source returns an invalid list", async () => {
  let connectedData: unknown = [
    {
      id: "drive-1",
      name: "Keep this Drive document",
      provider: "google_drive",
      url: "https://drive.google.com/file/d/1",
      createdAt: "2026-10-03T12:00:00Z",
    },
  ];
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents") return { data: [] };
      if (path === "/v1/connected-office-documents")
        return { data: connectedData };
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  const link = { name: /Keep this Drive document/ };
  expect(await screen.findByRole("link", link)).toBeVisible();

  connectedData = null;
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One document source could not be loaded. Showing available documents.",
  );
  expect(screen.getByRole("link", link)).toBeVisible();

  connectedData = [];
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No recent documents yet.")).toBeVisible();
  expect(screen.queryByRole("link", link)).not.toBeInTheDocument();
});

it("retains the same document row during a failed same-scope refresh", async () => {
  let rejectRefresh!: (error: Error) => void;
  let settingsReads = 0;
  const apiClient = {
    get: vi.fn((path: string) => {
      if (path === "/v1/office-settings") {
        settingsReads += 1;
        return settingsReads === 1
          ? Promise.resolve({ data: { enabled: true } })
          : new Promise<{ data: { enabled: boolean } }>((_resolve, reject) => {
              rejectRefresh = reject;
            });
      }
      if (path === "/v1/office-documents")
        return Promise.resolve({
          data: [
            {
              id: "saved-1",
              name: "Keep this document",
              updatedAt: "2026-10-03T12:00:00Z",
            },
          ],
        });
      if (path === "/v1/connected-office-documents")
        return Promise.resolve({ data: [] });
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  const documentRow = await screen.findByRole("link", {
    name: /Keep this document/,
  });
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(settingsReads).toBe(2));
  expect(screen.getByRole("link", { name: /Keep this document/ })).toBe(
    documentRow,
  );

  await act(async () => rejectRefresh(new Error("temporarily offline")));

  expect(screen.getByRole("link", { name: /Keep this document/ })).toBe(
    documentRow,
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Refresh failed: Could not load recent documents.",
  );
});

it("removes Savia links when access is denied during a pending connected read", async () => {
  let documentsReads = 0;
  let connectedReads = 0;
  const connected = {
    data: [
      {
        id: "drive-1",
        name: "Connected document",
        provider: "google_drive",
        url: "https://drive.google.com/file/d/1",
        createdAt: "2026-10-03T12:00:00Z",
      },
    ],
  };
  let finishConnected!: (value: typeof connected) => void;
  const pendingConnected = new Promise<typeof connected>((resolve) => {
    finishConnected = resolve;
  });
  const denied = Object.assign(new Error("forbidden"), { status: 403 });
  const apiClient = {
    get: vi.fn((path: string) => {
      if (path === "/v1/office-settings")
        return Promise.resolve({ data: { enabled: true } });
      if (path === "/v1/office-documents") {
        documentsReads += 1;
        return documentsReads === 1
          ? Promise.resolve({
              data: [
                {
                  id: "saved-1",
                  name: "No longer accessible",
                  updatedAt: "2026-10-03T12:00:00Z",
                },
              ],
            })
          : Promise.reject(denied);
      }
      if (path === "/v1/connected-office-documents") {
        connectedReads += 1;
        return connectedReads === 1
          ? Promise.resolve(connected)
          : pendingConnected;
      }
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  const protectedDocument = await screen.findByRole("link", {
    name: /No longer accessible/,
  });
  const connectedDocument = screen.getByRole("link", {
    name: /Connected document/,
  });
  try {
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(connectedReads).toBe(2));
    await waitFor(() => expect(protectedDocument).not.toBeInTheDocument());
    expect(connectedDocument).toBeVisible();
  } finally {
    await act(async () => finishConnected(connected));
  }
  expect(protectedDocument).not.toBeInTheDocument();
});

it("keeps the five newest documents during a partial refresh", async () => {
  let refreshing = false;
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents")
        return {
          data: refreshing
            ? Array.from({ length: 5 }, (_, index) => ({
                id: `saved-${index + 1}`,
                name: `Savia document ${index + 1}`,
                updatedAt: `2026-10-0${index + 1}T12:00:00Z`,
              }))
            : [],
        };
      if (path === "/v1/connected-office-documents") {
        if (refreshing) throw new Error("Connected storage offline");
        return {
          data: [
            {
              id: "drive-1",
              name: "Most recent connected document",
              provider: "google_drive",
              url: "https://drive.google.com/file/d/1",
              createdAt: "2026-10-06T12:00:00Z",
            },
          ],
        };
      }
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  const connectedDocument = await screen.findByRole("link", {
    name: /Most recent connected document/,
  });
  refreshing = true;
  act(() => window.dispatchEvent(new Event("focus")));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One document source could not be loaded",
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  expect(connectedDocument).toBeVisible();
  expect(screen.getByRole("link", { name: /Savia document 5/ })).toBeVisible();
  expect(
    screen.queryByRole("link", { name: /Savia document 1/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "View all documents" }),
  ).toBeVisible();
});

it("keeps the full list link when the source with older documents is offline", async () => {
  let connectedError: Error | undefined;
  const documents = Array.from({ length: 6 }, (_, index) => ({
    id: `drive-${index + 1}`,
    name: `Connected document ${index + 1}`,
    provider: "google_drive",
    url: `https://drive.google.com/file/d/${index + 1}`,
    createdAt: `2026-10-0${index + 1}T12:00:00Z`,
  }));
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings") return { data: { enabled: true } };
      if (path === "/v1/office-documents") return { data: [] };
      if (path === "/v1/connected-office-documents") {
        if (connectedError) throw connectedError;
        return { data: documents };
      }
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  await screen.findByRole("link", { name: "View all documents" });
  expect(screen.getAllByRole("listitem")).toHaveLength(5);

  connectedError = new Error("Connected storage offline");
  act(() => window.dispatchEvent(new Event("focus")));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "One document source could not be loaded",
  );
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  expect(
    screen.getByRole("link", { name: "View all documents" }),
  ).toBeVisible();

  connectedError = Object.assign(new Error("forbidden"), { status: 403 });
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() =>
    expect(screen.queryAllByRole("listitem")).toHaveLength(0),
  );
  expect(
    screen.queryByRole("link", { name: "View all documents" }),
  ).not.toBeInTheDocument();
});

it("drops a previously listed document when its refreshed read is forbidden", async () => {
  let documentReads = 0;
  const apiClient = {
    get: vi.fn((path: string) => {
      if (path === "/v1/office-settings")
        return Promise.resolve({ data: { enabled: true } });
      if (path === "/v1/office-documents") {
        documentReads += 1;
        if (documentReads > 1)
          return Promise.reject(
            Object.assign(new Error("forbidden"), { status: 403 }),
          );
        return Promise.resolve({
          data: [
            {
              id: "saved-1",
              name: "Restricted document",
              updatedAt: "2026-10-03T12:00:00Z",
            },
          ],
        });
      }
      if (path === "/v1/connected-office-documents")
        return Promise.resolve({ data: [] });
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  expect(
    await screen.findByRole("link", { name: /Restricted document/ }),
  ).toBeVisible();
  act(() => window.dispatchEvent(new Event("focus")));

  await waitFor(() => expect(documentReads).toBe(2));
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: /Restricted document/ }),
    ).not.toBeInTheDocument(),
  );
});

it("ignores an office settings response from the previous principal", async () => {
  let resolvePrevious!: (value: { data: { enabled: boolean } }) => void;
  const previousSettings = new Promise<{ data: { enabled: boolean } }>(
    (resolve) => {
      resolvePrevious = resolve;
    },
  );
  const apiClient = {
    get: vi.fn((path: string) => {
      if (path !== "/v1/office-settings")
        throw new Error(`Unexpected API path: ${path}`);
      if (apiClient.get.mock.calls.length === 1) return previousSettings;
      return Promise.resolve({ data: { enabled: false } });
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  window.dispatchEvent(new Event("savia:principal-changed"));
  expect(
    await screen.findByText("Office suite is disabled for this workspace."),
  ).toBeVisible();

  resolvePrevious({ data: { enabled: true } });
  await Promise.resolve();
  expect(
    screen.queryByText("No recent documents yet."),
  ).not.toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledTimes(2);
});

it("ignores a pending document source after switching workspace", async () => {
  let previousWorkspace = true;
  const previousConnected = {
    data: [
      {
        id: "drive-1",
        name: "Previous connected document",
        provider: "google_drive",
        url: "https://drive.google.com/file/d/1",
        createdAt: "2026-10-03T12:00:00Z",
      },
    ],
  };
  let finishConnected!: (value: typeof previousConnected) => void;
  const pendingConnected = new Promise<typeof previousConnected>((resolve) => {
    finishConnected = resolve;
  });
  const apiClient = {
    get: vi.fn(async (path: string) => {
      if (path === "/v1/office-settings")
        return { data: { enabled: previousWorkspace } };
      if (path === "/v1/office-documents")
        return {
          data: [
            {
              id: "saved-1",
              name: "Previous Savia document",
              updatedAt: "2026-10-03T12:00:00Z",
            },
          ],
        };
      if (path === "/v1/connected-office-documents") return pendingConnected;
      throw new Error(`Unexpected API path: ${path}`);
    }),
  };

  render(<OfficeDocumentsWidgetBody apiClient={apiClient as never} />);
  try {
    expect(
      await screen.findByRole("link", { name: /Previous Savia document/ }),
    ).toBeVisible();
    previousWorkspace = false;
    act(() => window.dispatchEvent(new Event("savia:active-tenant-changed")));
    expect(
      await screen.findByText("Office suite is disabled for this workspace."),
    ).toBeVisible();
  } finally {
    await act(async () => finishConnected(previousConnected));
  }
  expect(screen.queryByRole("link", { name: /Previous/ })).toBeNull();
});

it("lets the user add the office documents system widget", async () => {
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", {
    configurable: true,
    value: () => false,
  });
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", {
    configurable: true,
    value: vi.fn(),
  });
  const user = userEvent.setup();
  const onAdd = vi.fn(async () => true);
  renderLocalized(
    <AddWidgetDialog
      open
      onOpenChange={vi.fn()}
      apiClient={undefined}
      onAdd={onAdd}
      saving={false}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Personal" }));
  await user.click(
    screen.getByRole("combobox", { name: "¿Qué quieres agregar?" }),
  );
  await user.click(
    screen.getByRole("option", { name: /Documentos de Office/ }),
  );
  await user.click(screen.getByRole("button", { name: "Agregar a mi día" }));

  expect(onAdd).toHaveBeenCalledWith({
    id: "office_documents",
    kind: "office_documents",
  });
});
