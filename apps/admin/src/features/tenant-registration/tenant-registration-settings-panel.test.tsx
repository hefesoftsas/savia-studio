import { ApiClientError } from "@/api/api-client";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StoreContextProvider, memoryStore, useLocaleState } from "ra-core";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { TenantRegistrationSettingsPanel } from "./tenant-registration-settings-panel";

afterEach(cleanup);

const defaults = {
  allowEmailRegistration: false,
  captchaMode: "inherit" as const,
  siteKey: "",
  secretConfigured: false,
  emailReady: false,
  revision: "r1",
  captchaProvider: "turnstile" as const,
  captchaReady: false,
  registrationReady: false,
  passwordAllowed: true,
};

function renderPanel(
  apiClient: Record<string, ReturnType<typeof vi.fn>>,
  tenantId = 42,
  locale: "en" | "es" = "en",
) {
  render(
    <StoreContextProvider value={memoryStore({ locale })}>
      <AppLocaleProvider>
        <MemoryRouter>
          <LocaleChanger />
          <TenantRegistrationSettingsPanel
            services={{ apiClient } as never}
            tenantId={tenantId}
          />
        </MemoryRouter>
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
}

function LocaleChanger() {
  const [locale, setLocale] = useLocaleState();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === "es" ? "en" : "es")}
    >
      Change language
    </button>
  );
}

it("explains that unsaved CAPTCHA settings can be configured while registration is off", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue(defaults),
    put: vi.fn(),
  };
  renderPanel(apiClient);
  expect(
    await screen.findByText(
      "Save CAPTCHA credentials while registration is off, then enable it after email and CAPTCHA are ready.",
    ),
  ).toBeVisible();
});

it("blocks registration when the tenant is inactive or SSO-only", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      ...defaults,
      emailReady: true,
      captchaReady: true,
      registrationReady: false,
      passwordAllowed: false,
    }),
    put: vi.fn(),
  };
  renderPanel(apiClient);
  expect(
    await screen.findByText(
      "Password registration is unavailable because this organization is inactive or requires SSO-only sign-in.",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("switch", {
      name: "Allow registration with email and password",
    }),
  ).toBeDisabled();
});

it("loads registration off and links email readiness to tenant mail settings", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue(defaults),
    put: vi.fn(),
  };
  renderPanel(apiClient);
  expect(
    await screen.findByText("No email delivery is configured."),
  ).toBeVisible();
  expect(
    screen.getByRole("switch", {
      name: "Allow registration with email and password",
    }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("switch", {
      name: "Allow registration with email and password",
    }),
  ).toBeDisabled();
  expect(
    screen.getByRole("link", { name: "Configure email delivery" }),
  ).toHaveAttribute("href", "/service-credentials?tenantId=42&tab=email");
  expect(screen.getByText("Initial access: Viewer")).toBeVisible();
});

it("configures missing Turnstile credentials while registration stays off", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      ...defaults,
      captchaReady: false,
      siteKey: "",
    }),
    put: vi.fn().mockResolvedValue({
      ...defaults,
      captchaMode: "tenant",
      siteKey: "site-123",
      secretConfigured: true,
      captchaReady: true,
      emailReady: true,
      registrationReady: true,
    }),
  };
  renderPanel(apiClient);
  await screen.findByText("No email delivery is configured.");
  expect(
    screen.getByText(
      "Save CAPTCHA credentials while registration is off, then enable it after email and CAPTCHA are ready.",
    ),
  ).toBeVisible();
  fireEvent.change(
    screen.getByRole("combobox", { name: "CAPTCHA credentials" }),
    {
      target: { value: "tenant" },
    },
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Turnstile site key" }),
    {
      target: { value: "site-123" },
    },
  );
  fireEvent.change(screen.getByLabelText("Replace Turnstile secret"), {
    target: { value: "secret-456" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save registration settings" }),
  );
  await screen.findByText("Registration settings saved.");
  expect(
    screen.queryByText(
      "Save CAPTCHA credentials while registration is off, then enable it after email and CAPTCHA are ready.",
    ),
  ).toBeNull();
  expect(
    screen.getByRole("switch", {
      name: "Allow registration with email and password",
    }),
  ).toBeEnabled();
  expect(apiClient.put).toHaveBeenCalledWith(
    "/v1/tenants/42/registration-settings",
    {
      allowEmailRegistration: false,
      captchaMode: "tenant",
      siteKey: "site-123",
      secretKey: "secret-456",
    },
  );
  expect(screen.getByLabelText("Replace Turnstile secret")).toHaveValue("");
});

it.each([
  { label: "keeps the queued removal", replacement: "", value: null },
  {
    label: "replaces the secret after removal was queued",
    replacement: " replacement-secret ",
    value: "replacement-secret",
  },
])(
  "preserves a hidden secret on blank save and $label",
  async ({ replacement, value }) => {
    const apiClient = {
      get: vi.fn().mockResolvedValue({
        ...defaults,
        captchaMode: "tenant",
        siteKey: "site-123",
        secretConfigured: true,
        emailReady: true,
        captchaReady: true,
        registrationReady: true,
      }),
      put: vi.fn().mockResolvedValue({
        ...defaults,
        captchaMode: "tenant",
        siteKey: "site-123",
        secretConfigured: true,
        emailReady: true,
        captchaReady: true,
        registrationReady: true,
      }),
    };
    renderPanel(apiClient);
    await screen.findByText("Email delivery is ready.");
    fireEvent.click(
      screen.getByRole("button", { name: "Save registration settings" }),
    );
    await screen.findByText("Registration settings saved.");
    expect(apiClient.put).toHaveBeenNthCalledWith(
      1,
      "/v1/tenants/42/registration-settings",
      {
        allowEmailRegistration: false,
        captchaMode: "tenant",
        siteKey: "site-123",
      },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove saved secret" }),
    );
    expect(
      screen.getByText("The saved secret will be removed when you save."),
    ).toBeVisible();
    if (replacement) {
      fireEvent.change(screen.getByLabelText("Replace Turnstile secret"), {
        target: { value: replacement },
      });
      expect(
        screen.getByRole("button", { name: "Remove saved secret" }),
      ).toBeEnabled();
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Save registration settings" }),
    );
    await screen.findByText("Registration settings saved.");
    expect(apiClient.put).toHaveBeenNthCalledWith(
      2,
      "/v1/tenants/42/registration-settings",
      {
        allowEmailRegistration: false,
        captchaMode: "tenant",
        siteKey: "site-123",
        secretKey: value,
      },
    );
  },
);

it("translates save feedback and preserves the CAPTCHA draft when the language changes", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue(defaults),
    put: vi
      .fn()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce({
        ...defaults,
        captchaMode: "tenant",
        siteKey: "unsaved-site-key",
        secretConfigured: true,
      }),
  };
  renderPanel(apiClient);
  await screen.findByText("No email delivery is configured.");
  fireEvent.change(
    screen.getByRole("combobox", { name: "CAPTCHA credentials" }),
    { target: { value: "tenant" } },
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Turnstile site key" }),
    {
      target: { value: "unsaved-site-key" },
    },
  );
  fireEvent.change(screen.getByLabelText("Replace Turnstile secret"), {
    target: { value: "unsaved-secret" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save registration settings" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Registration settings could not be saved.",
  );

  fireEvent.click(screen.getByRole("button", { name: "Change language" }));

  expect(
    await screen.findByRole("textbox", { name: "Clave de sitio de Turnstile" }),
  ).toHaveValue("unsaved-site-key");
  expect(screen.getByLabelText("Reemplazar secreto de Turnstile")).toHaveValue(
    "unsaved-secret",
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "No se pudo guardar la configuración.",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Guardar configuración de registro" }),
  );
  await screen.findByText("Se guardó la configuración de registro.");
  fireEvent.click(screen.getByRole("button", { name: "Change language" }));
  expect(await screen.findByText("Registration settings saved.")).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});

it("uses server-managed ALTCHA without exposing a secret field", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      ...defaults,
      captchaProvider: "altcha",
      emailReady: true,
      captchaReady: true,
      registrationReady: true,
    }),
    put: vi.fn().mockResolvedValue({
      ...defaults,
      allowEmailRegistration: true,
      captchaProvider: "altcha",
      emailReady: true,
      captchaReady: true,
      registrationReady: true,
    }),
  };
  renderPanel(apiClient);
  await screen.findByText("ALTCHA is verified locally by this server.");
  expect(screen.queryByLabelText("Replace Turnstile secret")).toBeNull();
  const enabled = screen.getByRole("switch", {
    name: "Allow registration with email and password",
  });
  expect(enabled).toBeEnabled();
  fireEvent.click(enabled);
  fireEvent.click(
    screen.getByRole("button", { name: "Save registration settings" }),
  );
  await screen.findByText("Registration settings saved.");
  expect(apiClient.put).toHaveBeenCalledWith(
    "/v1/tenants/42/registration-settings",
    { allowEmailRegistration: true, captchaMode: "inherit" },
  );
});

it("reports load and readiness validation errors without enabling registration", async () => {
  const apiClient = {
    get: vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(defaults),
    put: vi.fn().mockRejectedValue(new Error("Email delivery is not ready")),
  };
  renderPanel(apiClient);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("No email delivery is configured.");
  expect(
    screen.getByRole("switch", {
      name: "Allow registration with email and password",
    }),
  ).toBeDisabled();
});

it("allows activation when prerequisites are ready but registration is still off", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      ...defaults,
      emailReady: true,
      captchaReady: true,
      registrationReady: false,
    }),
    put: vi.fn().mockResolvedValue({
      ...defaults,
      allowEmailRegistration: true,
      emailReady: true,
      captchaReady: true,
      registrationReady: true,
    }),
  };
  renderPanel(apiClient);
  await screen.findByText("Email delivery is ready.");
  const activation = screen.getByRole("switch", {
    name: "Allow registration with email and password",
  });
  expect(activation).toBeEnabled();
  fireEvent.click(activation);
  fireEvent.click(
    screen.getByRole("button", { name: "Save registration settings" }),
  );
  await screen.findByText("Registration settings saved.");
  expect(apiClient.put).toHaveBeenCalledWith(
    "/v1/tenants/42/registration-settings",
    { allowEmailRegistration: true, captchaMode: "inherit" },
  );
});

it.each([
  [401, "Your session has expired. Sign in again to configure registration."],
  [403, "You need tenant administrator access to configure registration."],
  [
    503,
    "The registration service is unavailable. Retry or contact your administrator.",
  ],
])(
  "explains registration settings load failure %s",
  async (status, message) => {
    const apiClient = {
      get: vi
        .fn()
        .mockRejectedValue(
          new ApiClientError(
            status as number,
            "TEST_ERROR",
            "internal details",
          ),
        ),
      put: vi.fn(),
    };
    renderPanel(apiClient);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      message as string,
    );
    expect(screen.queryByText("internal details")).toBeNull();
  },
);
