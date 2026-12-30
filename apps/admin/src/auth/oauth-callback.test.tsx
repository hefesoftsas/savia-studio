import { act, cleanup, render, screen } from "@testing-library/react";
import { defaultTenantBranding } from "@savia/tenant-host/branding";
import { StoreContextProvider, memoryStore } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { OAuthCallbackError } from "./auth-session";
import { OAuthCallback } from "./oauth-callback";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function showCallback(handleCallback: () => Promise<void>) {
  const store = memoryStore({ locale: "es" });
  const session = {
    handleCallback,
    getAuthorizeUrl: () => "/api/auth/admin/authorize",
  };
  render(
    <StoreContextProvider value={store}>
      <AppLocaleProvider>
        <OAuthCallback session={session} onComplete={vi.fn()} />
      </AppLocaleProvider>
    </StoreContextProvider>,
  );
  return store;
}

it("translates an expired attempt without repeating the exchange", async () => {
  const handle = vi
    .fn()
    .mockRejectedValue(
      new OAuthCallbackError(
        "The login transaction is invalid or expired",
        "/api/auth/admin/authorize",
        { code: "INVALID_OAUTH_STATE", status: 400 },
      ),
    );
  const store = showCallback(handle);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Acceso a Savia");
  expect(alert).toHaveTextContent("Este intento de acceso venció o ya se usó.");
  act(() => store.setItem("locale", "en"));
  expect(alert).toHaveTextContent(
    "This sign-in attempt expired or was already used.",
  );
  expect(screen.getByRole("link", { name: "Sign in again" })).toBeVisible();
  act(() => store.setItem("locale", "pt"));
  expect(alert).toHaveTextContent(
    "Esta tentativa de acesso expirou ou já foi usada.",
  );
  expect(screen.getByRole("link", { name: "Entrar novamente" })).toBeVisible();
  expect(handle).toHaveBeenCalledOnce();
});

it("uses the initiating workspace's public branding on the shared callback host", async () => {
  const branding = {
    ...defaultTenantBranding("Team Workspace"),
    primaryColor: "#123456",
    logoUrl:
      "/api/public/tenant-branding/assets/42/da73501b-f1a7-4b21-929a-473a352d0f54",
  };
  showCallback(
    vi.fn().mockRejectedValue(
      new OAuthCallbackError("Invalid attempt", "/retry", {
        code: "INVALID_OAUTH_STATE",
        branding,
      }),
    ),
  );
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(branding.displayName);
  expect(
    screen.getByRole("img", { name: branding.displayName }),
  ).toHaveAttribute("src", branding.logoUrl);
  expect(alert.closest(".oauth-screen")).toHaveStyle({
    "--primary": branding.primaryColor,
    "--primary-foreground": "#ffffff",
  });
});

it.each([
  [
    new OAuthCallbackError("Internal gateway details", "/retry", {
      code: "AUTHENTICATION_UNAVAILABLE",
    }),
    "El servicio de acceso no está disponible",
  ],
  [
    new OAuthCallbackError("Internal gateway details", "/retry", {
      status: 503,
    }),
    "El servicio de acceso no está disponible",
  ],
  [new TypeError("Failed to fetch"), "Comprueba tu conexión a internet"],
  [
    new Error("Unexpected provider details"),
    "Inténtalo de nuevo en unos instantes",
  ],
  [null, "Inténtalo de nuevo en unos instantes"],
] as const)("shows a safe recovery message for %s", async (error, expected) => {
  showCallback(vi.fn().mockRejectedValue(error));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(expected);
  expect(alert).not.toHaveTextContent(/details|Failed to fetch/);
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    error instanceof OAuthCallbackError
      ? "/retry"
      : "/api/auth/admin/authorize",
  );
});

it("offers a fresh sign-in instead of reloading a stalled exchange", () => {
  vi.useFakeTimers();
  const handle = vi.fn(() => new Promise<void>(() => {}));
  showCallback(handle);
  act(() => vi.advanceTimersByTime(15_000));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "La carga está tardando más de lo esperado.",
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(
    screen.getByRole("link", { name: "Volver a iniciar sesión" }),
  ).toHaveAttribute("href", "/api/auth/admin/authorize");
  expect(handle).toHaveBeenCalledOnce();
});
