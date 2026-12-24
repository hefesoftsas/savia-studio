import { StoreContextProvider, memoryStore, useSetLocale } from "ra-core";
import { AppLocaleProvider } from "./i18n/app-locale-provider";
import { LocaleHtmlSync } from "./i18n/locale-html-sync";
import { LocalePersistenceSync } from "./i18n/locale-persistence-sync";
import { resolveInitialAppLocale } from "./i18n/locale-storage";
import {
  appLocaleOptions,
  defaultAppLocale,
  isAppLocale,
} from "./i18n/app-locale";
import { useMessages, useAppLocale } from "./i18n/core";
import { bootstrapMessages } from "./i18n/locales/bootstrap";
import { preloadablePage } from "./preloadable-page";
import { lazy, Suspense, useEffect, useMemo } from "react";
import { retireAdministrativeWorkerForPublicRoute } from "./pwa/register-service-worker";
import { DeploymentUpdateNotice } from "./pwa/deployment-recovery-ui";
import { PwaSplash } from "./pwa/pwa-splash";
import { isInstallPath } from "./pwa/use-pwa-install";
import { getAdminAuthorizeUrl } from "./components/admin/loading-recovery";
import { CookieConsentBanner } from "./consent/cookie-consent-banner";

function PrivateSplash() {
  return <PwaSplash startup recoveryHref={getAdminAuthorizeUrl()} />;
}

// Start session checks as soon as the private module is ready. Keep the
// outer boundary for descendants that suspend while the app is mounting.
const PrivateApp = preloadablePage(async () => {
  const { App } = await import("./app");
  return { default: App };
}).withLoading(PrivateSplash);
const InstallPage = lazy(() => import("./pwa/install-page"));

const PublicQuote = lazy(async () => {
  const { PublicQuotePage } =
    await import("./features/public-quotes/public-quote-page");
  return { default: PublicQuotePage };
});
const PublicForm = lazy(async () => {
  const { PublicFormPage } =
    await import("./features/public-forms/public-form-page");
  return { default: PublicFormPage };
});
const PublicPageRoute = lazy(async () => {
  const { PublicPage } = await import("./features/pages/public-page");
  return { default: PublicPage };
});
const PublicRegistration = lazy(async () => {
  const { RegistrationPage } =
    await import("./features/tenant-registration/registration-page");
  return { default: RegistrationPage };
});
const PublicBooking = lazy(async () => {
  const { PublicBookingPage } =
    await import("./features/bookings/public-booking-page");
  return { default: PublicBookingPage };
});
const PublicBookingManage = lazy(async () => {
  const { PublicBookingManagePage } =
    await import("./features/bookings/public-booking-manage-page");
  return { default: PublicBookingManagePage };
});
/** Start the same-origin token refresh while the private app imports. */
export async function prepareApplicationSession(
  pathname = window.location.pathname,
): Promise<void> {
  if (pathname !== "/" || navigator.onLine === false) return;
  try {
    const { initialRefresh } = await import("./auth/initial-refresh");
    await initialRefresh;
  } catch {
    // The normal session check handles refresh and connection errors.
  }
}

/** Public visitors never initialize authenticated services or the admin replica. */
export function ApplicationRoot({
  pathname = window.location.pathname,
}: {
  pathname?: string;
}) {
  const publicPath =
    pathname === "/register" ||
    pathname === "/public/forms" ||
    pathname.startsWith("/public/forms/") ||
    pathname === "/public/pages" ||
    pathname.startsWith("/public/pages/") ||
    pathname === "/public/quotes" ||
    pathname.startsWith("/public/quotes/") ||
    pathname === "/public/bookings" ||
    pathname.startsWith("/public/bookings/");
  useEffect(() => {
    if (!publicPath || !("serviceWorker" in navigator)) return;
    void retireAdministrativeWorkerForPublicRoute(
      pathname,
      navigator.serviceWorker,
      () => window.location.reload(),
    );
  }, [pathname, publicPath]);
  // Installation needs the manifest before sign-in, but must not register
  // or retire the workspace's existing offline worker.
  if (publicPath || isInstallPath(pathname))
    return <PublicApplication pathname={pathname} />;
  return (
    <>
      <DeploymentUpdateNotice />
      <Suspense fallback={<PrivateSplash />}>
        <PrivateApp />
      </Suspense>
    </>
  );
}

function PublicApplication({ pathname }: { pathname: string }) {
  const booking = pathname.startsWith("/public/bookings/");
  useEffect(() => {
    if (!booking || !window.matchMedia) return;
    const root = document.documentElement;
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const previous = root.classList.contains("dark");
    const update = () => root.classList.toggle("dark", preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => {
      preference.removeEventListener("change", update);
      root.classList.toggle("dark", previous);
    };
  }, [booking]);
  const store = useMemo(
    () => memoryStore({ locale: resolveInitialAppLocale() }),
    [],
  );
  return (
    <StoreContextProvider value={store}>
      <AppLocaleProvider>
        <LocaleHtmlSync />
        <LocalePersistenceSync />
        <PublicApplicationContent pathname={pathname} />
      </AppLocaleProvider>
    </StoreContextProvider>
  );
}

function PublicApplicationContent({ pathname }: { pathname: string }) {
  const t = useMessages(bootstrapMessages);
  const locale = useAppLocale();
  const setLocale = useSetLocale();
  const match = /^\/public\/forms\/([A-Za-z0-9_-]{20,128})\/?$/.exec(pathname);
  const publicPageMatch =
    /^\/public\/pages\/([A-Za-z0-9_-]{20,128})(?:\/([A-Za-z0-9_-]+))?\/?$/.exec(
      pathname,
    );
  const publicQuoteMatch = /^\/public\/quotes\/([a-fA-F0-9]{64})\/?$/.exec(
    pathname,
  );
  const publicBookingManageMatch =
    /^\/public\/bookings\/manage\/([A-Za-z0-9_-]{20,128})\/?$/.exec(pathname);
  const publicBookingMatch =
    /^\/public\/bookings\/([A-Za-z0-9_-]{20,128})\/?$/.exec(pathname);
  const languagePicker = (
    <div className="flex justify-end gap-2 px-6 py-3 max-md:pt-[calc(.75rem+env(safe-area-inset-top))] max-md:pr-[calc(1rem+env(safe-area-inset-right))] print:hidden">
      <label className="flex items-center gap-2 text-sm">
        {t("Idioma")}
        <select
          className="rounded-md border bg-background px-2 py-1"
          value={locale}
          onChange={(event) => {
            if (isAppLocale(event.target.value))
              void setLocale(event.target.value);
          }}
        >
          {appLocaleOptions.map((option) => (
            <option key={option.locale} value={option.locale}>
              {option.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  if (isInstallPath(pathname)) {
    return (
      <Suspense fallback={<PwaSplash />}>
        <div className="flex min-h-svh flex-col">
          {languagePicker}
          <InstallPage />
          <CookieConsentBanner />
        </div>
      </Suspense>
    );
  }
  return (
    <>
      {languagePicker}
      <CookieConsentBanner />
      <Suspense fallback={<PwaSplash message={t("Cargando…")} />}>
        {pathname === "/register" ? (
          <PublicRegistration />
        ) : publicQuoteMatch ? (
          <PublicQuote token={publicQuoteMatch[1]} />
        ) : publicBookingManageMatch ? (
          <PublicBookingManage token={publicBookingManageMatch[1]} />
        ) : publicBookingMatch ? (
          <PublicBooking token={publicBookingMatch[1]} />
        ) : publicPageMatch ? (
          <PublicPageRoute
            token={publicPageMatch[1]}
            pageId={publicPageMatch[2]}
          />
        ) : match ? (
          <PublicForm token={match[1]} />
        ) : (
          <main className="p-6" role="alert">
            {t("El enlace público no es válido.")}
          </main>
        )}
      </Suspense>
    </>
  );
}
