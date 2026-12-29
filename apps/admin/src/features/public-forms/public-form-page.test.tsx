import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { REQUEST_TIMEOUT_MS } from "@/api/request-timeout";
import {
  StoreContextProvider,
  memoryStore,
  useSetLocale,
  I18nContextProvider,
} from "ra-core";
import type { ReactElement, ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render as testingRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PublicFormPage } from "./public-form-page";

const apiOrigin = "https://api.example.test";
const definition = {
  id: "form-id",
  title: "Solicita información",
  kind: "record",
  siteKey: "site-key",
  fields: [
    {
      name: "name",
      label: "Nombre",
      type: "text",
      required: true,
      defaultValue: "PRIVATE",
    },
    { name: "age", label: "Edad", type: "number", required: false },
    { name: "consent", label: "Acepto", type: "boolean", required: true },
  ],
  record: { secret: "PRIVATE" },
  scripts: "alert('unsafe')",
};
let widget: Record<string, unknown> | undefined;
const reset = vi.fn();
const remove = vi.fn();
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  widget = undefined;
  vi.stubEnv("VITE_SAVIA_API_URL", apiOrigin);
  fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(definition)));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("turnstile", {
    render: vi.fn((_element, options) => {
      widget = options;
      return "widget-id";
    }),
    reset,
    remove,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function solve() {
  // The fields can mount before Turnstile's async loader renders this test's widget.
  // Never invoke a callback retained from the previous (unmounted) form.
  await waitFor(() => expect(widget?.callback).toBeTypeOf("function"));
  act(() => (widget!.callback as (token: string) => void)("captcha-token"));
}
async function fill() {
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Ana" },
  });
  fireEvent.change(screen.getByLabelText(/Edad/), { target: { value: "32" } });
  fireEvent.change(screen.getByLabelText(/Acepto/), {
    target: { value: "true" },
  });
  await waitFor(() => expect(widget).toBeDefined());
}
it("uses only the anonymous definition and requires captcha before posting allowlisted values", async () => {
  render(<PublicFormPage token="public-token" />);
  expect(await screen.findByLabelText(/Nombre/)).toHaveValue("");
  await fill();
  expect(screen.queryByText("PRIVATE")).not.toBeInTheDocument();
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana");
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeDisabled();
  expect(widget).toMatchObject({
    sitekey: "site-key",
    action: "public_submit",
    cData: "form-id",
  });
  await solve();
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ ok: true, reference: "received-123" })),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByText("received-123")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const [url, init] of fetchMock.mock.calls) {
    expect(url).toBe(`${apiOrigin}/api/public/forms/public-token`);
    expect(init.credentials).toBe("omit");
  }
  const payload = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(payload).toEqual({
    submissionId: expect.any(String),
    token: "captcha-token",
    values: { name: "Ana", age: 32, consent: true },
  });
  expect(reset).toHaveBeenCalledWith("widget-id");
  await waitFor(() => expect(remove).toHaveBeenCalledWith("widget-id"));
});
it("wraps a long choice for display and submits only its option value", async () => {
  const label = "Servicios para empresas y organizaciones comunitarias";
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...definition,
      fields: [
        {
          name: "service",
          label: "Servicio",
          type: "select",
          required: true,
          options: [{ label, value: "org" }],
        },
      ],
    }),
  );
  render(<PublicFormPage token="public-token" />);
  const choice = await screen.findByRole("combobox", { name: /Servicio/ });
  expect(choice).toBeInvalid();
  fireEvent.change(choice, { target: { value: "org" } });
  expect(choice).toBeValid();
  expect(choice.nextElementSibling).toHaveAttribute("aria-hidden", "true");
  expect(choice.nextElementSibling).toHaveTextContent(label);
  await solve();
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "received-456" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  await screen.findByText("received-456");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).values).toEqual({
    service: "org",
  });
  fireEvent.click(screen.getByRole("button", { name: "Iniciar otro envío" }));
  expect(await screen.findByRole("combobox", { name: /Servicio/ })).toHaveValue(
    "",
  );
});

it("clears the previous verification error when starting a new submission", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  act(() => (widget!["error-callback"] as () => void)());
  expect(screen.getByRole("alert")).toHaveTextContent("verificación");
  await act(async () => {
    finish(Response.json({ ok: true, reference: "received-123" }));
  });
  await screen.findByText("received-123");
  fireEvent.click(screen.getByRole("button", { name: "Iniciar otro envío" }));
  expect(await screen.findByLabelText(/Nombre/)).toHaveValue("");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeDisabled();
});

it.each(["network failure", "request timeout"])(
  "prevents duplicate clicks and reuses submission identity after a %s",
  async (failure) => {
    render(<PublicFormPage token="public-token" />);
    await fill();
    await solve();
    let fail!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          fail = () => {
            if (failure === "request timeout")
              resolve(new Response(null, { status: 408 }));
            else reject(new Error("network"));
          };
        }),
    );
    const button = screen.getByRole("button", { name: "Enviar solicitud" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => fail());
    expect(await screen.findByRole("alert")).toHaveTextContent("confirmar");
    expect(screen.getByLabelText(/Nombre/)).toBeDisabled();
    expect(screen.getByRole("button", { name: /Reintentar/ })).toBeEnabled();
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: { code: "PUBLIC_SUBMISSION_ALREADY_REGISTERED" } },
        { status: 409 },
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /Reintentar/ }));
    expect(await screen.findByText(/ya fue recibido/)).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual(
      JSON.parse(fetchMock.mock.calls[1][1].body),
    );
  },
);
it("keeps an exact pending replay recoverable until the receipt is committed", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockRejectedValueOnce(
    new Error("Connection closed during submission"),
  );

  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("confirmar");
  const retry = screen.getByRole("button", {
    name: /Reintentar el mismo envío/,
  });
  expect(retry).toBeEnabled();
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { error: { code: "PUBLIC_SUBMISSION_PENDING" } },
      { status: 409 },
    ),
  );
  fireEvent.click(retry);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "sigue en proceso",
  );
  expect(screen.queryByText(/ya fue recibido/)).not.toBeInTheDocument();
  expect(retry).toBeEnabled();
  expect(screen.getByLabelText(/Nombre/)).toBeDisabled();

  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "recovered-reference" }),
  );
  fireEvent.click(retry);
  expect(await screen.findByText("recovered-reference")).toBeInTheDocument();
  expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[2][1].body);
  expect(fetchMock.mock.calls[2][1].body).toBe(fetchMock.mock.calls[3][1].body);
});
it("keeps the solved Turnstile proof through an uncertain retry", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  let fail!: () => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("Connection closed after commit"));
      }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  act(() => (widget!["error-callback"] as () => void)());
  await act(async () => fail());
  expect(await screen.findByRole("alert")).toHaveTextContent("confirmar");
  expect(
    screen.queryByText(/No se pudo completar la verificación/),
  ).not.toBeInTheDocument();

  act(() => (widget!["expired-callback"] as () => void)());
  act(() => (widget!["error-callback"] as () => void)());
  act(() => (widget!.callback as (token: string) => void)("replacement-proof"));
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "recovered-receipt" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: /Reintentar el mismo envío/ }),
  );

  expect(await screen.findByText("recovered-receipt")).toBeInTheDocument();
  const first = JSON.parse(fetchMock.mock.calls[1][1].body);
  const retry = JSON.parse(fetchMock.mock.calls[2][1].body);
  expect(retry).toEqual({ ...first, token: "captcha-token" });
});
it("requires a new Turnstile proof after a definitive rejection", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 422 }));
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("validar");
  expect(reset).toHaveBeenCalledWith("widget-id");
  const submit = screen.getByRole("button", { name: "Enviar solicitud" });
  expect(submit).toBeDisabled();

  act(() => (widget!.callback as (token: string) => void)("new-proof"));
  expect(submit).toBeEnabled();
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "new-proof-receipt" }),
  );
  fireEvent.click(submit);

  expect(await screen.findByText("new-proof-receipt")).toBeInTheDocument();
  expect(JSON.parse(fetchMock.mock.calls[2][1].body).token).toBe("new-proof");
});
it("retires an uncertain submission after a definitive 422 and allows corrected values", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockRejectedValueOnce(new Error("Connection closed after commit"));

  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("confirmar");
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 422 }));
  fireEvent.click(
    screen.getByRole("button", { name: /Reintentar el mismo envío/ }),
  );

  await waitFor(() =>
    expect(screen.getByLabelText(/Nombre/)).not.toBeDisabled(),
  );
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana");
  fireEvent.change(screen.getByLabelText(/Nombre/), {
    target: { value: "Beatriz" },
  });
  act(() => (widget!.callback as (token: string) => void)("corrected-proof"));
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "corrected-receipt" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));

  expect(await screen.findByText("corrected-receipt")).toBeInTheDocument();
  const original = JSON.parse(fetchMock.mock.calls[1][1].body);
  const rejectedRetry = JSON.parse(fetchMock.mock.calls[2][1].body);
  const corrected = JSON.parse(fetchMock.mock.calls[3][1].body);
  expect(rejectedRetry.submissionId).toBe(original.submissionId);
  expect(corrected.submissionId).not.toBe(original.submissionId);
  expect(corrected).toMatchObject({
    token: "corrected-proof",
    values: { name: "Beatriz", age: 32, consent: true },
  });
});
it("keeps the form values and prevents submission until the daily limit resets", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  vi.useFakeTimers();
  const resetAt = new Date(Date.now() + 30_000).toUTCString();
  const wait = Date.parse(resetAt) - Date.now();
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { error: { code: "PUBLIC_SUBMISSION_DAILY_LIMIT" } },
      { status: 429, headers: { "Retry-After": resetAt } },
    ),
  );
  const submit = screen.getByRole("button", { name: "Enviar solicitud" });
  await act(async () => fireEvent.click(submit));
  expect(screen.getByRole("alert")).toHaveTextContent(
    new Intl.DateTimeFormat("es-CO", {
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(resetAt)),
  );
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana");
  act(() => (widget!.callback as (token: string) => void)("renewed-proof"));
  expect(submit).toBeDisabled();
  await act(async () => vi.advanceTimersByTimeAsync(wait - 1));
  await act(async () => fireEvent.submit(submit.closest("form")!));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(submit).toBeDisabled();

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(submit).toBeEnabled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "after-the-limit" }),
  );
  await act(async () => fireEvent.click(submit));
  expect(screen.getByText("after-the-limit")).toBeInTheDocument();
  expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({
    values: { name: "Ana", age: 32, consent: true },
    token: "renewed-proof",
  });
});

it("does not present a changed form as an already registered submission", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          code: "CRM_SYNC_ERROR",
          message: "The form changed. Request a new link.",
        },
      },
      { status: 409 },
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Pide un enlace nuevo",
  );
  expect(screen.queryByText("Envío registrado")).not.toBeInTheDocument();
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana");
});

it("removes its captcha widget on unmount and ignores expired captcha tokens", async () => {
  const view = render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  act(() => (widget!["expired-callback"] as () => void)());
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeDisabled();
  view.unmount();
  expect(remove).toHaveBeenCalledWith("widget-id");
});
it("explains unavailable captcha configuration without starting admin requests", async () => {
  fetchMock.mockResolvedValueOnce(new Response("{}", { status: 503 }));
  render(<PublicFormPage token="public-token" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("temporalmente");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it.each([
  { retryAfter: "30", delay: 30_000 },
  { retryAfter: undefined, delay: 15_000 },
])(
  "waits before retrying a rate-limited form load ($retryAfter)",
  async ({ retryAfter, delay }) => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 429,
        headers: retryAfter ? { "Retry-After": retryAfter } : undefined,
      }),
    );

    await act(async () => render(<PublicFormPage token="public-token" />));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Se alcanzó el límite de solicitudes",
    );
    const retry = screen.getByRole("button", { name: "Reintentar carga" });
    await act(async () => vi.advanceTimersByTimeAsync(delay - 1));
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(retry).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => fireEvent.click(retry));
    expect(screen.getByLabelText(/Nombre/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);
it.each(["headers", "body"])(
  "ends a stalled definition request while waiting for %s and lets visitors retry",
  async (stage) => {
    vi.useFakeTimers();
    const stalled = new Promise<never>(() => {});
    fetchMock.mockImplementationOnce(() =>
      stage === "headers"
        ? stalled
        : Promise.resolve({ ok: true, json: () => stalled }),
    );
    render(<PublicFormPage token="public-token" />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando formulario");
    const [url, init] = fetchMock.mock.calls[0];
    await act(() => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS));
    expect(init.signal.aborted).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No se pudo cargar el formulario",
    );
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar carga" }));
    expect(await screen.findByLabelText(/Nombre/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(url);
  },
);
it("asks for a new link when the current link is gone", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 410 }));
  render(<PublicFormPage token="public-token" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Pide un enlace nuevo",
  );
  expect(
    screen.queryByRole("button", { name: "Reintentar carga" }),
  ).not.toBeInTheDocument();
});
it("does not send injected fields and never renders nested result payloads", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  const injected = document.createElement("input");
  injected.name = "private_admin";
  injected.value = "secret";
  screen
    .getByLabelText(/Nombre/)
    .closest("form")!
    .append(injected);
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ok: true,
        reference: "result-ref",
        result: { status: "Recibida", raw: { secret: "PRIVATE" } },
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  await screen.findByText("result-ref");
  expect(screen.queryByText("PRIVATE")).not.toBeInTheDocument();
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).values).not.toHaveProperty(
    "private_admin",
  );
});
it("retries the external captcha script without losing the filled form", async () => {
  vi.stubGlobal("turnstile", undefined);
  render(<PublicFormPage token="public-token" />);
  const name = await screen.findByLabelText(/Nombre/);
  fireEvent.change(name, { target: { value: "Ana" } });
  const script = await waitFor(() => {
    const value = document.querySelector(
      'script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]',
    );
    expect(value).not.toBeNull();
    return value!;
  });
  fireEvent.error(script!);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "vuelve a intentarlo",
  );
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Reintentar verificación" }),
  );
  const newScript = document.querySelector(
    `script[src="${(script as HTMLScriptElement).src}"]`,
  );
  expect(newScript).not.toBeNull();
  expect(newScript).not.toBe(script);
  vi.stubGlobal("turnstile", {
    render: vi.fn((_element, options) => {
      widget = options;
      return "recovered-widget";
    }),
    reset,
    remove,
  });
  fireEvent.load(newScript!);
  await solve();
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana");
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeEnabled();
  newScript?.remove();
});
it("renders only the public quote projection, never provider payloads", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ok: true,
        reference: "quote-ref",
        result: {
          quotes: [
            {
              provider: "Savia proveedor",
              product: "Autos",
              premiumTotal: 1234567,
              currency: "COP",
              providerPayload: "PRIVATE",
            },
          ],
          unavailable: 1,
        },
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByText("quote-ref")).toBeInTheDocument();
  expect(screen.queryByText("PRIVATE")).not.toBeInTheDocument();
  expect(screen.queryByText("Savia proveedor")).not.toBeInTheDocument();
});
it("accepts an explicit false answer for a required boolean", async () => {
  render(<PublicFormPage token="public-token" />);
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Ana" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: /Acepto/ }), {
    target: { value: "false" },
  });
  await solve();
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ ok: true, reference: "false-ref" })),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  await screen.findByText("false-ref");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).values.consent).toBe(
    false,
  );
});

it("keeps the original self-hosted proof when an uncertain retry is rate limited", async () => {
  const endpoint = `${apiOrigin}/api/public/forms/self-hosted-token`;
  if (!customElements.get("altcha-widget")) {
    customElements.define(
      "altcha-widget",
      class extends HTMLElement {
        reset() {}
      },
    );
  }
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...definition,
      siteKey: undefined,
      captchaProvider: "altcha",
    }),
  );
  render(<PublicFormPage token="self-hosted-token" />);
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Ana" },
  });
  fireEvent.change(screen.getByLabelText(/Acepto/), {
    target: { value: "true" },
  });
  const element = await waitFor(() => {
    const value = document.querySelector("altcha-widget");
    expect(value).not.toBeNull();
    return value!;
  });
  expect(element.getAttribute("challenge")).toBe(`${endpoint}/challenge`);
  expect(window.turnstile?.render).not.toHaveBeenCalled();
  act(() =>
    element.dispatchEvent(
      new CustomEvent("verified", { detail: { payload: "self-hosted-proof" } }),
    ),
  );
  fetchMock.mockRejectedValueOnce(new Error("Connection closed after commit"));
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("confirmar");
  act(() =>
    element.dispatchEvent(
      new CustomEvent("statechange", { detail: { state: "expired" } }),
    ),
  );
  const retry = screen.getByRole("button", {
    name: /Reintentar el mismo envío/,
  });
  expect(retry).toBeEnabled();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429 }));
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("límite de envíos"),
  );
  expect(retry).toBeEnabled();
  act(() =>
    element.dispatchEvent(
      new CustomEvent("statechange", { detail: { state: "expired" } }),
    ),
  );
  expect(retry).toBeEnabled();
  fetchMock.mockResolvedValueOnce(
    Response.json({ ok: true, reference: "self-hosted-receipt" }),
  );
  fireEvent.click(retry);
  expect(await screen.findByText("self-hosted-receipt")).toBeInTheDocument();
  expect(fetchMock.mock.calls[2][1].body).toBe(fetchMock.mock.calls[1][1].body);
  expect(fetchMock.mock.calls[3][1].body).toBe(fetchMock.mock.calls[1][1].body);
  expect(
    fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"]),
  ).toEqual([
    [endpoint, "GET"],
    [endpoint, "POST"],
    [endpoint, "POST"],
    [endpoint, "POST"],
  ]);
});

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

function LocaleSwitcher() {
  const setLocale = useSetLocale();
  return (
    <>
      <button onClick={() => setLocale("es")}>ES</button>
      <button onClick={() => setLocale("pt")}>PT</button>
    </>
  );
}
it("selects the public quote wizard for quote definitions with a presentation descriptor", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ...definition,
        kind: "quote",
        title: "Cotizador por pasos",
        presentation: {
          renderer: "provider-quote-wizard",
          entry: "wizard",
          products: [
            { flowId: "sample-producto-8", label: "SAMPLE · Product 8" },
          ],
        },
      }),
    ),
  );
  render(<PublicFormPage token="quote-token" />);
  expect(await screen.findByText(/Cotizador por pasos/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/Nombre/)).not.toBeInTheDocument();
});

it.each([
  { enabled: true, premiumTotal: 12345, visible: true },
  { enabled: false, premiumTotal: 12345, visible: false },
  { enabled: true, premiumTotal: null, visible: false },
])(
  "offers comparison only for an opted-in form and a completed price (%o)",
  async ({ enabled, premiumTotal, visible }) => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: "quote-form",
        title: "Cotizador",
        kind: "quote",
        captchaProvider: "disabled",
        mcpComparison: enabled,
        presentation: {
          renderer: "provider-quote-wizard",
          entry: "direct",
          products: [{ flowId: "flow-1", label: "Producto" }],
        },
        fields: [],
      }),
    );
    fetchMock.mockResolvedValueOnce(
      Response.json({
        ok: true,
        reference: "quote-ref",
        result: {
          quotes: [
            {
              provider: "Proveedor",
              product: "Producto",
              currency: "COP",
              premiumTotal,
            },
          ],
          unavailable: 0,
        },
      }),
    );
    render(<PublicFormPage token="quote-token" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Siguiente paso" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Siguiente paso" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
    expect(await screen.findByText("quote-ref")).toBeVisible();
    expect(
      Boolean(
        screen.queryByRole("button", { name: "Generar código de comparación" }),
      ),
    ).toBe(visible);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    if (visible) {
      fetchMock.mockResolvedValueOnce(
        Response.json({
          code: "a".repeat(64),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Generar código de comparación" }),
      );
      expect(
        await screen.findByRole("textbox", { name: "Código de comparación" }),
      ).toHaveValue("a".repeat(64));
      const submitted = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(fetchMock.mock.calls[2][0]).toBe(
        `${apiOrigin}/api/public/forms/quote-token/mcp-comparison`,
      );
      expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
        submissionId: submitted.submissionId,
        consent: true,
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Iniciar otro envío" }),
      );
      expect(
        screen.queryByRole("textbox", { name: "Código de comparación" }),
      ).not.toBeInTheDocument();
    }
  },
);
it("submits without a captcha widget when verification is disabled locally", async () => {
  const endpoint = `${apiOrigin}/api/public/forms/local-token`;
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ...definition,
        siteKey: undefined,
        captchaProvider: "disabled",
      }),
    ),
  );
  render(<PublicFormPage token="local-token" />);
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Ana" },
  });
  fireEvent.change(screen.getByLabelText(/Acepto/), {
    target: { value: "true" },
  });
  const button = screen.getByRole("button", { name: "Enviar solicitud" });
  await waitFor(() => expect(button).toBeEnabled());
  expect(window.turnstile?.render).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Verificación de seguridad")).toBeNull();
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify({ ok: true, reference: "local-123" })),
  );
  fireEvent.click(button);
  expect(await screen.findByText("local-123")).toBeInTheDocument();
  const payload = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(payload.token).toBe("local-bypass");
  expect(
    fetchMock.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"]),
  ).toEqual([
    [endpoint, "GET"],
    [endpoint, "POST"],
  ]);
});
it("explains provider failures with the quote-specific message", async () => {
  render(<PublicFormPage token="public-token" />);
  await fill();
  await solve();
  fetchMock.mockResolvedValueOnce(new Response("{}", { status: 502 }));
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo completar la cotización",
  );
});
it("keeps the generic form for record definitions without a presentation descriptor", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(definition)));
  render(<PublicFormPage token="record-token" />);
  expect(await screen.findByLabelText(/Nombre/)).toBeInTheDocument();
  expect(screen.queryByText(/Cotizador por pasos/)).not.toBeInTheDocument();
});
it("fails closed for an unknown presentation descriptor", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        ...definition,
        kind: "quote",
        presentation: {
          renderer: "evil-widget",
          entry: "wizard",
          products: [{ flowId: "x", label: "X" }],
        },
      }),
    ),
  );
  render(<PublicFormPage token="evil-token" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "no está disponible",
  );
});
it("switches public form chrome and captcha language while preserving entered business content", async () => {
  testingRender(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        <LocaleSwitcher />
        <PublicFormPage token="public-token" />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  const input = await screen.findByLabelText(/Nombre/);
  fireEvent.change(input, { target: { value: "Ana business content" } });
  expect(screen.getByRole("button", { name: "Submit request" })).toBeDisabled();
  await waitFor(() => expect(widget?.language).toBe("en"));
  act(() => (widget!["error-callback"] as () => void)());
  expect(screen.getByRole("alert")).toHaveTextContent("verification");
  fireEvent.click(screen.getByText("ES"));
  await screen.findByRole("button", { name: "Enviar solicitud" });
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana business content");
  await waitFor(() => expect(widget?.language).toBe("es"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("PT"));
  await screen.findByRole("button", { name: "Enviar solicitação" });
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ana business content");
  await waitFor(() => expect(widget?.language).toBe("pt"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

const trialAgentUrl = apiOrigin + "/api/public/forms/limited/agent";
const demoForm = {
  id: "trial-form",
  title: "Preview",
  kind: "quote",
  siteKey: "site-key",
  previewTrial: true,
  agentEnabled: true,
  agentUrl: trialAgentUrl,
  agentMcpUrl: trialAgentUrl + "/mcp",
  fields: Object.entries({
    vehicle: ["compact", "suv", "electric"],
    use: ["private", "work"],
    protection: ["basic", "full"],
  }).map(([name, values]) => ({
    name,
    label: name,
    type: "select",
    required: true,
    options: values.map((value) => ({ value, label: value })),
  })),
};

function selectTrialOption(name: string) {
  fireEvent.click(screen.getByRole("radio", { name }));
}
function advanceTrial() {
  selectTrialOption("Auto compacto");
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  selectTrialOption("Personal");
  expect(widget).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  selectTrialOption("Esencial");
}

it("keeps trial choices separate, verifies on the last step and labels fictional results", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json(demoForm))
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        reference: "internal-id",
        result: {
          simulated: true,
          unavailable: 0,
          quotes: [
            {
              provider: "Demo Norte",
              product: "Esencial · Simulación",
              premiumTotal: 640000,
              simulated: true,
              currency: "COP",
            },
          ],
        },
      }),
    );
  render(<PublicFormPage token="limited" />);
  expect(await screen.findByText("Prueba simulada")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Guía rápida/ }),
  ).toBeInTheDocument();
  expect(widget).toBeUndefined();
  advanceTrial();
  const submit = screen.getByRole("button", { name: "Ver resultado simulado" });
  expect(submit).toBeDisabled();
  await solve();
  fireEvent.click(submit);
  expect(await screen.findByText("Demo Norte")).toBeInTheDocument();
  expect(screen.queryByText("internal-id")).not.toBeInTheDocument();
  const [url, post] = fetchMock.mock.calls[1];
  expect(url).toBe(apiOrigin + "/api/public/forms/limited");
  expect(JSON.parse(post.body).values).toEqual({
    vehicle: "compact",
    use: "private",
    protection: "basic",
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Probar otra combinación" }),
  );
  expect(
    screen.getByRole("radio", { name: "Auto compacto" }),
  ).not.toBeChecked();
});

it("requires fresh consent after a changed trial choice and shares only a temporary instruction", async () => {
  const location = window.location.href;
  try {
    window.history.replaceState(null, "", "/public/forms/limited?agent=1");
    fetchMock
      .mockResolvedValueOnce(Response.json(demoForm))
      .mockImplementationOnce(async (_url, init) => {
        const { authorizationCode, consent } = JSON.parse(init.body);
        expect(consent).toBe(true);
        return Response.json({
          authorizationCode,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          agentUrl: trialAgentUrl,
          agentMcpUrl: trialAgentUrl + "/mcp",
        });
      });
    render(<PublicFormPage token="limited" />);
    const option = await screen.findByRole("checkbox", {
      name: /Usar mi asistente/,
    });
    expect(option).not.toBeChecked();
    expect(
      screen.getByText(/Para cotizar con tu asistente/),
    ).toBeInTheDocument();
    fireEvent.click(option);
    advanceTrial();
    await solve();
    const consent = screen.getByRole("checkbox", {
      name: /Autorizo una simulación/,
    });
    const submit = screen.getByRole("button", { name: "Autorizar simulación" });
    expect(consent).not.toBeChecked();
    expect(submit).toBeDisabled();
    fireEvent.click(consent);
    selectTrialOption("Amplia");
    expect(consent).not.toBeChecked();
    expect(submit).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(consent);
    fireEvent.click(submit);
    const text = ((await screen.findByRole("textbox")) as HTMLTextAreaElement)
      .value;
    expect(text).toContain("request_authorized_quote");
    expect(text).toContain("ficticios");
    expect(text).not.toContain("compact");
    expect(fetchMock.mock.calls[1][0]).toBe(trialAgentUrl + "/authorize");
  } finally {
    window.history.replaceState(null, "", location);
  }
});

it("does not display personal inputs from an invalid trial definition", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...demoForm,
      fields: [
        ...demoForm.fields,
        { name: "email", type: "email", label: "Email", required: true },
      ],
    }),
  );
  render(<PublicFormPage token="limited" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Solicita un enlace nuevo",
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(widget).toBeUndefined();
});

it("clears the previous form while another link loads and ignores late responses", async () => {
  const view = render(<PublicFormPage token="first" />);
  await fill();
  const originalWidget = widget;
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  view.rerender(<PublicFormPage token="second" />);
  expect(screen.queryByDisplayValue("Ana")).toBeNull();
  expect(screen.queryByLabelText(/Nombre/)).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Cargando formulario");
  expect(remove).toHaveBeenCalledWith("widget-id");
  const signal: AbortSignal = fetchMock.mock.calls[1][1].signal;
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 410 }));
  view.rerender(<PublicFormPage token="revoked" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "ya no está disponible",
  );
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish(Response.json({ ...definition, title: "Stale form" }));
  });
  expect(screen.queryByText("Stale form")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(widget).toBe(originalWidget);
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/public/forms/first",
    "/api/public/forms/second",
    "/api/public/forms/revoked",
  ]);
});
