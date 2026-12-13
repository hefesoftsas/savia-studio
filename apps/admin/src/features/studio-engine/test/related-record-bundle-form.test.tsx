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
  within,
} from "@testing-library/react";
import * as formEngine from "@form-eng/core";
import { render } from "./locale-test-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeConfig, type StudioRecord } from "@savia/studio-shared/metadata";
import type { RelatedRecordBundleReceipt } from "@savia/studio-shared/related-records";
import CollectionRecordForm from "../collection-record-form";
import type { DynamicFormProps } from "../dynamic-form";
import { api } from "../api";
import { saveRelatedRecords } from "../save-related-records";
import { TemporaryAttachmentUnavailableError } from "../r2-attachment-upload";
const workspace = vi.hoisted(() => ({
  enabled: false,
  syncNow: vi.fn(),
}));
vi.mock("@form-eng/core", async (importOriginal) => {
  const original = await importOriginal<typeof formEngine>();
  return { ...original, FormEngine: vi.fn(original.FormEngine) };
});
vi.mock("../api", () => {
  const request = vi.fn();
  return { api: request, createStudioRequest: () => request };
});
vi.mock("../runtime", () => ({
  getStudioRuntime: () => ({
    apiBasePath: "/v1/studio/0",
    tenantId: 0,
    localWorkspace: workspace.enabled ? workspace : undefined,
  }),
}));
afterEach(() => {
  cleanup();
  workspace.enabled = false;
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
const relation = {
  id: "r1",
  sourceObject: "parents",
  targetObject: "children",
  sourceLabel: "Padres",
  targetLabel: "Hijos",
  storage: "local",
  cardinality: "one-to-many",
  sourceField: "id",
  targetField: "id",
  version: 1,
};
const object = {
  name: "parents",
  label: "Padres",
  description: "",
  config: makeConfig({
    name: { type: "Textbox", label: "Nombre principal", required: true },
    children: {
      type: "Textbox",
      label: "Hijos",
      config: {
        collectionRelation: "r1",
        relationPresentation: "table",
        multiple: true,
      },
    },
  }),
};
it("clears a reverted edit against the normalized values of an existing record", async () => {
  vi.mocked(api).mockImplementation(async (path) => ({
    data: path === "/collection-relations" ? [relation] : [],
  }));
  const save = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CollectionRecordForm
        object={object}
        values={{ id: "p1", _version: 7, name: "Original" }}
        onSave={save}
      />
    </QueryClientProvider>,
  );
  const input = await screen.findByLabelText(/Nombre principal/);
  const discard = () =>
    screen.queryByRole("button", { name: "Descartar borrador y recargar" });
  expect(input).toHaveValue("Original");
  expect(discard()).not.toBeInTheDocument();

  fireEvent.change(input, { target: { value: "Temporary edit" } });
  expect(discard()).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "Original" } });
  expect(discard()).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});
it.each([
  "edited",
  "unchanged",
  "missing receipt",
  "edited before receipt",
  "expired attachment",
  "expired attachment after delayed validation",
])(
  "resolves the original write before retrying an unconfirmed remote save (%s)",
  async (scenario) => {
    const record: StudioRecord = {
      id: "original-parent",
      _version: 1,
      created_at: "2026-09-09T00:00:00Z",
      updated_at: "2026-09-09T00:00:00Z",
    };
    const committed = {
      data: record,
      related: [{ relationId: "r1", records: [] }],
    };
    const writes = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(committed);
    const findReceipt = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(committed);
    const edited =
      scenario === "edited" || scenario === "edited before receipt";
    const withDelayedValidation =
      scenario === "expired attachment after delayed validation";
    const withExpiredAttachment =
      scenario === "expired attachment" || withDelayedValidation;
    let completeValidation: (() => void | Promise<void>) | undefined;
    if (withDelayedValidation) {
      const engine = vi.mocked(formEngine.FormEngine);
      const FormEngine = engine.getMockImplementation()!;
      engine.mockImplementation((props) => {
        const submit = props.onSubmit;
        return (
          <FormEngine
            {...props}
            onSubmit={
              submit &&
              ((values) => {
                if (completeValidation) return submit(values);
                // Hold a submit callback from before the receipt was pending.
                completeValidation = () => submit(values);
              })
            }
          />
        );
      });
    }
    const now = Date.now();
    const file = new File(["evidence"], "evidence.pdf", {
      type: "application/pdf",
    });
    const attachment = {
      id: "expired-upload",
      name: file.name,
      field: "evidence",
      mime: file.type,
      size: file.size,
      version: 1,
      expiresAt: new Date(now + 60_000).toISOString(),
    };
    const upload = vi
      .fn()
      .mockResolvedValueOnce(attachment)
      .mockResolvedValueOnce({
        ...attachment,
        id: "renewed-upload",
        expiresAt: new Date(now + 180_000).toISOString(),
      });
    const persist = vi
      .fn()
      .mockRejectedValueOnce(
        new TemporaryAttachmentUnavailableError(
          attachment.id,
          "Upload expired",
        ),
      )
      .mockResolvedValueOnce(undefined);
    const formObject = withExpiredAttachment
      ? {
          ...object,
          config: makeConfig({
            ...object.config.fields,
            evidence: { type: "R2Attachment", label: "Evidencia" },
          }),
        }
      : object;
    if (
      scenario === "missing receipt" ||
      scenario === "edited before receipt"
    ) {
      findReceipt
        .mockReset()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockRejectedValueOnce(
          Object.assign(new Error("Missing receipt"), { status: 404 }),
        )
        .mockResolvedValueOnce(committed);
    }
    vi.mocked(api).mockImplementation(async (path, method, data, options) => {
      if (path === "/record-bundles/parents") return writes(data, options);
      if (path === "/record-bundles/parents?receipt=only") {
        expect(method).toBe("POST");
        return findReceipt(data, options);
      }
      return { data: path === "/collection-relations" ? [relation] : [] };
    });
    const onSaved = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CollectionRecordForm
          object={formObject}
          onSave={(data, previous, relations, options) =>
            saveRelatedRecords(
              "parents",
              data,
              previous,
              relations!,
              options!.idempotencyKey!,
              options?.bundleCommit,
            )
          }
          onSaved={onSaved}
          onUploadTemporaryAttachment={
            withExpiredAttachment ? upload : undefined
          }
          onPersistTemporaryAttachments={
            withExpiredAttachment ? persist : undefined
          }
        />
      </QueryClientProvider>,
    );
    const input = await screen.findByLabelText(/Nombre principal/);
    const submit = () =>
      screen.getByRole("button", { name: "Guardar registro" });
    fireEvent.change(input, { target: { value: "Original" } });
    if (withExpiredAttachment) {
      fireEvent.change(screen.getByTestId("file-picker-input"), {
        target: { files: [file] },
      });
      await screen.findByText("Archivo cargado");
    }
    if (withDelayedValidation) {
      fireEvent.click(submit());
      await waitFor(() => expect(completeValidation).toBeTypeOf("function"));
      expect(submit()).toBeDisabled();
      fireEvent.click(submit());
      expect(writes).not.toHaveBeenCalled();
      // Complete the original request, then replay its captured callback
      // below to exercise a stale validation after the failed write.
      await act(async () => {
        await completeValidation?.();
      });
    } else {
      fireEvent.click(submit());
    }
    await screen.findByText("Failed to fetch");
    expect(
      screen.queryByText("Descartar borrador y recargar"),
    ).not.toBeInTheDocument();
    if (withExpiredAttachment)
      vi.spyOn(Date, "now").mockReturnValue(now + 120_000);
    if (edited) fireEvent.change(input, { target: { value: "Updated" } });
    if (withDelayedValidation) {
      await act(async () => {
        await completeValidation?.();
      });
      expect(writes).toHaveBeenCalledTimes(1);
      expect(findReceipt).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(persist).not.toHaveBeenCalled();
      expect(screen.getByText("Failed to fetch")).toBeVisible();
    }
    fireEvent.click(submit());
    if (scenario === "edited before receipt") {
      await screen.findByText(/El primer guardado sigue sin confirmarse/);
      expect(writes).toHaveBeenCalledOnce();
      expect(screen.getByLabelText(/Nombre principal/)).toHaveValue("Updated");
      fireEvent.click(submit());
    }
    if (withExpiredAttachment) {
      await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
      expect(findReceipt).toHaveBeenCalledTimes(2);
      expect(persist).toHaveBeenCalledExactlyOnceWith(record, [attachment]);
      expect(upload.mock.calls[1]).toEqual([
        "evidence",
        file,
        record.id,
        undefined,
        expect.any(String),
      ]);
      expect(upload.mock.calls[1][4]).not.toBe(upload.mock.calls[0][4]);
      await screen.findByText("Archivo cargado");
      fireEvent.click(submit());
      await waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    }
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(record),
    );

    const original = writes.mock.calls[0];
    if (withExpiredAttachment)
      expect(upload.mock.calls[0]).toEqual([
        "evidence",
        file,
        undefined,
        original[1].headers["Idempotency-Key"],
        expect.any(String),
      ]);
    expect(findReceipt).toHaveBeenCalledTimes(
      scenario === "edited before receipt" ? 3 : 2,
    );
    for (const [body, options] of findReceipt.mock.calls) {
      expect(body).toEqual(original[0]);
      expect(options.headers).toEqual(original[1].headers);
    }
    if (scenario === "unchanged" || withExpiredAttachment)
      expect(writes).toHaveBeenCalledOnce();
    else {
      expect(writes).toHaveBeenCalledTimes(2);
      if (scenario === "missing receipt")
        expect(writes.mock.calls[1]).toEqual(original);
      else {
        expect(writes.mock.calls[1][0].record).toEqual({
          id: record.id,
          version: record._version,
          data: { name: "Updated" },
        });
        expect(writes.mock.calls[1][1].headers["Idempotency-Key"]).not.toBe(
          original[1].headers["Idempotency-Key"],
        );
      }
    }
  },
);
it.each([
  "attachment only",
  "parent and child edits",
  "pending sync",
  "another tab",
  "interrupted correction",
])("retries attachments on the confirmed bundle (%s)", async (scenario) => {
  const editAfterFailure = scenario !== "attachment only";
  const anotherTab = scenario === "another tab";
  const interruptedCorrection = scenario === "interrupted correction";
  const waitForReceipt = scenario === "pending sync" || anotherTab;
  workspace.enabled = waitForReceipt;
  const dates = {
    created_at: "2026-09-09T00:00:00Z",
    updated_at: "2026-09-09T00:00:00Z",
  };
  const committedChild = {
    ...dates,
    id: "c1",
    name: "Hijo guardado",
    _version: 1,
  };
  vi.mocked(api).mockImplementation(async (path) => ({
    data:
      path === "/collection-relations"
        ? [relation]
        : path === "/objects/children"
          ? {
              name: "children",
              label: "Hijos",
              config: makeConfig({
                name: {
                  type: "Textbox",
                  label: "Nombre del hijo",
                  required: true,
                },
              }),
            }
          : path === "/records/children/c1"
            ? committedChild
            : [],
  }));
  const withAttachment = {
    ...object,
    config: makeConfig({
      ...object.config.fields,
      evidence: { type: "R2Attachment", label: "Evidencia" },
    }),
  };
  const file = new File(["evidence"], "evidence.pdf", {
    type: "application/pdf",
  });
  const attachment = {
    id: "temporary-attachment",
    name: file.name,
    mime: file.type,
    size: file.size,
    field: "evidence",
    version: 1,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const saved: StudioRecord = { ...dates, id: "p1", _version: 1 };
  const updated: StudioRecord = { ...saved, _version: 2 };
  const receipt = (record: StudioRecord): RelatedRecordBundleReceipt => ({
    data: record,
    related: [{ relationId: "r1", records: [committedChild] }],
  });
  const queued: StudioRecord = {
    ...saved,
    _version: undefined,
    _localPending: true,
  };
  const lookup = vi
    .fn(async () => receipt(saved))
    .mockRejectedValueOnce(
      new Error("The committed bundle receipt was not found."),
    );
  const save = vi
    .fn<DynamicFormProps["onSave"]>()
    .mockImplementationOnce(async (_data, _previous, _relations, options) => {
      if (waitForReceipt) {
        if (anotherTab) options?.bundleCommit?.setRecovery?.(lookup);
        else
          workspace.syncNow.mockImplementation(async () => {
            options?.bundleCommit?.receive(receipt(saved));
          });
        return queued;
      }
      options?.bundleCommit?.receive(receipt(saved));
      return saved;
    })
    .mockImplementation(async (_data, _previous, _relations, options) => {
      options?.bundleCommit?.receive(receipt(updated));
      return updated;
    });
  if (interruptedCorrection)
    save.mockRejectedValueOnce(new Error("Correction save interrupted"));
  const persist = vi
    .fn()
    .mockRejectedValueOnce(new Error("Attachment confirmation interrupted"))
    .mockResolvedValueOnce(undefined);
  const onSaved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CollectionRecordForm
        object={withAttachment}
        onSave={save}
        onSaved={onSaved}
        onUploadTemporaryAttachment={vi.fn().mockResolvedValue(attachment)}
        onPersistTemporaryAttachments={persist}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText(/Nombre principal/), {
    target: { value: "Nuevo registro" },
  });
  const discard = () =>
    screen.queryByRole("button", { name: "Descartar borrador y recargar" });
  expect(discard()).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  const createChild = await screen.findByRole("button", {
    name: "Crear relacionado",
  });
  await waitFor(() => expect(createChild).toBeEnabled());
  fireEvent.click(createChild);
  let dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText(/Nombre del hijo/), {
    target: { value: "Hijo guardado" },
  });
  fireEvent.click(
    dialog.getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  fireEvent.change(screen.getByTestId("file-picker-input"), {
    target: { files: [file] },
  });
  await screen.findByText("Archivo cargado");
  const submit = () => screen.getByRole("button", { name: "Guardar registro" });
  fireEvent.click(submit());

  await screen.findByText("Attachment confirmation interrupted");
  expect(discard()).not.toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][3]?.hasTemporaryAttachments).toBe(true);
  expect(save.mock.calls[0][2]?.[0].rows).toEqual([
    { data: { name: "Hijo guardado" } },
  ]);

  if (waitForReceipt) {
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeDisabled();
  }
  if (editAfterFailure)
    fireEvent.change(screen.getByLabelText(/Nombre principal/), {
      target: { value: "Nombre corregido" },
    });
  if (anotherTab) {
    const load = () =>
      screen.getByRole("button", { name: "Cargar vínculos guardados" });
    fireEvent.click(load());
    await screen.findByText("The committed bundle receipt was not found.");
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeDisabled();
    expect(save).toHaveBeenCalledOnce();
    fireEvent.click(load());
    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Crear relacionado" }),
      ).toBeEnabled(),
    );
  }
  const editChild = editAfterFailure && (!waitForReceipt || anotherTab);
  if (editChild) {
    fireEvent.click(
      await screen.findByRole("button", { name: "Editar Hijo guardado" }),
    );
    dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/Nombre del hijo/), {
      target: { value: "Hijo corregido" },
    });
    fireEvent.click(
      dialog.getByRole("button", { name: "Aplicar al formulario" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  }
  fireEvent.click(submit());
  if (interruptedCorrection) {
    await screen.findByText("Correction save interrupted");
    expect(persist).toHaveBeenCalledTimes(1);
    fireEvent.click(submit());
  }
  const expected = editAfterFailure ? updated : saved;
  await waitFor(() =>
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(expected),
  );
  expect(save).toHaveBeenCalledTimes(
    interruptedCorrection ? 3 : editAfterFailure ? 2 : 1,
  );
  if (editAfterFailure) {
    expect(save.mock.calls[1][0]).toMatchObject({ name: "Nombre corregido" });
    expect(save.mock.calls[1][1]).toEqual(saved);
    expect(save.mock.calls[1][3]?.idempotencyKey).toEqual(expect.any(String));
    expect(save.mock.calls[1][3]?.idempotencyKey).not.toBe(
      save.mock.calls[0][3]?.idempotencyKey,
    );
    expect(save.mock.calls[1][2]).toEqual([
      {
        relationId: "r1",
        previousIds: ["c1"],
        rows: editChild
          ? [{ id: "c1", version: 1, data: { name: "Hijo corregido" } }]
          : [{ id: "c1" }],
      },
    ]);
  }
  if (interruptedCorrection) {
    expect(save.mock.calls[2].slice(0, 3)).toEqual(
      save.mock.calls[1].slice(0, 3),
    );
    expect(save.mock.calls[2][3]?.idempotencyKey).toBe(
      save.mock.calls[1][3]?.idempotencyKey,
    );
  }
  expect(persist.mock.calls).toEqual([
    [waitForReceipt ? queued : saved, [attachment]],
    [expected, [attachment]],
  ]);
});
it("bundles child data, strips virtual fields and retains changes after a rejected save", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/collection-relations"
      ? { data: [relation] }
      : path === "/objects/children"
        ? {
            data: {
              name: "children",
              label: "Hijos",
              description: "",
              config: makeConfig({
                name: {
                  type: "Textbox",
                  label: "Nombre del hijo",
                  required: true,
                },
              }),
            },
          }
        : { data: [] },
  );
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Conflicto de versión"))
    .mockResolvedValue({ id: "p1", _version: 1 });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CollectionRecordForm object={object} onSave={save} />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText(/Nombre principal/), {
    target: { value: "Principal" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear relacionado" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.submit(dialog.querySelector("form")!);
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(within(dialog).getByLabelText(/Nombre del hijo/), {
    target: { value: "Nuevo hijo" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Aplicar al formulario" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await screen.findByText("Conflicto de versión");
  expect(save.mock.calls[0][0]).toEqual({ name: "Principal" });
  expect(save.mock.calls[0][2]).toEqual([
    {
      relationId: "r1",
      previousIds: [],
      rows: [{ data: { name: "Nuevo hijo" } }],
    },
  ]);
  expect(screen.getAllByText("Nuevo hijo").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2]).toEqual(save.mock.calls[0][2]);
  expect(vi.mocked(api).mock.calls.every(([, method]) => !method)).toBe(true);
});
it("blocks parent save for an invalid inline child and includes edits without an apply step", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/collection-relations"
      ? { data: [relation] }
      : path === "/objects/children"
        ? {
            data: {
              name: "children",
              label: "Hijos",
              description: "",
              config: makeConfig({
                name: {
                  type: "Textbox",
                  label: "Nombre del hijo",
                  required: true,
                },
              }),
            },
          }
        : { data: [] },
  );
  const save = vi.fn().mockResolvedValue({ id: "p1", _version: 1 });
  const inline = {
    ...object,
    config: {
      ...object.config,
      fields: {
        ...object.config.fields,
        children: {
          ...object.config.fields.children,
          config: {
            ...object.config.fields.children.config,
            relationPresentation: "subform" as const,
          },
        },
      },
    },
  };
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CollectionRecordForm object={inline} onSave={save} />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText(/Nombre principal/), {
    target: { value: "Principal" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Crear relacionado" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Crear relacionado" }));
  await screen.findByText("Nombre del hijo: obligatorio");
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await screen.findByText(
    "Revisa los campos del registro relacionado antes de guardar.",
  );
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Nombre del hijo/), {
    target: { value: "En línea" },
  });
  await waitFor(() =>
    expect(
      screen.queryByText("Nombre del hijo: obligatorio"),
    ).not.toBeInTheDocument(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][2]).toEqual([
    {
      relationId: "r1",
      previousIds: [],
      rows: [{ data: { name: "En línea" } }],
    },
  ]);
});

it("closes a saved inline draft and reopens it as an ID-backed edit", async () => {
  const child = {
    id: "c1",
    name: "Hijo guardado",
    _version: 1,
    created_at: "2026-09-09T00:00:00Z",
    updated_at: "2026-09-09T00:00:00Z",
  };
  vi.mocked(api).mockImplementation(async (path) => ({
    data:
      path === "/collection-relations"
        ? [relation]
        : path === "/objects/children"
          ? {
              name: "children",
              label: "Hijos",
              description: "",
              config: makeConfig({
                name: {
                  type: "Textbox",
                  label: "Nombre del hijo",
                  required: true,
                },
              }),
            }
          : path === "/records/children/c1"
            ? child
            : [],
  }));
  const saved = { id: "p1", _version: 1 };
  const receipt = (record: StudioRecord): RelatedRecordBundleReceipt => ({
    data: record,
    related: [{ relationId: "r1", records: [child] }],
  });
  const save = vi
    .fn<DynamicFormProps["onSave"]>()
    .mockImplementation(async (_data, _previous, _groups, options) => {
      options?.bundleCommit?.receive(receipt(saved));
      return saved;
    });
  const inline = {
    ...object,
    config: {
      ...object.config,
      fields: {
        ...object.config.fields,
        children: {
          ...object.config.fields.children,
          config: {
            ...object.config.fields.children.config,
            relationPresentation: "subform" as const,
          },
        },
      },
    },
  };
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CollectionRecordForm object={inline} onSave={save} />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText(/Nombre principal/), {
    target: { value: "Principal" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Mostrar registros/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Crear relacionado" }),
  );
  fireEvent.change(await screen.findByLabelText(/Nombre del hijo/), {
    target: { value: "Hijo guardado" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

  expect(screen.queryByLabelText(/Nombre del hijo/)).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: "Editar Hijo guardado" }),
  );
  const input = await screen.findByLabelText(/Nombre del hijo/);
  fireEvent.change(input, { target: { value: "Hijo editado" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar registro" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][2]).toEqual([
    {
      relationId: "r1",
      previousIds: ["c1"],
      rows: [{ id: "c1", version: 1, data: { name: "Hijo editado" } }],
    },
  ]);
});
