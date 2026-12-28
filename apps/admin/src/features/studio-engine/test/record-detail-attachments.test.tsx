// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  screen,
  within,
  fireEvent,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import RecordDetail from "../record-detail";
import { api, downloadCrm } from "../api";
import { makeConfig, R2_ATTACHMENT_TYPE } from "@savia/studio-shared/metadata";
vi.mock("../api", () => ({
  api: vi.fn(),
  studioFetch: vi.fn(),
  downloadCrm: vi.fn(),
}));
afterEach(async () => {
  cleanup();
  // Radix restores focus in a timer after the dialog unmounts.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
it("defers attachment metadata until the connection returns and never reports an empty file list offline", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.spyOn(globalThis, "fetch").mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  const record = { id: "a", name: "Test" };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/files/"))
      return {
        data: [
          {
            id: "f",
            field: "file",
            name: "Notes.txt",
            size: 124,
            mime: "text/plain",
            created_at: "2026-12-01",
          },
        ],
      };
    return { data: { record, relations: [] } };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordDetail
        object={{
          name: "test",
          label: "Test",
          description: "",
          config: makeConfig({
            file: { type: R2_ATTACHMENT_TYPE, label: "File" },
          }),
        }}
        record={record}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/Conéctate para consultar/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Documentos/ }));
  expect(screen.getByText(/Conéctate para consultar/)).toBeVisible();
  expect(screen.queryByText(/Todavía no hay archivos/)).not.toBeInTheDocument();
  const reads = () =>
    vi.mocked(api).mock.calls.filter(([path]) => path.startsWith("/files/"));
  expect(reads()).toHaveLength(0);
  online.mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("online")));
  expect(await screen.findByText("Notes.txt")).toBeVisible();
  expect(reads()).toHaveLength(1);
});
it("shows persisted file metadata and download under its attachment field", async () => {
  const record = { id: "record-1", name: "Test" };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/record-detail"))
      return { data: { record, relations: [] } } as never;
    if (path.startsWith("/files"))
      return {
        data: [
          {
            id: "file-1",
            field: "attachment",
            name: "contrato.pdf",
            mime: "application/pdf",
            size: 2048,
            version: 1,
            created_at: "2026-09-09",
          },
          {
            id: "file-2",
            field: "other",
            name: "otro.pdf",
            mime: "application/pdf",
            size: 1024,
            version: 1,
            created_at: "2026-09-09",
          },
        ],
      } as never;
    return { data: [], total: 0 } as never;
  });
  vi.mocked(downloadCrm).mockResolvedValue(true);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RecordDetail
        object={{
          name: "test",
          label: "Test",
          description: "",
          config: makeConfig({
            name: { type: "Textbox", label: "Nombre" },
            attachment: { type: R2_ATTACHMENT_TYPE, label: "Archivo adjunto" },
            empty: { type: R2_ATTACHMENT_TYPE, label: "Sin adjuntos" },
          }),
        }}
        record={record}
        onEdit={() => {}}
        onClose={() => {}}
        onRefresh={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("contrato.pdf")).toBeVisible();
  const field = screen.getByText("Archivo adjunto").parentElement!;
  expect(within(field).getByText(/2 KB/)).toBeVisible();
  expect(within(field).getByText(/application\/pdf/)).toBeVisible();
  expect(within(field).queryByText("otro.pdf")).toBeNull();
  expect(
    within(screen.getByText("Sin adjuntos").parentElement!).getByText("—"),
  ).toBeVisible();
  fireEvent.click(
    within(field).getByRole("button", { name: "Descargar contrato.pdf" }),
  );
  expect(downloadCrm).toHaveBeenCalledWith(
    "/api/file/file-1/download",
    "contrato.pdf",
  );
  const reads = () =>
    vi
      .mocked(api)
      .mock.calls.filter(([path]) => path.startsWith("/record-activity/"));
  expect(reads()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Actividad" }));
  expect(reads()).toHaveLength(1);
});

it("shares the focused relation's first page with the opened tab", async () => {
  const record = { id: "r1", name: "Test" };
  const relation = {
    definition: { id: "link", storage: "local" },
    direction: "outgoing",
    targetObject: "projects",
    targetLabel: "Projects",
    label: "Projects",
    total: 1,
    canEdit: false,
    records: [{ id: "p1", label: "Project one" }],
  };
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/record-detail/"))
      return { data: { record, relations: [] } };
    if (path.startsWith("/record-links/")) return { data: [relation] };
    return { data: [] };
  });
  const reads = () =>
    vi
      .mocked(api)
      .mock.calls.filter(([path]) => path.includes("includeRecords=true"));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordDetail
        object={{
          name: "test",
          label: "Test",
          description: "",
          config: makeConfig({}),
        }}
        record={record}
        onEdit={vi.fn()}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        onRefresh={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const tab = await screen.findByRole("button", { name: /Projects/ });
  expect(reads()).toHaveLength(0);
  fireEvent.focus(tab);
  expect(reads()).toHaveLength(1);
  fireEvent.click(tab);
  expect(await screen.findByText("Project one")).toBeVisible();
  expect(reads()).toHaveLength(1);
});
