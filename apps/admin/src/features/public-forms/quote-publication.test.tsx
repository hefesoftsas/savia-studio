import { I18nContextProvider } from "ra-core";
import type { ReactElement, ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { quoteGuideSteps } from "./public-quote-guide";
import { PublicLinkManager } from "./public-link-manager";
import {
  initialQuotePublication,
  quotePublicationPayload,
  quotePublicationValid,
  quotePublicTitleError,
  safePublicationUrl,
  updateQuotePublication,
} from "./quote-publication";

afterEach(cleanup);

function render(ui: ReactElement) {
  return testingRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nContextProvider
        value={{
          translate: (key: string) => key,
          changeLocale: async () => {},
          getLocale: () => "es",
        }}
      >
        {children}
      </I18nContextProvider>
    ),
  });
}

const row = {
  id: "quote-link",
  token: "quote-token",
  path: "/public/forms/quote-token",
  url: "https://public.savia.test/public/forms/quote-token",
  shortUrl: "https://go.cloud.hefesoft.com/quote",
  kind: "quote",
  dailyLimit: 25,
  expiresAt: null,
  revokedAt: null,
  title: "Auto",
  agentEnabled: true,
  discoverable: true,
  agentUrl: "https://public.savia.test/v1/agent/quote-token",
  agentMcpUrl: "https://public.savia.test/mcp/quote-token",
  directoryUrl: "https://public.savia.test/public/quotes",
};

describe("quote publication choices", () => {
  it("validates public titles while accepting ordinary pasted agency names", () => {
    const check = (publicTitle: string, discoverable = false) =>
      quotePublicTitleError({ publicTitle, discoverable });
    expect(check("")).toBeUndefined();
    expect(check("", true)).toBe("titleRequired");
    expect(check("   ")).toBe("titleWhitespace");
    expect(check("  Agencia Gómez & Asociados  ")).toBeUndefined();
    expect(check("x".repeat(80))).toBeUndefined();
    expect(check("x".repeat(81))).toBe("titleLength");
    for (const invalid of [
      "<Agencia>",
      "Agencia\u0000",
      "Agencia\u200b",
      "Agencia\u202e",
    ]) {
      expect(check(invalid)).toBe("titleCharacters");
    }
  });

  it("offers the standard guided tour for the current manager without publishing anything", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ data: [] }));
    render(
      <PublicLinkManager
        tenantId={4}
        objectName="quotes"
        kind="quote"
        request={request}
      />,
    );
    await screen.findByText(/Aún no hay enlaces/);
    const trigger = screen.getByRole("button", { name: "Guía rápida" });
    expect(quoteGuideSteps(trigger).map((step) => step.title)).toEqual([
      "Vigencia y límite",
      "Nombre, resultados y acceso de IA",
      "Revisa antes de publicar",
      "Compartir enlaces",
    ]);
    expect(
      request.mock.calls.every(
        ([, init]) => !init?.method || init.method === "GET",
      ),
    ).toBe(true);
  });

  it("shows an actionable title error before publishing", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ data: [] }));
    render(
      <PublicLinkManager
        tenantId={4}
        objectName="quotes"
        kind="quote"
        request={request}
      />,
    );
    await screen.findByText(/Aún no hay enlaces/);
    fireEvent.click(screen.getByLabelText(/versión actual/));
    const title = screen.getByRole("textbox", { name: /Título público/ });
    const publish = screen.getByRole("button", { name: "Publicar enlace" });
    fireEvent.change(title, { target: { value: "Agencia <Centro>" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/Quita los signos/);
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(publish).toBeDisabled();
    fireEvent.change(title, { target: { value: "Agencia Gómez & Asociados" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(publish).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("defaults to a customer link and requires explicit dependent choices", () => {
    expect(quotePublicationPayload(initialQuotePublication)).toEqual({
      returnResult: false,
    });
    const enabled = updateQuotePublication(initialQuotePublication, {
      returnResult: true,
      agentEnabled: true,
      discoverable: true,
    });
    expect(quotePublicationValid(enabled)).toBe(false);
    expect(quotePublicationValid({ ...enabled, publicTitle: "  " })).toBe(
      false,
    );
    const titled = { ...enabled, publicTitle: "  Auto  " };
    expect(quotePublicationValid(titled)).toBe(true);
    expect(quotePublicationPayload(titled)).toEqual({
      returnResult: true,
      publicTitle: "Auto",
      agentEnabled: true,
      discoverable: true,
    });
    const off = updateQuotePublication(titled, { returnResult: false });
    expect(off.agentEnabled).toBe(false);
    expect(off.discoverable).toBe(false);
    expect(quotePublicationPayload(off)).toEqual({
      returnResult: false,
      publicTitle: "Auto",
    });
    expect(quotePublicationValid({ ...off, publicTitle: "x".repeat(81) })).toBe(
      false,
    );
  });

  it("rejects unsafe agent URLs", () => {
    expect(safePublicationUrl("javascript:alert(1)")).toBe("");
    expect(safePublicationUrl("http://public.savia.test/agent")).toBe("");
    expect(
      safePublicationUrl("https://user:pass@public.savia.test/agent"),
    ).toBe("");
    expect(safePublicationUrl("http://localhost:8787/agent")).toBe(
      "http://localhost:8787/agent",
    );
  });

  it("publishes an explicitly listed quote and offers separate customer and agent links", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockResolvedValueOnce(Response.json({ data: row }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <PublicLinkManager
        tenantId={4}
        objectName="cotizador_por_pasos"
        kind="quote"
        request={request}
      />,
    );
    await screen.findByText(/Aún no hay enlaces/);
    const publish = screen.getByRole("button", { name: "Publicar enlace" });
    const agent = screen.getByRole("checkbox", {
      name: /Permitir que agentes de IA/,
    });
    expect(agent).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Mostrar el resultado público/ }),
    );
    expect(agent).toBeEnabled();
    fireEvent.click(agent);
    expect(
      screen.queryByText(/En el directorio público/),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Mostrar en el directorio público/,
      }),
    );
    fireEvent.click(screen.getByLabelText(/versión actual/));
    expect(publish).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: /Título público/ }), {
      target: { value: "Auto" },
    });
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    await screen.findByText("En el directorio público");
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      tenantId: 4,
      objectName: "cotizador_por_pasos",
      kind: "quote",
      dailyLimit: 25,
      returnResult: true,
      publicTitle: "Auto",
      agentEnabled: true,
      discoverable: true,
    });
    expect(
      screen.getByRole("textbox", { name: "Enlace para agente" }),
    ).toHaveValue(row.url + "?agent=1");
    fireEvent.click(
      screen.getByRole("button", { name: "Copiar · Servidor MCP" }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(row.agentMcpUrl),
    );
    expect(
      screen.getByRole("link", { name: /Abrir · Directorio público/ }),
    ).toHaveAttribute("href", row.directoryUrl);
    expect(
      screen.getByRole("checkbox", { name: /Permitir que agentes de IA/ }),
    ).toBeDisabled();
  });

  it("does not show directory or agent actions for a legacy or revoked link", async () => {
    const request = vi.fn().mockResolvedValueOnce(
      Response.json({
        data: [
          { ...row, agentEnabled: false, discoverable: false },
          { ...row, id: "revoked", revokedAt: "2026-01-01T00:00:00Z" },
        ],
      }),
    );
    render(
      <PublicLinkManager
        tenantId={4}
        objectName="quotes"
        kind="quote"
        request={request}
      />,
    );
    await screen.findByText("Acceso de IA desactivado");
    expect(
      screen.queryByRole("button", { name: "Copiar · Servidor MCP" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Directorio público/ }),
    ).not.toBeInTheDocument();
  });
});
