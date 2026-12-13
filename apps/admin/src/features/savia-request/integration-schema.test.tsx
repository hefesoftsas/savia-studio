import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { IntegrationSchema } from "./integration-schema";

afterEach(cleanup);

const apiClient = {
  post: vi.fn(async (_path: string, body: unknown) => ({
    data: { ...(body as object), version: 1, created_at: "2026-12-01" },
  })),
} as unknown as ApiClient & { post: ReturnType<typeof vi.fn> };

describe("IntegrationSchema", () => {
  it("previews safe inferred fields and creates collections and their relationship only after confirmation", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    apiClient.post.mockClear();
    render(
      <IntegrationSchema
        rows={[
          {
            id: "source-1",
            customer_name: "Ada",
            total: 12,
            active: true,
            token: "hidden",
            contacts: [{ name: "Ada contact" }],
          },
          {
            id: "source-2",
            customer_name: "Grace",
            total: 15,
            active: false,
            token: "hidden",
            contacts: [{ name: "Grace contact" }],
          },
        ]}
        arrayLabel="Items"
        studioPath="/v1/studio/101/api"
        objects={[]}
        apiClient={apiClient}
        working={false}
        onCreated={onCreated}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Inferir esquema" }));
    await user.type(
      screen.getByLabelText("Identificador de colección"),
      "orders",
    );
    await user.type(screen.getByLabelText("Nombre visible"), "Orders");
    expect(
      screen.getByText("Customer Name · customer_name · Textbox"),
    ).toBeVisible();
    expect(
      screen.getByText("External ID · external_id · Textbox"),
    ).toBeVisible();
    expect(screen.getByText("Total · total · Number")).toBeVisible();
    expect(screen.queryByText(/token/i)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /contacts/ }));
    expect(screen.getByText(/"cardinality": "one-to-many"/)).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Confirmar y crear esquema" }),
    );
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(3));
    expect(apiClient.post.mock.calls[0]).toMatchObject([
      "/v1/studio/101/api/objects",
      {
        name: "orders",
        label: "Orders",
        config: {
          version: 2,
          fields: {
            customer_name: { type: "Textbox", label: "Customer Name" },
            total: { type: "Number", label: "Total" },
            active: { type: "Toggle", label: "Active" },
            external_id: {
              type: "Textbox",
              label: "External ID",
              config: { unique: true },
            },
          },
        },
      },
    ]);
    expect(apiClient.post.mock.calls[2]).toMatchObject([
      "/v1/studio/101/api/collection-relations",
      {
        sourceObject: "orders",
        targetObject: "orders_contacts",
        sourceLabel: "Contacts",
        targetLabel: "Orders",
        cardinality: "one-to-many",
        storage: "local",
      },
    ]);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("rejects a name collision before writing", async () => {
    const user = userEvent.setup();
    apiClient.post.mockClear();
    render(
      <IntegrationSchema
        rows={[{ amount: 4 }]}
        arrayLabel="Items"
        studioPath="/v1/studio/101/api"
        objects={[{ name: "orders" } as never]}
        apiClient={apiClient}
        working={false}
        onCreated={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Inferir esquema" }));
    await user.type(
      screen.getByLabelText("Identificador de colección"),
      "orders",
    );
    await user.type(screen.getByLabelText("Nombre visible"), "Orders");
    expect(screen.getByRole("alert")).toHaveTextContent("identificadores");
    expect(
      screen.getByRole("button", { name: "Confirmar y crear esquema" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar y crear esquema" }),
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("blocks normalized sibling collection name collisions before any writes", async () => {
    const user = userEvent.setup();
    apiClient.post.mockClear();
    render(
      <IntegrationSchema
        rows={[
          {
            amount: 4,
            "billing-address": [{ name: "A" }],
            billing_address: [{ name: "B" }],
          },
        ]}
        arrayLabel="Items"
        studioPath="/v1/studio/101/api"
        objects={[]}
        apiClient={apiClient}
        working={false}
        onCreated={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Inferir esquema" }));
    await user.type(
      screen.getByLabelText("Identificador de colección"),
      "orders",
    );
    await user.type(screen.getByLabelText("Nombre visible"), "Orders");
    const checkboxes = screen.getAllByRole("checkbox");
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);
    expect(screen.getByRole("alert")).toHaveTextContent("únicos");
    expect(
      screen.getByRole("button", { name: "Confirmar y crear esquema" }),
    ).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
