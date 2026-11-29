// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "./locale-test-render";
import { PendingRecordAttachments } from "../pending-record-attachments";
import { createStudioRequest } from "../api";

const { request, runtime } = vi.hoisted(() => ({
  request: vi.fn(),
  runtime: {
    apiBasePath: "/v1/studio/42",
    tenantId: 42,
    sessionGeneration: 7,
    localWorkspace: { scope: "workspace-scope" },
  },
}));
vi.mock("../api", () => ({ createStudioRequest: vi.fn(() => request) }));
vi.mock("../runtime", () => ({ getStudioRuntime: () => runtime }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const pending = {
  id: "draft-1",
  name: "evidence.pdf",
  mime: "application/pdf",
  size: 2048,
  field: "evidence",
  version: 1,
  expiresAt: "2027-01-01T00:00:00.000Z",
  recordId: "record-1",
};

function renderPanel(
  props: Partial<React.ComponentProps<typeof PendingRecordAttachments>> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <PendingRecordAttachments object="contracts" {...props} />
      </QueryClientProvider>,
    ),
  };
}

it("shows no panel when the backend has no pending uploads", async () => {
  request.mockResolvedValue({ data: [] });
  const { client } = renderPanel({ recordId: "record-1" });

  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  expect(
    client
      .getQueryCache()
      .findAll()
      .map(({ queryKey }) => queryKey),
  ).toContainEqual([
    "pending-record-attachments",
    "/v1/studio/42",
    42,
    "workspace-scope",
    7,
    "contracts",
    "record-1",
  ]);
  expect(request).toHaveBeenCalledWith(
    "/file-drafts/contracts?recordId=record-1",
    "GET",
    undefined,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(
    screen.queryByRole("region", { name: "Archivos pendientes" }),
  ).not.toBeInTheDocument();
  expect(request).toHaveBeenCalledOnce();
});

it("associates an explicitly selected draft and refreshes saved attachment data", async () => {
  let entries = [pending];
  request.mockImplementation(async (path, method) => {
    if (method === "GET") return { data: entries };
    entries = [];
    return { data: { id: pending.id } };
  });
  const { client } = renderPanel({ recordId: "record-1" });
  const invalidate = vi.spyOn(client, "invalidateQueries");

  expect(await screen.findByText("evidence.pdf")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Asociar archivo" }));

  await waitFor(() =>
    expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument(),
  );
  expect(createStudioRequest).toHaveBeenCalledWith(runtime);
  expect(request).toHaveBeenCalledWith("/file-drafts/draft-1/attach", "POST", {
    recordId: "record-1",
    version: 1,
  });
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["r2-attachments", "contracts", "record-1", "evidence"],
  });
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["record-files", "contracts", "record-1"],
  });
});

it("discards only the selected draft and can open its saved record", async () => {
  let entries = [pending];
  request.mockImplementation(async (path, method) => {
    if (method === "GET") return { data: entries };
    entries = [];
    return { ok: true };
  });
  const onOpenRecord = vi.fn();
  renderPanel({ onOpenRecord });

  expect(await screen.findByText("evidence.pdf")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Abrir registro" }));
  expect(onOpenRecord).toHaveBeenCalledWith("record-1");
  fireEvent.click(
    screen.getByRole("button", { name: "Descartar archivo pendiente" }),
  );

  await waitFor(() =>
    expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument(),
  );
  expect(request).toHaveBeenCalledWith("/file/draft-1", "DELETE", {
    version: 1,
    draftOnly: true,
  });
});

it("keeps an actionable error and retries after a failed association", async () => {
  request
    .mockResolvedValueOnce({ data: [pending] })
    .mockRejectedValueOnce(new Error("Attachment unavailable"))
    .mockResolvedValueOnce({ data: [pending] })
    .mockResolvedValueOnce({ data: { id: pending.id } })
    .mockResolvedValueOnce({ data: [] });
  renderPanel({ recordId: "record-1" });

  fireEvent.click(
    await screen.findByRole("button", { name: "Asociar archivo" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Attachment unavailable",
  );
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() =>
    expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument(),
  );
});

it("hides and clears cached names after access is definitively denied", async () => {
  request
    .mockResolvedValueOnce({ data: [pending] })
    .mockRejectedValueOnce(
      Object.assign(new Error("Forbidden"), { status: 403 }),
    );
  const { client } = renderPanel({ recordId: "record-1" });
  const key = [
    "pending-record-attachments",
    "/v1/studio/42",
    42,
    "workspace-scope",
    7,
    "contracts",
    "record-1",
  ];

  expect(await screen.findByText("evidence.pdf")).toBeInTheDocument();
  await act(() => client.invalidateQueries({ queryKey: key }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
  expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Asociar archivo" }),
  ).not.toBeInTheDocument();
  expect(client.getQueryData(key)).toBeUndefined();
});

it("reconciles an association when its response is lost after the commit", async () => {
  let reads = 0;
  request.mockImplementation(async (path, method) => {
    if (method === "GET") {
      reads += 1;
      return { data: reads === 1 ? [pending] : [] };
    }
    throw new Error("Connection lost after commit");
  });
  const { client } = renderPanel({ recordId: "record-1" });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  expect(await screen.findByText("evidence.pdf")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Asociar archivo" }));

  await waitFor(() =>
    expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument(),
  );
  expect(reads).toBe(2);
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["r2-attachments", "contracts", "record-1", "evidence"],
  });
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["record-files", "contracts", "record-1"],
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("reconciles a discard when its response is lost after the delete", async () => {
  let reads = 0;
  request.mockImplementation(async (path, method) => {
    if (method === "GET") {
      reads += 1;
      return { data: reads === 1 ? [pending] : [] };
    }
    throw new Error("Connection lost after delete");
  });
  const { client } = renderPanel({ recordId: "record-1" });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  expect(await screen.findByText("evidence.pdf")).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Descartar archivo pendiente" }),
  );

  await waitFor(() =>
    expect(screen.queryByText("evidence.pdf")).not.toBeInTheDocument(),
  );
  expect(reads).toBe(2);
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: [
      "pending-record-attachments",
      "/v1/studio/42",
      42,
      "workspace-scope",
      7,
      "contracts",
      "record-1",
    ],
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
