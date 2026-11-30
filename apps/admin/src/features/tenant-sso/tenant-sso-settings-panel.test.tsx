import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StoreContextProvider, memoryStore, useLocaleState } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { TenantSSOSettingsPanel } from "./tenant-sso-settings-panel";

afterEach(cleanup);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function renderPanel(apiClient: Record<string, ReturnType<typeof vi.fn>>) {
  render(
    <StoreContextProvider value={memoryStore({ locale: "en" })}>
      <AppLocaleProvider>
        <LocaleChanger />
        <TenantSSOSettingsPanel
          services={{ apiClient } as never}
          tenantId={42}
        />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
}

function LocaleChanger() {
  const [, setLocale] = useLocaleState();
  return (
    <button type="button" onClick={() => setLocale("es")}>
      Change language
    </button>
  );
}

it("loads public IdP metadata, saves updates and removes the provider", async () => {
  const savedSettings = {
    configured: true,
    displayName: "Corporate login",
    domain: "company.example",
    idpMetadata: "<EntityDescriptor>updated metadata</EntityDescriptor>",
    enabled: true,
    ssoOnly: true,
    providerId: "tenant-42-stable-id",
    entityId: "https://auth.example.test/saml/tenant-42",
    acsUrl: "https://auth.example.test/saml/tenant-42/acs",
    metadataUrl: "https://auth.example.test/saml/tenant-42/metadata",
  };
  const saving = deferred<typeof savedSettings>();
  const removing = deferred<void>();
  const apiClient = {
    get: vi.fn().mockResolvedValue({
      ...savedSettings,
      idpMetadata: "<EntityDescriptor>current metadata</EntityDescriptor>",
      ssoOnly: false,
    }),
    put: vi.fn().mockReturnValue(saving.promise),
    delete: vi.fn().mockReturnValue(removing.promise),
  };
  renderPanel(apiClient);
  await screen.findByText("Configured");
  expect(
    screen.getByText("https://auth.example.test/saml/tenant-42"),
  ).toBeTruthy();
  const metadata = screen.getByRole("textbox", {
    name: /Identity provider metadata XML/,
  });
  const name = screen.getByLabelText("Provider name");
  const domain = screen.getByRole("textbox", { name: /Email domain/ });
  expect(metadata).toHaveValue(
    "<EntityDescriptor>current metadata</EntityDescriptor>",
  );
  fireEvent.change(name, { target: { value: " Corporate login " } });
  fireEvent.change(metadata, { target: { value: savedSettings.idpMetadata } });
  fireEvent.click(screen.getByRole("checkbox", { name: "SSO-only sign-in" }));
  fireEvent.click(screen.getByRole("button", { name: "Save SSO settings" }));
  expect(apiClient.put).toHaveBeenCalledWith(
    "/v1/tenants/42/sso-settings",
    expect.objectContaining({
      displayName: " Corporate login ",
      domain: "company.example",
      idpMetadata: savedSettings.idpMetadata,
      enabled: true,
      ssoOnly: true,
    }),
  );
  for (const field of [name, domain, metadata]) expect(field).toBeDisabled();
  saving.resolve(savedSettings);
  await screen.findByText("SSO settings saved.");
  expect(name).toHaveValue(savedSettings.displayName);
  expect(metadata).toHaveValue(savedSettings.idpMetadata);

  fireEvent.click(screen.getByRole("button", { name: "Remove SSO settings" }));
  expect(apiClient.delete).toHaveBeenCalledWith("/v1/tenants/42/sso-settings");
  for (const field of [name, domain, metadata]) expect(field).toBeDisabled();
  removing.resolve();
  await screen.findByText("SSO settings removed.");
  expect(metadata).toHaveValue("");
  expect(metadata).toBeEnabled();
});

it("shows a retry action for read failures and a recoverable save error", async () => {
  const apiClient = {
    get: vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ configured: false }),
    put: vi.fn().mockRejectedValue(new Error("invalid provider")),
    delete: vi.fn(),
  };
  renderPanel(apiClient);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("No SAML provider is configured for this tenant.");
  fireEvent.change(screen.getByLabelText("Provider name"), {
    target: { value: "Corporate login" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Email domain/ }), {
    target: { value: "company.example" },
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: /Identity provider metadata XML/ }),
    {
      target: { value: "<EntityDescriptor/>" },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save SSO settings" }));
  await screen.findByText(
    "SSO settings could not be saved. Check the provider metadata and retry.",
  );
  const metadata = screen.getByRole("textbox", {
    name: /Identity provider metadata XML/,
  });
  expect(metadata).toHaveValue("<EntityDescriptor/>");
  expect(metadata).toBeEnabled();
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(1));
});

it("validates email domains with the browser's input pattern", async () => {
  renderPanel({ get: vi.fn().mockResolvedValue({ configured: false }) });
  const domain = await screen.findByRole<HTMLInputElement>("textbox", {
    name: /Email domain/,
  });
  fireEvent.change(domain, { target: { value: "sales-team.example" } });
  expect(domain.checkValidity()).toBe(true);

  fireEvent.change(domain, { target: { value: "-sales-team.example" } });
  expect(domain.validity.patternMismatch).toBe(true);
});

it("keeps unsaved SSO settings when the interface language changes", async () => {
  const apiClient = {
    get: vi.fn().mockResolvedValue({ configured: false }),
    put: vi.fn(),
    delete: vi.fn(),
  };
  renderPanel(apiClient);
  await screen.findByText("No SAML provider is configured for this tenant.");
  fireEvent.change(screen.getByLabelText("Provider name"), {
    target: { value: "Unsaved provider" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Email domain/ }), {
    target: { value: "unsaved.example" },
  });
  fireEvent.change(
    screen.getByRole("textbox", { name: /Identity provider metadata XML/ }),
    { target: { value: "<EntityDescriptor>unsaved</EntityDescriptor>" } },
  );

  fireEvent.click(screen.getByRole("button", { name: "Change language" }));

  expect(await screen.findByLabelText("Nombre del proveedor")).toHaveValue(
    "Unsaved provider",
  );
  expect(
    screen.getByRole("textbox", { name: /Dominio de correo/ }),
  ).toHaveValue("unsaved.example");
  expect(
    screen.getByRole("textbox", { name: /XML de metadatos del proveedor/ }),
  ).toHaveValue("<EntityDescriptor>unsaved</EntityDescriptor>");
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});
