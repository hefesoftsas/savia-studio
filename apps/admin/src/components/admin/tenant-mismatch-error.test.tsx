// @vitest-environment-options {"url":"https://example.test/"}
import { cleanup, render, screen } from "@testing-library/react";
import { memoryStore, StoreContextProvider } from "ra-core";
import { afterEach, expect, it } from "vitest";
import { ApiClientError } from "@/api/api-client";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { TenantHostMismatchError } from "./tenant-mismatch-error";

afterEach(cleanup);

function renderMismatch(locale: string, expectedHost?: string) {
  const error = new ApiClientError(
    403,
    "TENANT_HOST_MISMATCH",
    "Tenant error",
    {
      expectedHost,
      canonicalHost: "example.test",
    },
  );
  render(
    <StoreContextProvider value={memoryStore({ locale })}>
      <AppLocaleProvider>
        <TenantHostMismatchError error={error} />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
}

it.each([
  ["es", "Abrir mi espacio"],
  ["en", "Open my workspace"],
  ["pt", "Abrir meu espaço"],
])(
  "shows the workspace address and a localized action in %s",
  (locale, name) => {
    const host = "servicios-de-atencion-a-familias.example.test";
    renderMismatch(locale, host);
    const link = screen.getByRole("link", { name: name + " " + host });
    expect(link).toHaveAttribute("href", "https://" + host + "/#/my-day");
    expect(screen.queryByText(/tenant/i)).toBeNull();
  },
);

it("explains how to continue when no workspace address is available", () => {
  renderMismatch("es");
  expect(screen.getByText(/enlace del espacio de trabajo/)).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
});

it("omits a workspace link outside the deployment", () => {
  renderMismatch("en", "example.test.attacker.invalid");
  expect(screen.queryByRole("link")).toBeNull();
});
