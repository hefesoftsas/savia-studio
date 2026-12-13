import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import { IntegrationForms, buildRequestPage } from "./integration-forms";
import type { RequestFlow } from "./types";

afterEach(cleanup);

const flow: RequestFlow = {
  id: "claims-flow",
  name: "Claims",
  description: "Claims flow",
  input: { claimId: "private-sample-claim" },
  variables: [
    { key: "claimId", value: "private-sample-claim", secret: false },
    { key: "API_TOKEN", value: "secret-token-value", secret: true },
  ],
  versions: [],
  steps: [],
};
const openApi = {
  paths: {
    "/api/flows/claims-flow/runs": {
      post: {
        operationId: "execute_claims-flow",
        summary: "Claims",
        "x-savia-action-label": "Consultar claims",
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  input: {
                    type: "object",
                    properties: {
                      claimId: {
                        type: "string",
                        title: "Claim ID",
                        examples: ["private-sample-claim"],
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
function client() {
  return {
    get: vi.fn(async () => openApi),
    post: vi.fn(async (_path: string, body: unknown) => ({ data: body })),
  } as unknown as ApiClient & {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
}

describe("IntegrationForms", () => {
  it("builds a native request page from the real flow operation contract without sample values", () => {
    const object = buildRequestPage(
      openApi,
      flow,
      "claims_form",
      "Claims form",
      ["claimId"],
    );
    const page = object.config.studio?.requestPage;
    expect(page?.source).toBe("savia-request");
    expect(page?.actions).toEqual([
      expect.objectContaining({
        id: "claims-flow",
        operationId: "execute_claims-flow",
        kind: "submit",
        input: { claimId: "claim_id" },
      }),
    ]);
    expect(object.config.fields.claim_id).toMatchObject({
      label: "Claim ID",
      required: true,
    });
    expect(Object.keys(object.config.fields)).not.toContain("id");
    expect(Object.keys(object.config.fields)).not.toContain("auth");
    expect(page?.actions[0]?.input).not.toHaveProperty("mode");
    expect(page?.actions[0]?.input).not.toHaveProperty("flowId");
    expect(JSON.stringify(object)).not.toContain("private-sample-claim");
    expect(JSON.stringify(object)).not.toContain("secret-token-value");
  });

  it("loads the tenant scoped contract and posts only after explicit confirmation", async () => {
    const user = userEvent.setup();
    const apiClient = client();
    render(
      <IntegrationForms
        flow={flow}
        run={null}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    expect(
      await screen.findByText(/Vista previa del formulario/),
    ).toBeVisible();
    expect(apiClient.get).toHaveBeenCalledWith(
      "/v1/savia-request/api/openapi.json?tenant=tenant%3A101",
    );
    expect(apiClient.post).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", {
      name: "Confirmar y crear formulario",
    });
    expect(confirm).toBeDisabled();
    await user.click(
      screen.getByRole("checkbox", {
        name: /Confirmo crear esta página nativa/,
      }),
    );
    await user.click(confirm);

    const [path, payload] = apiClient.post.mock.calls[0]!;
    expect(path).toBe("/v1/studio/101/api/objects");
    expect(payload).toMatchObject({
      name: "request_claims_flow",
      config: {
        studio: {
          requestPage: {
            source: "savia-request",
            actions: [
              { id: "claims-flow", operationId: "execute_claims-flow" },
            ],
          },
        },
      },
    });
    expect(JSON.stringify(payload)).not.toContain("private-sample-claim");
    expect(JSON.stringify(payload)).not.toContain("secret-token-value");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Formulario reutilizable creado",
    );
  });

  it("does not write when the OpenAPI operation is missing", async () => {
    const apiClient = client();
    apiClient.get.mockResolvedValue({ paths: {} });
    render(
      <IntegrationForms
        flow={flow}
        run={null}
        tenant="tenant:101"
        working={false}
        apiClient={apiClient}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no tiene una operación compatible",
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("keeps the create action disabled while the workspace is working", async () => {
    const apiClient = client();
    render(
      <IntegrationForms
        flow={flow}
        run={null}
        tenant="tenant:101"
        working
        apiClient={apiClient}
      />,
    );
    expect(
      await screen.findByText(/Vista previa del formulario/),
    ).toBeVisible();
    const checkbox = screen.getByRole("checkbox", {
      name: /Confirmo crear esta página nativa/,
    });
    expect(checkbox).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Confirmar y crear formulario" }),
    ).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
