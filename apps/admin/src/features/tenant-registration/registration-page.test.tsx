import { StoreContextProvider, memoryStore } from "ra-core";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { REQUEST_TIMEOUT_MS } from "@/api/request-timeout";
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RegistrationPage } from "./registration-page";
const widget = vi.hoisted(() => ({
  onToken: null as null | ((s: string) => void),
  onError: null as null | ((issue: "failed" | "expired") => void),
}));
vi.mock("./registration-captcha", () => ({
  RegistrationCaptcha: ({
    onToken,
    onError,
  }: {
    onToken: (s: string) => void;
    onError: (issue: "failed" | "expired") => void;
  }) => {
    widget.onToken = onToken;
    widget.onError = onError;
    return (
      <button type="button" onClick={() => onToken("verified-proof")}>
        Complete verification
      </button>
    );
  },
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const config = {
  tenantId: 4,
  tenantName: "Savia Team",
  captchaProvider: "altcha",
  loginUrl: "/api/auth/login",
};
function renderRegistration() {
  return render(
    <StoreContextProvider value={memoryStore({ locale: "es" })}>
      <AppLocaleProvider>
        <RegistrationPage />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
}
function setup(response = 200) {
  vi.stubGlobal(
    "fetch",
    async (_url: RequestInfo | URL, options?: RequestInit) =>
      options?.method === "POST"
        ? new Response(JSON.stringify({ accepted: true }), {
            status: response,
            headers: { "content-type": "application/json" },
          })
        : Response.json(config),
  );
  renderRegistration();
}
async function fill(password = "a-secure-password", confirmation = password) {
  await screen.findByRole("heading", { name: "Crea tu cuenta" });
  fireEvent.change(screen.getByLabelText("Nombre"), {
    target: { value: "New Member" },
  });
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "member@example.test" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirmar contraseña"), {
    target: { value: confirmation },
  });
  fireEvent.click(screen.getByText("Complete verification"));
}
it("shows tenant branding and generic email confirmation after CAPTCHA", async () => {
  setup();
  await fill();
  expect(screen.getByText("Savia Team")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
  expect(
    await screen.findByRole("heading", { name: "Revisa tu correo" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Volver al inicio de sesión" }),
  ).toHaveAttribute("href", "/api/auth/login");
});
it("checks password confirmation without sending the signup", async () => {
  setup();
  await fill("a-secure-password", "different-password");
  fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Las contraseñas no coinciden",
  );
  const confirmation = screen.getByLabelText("Confirmar contraseña");
  expect(confirmation).toHaveFocus();
  expect(confirmation).toBeInvalid();
  expect(confirmation).toHaveAccessibleDescription(
    /Las contraseñas no coinciden/,
  );
  fireEvent.change(confirmation, { target: { value: "still-different" } });
  expect(confirmation).toBeInvalid();
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "still-different" },
  });
  expect(confirmation).toBeValid();
  expect(screen.queryByRole("alert")).toBeNull();
});
it("lets a visitor correct a blank name without repeating verification", async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(config))
    .mockResolvedValueOnce(Response.json({ accepted: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderRegistration();
  await fill();

  const name = screen.getByLabelText("Nombre");
  const submit = screen.getByRole("button", { name: "Crear cuenta" });
  const verification = screen.getByRole("button", {
    name: "Complete verification",
  });
  fireEvent.change(name, { target: { value: " \u00a0 " } });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Escribe tu nombre.",
  );
  expect(name).toHaveFocus();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(verification).toBeInTheDocument();

  fireEvent.change(name, { target: { value: "  New Member  " } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(submit);
  expect(
    await screen.findByRole("heading", { name: "Revisa tu correo" }),
  ).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toMatchObject({
    name: "New Member",
    captchaToken: "verified-proof",
  });
});
it.each([
  ["failed", "No se pudo completar la verificación"],
  ["expired", "La verificación caducó"],
] as const)(
  "retries verification after a %s result without clearing the registration form",
  async (issue, message) => {
    setup();
    await fill();
    const originalWidget = screen.getByRole("button", {
      name: "Complete verification",
    });
    act(() => {
      widget.onToken?.("");
      widget.onError?.(issue);
    });
    const retry = screen.getByRole("button", {
      name: "Reintentar verificación",
    });
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    const submit = screen.getByRole("button", { name: "Crear cuenta" });
    expect(submit).toBeDisabled();

    fireEvent.click(retry);
    expect(originalWidget).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nombre")).toHaveValue("New Member");
    expect(screen.getByLabelText("Correo electrónico")).toHaveValue(
      "member@example.test",
    );
    expect(screen.getByLabelText("Contraseña")).toHaveValue(
      "a-secure-password",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(submit).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", { name: "Complete verification" }),
    );
    expect(submit).toBeEnabled();
  },
);
it("fails closed when registration is disabled", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  renderRegistration();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "registro no está disponible",
  );
  expect(screen.queryByLabelText("Contraseña")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
});
it.each(["headers", "body"])(
  "lets the visitor reload registration when configuration stalls at %s",
  async (stage) => {
    vi.useFakeTimers();
    const stalled = new Promise<never>(() => {});
    const response = new Response("{}");
    vi.spyOn(response, "json").mockReturnValueOnce(stalled);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() =>
        stage === "headers" ? stalled : Promise.resolve(response),
      )
      .mockResolvedValueOnce(Response.json(config));
    vi.stubGlobal("fetch", fetchMock);
    renderRegistration();

    await act(async () => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No se pudo cargar el registro",
    );
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Reintentar" })),
    );
    expect(screen.getByLabelText("Nombre")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);
it.each(["headers", "body"])(
  "keeps the original request when signup times out at %s",
  async (stage) => {
    const stalled = new Promise<never>(() => {});
    const response = Response.json({ accepted: true });
    vi.spyOn(response, "json").mockReturnValueOnce(stalled);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(config))
      .mockImplementationOnce(() =>
        stage === "headers" ? stalled : Promise.resolve(response),
      )
      .mockResolvedValueOnce(Response.json({ accepted: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderRegistration();
    await fill();
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" }));
    await act(async () => vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "No pudimos confirmar tu solicitud",
    );
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Nombre")).toBeDisabled();
    expect(screen.getByLabelText("Nombre")).toHaveValue("New Member");

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Crear cuenta" })),
    );
    expect(
      screen.getByRole("heading", { name: "Revisa tu correo" }),
    ).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1]?.body).toBe(
      fetchMock.mock.calls[1][1]?.body,
    );
  },
);
it.each([
  ["HTML", () => new Response("<html>Service status</html>")],
  ["invalid JSON content", () => Response.json({ accepted: false })],
])(
  "keeps the original request after a successful HTTP status with %s",
  async (_, makeResponse) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(makeResponse())
      .mockResolvedValueOnce(Response.json({ accepted: true }));
    vi.stubGlobal("fetch", fetchMock);
    renderRegistration();
    await fill();

    const submit = screen.getByRole("button", { name: "Crear cuenta" });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No pudimos confirmar tu solicitud",
    );
    expect(screen.getByLabelText("Nombre")).toHaveValue("New Member");
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(
      await screen.findByRole("heading", { name: "Revisa tu correo" }),
    ).toBeVisible();
    expect(fetchMock.mock.calls[2][1]?.body).toBe(
      fetchMock.mock.calls[1][1]?.body,
    );
  },
);
it("keeps an uncertain submission intact when its retry is rate limited", async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(config))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
    )
    .mockResolvedValueOnce(Response.json({ accepted: true }));
  vi.stubGlobal("fetch", fetchMock);
  renderRegistration();
  await fill();
  vi.useFakeTimers();

  const submit = screen.getByRole("button", { name: "Crear cuenta" });
  await act(async () => fireEvent.click(submit));
  await act(async () => fireEvent.click(submit));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Espera antes de intentarlo otra vez",
  );
  expect(screen.getByLabelText("Nombre")).toBeDisabled();
  expect(screen.queryByText("Complete verification")).not.toBeInTheDocument();
  expect(submit).toBeDisabled();

  await act(async () => vi.advanceTimersByTimeAsync(29_999));
  fireEvent.submit(submit.closest("form")!);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(submit).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "No pudimos confirmar tu solicitud. Reintenta con los mismos datos.",
  );
  await act(async () => fireEvent.click(submit));

  expect(
    screen.getByRole("heading", { name: "Revisa tu correo" }),
  ).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.calls[3][1]?.body).toBe(
    fetchMock.mock.calls[1][1]?.body,
  );
});
it("removes the rate limit message when a first submission can be retried", async () => {
  setup(429);
  await fill();
  vi.useFakeTimers();
  const submit = screen.getByRole("button", { name: "Crear cuenta" });
  const proof = screen.getByRole("button", { name: "Complete verification" });
  await act(async () => fireEvent.click(submit));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Espera antes de intentarlo otra vez",
  );
  expect(screen.getByLabelText("Contraseña")).toHaveAttribute(
    "autoComplete",
    "new-password",
  );
  expect(proof).not.toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Nombre")).toHaveValue("New Member");
  expect(submit).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Complete verification" }),
  );
  expect(submit).toBeEnabled();
});
