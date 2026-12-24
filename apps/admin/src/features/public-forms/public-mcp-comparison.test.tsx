import {
  act,
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { I18nContextProvider } from "ra-core";
import type { ReactElement, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { hasShareablePublicQuote } from "./public-comparison";
import { PublicMcpComparison } from "./public-mcp-comparison";

const endpoint = "https://api.example.test/api/public/forms/quote-token";
const submissionId = "submission-123";
const code = "a".repeat(64);
const quote = {
  provider: "Provider",
  product: "Product",
  currency: "COP",
  premiumTotal: 12345,
};
const projection = { quotes: [quote], unavailable: 0 };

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

function response(value: unknown) {
  return { ok: true, json: async () => value } as Response;
}

function setup(expiresAt = new Date(Date.now() + 60_000).toISOString()) {
  const fetchMock = vi.fn().mockResolvedValue(response({ code, expiresAt }));
  vi.stubGlobal("fetch", fetchMock);
  const result = render(
    <PublicMcpComparison endpoint={endpoint} submissionId={submissionId} />,
  );
  return { ...result, fetchMock };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("only offers sharing for a publicly projected quote with a positive COP price", () => {
  expect(hasShareablePublicQuote(projection)).toBe(true);
  for (const invalid of [
    null,
    {},
    { quotes: [], unavailable: 1 },
    { quotes: [{ ...quote, provider: " " }], unavailable: 0 },
    { quotes: [{ ...quote, product: "" }], unavailable: 0 },
    { quotes: [{ ...quote, currency: "USD" }], unavailable: 0 },
    { quotes: [{ ...quote, premiumTotal: 0 }], unavailable: 0 },
    { quotes: [{ ...quote, premiumTotal: null }], unavailable: 0 },
    { quotes: [{ ...quote, premiumTotal: Infinity }], unavailable: 0 },
  ]) {
    expect(hasShareablePublicQuote(invalid)).toBe(false);
  }
});

it("requires an explicit click, sends only consent and submission ID, and copies the code", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { fetchMock } = setup();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(
    screen.getByText(/solo el proveedor, el producto, la moneda y el precio/),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  const field = await screen.findByRole("textbox", {
    name: "Código de comparación",
  });
  expect(field).toHaveValue(code);
  expect(field).toHaveAttribute("readonly");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    `${endpoint}/mcp-comparison`,
    expect.objectContaining({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ submissionId, consent: true }),
    }),
  );
  expect(window.location.href).not.toContain(code);
  fireEvent.click(screen.getByRole("button", { name: "Copiar código" }));
  await screen.findByText("Código copiado.");
  expect(writeText).toHaveBeenCalledWith(code);
});

it("keeps the code selectable when clipboard access fails", async () => {
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
  });
  setup();
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  const field = (await screen.findByRole("textbox", {
    name: "Código de comparación",
  })) as HTMLInputElement;
  fireEvent.click(screen.getByRole("button", { name: "Copiar código" }));
  await screen.findByRole("alert");
  expect(field).toHaveFocus();
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(code.length);
});

it.each([
  { code: "A".repeat(64), expiresAt: "2099-01-01T00:00:00.000Z" },
  { code: "a".repeat(63), expiresAt: "2099-01-01T00:00:00.000Z" },
  { code, expiresAt: "tomorrow" },
  { code, expiresAt: "2000-01-01T00:00:00.000Z" },
])(
  "rejects malformed or expired responses without showing a code",
  async (value) => {
    const { fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(response(value));
    fireEvent.click(
      screen.getByRole("button", { name: "Generar código de comparación" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudo generar",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  },
);

it("handles server failure without exposing its response and permits a retry", async () => {
  const { fetchMock } = setup();
  fetchMock.mockResolvedValueOnce({
    ok: false,
    json: async () => ({ secret: "private" }),
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo generar",
  );
  expect(screen.queryByText("private")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  expect(await screen.findByRole("textbox")).toHaveValue(code);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("removes an expired code and permits explicit regeneration", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00.000Z") });
  const { fetchMock } = setup(new Date(Date.now() + 1000).toISOString());
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Generar código de comparación" }),
    );
  });
  expect(screen.getByRole("textbox")).toHaveValue(code);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("El código venció");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  ).toBeEnabled();
});

it("checks expiry when a suspended tab becomes visible", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00.000Z") });
  setup(new Date(Date.now() + 1000).toISOString());
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Generar código de comparación" }),
    );
  });
  expect(screen.getByRole("textbox")).toHaveValue(code);
  // Simulate a sleeping browser that did not run its timer.
  vi.setSystemTime(new Date("2026-12-23T12:00:02.000Z"));
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("El código venció");
});

it("clears the code on pagehide and ignores a response after navigation", async () => {
  const { fetchMock, rerender } = setup();
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  expect(await screen.findByRole("textbox")).toHaveValue(code);
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

  let resolve!: (value: Response) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Generar código de comparación" }),
  );
  const signal = fetchMock.mock.calls[1][1].signal as AbortSignal;
  rerender(
    <PublicMcpComparison
      endpoint={endpoint}
      submissionId="another-submission"
    />,
  );
  expect(signal.aborted).toBe(true);
  await act(async () =>
    resolve(
      response({
        code,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    ),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Generar código de comparación",
      }),
    ).toBeEnabled(),
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});
