import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { ReconcilePanel } from "./reconcile-panel";
afterEach(cleanup);

it("requires review and keeps the journal private through a create, reload and versioned rollback", async () => {
  let value: any = null;
  let stored: any = null;
  const get = vi.fn(async (path: string) => {
    if (path.endsWith("/objects"))
      return {
        data: [
          {
            name: "orders",
            label: "Orders",
            config: {
              fields: {
                code: { type: "Textbox", config: { unique: true } },
                title: { type: "Textbox" },
                secret: { type: "Textbox", config: { sensitive: true } },
              },
            },
          },
        ],
      };
    return { data: stored ? [stored] : [], total: stored ? 1 : 0 };
  });
  const post = vi.fn(async (_path: string, row: unknown) => ({
    data: (stored = { ...(row as object), id: "x", _version: 1 }),
  }));
  const request = vi.fn(async (path: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      expect(path).toBe("/v1/studio/101/api/records/orders/x?version=1");
      stored = null;
      return {};
    }
    expect(path).toContain("reconcile%3Aorders.code?tenant=tenant%3A101");
    if (init.method === "GET") return { value: structuredClone(value) };
    const next = JSON.parse(String(init.body));
    expect(next.revision).toBe(value?.revision ?? 0);
    value = { ...next, revision: next.revision + 1 };
    return { ok: true };
  });
  const client = { get, post, request } as unknown as ApiClient;
  async function open() {
    render(<ReconcilePanel tenant="tenant:101" apiClient={client} />);
    fireEvent.click(screen.getByText("Reconciliar proveedor local con Studio"));
    await screen.findByRole("option", { name: "Orders" });
    fireEvent.change(screen.getByLabelText("Tabla para reconciliar"), {
      target: { value: "orders" },
    });
  }
  await open();
  const editor = screen.getByLabelText("Registros locales simulados");
  await waitFor(() => expect(editor).toBeEnabled());
  fireEvent.change(editor, {
    target: { value: '[{"code":"one","title":"Demo"}]' },
  });
  fireEvent.click(screen.getByText("Leer registros de Studio"));
  await waitFor(() => expect(screen.getByText("Comparar")).toBeEnabled());
  fireEvent.click(screen.getByText("Comparar"));
  expect(screen.getByText("Confirmar sincronización")).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Revisar plan"));
  fireEvent.click(screen.getByText("Confirmar sincronización"));
  await waitFor(() => expect(value?.journal?.state).toBe("completed"));
  expect(post).toHaveBeenCalledWith("/v1/studio/101/api/records/orders", {
    code: "one",
    title: "Demo",
  });
  cleanup();
  await open();
  fireEvent.click(await screen.findByText("Revertir sincronización"));
  await waitFor(() => expect(value.journal).toBeNull());
  expect(stored).toBeNull();
});
