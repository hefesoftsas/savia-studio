import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import {
  I18nContextProvider,
  memoryStore,
  StoreContextProvider,
} from "ra-core";
import type { ReactElement, ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PublicQuoteForm } from "./public-quote-wizard";
import {
  isPublicAgentUrl,
  publicAgentStatusSchema,
} from "./public-agent-contract";

const endpoint = "https://api.example.test/api/public/forms/form-token";
const agentUrl = "https://savia.example.test/agent";
const agentMcpUrl = "https://savia.example.test/mcp";
const definition = {
  id: "quote-form",
  title: "Cotizador",
  kind: "quote" as const,
  captchaProvider: "disabled" as const,
  agentEnabled: true,
  agentUrl,
  agentMcpUrl,
  fields: [
    {
      name: "vehicle_description",
      label: "Vehículo",
      type: "text" as const,
      required: true,
    },
    {
      name: "applicant_firstName",
      label: "Nombre",
      type: "text" as const,
      required: true,
    },
    {
      name: "applicant_email",
      label: "Correo",
      type: "email" as const,
      required: true,
    },
  ],
};
let fetchMock: ReturnType<typeof vi.fn>;
let calls: Array<{
  url: string;
  body: Record<string, unknown>;
  init: RequestInit;
}>;
let failFirst: boolean;
let expiryOffset: number;
let privateResponse: unknown;
let statusState: "ready" | "processing" | "complete" | "cancelled";

beforeEach(() => {
  calls = [];
  failFirst = false;
  expiryOffset = 300_000;
  privateResponse = { state: "failed" };
  statusState = "ready";
  fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/status/")) {
      calls.push({ url, body: {}, init });
      return Response.json(privateResponse);
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, body, init });
    if (url.endsWith("/agent/authorize")) {
      if (failFirst) {
        failFirst = false;
        throw new TypeError("Connection lost");
      }
      return Response.json({
        authorizationCode: body.authorizationCode,
        expiresAt: new Date(Date.now() + expiryOffset).toISOString(),
        agentUrl,
        agentMcpUrl,
      });
    }
    if (url.endsWith("/agent/status"))
      return Response.json({
        state: statusState,
        ...(statusState === "complete"
          ? {
              prices: [
                {
                  provider: "SBS",
                  product: "SBS · Autos",
                  premium: 1250000,
                  currency: "COP",
                },
              ],
              unavailable: 1,
            }
          : {}),
      });
    if (url.endsWith("/agent/cancel"))
      return Response.json({ state: "cancelled" });
    return Response.json({ ok: true, reference: "normal-reference" });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

function mount(override = {}) {
  const ui: ReactElement = (
    <PublicQuoteForm
      definition={{ ...definition, ...override }}
      endpoint={endpoint}
    />
  );
  return render(ui, {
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

async function finishFields() {
  fireEvent.change(await screen.findByLabelText(/Vehículo/), {
    target: { value: "Auto" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Siguiente paso" }));
  fireEvent.change(await screen.findByLabelText(/Nombre/), {
    target: { value: "Ada" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Siguiente paso" }));
  fireEvent.change(await screen.findByLabelText(/Correo/), {
    target: { value: "ada@example.test" },
  });
}

async function authorize() {
  fireEvent.click(screen.getByRole("checkbox", { name: "Usar mi asistente" }));
  await finishFields();
  const consent = screen.getByRole("checkbox", {
    name: /Autorizo una solicitud/,
  });
  expect(consent).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Autorizar al asistente" }),
  ).toBeDisabled();
  fireEvent.click(consent);
  fireEvent.click(
    screen.getByRole("button", { name: "Autorizar al asistente" }),
  );
  const panelHeading = await screen.findByRole("heading", {
    name: "Autorización para el asistente",
  });
  expect(panelHeading).toHaveFocus();
}

it("shows the public title chosen by the organization", () => {
  mount({ title: "Atlas · Vehicle quotes" });
  expect(
    screen.getByRole("heading", { name: "Atlas · Vehicle quotes" }),
  ).toBeVisible();
});

it("never preselects or submits from a deep link and keeps the normal flow available", async () => {
  window.history.replaceState({}, "", "/?agent=1");
  mount();
  expect(
    screen.getByRole("checkbox", { name: "Usar mi asistente" }),
  ).not.toBeChecked();
  expect(screen.getByText(/asistente de confianza/)).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
  await finishFields();
  expect(
    screen.queryByRole("checkbox", { name: /Autorizo una solicitud/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(await screen.findByText("normal-reference")).toBeVisible();
  expect(calls[0].url).toBe(endpoint);
});

it("authorizes only after separate consent and checks, then displays only prices", async () => {
  mount();
  await authorize();
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe(endpoint + "/agent/authorize");
  expect(calls[0].body).toMatchObject({
    authorizationCode: expect.stringMatching(/^[a-f0-9]{64}$/),
    submissionId: expect.any(String),
    token: "local-bypass",
    consent: true,
    values: {
      vehicle_description: "Auto",
      applicant_firstName: "Ada",
      applicant_email: "ada@example.test",
    },
  });
  expect(calls[0].init).toMatchObject({
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  const instruction = screen.getByLabelText(
    "Instrucción para copiar",
  ) as HTMLTextAreaElement;
  expect(instruction.value).toContain("request_authorized_quote");
  expect(instruction.value).toContain("get_quote_status");
  expect(instruction.value).toContain(agentMcpUrl);
  expect(
    instruction.value.split(String(calls[0].body.authorizationCode)),
  ).toHaveLength(2);
  expect(instruction.value).not.toMatch(/Ada|ada@example/);
  fireEvent.click(screen.getByRole("button", { name: "Copiar instrucción" }));
  expect(
    await screen.findByText("Selecciona y copia la instrucción manualmente."),
  ).toBeVisible();
  expect(document.activeElement).toBe(instruction);
  statusState = "processing";
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  expect(await screen.findByText("Cotización en proceso")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Cancelar autorización" }),
  ).not.toBeInTheDocument();
  statusState = "complete";
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  expect(await screen.findByText("SBS · Autos")).toBeVisible();
  expect(calls[1].body).toEqual({
    authorizationCode: calls[0].body.authorizationCode,
  });
  expect(calls[1].url).toBe(endpoint + "/agent/status");
  expect(screen.getByText("Productos sin precio 1")).toBeVisible();
});

it("opens the full quote only via the browser's private submission and starts clean", async () => {
  mount();
  await authorize();
  const id = calls[0].body.submissionId;
  privateResponse = {
    state: "complete",
    receipt: { ok: true, reference: "PRIVATE-RECEIPT", result: { quotes: [] } },
  };
  statusState = "complete";
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  const view = await screen.findByRole("button", {
    name: "Ver cotización completa",
  });
  expect(screen.queryByText("PRIVATE-RECEIPT")).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Instrucción para copiar"),
  ).not.toBeInTheDocument();
  fireEvent.click(view);
  expect(await screen.findByText("PRIVATE-RECEIPT")).toBeVisible();
  expect(calls[2].url).toBe(endpoint + "/status/" + id);
  expect(calls[2].init).toMatchObject({
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  expect(calls).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Iniciar otro envío" }));
  expect(await screen.findByLabelText(/Vehículo/)).toHaveValue("");
  expect(
    screen.getByRole("checkbox", { name: "Usar mi asistente" }),
  ).not.toBeChecked();
});

it("discloses required single-choice eligibility before personal data entry even in manual mode", () => {
  mount({
    agentEnabled: false,
    fields: [
      ...definition.fields,
      {
        name: "applicant_documentType",
        label: "Documento",
        type: "select",
        required: true,
        options: [{ value: "CC", label: "Cédula de ciudadanía" }],
      },
      {
        name: "applicant_optional",
        label: "Optional",
        type: "select",
        required: false,
        options: [{ value: "A", label: "Unrestricted" }],
      },
    ],
  });
  expect(screen.getByText("Requisitos de esta cotización")).toBeVisible();
  expect(screen.getByText("Cédula de ciudadanía")).toBeVisible();
  expect(screen.queryByText("Unrestricted")).not.toBeInTheDocument();
  expect(calls).toHaveLength(0);
});

it("cancels a ready authorization before returning to manual entry", async () => {
  mount();
  await authorize();
  fireEvent.click(
    screen.getByRole("button", { name: "Cancelar autorización" }),
  );
  expect(await screen.findByText("Autorización cancelada")).toBeVisible();
  expect(calls[1]).toMatchObject({
    url: endpoint + "/agent/cancel",
    body: { authorizationCode: calls[0].body.authorizationCode },
  });
  fireEvent.click(screen.getByRole("button", { name: "Volver al formulario" }));
  expect(
    screen.getByRole("button", { name: "Enviar solicitud" }),
  ).toBeVisible();
});

it.each([0, 2])(
  "recovers an uncertain authorization after %i rate-limited retries",
  async (cooldowns) => {
    failFirst = true;
    mount();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Usar mi asistente" }),
    );
    await finishFields();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Autorizo una solicitud/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Autorizar al asistente" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /No se pudo confirmar/,
    );
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    const retry = () =>
      screen.getByRole("button", { name: "Reintentar el mismo envío" });
    if (cooldowns) {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        for (let i = 0; i < cooldowns; i++) {
          fetchMock.mockResolvedValueOnce(
            new Response(null, {
              status: 429,
              headers: { "Retry-After": "60" },
            }),
          );
          await act(async () => {
            fireEvent.click(retry());
          });
          expect(screen.getByRole("alert")).toHaveTextContent(
            /Se alcanzó el límite de envíos/,
          );
          expect(
            screen.getByRole("checkbox", { name: /Autorizo una solicitud/ }),
          ).toBeChecked();
          expect(
            screen.getByRole("button", { name: "Anterior" }),
          ).toBeDisabled();
          await act(async () => vi.advanceTimersByTimeAsync(59_999));
          expect(retry()).toBeDisabled();
          await act(async () => vi.advanceTimersByTimeAsync(1));
          expect(retry()).toBeEnabled();
        }
      } finally {
        vi.useRealTimers();
      }
    }
    fireEvent.click(retry());
    await screen.findByRole("heading", {
      name: "Autorización para el asistente",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2 + cooldowns);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.body).toEqual(fetchMock.mock.calls[0][1].body);
    }
  },
);

it("hides the option for unsafe configuration and rejects invalid result prices", () => {
  expect(isPublicAgentUrl("https://savia.example.test/mcp")).toBe(true);
  expect(isPublicAgentUrl("https://user:pass@savia.example.test/mcp")).toBe(
    false,
  );
  expect(isPublicAgentUrl("https://savia.example.test/mcp?token=secret")).toBe(
    false,
  );
  expect(isPublicAgentUrl("javascript:alert(1)")).toBe(false);
  expect(
    publicAgentStatusSchema.safeParse({
      state: "complete",
      prices: [
        { provider: "SBS", product: "Autos", premium: 1, currency: "USD" },
      ],
    }).success,
  ).toBe(false);
  mount({ agentUrl: "http://unsafe.example.test" });
  expect(
    screen.queryByRole("checkbox", { name: "Usar mi asistente" }),
  ).not.toBeInTheDocument();
});

it("uses the form cooldown and keeps the draft when the authorization quota is reached", async () => {
  mount();
  fireEvent.click(screen.getByRole("checkbox", { name: "Usar mi asistente" }));
  await finishFields();
  const consent = screen.getByRole("checkbox", {
    name: /Autorizo una solicitud/,
  });
  fireEvent.click(consent);
  fetchMock.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "90" } }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Autorizar al asistente" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /Se alcanzó el límite de envíos. Inténtalo después de/,
  );
  expect(screen.getByLabelText(/Correo/)).toHaveValue("ada@example.test");
  expect(consent).not.toBeChecked();
  fireEvent.click(consent);
  expect(
    screen.getByRole("button", { name: "Autorizar al asistente" }),
  ).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("checks progress without executing or sharing data when returning from the assistant", async () => {
  mount();
  await authorize();
  statusState = "complete";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  try {
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText("Cotización completada")).toBeVisible();
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe(endpoint + "/agent/status");
    expect(calls[1].body).toEqual({
      authorizationCode: calls[0].body.authorizationCode,
    });
  } finally {
    Reflect.deleteProperty(document, "visibilityState");
  }
});

it("keeps manual plate entry usable when the agency disables lookup", async () => {
  mount({
    vehicleLookupEnabled: false,
    fields: [
      { name: "vehicle_plate", type: "text", label: "Placa", required: true },
      ...definition.fields,
    ],
  });
  const plate = screen.getByLabelText(/Placa/);
  fireEvent.change(plate, { target: { value: "abc123" } });
  fireEvent.blur(plate);
  expect(
    screen.queryByRole("button", { name: /Consultar placa/ }),
  ).not.toBeInTheDocument();
  expect(plate).toHaveValue("abc123");
  await finishFields();
  expect(calls).toHaveLength(0);
});

it("excludes the hidden verifier from native validation until the final step", async () => {
  mount();
  const container = screen.getByLabelText("Verificación de seguridad");
  const proof = document.createElement("input");
  proof.type = "checkbox";
  proof.required = true;
  container.appendChild(proof);
  expect(proof.willValidate).toBe(false);
  await finishFields();
  expect(proof.willValidate).toBe(true);
  expect(proof.checkValidity()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Enviar solicitud" }));
  expect(calls).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
  expect(proof.willValidate).toBe(false);
  expect(screen.getByLabelText(/Nombre/)).toHaveValue("Ada");
});

it("requires the existing CAPTCHA before authorizing", async () => {
  let widget: Record<string, unknown> | undefined;
  vi.stubGlobal("turnstile", {
    render: (_element: HTMLElement, options: Record<string, unknown>) => {
      widget = options;
      return "widget";
    },
    reset: vi.fn(),
    remove: vi.fn(),
  });
  mount({ captchaProvider: "turnstile", siteKey: "test-site" });
  fireEvent.click(screen.getByRole("checkbox", { name: "Usar mi asistente" }));
  await finishFields();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Autorizo una solicitud/ }),
  );
  const button = screen.getByRole("button", { name: "Autorizar al asistente" });
  expect(button).toBeDisabled();
  expect(fetchMock).not.toHaveBeenCalled();
  await waitFor(() => expect(widget?.callback).toBeTypeOf("function"));
  act(() => (widget!.callback as (token: string) => void)("verified-token"));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await screen.findByRole("heading", {
    name: "Autorización para el asistente",
  });
  expect(calls[0].body.token).toBe("verified-token");
});

it("translates the optional agent guidance in English and Portuguese", () => {
  for (const [locale, label] of [
    ["en", "Use my assistant"],
    ["pt", "Usar meu assistente"],
  ] as const) {
    const view = render(
      <StoreContextProvider value={memoryStore({ locale })}>
        <AppLocaleProvider>
          <PublicQuoteForm definition={definition} endpoint={endpoint} />
        </AppLocaleProvider>
      </StoreContextProvider>,
    );
    expect(screen.getByRole("checkbox", { name: label })).not.toBeChecked();
    view.unmount();
  }
});

it("recovers an expired authorization through the private receipt before allowing a new submission", async () => {
  expiryOffset = -1000;
  mount();
  await authorize();
  expect(screen.getByText("La autorización venció.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Copiar instrucción" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Cancelar autorización" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Volver al formulario" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  expect(await screen.findByText("Cotización no completada")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Volver al formulario" }),
  ).toBeEnabled();
  expect(calls[1].url).toBe(endpoint + "/status/" + calls[0].body.submissionId);
  expect(calls[1].init).toMatchObject({
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
});

it("shows a completed private receipt after expiry without sharing its submission ID", async () => {
  expiryOffset = -1000;
  privateResponse = {
    state: "complete",
    receipt: {
      result: {
        quotes: [
          {
            insurer: "SBS",
            product: "Autos",
            premiumTotal: 1250000,
            currency: "COP",
          },
          {
            provider: "Sura",
            product: "Vehículo",
            premiumTotal: 1500000,
            currency: "COP",
          },
        ],
        unavailable: 1,
      },
    },
  };
  mount();
  await authorize();
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  expect(await screen.findByText("SBS · Autos")).toBeVisible();
  expect(screen.getByText("Sura · Vehículo")).toBeVisible();
  expect(screen.getByText("Productos sin precio 1")).toBeVisible();
  expect(
    screen.queryByLabelText("Instrucción para copiar"),
  ).not.toBeInTheDocument();
});

it("requires a fresh status check after an uncertain cancellation", async () => {
  mount();
  await authorize();
  fetchMock.mockRejectedValueOnce(new TypeError("Connection lost"));
  fireEvent.click(
    screen.getByRole("button", { name: "Cancelar autorización" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /No se pudo confirmar el estado/,
  );
  expect(
    screen.queryByRole("button", { name: "Copiar instrucción" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Cancelar autorización" }),
  ).not.toBeInTheDocument();
  statusState = "processing";
  fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
  expect(await screen.findByText("Cotización en proceso")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Volver al formulario" }),
  ).not.toBeInTheDocument();
});
