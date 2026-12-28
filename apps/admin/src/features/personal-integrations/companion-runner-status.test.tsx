import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/api/api-client";
import { render } from "../studio-engine/test/locale-test-render";
import { CompanionRunnerStatus } from "./companion-runner-status";

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  // Let Radix restore focus before jsdom disposes this document.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

const connected = {
  connected: true,
  lastSeenAt: "2026-12-04T12:30:00.000Z",
  capabilities: [
    "savia-ai",
    "savia-ai-documents",
    "savia-ai-whatsapp-pdf",
    "savia-ai-office-documents",
    "savia-ai-transcription",
    "savia-ai-vision",
  ],
};

describe("Companion Runner status", () => {
  const renewal = {
    state: "pending",
    expiresAt: "2027-01-04T12:30:00.000Z",
    code: "0123456789abcdef",
  };

  it("requires the owner to compare and explicitly approve the pairing code", async () => {
    const apiClient = {
      get: vi
        .fn()
        .mockResolvedValueOnce({ ...connected, credentialRenewal: renewal })
        .mockResolvedValue({
          ...connected,
          credentialRenewal: { ...renewal, state: "enabled" },
        }),
      post: vi.fn().mockResolvedValue({
        credentialRenewal: { ...renewal, state: "enabled" },
      }),
    };
    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    expect(await screen.findByText(renewal.code)).toBeVisible();
    expect(
      screen.getByText(/comprueba que este código coincide/),
    ).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Aprobar renovación" }));
    expect(apiClient.post).toHaveBeenCalledWith(
      "/v1/companion/runner/credential/renewal",
      { enabled: true, code: renewal.code },
    );
    expect(
      await screen.findByText("Renovación automática activada."),
    ).toBeVisible();
    expect(screen.queryByText(renewal.code)).not.toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["pending", "Cancelar solicitud"],
    ["enabled", "Desactivar renovación"],
  ])(
    "sends the current code when disabling %s renewal",
    async (state, label) => {
      const apiClient = {
        get: vi
          .fn()
          .mockResolvedValueOnce({
            ...connected,
            credentialRenewal: { ...renewal, state },
          })
          .mockResolvedValue({
            ...connected,
            credentialRenewal: {
              state: "available",
              expiresAt: renewal.expiresAt,
            },
          }),
        post: vi.fn().mockResolvedValue({}),
      };
      render(<CompanionRunnerStatus apiClient={apiClient as never} />);

      fireEvent.click(await screen.findByRole("button", { name: label }));
      expect(apiClient.post).toHaveBeenCalledWith(
        "/v1/companion/runner/credential/renewal",
        { enabled: false, code: renewal.code },
      );
      expect(await screen.findByText(/solicítala en Companion/)).toBeVisible();
    },
  );

  it("refreshes after a failed approval and reports the error", async () => {
    const apiClient = {
      get: vi
        .fn()
        .mockResolvedValueOnce({ ...connected, credentialRenewal: renewal })
        .mockResolvedValue({
          ...connected,
          credentialRenewal: { ...renewal, code: "fedcba9876543210" },
        }),
      post: vi
        .fn()
        .mockRejectedValue(new ApiClientError(409, "CONFLICT", "Stale code")),
    };
    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Aprobar renovación" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No pudimos actualizar la renovación.",
    );
    expect(await screen.findByText("fedcba9876543210")).toBeVisible();
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    undefined,
    { ...renewal, code: "invalid" },
    { ...renewal, state: "enabled", code: undefined },
  ])(
    "does not offer renewal controls to older or invalid hosts",
    async (credentialRenewal) => {
      const apiClient = {
        get: vi.fn().mockResolvedValue({ ...connected, credentialRenewal }),
        post: vi.fn(),
      };
      render(<CompanionRunnerStatus apiClient={apiClient as never} />);

      expect(await screen.findByText("Conectado")).toBeVisible();
      expect(
        screen.queryByText("Renovación de la clave del Runner"),
      ).not.toBeInTheDocument();
      expect(apiClient.get).toHaveBeenCalledTimes(1);
      expect(apiClient.post).not.toHaveBeenCalled();
    },
  );

  it("loads authenticated runner presence and only advertises AI for savia-ai", async () => {
    const apiClient = { get: vi.fn().mockResolvedValue(connected) };

    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    expect(await screen.findByText("Conectado")).toBeVisible();
    expect(
      screen.getByText("Los modelos se seleccionan en Savia Companion."),
    ).toBeVisible();
    expect(screen.getByText("Análisis de PDF disponible")).toBeVisible();
    expect(
      screen.getByText("Análisis de PDF de WhatsApp disponible"),
    ).toBeVisible();
    expect(
      screen.getByText("Análisis de Word y Excel disponible"),
    ).toBeVisible();
    expect(screen.getByText("Transcripción de audio disponible")).toBeVisible();
    expect(screen.getByText("Análisis de imágenes disponible")).toBeVisible();
    expect(apiClient.get).toHaveBeenCalledWith(
      "/v1/companion/runner/status",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("does not claim AI is ready when the runner lacks the savia-ai capability", async () => {
    const apiClient = {
      get: vi.fn().mockResolvedValue({ ...connected, capabilities: [] }),
    };

    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    expect(await screen.findByText("Conectado")).toBeVisible();
    expect(
      screen.queryByText("Los modelos se seleccionan en Savia Companion."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Análisis de PDF disponible"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Transcripción de audio disponible"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Análisis de imágenes disponible"),
    ).not.toBeInTheDocument();
  });

  it("shows offline presence and the last authenticated check-in", async () => {
    const apiClient = {
      get: vi.fn().mockResolvedValue({ ...connected, connected: false }),
    };

    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    expect(await screen.findByText("Desconectado")).toBeVisible();
    expect(screen.getByText(/Última conexión/)).toBeVisible();
    expect(
      screen.queryByText("Los modelos se seleccionan en Savia Companion."),
    ).not.toBeInTheDocument();
  });

  it.each([404, 405])(
    "keeps unsupported status endpoints unobtrusive (%s)",
    async (status) => {
      const apiClient = {
        get: vi
          .fn()
          .mockRejectedValue(
            new ApiClientError(status, `HTTP_${status}`, "Not found"),
          ),
      };

      render(<CompanionRunnerStatus apiClient={apiClient as never} />);

      expect(
        await screen.findByText("Estado del Runner no disponible."),
      ).toBeVisible();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("distinguishes a network error from an offline Runner and allows retry", async () => {
    const apiClient = {
      get: vi.fn().mockRejectedValue(new Error("network unavailable")),
    };

    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No pudimos consultar el estado del Runner.",
    );
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeVisible();
    expect(screen.queryByText("Desconectado")).not.toBeInTheDocument();
  });

  it("creates a named Linux credential and clears its one-time secret when dismissed", async () => {
    const device = {
      id: "device-1",
      name: "NAS",
      expiresAt: "2027-01-04T12:30:00.000Z",
      createdAt: "2026-12-04T12:30:00.000Z",
    };
    const apiClient = {
      get: vi.fn((path: string) =>
        Promise.resolve(path.endsWith("/status") ? connected : { data: [] }),
      ),
      post: vi.fn().mockResolvedValue({ ...device, token: "one-time-secret" }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Dispositivos Linux" }),
    );
    expect(
      await screen.findByText("Aún no hay dispositivos Linux registrados."),
    ).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Nombre del dispositivo" }),
      {
        target: { value: "NAS" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Crear credencial" }));

    expect(await screen.findByDisplayValue("one-time-secret")).toBeVisible();
    expect(apiClient.post).toHaveBeenCalledWith(
      "/v1/companion/runner/linux-credentials",
      { name: "NAS" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    await waitFor(() =>
      expect(
        screen.queryByDisplayValue("one-time-secret"),
      ).not.toBeInTheDocument(),
    );
    expect(apiClient.get).toHaveBeenCalledWith(
      "/v1/companion/runner/linux-credentials",
    );
  });

  it("asks before revoking the selected Linux device credential", async () => {
    const device = {
      id: "device-1",
      name: "NAS",
      expiresAt: "2027-01-04T12:30:00.000Z",
      createdAt: "2026-12-04T12:30:00.000Z",
    };
    const apiClient = {
      get: vi.fn((path: string) =>
        Promise.resolve(
          path.endsWith("/status") ? connected : { data: [device] },
        ),
      ),
      post: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<CompanionRunnerStatus apiClient={apiClient as never} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Dispositivos Linux" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Revocar" }));

    expect(confirm).toHaveBeenCalledWith(
      "¿Revocar la credencial de Linux de NAS?",
    );
    await waitFor(() =>
      expect(apiClient.delete).toHaveBeenCalledWith(
        "/v1/companion/runner/linux-credentials/device-1",
      ),
    );
  });
});
