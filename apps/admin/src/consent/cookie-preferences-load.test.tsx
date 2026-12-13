import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nContextProvider } from "ra-core";
import { i18nProvider } from "@/lib/i18nProvider";
import { CookieConsentBanner } from "./cookie-consent-banner";
import { getCookieConsent } from "./cookie-consent-storage";

const attempts = vi.hoisted(() => vi.fn());
vi.mock("./cookie-preferences-dialog", () => {
  attempts();
  throw new Error("Preferences download failed");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("keeps the banner and direct choices usable after a failed preferences download", async () => {
  render(
    <I18nContextProvider value={i18nProvider}>
      <CookieConsentBanner />
    </I18nContextProvider>,
  );
  expect(attempts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Preferencias/i }));
  expect(screen.getByRole("status")).toBeVisible();
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(attempts).toHaveBeenCalledOnce();
  expect(getCookieConsent()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Solo esenciales/i }));
  expect(getCookieConsent()?.optional).toEqual({
    analytics: false,
    marketing: false,
  });
});
