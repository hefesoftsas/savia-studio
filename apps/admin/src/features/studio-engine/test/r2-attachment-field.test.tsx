// @vitest-environment jsdom
import React from "react";
import { afterEach, it, expect, vi } from "vitest";
import {
  act,
  screen,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import { render } from "./locale-test-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { R2AttachmentField } from "../r2-attachment-field";
import { setStudioRuntime } from "../runtime";
import { createStudioQueryClient } from "../studio-query-cache";
import { OfficeAvailabilityContext } from "@/features/office-settings/office-availability";
import { REQUEST_TIMEOUT_MS, RequestTimeoutError } from "@/api/request-timeout";

const savedAttachment = {
  id: "attachment-1",
  name: "contract.pdf",
  mime: "application/pdf",
  size: 200,
  field: "contract",
  version: 1,
  created_at: "2026-09-09T00:00:00.000Z",
};

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mountAttachmentField(recordId?: string, disabled = false) {
  const client = createStudioQueryClient();
  function Field() {
    const [pending, setPending] = React.useState<File[]>([]);
    return (
      <R2AttachmentField
        field="contract"
        object="contracts"
        onPendingChange={setPending}
        pending={pending}
        policy={{
          accept: ["application/pdf"],
          maxFiles: 1,
          maxSize: 1024,
        }}
        recordId={recordId}
        disabled={disabled}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <OfficeAvailabilityContext.Provider
        value={{ enabled: true, loading: false, error: false }}
      >
        <Field />
      </OfficeAvailabilityContext.Provider>
    </QueryClientProvider>,
  );
  return client;
}

function stalledResponse() {
  const cancel = vi.fn();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
        controller.enqueue(new TextEncoder().encode("{"));
      },
      cancel,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  function close() {
    if (!cancel.mock.calls.length) stream.close();
  }
  return { response, cancel, close };
}

it("does not show attachment loading before a new record is saved", () => {
  mountAttachmentField();
  expect(screen.queryByText("Cargando archivos…")).toBeNull();
  expect(
    screen.getByText(
      "El archivo se cargará ahora y se asociará al guardar el registro.",
    ),
  ).toBeTruthy();
});

it("lists attachments belonging to its field only", async () => {
  const fetcher = vi.fn(async () => Response.json({ data: [savedAttachment] }));
  vi.stubGlobal("fetch", fetcher);
  mountAttachmentField("record-1");

  expect(await screen.findByText("contract.pdf")).toBeTruthy();
  await waitFor(() =>
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(
      "/api/files/contracts/record-1?field=contract",
    ),
  );
});

it("lets the user remove a queued file when the saved list fills its last place", async () => {
  let finishList!: (response: Response) => void;
  const list = new Promise<Response>((resolve) => {
    finishList = resolve;
  });
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(list));
  mountAttachmentField("record-1");
  const input = screen.getByTestId("file-picker-input");
  const draft = new File(["data"], "draft.pdf", { type: "application/pdf" });
  fireEvent.change(input, { target: { files: [draft] } });
  expect(
    screen.getByRole("button", { name: "Quitar draft.pdf" }),
  ).toBeEnabled();

  await act(async () => finishList(Response.json({ data: [savedAttachment] })));
  await screen.findByText(savedAttachment.name);

  expect(input).toBeDisabled();
  const remove = screen.getByRole("button", { name: "Quitar draft.pdf" });
  expect(remove).toBeEnabled();
  fireEvent.click(remove);
  expect(screen.queryByText(draft.name)).not.toBeInTheDocument();
  expect(screen.getByText(savedAttachment.name)).toBeInTheDocument();
});

it("hides obsolete files when the saved list reports the record is missing", async () => {
  const replacement = { ...savedAttachment, name: "replacement.pdf" };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [savedAttachment] }))
    .mockResolvedValueOnce(
      Response.json({ error: "Try again later" }, { status: 503 }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: "Record missing" }, { status: 404 }),
    )
    .mockResolvedValueOnce(Response.json({ data: [replacement] }));
  vi.stubGlobal("fetch", fetcher);
  const client = mountAttachmentField("record-1");
  await screen.findByText(savedAttachment.name);

  await act(async () => {
    await client.invalidateQueries({ queryKey: ["r2-attachments"] });
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again later");
  expect(screen.getByText(savedAttachment.name)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await screen.findByText("Record missing");
  expect(screen.queryByText(savedAttachment.name)).not.toBeInTheDocument();
  expect(screen.getByTestId("file-picker-input")).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Eliminar contract.pdf" }),
  ).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText(replacement.name)).toBeInTheDocument();
});

it("keeps an Office viewer link available on a read-only attachment field", async () => {
  const document = {
    ...savedAttachment,
    name: "contract.docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  setStudioRuntime({
    embedded: true,
    apiBasePath: "/v1/studio/101",
    tenantId: 101,
    transport: async () => Response.json({ data: [document] }),
  });
  mountAttachmentField("record-1", true);
  expect(
    await screen.findByRole("link", { name: "Abrir contract.docx en Office" }),
  ).toHaveAttribute(
    "href",
    "/office/?base=%2Fv1%2Fstudio%2F101&file=attachment-1",
  );
  expect(
    screen.getByRole("button", { name: "Eliminar contract.docx" }),
  ).toBeDisabled();
});

it("allows a manual retry after a stalled attachment list", async () => {
  vi.useFakeTimers();
  const pending = stalledResponse();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(pending.response)
    .mockResolvedValueOnce(Response.json({ data: [savedAttachment] }));
  vi.stubGlobal("fetch", fetcher);
  try {
    mountAttachmentField("record-1");
    await act(async () => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1));
    expect(screen.queryByText("Cargando archivos…")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      new RequestTimeoutError().message,
    );
    expect(pending.cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText(savedAttachment.name)).toBeTruthy();
  } finally {
    pending.close();
  }
});

it("refreshes the attachment list after an interrupted deletion confirmation", async () => {
  const pending = stalledResponse();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [savedAttachment] }))
    .mockResolvedValueOnce(pending.response)
    .mockResolvedValueOnce(Response.json({ data: [] }));
  vi.stubGlobal("fetch", fetcher);
  try {
    mountAttachmentField("record-1");
    const remove = await screen.findByRole("button", {
      name: "Eliminar contract.pdf",
    });
    vi.useFakeTimers();
    fireEvent.click(remove);
    await act(async () => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1));

    expect(screen.getByRole("alert").textContent).toContain(
      new RequestTimeoutError().message,
    );
    expect(pending.cancel).toHaveBeenCalledOnce();
    expect(screen.queryByText(savedAttachment.name)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      method: "DELETE",
      body: JSON.stringify({ version: 1 }),
    });
  } finally {
    pending.close();
  }
});

it("frees a slot after a confirmed deletion even when the saved list cannot refresh", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [savedAttachment] }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockRejectedValueOnce(new Error("File list unavailable"));
  vi.stubGlobal("fetch", fetcher);
  const client = mountAttachmentField("record-1");
  const recordFilesKey = ["record-files", "contracts", "record-1"];
  const other = { ...savedAttachment, id: "attachment-2", field: "evidence" };
  client.setQueryData(recordFilesKey, { data: [savedAttachment, other] });

  const remove = await screen.findByRole("button", {
    name: "Eliminar contract.pdf",
  });
  const input = screen.getByTestId("file-picker-input");
  expect(input).toBeDisabled();
  fireEvent.click(remove);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "File list unavailable",
  );
  expect(screen.queryByText(savedAttachment.name)).not.toBeInTheDocument();
  expect(input).toBeEnabled();
  expect(client.getQueryData(recordFilesKey)).toEqual({ data: [other] });
  expect(fetcher).toHaveBeenCalledTimes(3);
});
