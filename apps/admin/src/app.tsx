import { allowsBookingWorkspaceSelection } from "@/features/bookings/booking-organization-link";
import { callbackWorkspaceOrigin } from "@/auth/workspace-navigation";
import { localStudioWorkspaceEnabled } from "@/features/tenants/local-studio-workspace";
import { useWorkspaceRoute } from "@/features/tenants/workspace-route";
import {
  prepareStudioModules,
  SaviaRequestWorkspace,
  RolePages,
  StudioPage,
  PluginStudioPage,
  PersonalIntegrationsPage,
  OfficeSuitePage,
  PagesPage,
  ServiceCredentialsPage,
  AccountPage,
  NotificationInboxPage,
  SaviaRequestPage,
  TenantBrandingPage,
} from "./route-pages";
import {
  OfficeAvailabilityProvider,
  useOfficeAvailability,
} from "@/features/office-settings/office-availability";
import { WorkspaceOptionAvailabilityProvider } from "@/features/workspace-options/workspace-option-availability";
import { prefetchWidgetCatalogs } from "@/features/workspace-catalog/catalog-read";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { readPagesList } from "@/features/pages/list-pages";
import { pagesReadCache } from "@/api/pages-read-cache";
import { useMessages } from "@/i18n/core";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { loadingMessages } from "@/i18n/locales/loading";
import {
  TenantBrandingProvider,
  useTenantBranding,
} from "@/features/tenant-branding/tenant-branding-provider";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Building2 } from "lucide-react";
import {
  type CoreLayoutProps,
  CustomRoutes,
  memoryStore,
  Resource,
  useTranslate,
  useCanAccess,
  usePermissions,
} from "ra-core";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { createAdminQueryClient } from "./queries/query-policy";
import {
  getSessionGeneration,
  usePrincipalGeneration,
} from "./auth/session-scope";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "./auth/logout-progress";
import { OAuthCallbackError, type CallbackResult } from "./auth/auth-session";
import { matchPath, Navigate, Route, useLocation } from "react-router-dom";
import { getDefaultAppServices, type AppServices } from "@/app-services";
import { MeetingHost } from "@/features/companion/meeting-host";
import { canPreloadRoutes, preloadRouteModules } from "@/route-preload";
import { loadMyDayPage, opensMyDayAgenda } from "@/route-modules";
import { tenants } from "@/features/tenants";
import { users } from "@/features/users";
import { preloadablePage } from "./preloadable-page";
import {
  AppServicesProvider,
  useAppServices,
} from "@/features/assistant/assistant-context";
import { ActiveScreenContextProvider } from "@/features/assistant/active-screen-context";
import { Admin } from "@/components/admin/admin";
import { Layout } from "@/components/admin/layout";
import { AppLocaleProvider } from "@/i18n/app-locale-provider";
import { resolveInitialAppLocale } from "@/i18n/locale-storage";
import { OfflineBanner } from "@/offline/offline-banner";
import { PwaSplash } from "@/pwa/pwa-splash";
import { getAdminAuthorizeUrl } from "@/components/admin/loading-recovery";
import {
  adminResumeHref,
  readAdminResume,
} from "@savia/tenant-host/admin-resume";
import { Button } from "@/components/ui/button";
import { RouteLoading } from "@/components/admin/route-loading";
import { TenantHostMismatchError } from "@/components/admin/tenant-mismatch-error";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import {
  isPlatformConsoleRoute,
  PlatformConsoleContext,
  platformConsoleHome,
} from "@/features/tenants/platform-console";
import { sharedLinkRouteAfterAuth } from "@/pwa/share-target";
import { getPersonalPluginRoutes } from "@/features/personal-plugins/route-registry";
import { FlowsRoute } from "@/features/savia-flows/flows-route";

const PasswordResetPage = preloadablePage(async () => ({
  default: (await import("@/features/users/password-reset-page"))
    .PasswordResetPage,
})).withLoading(RouteLoading);

// The destination is known, but its availability check may take a round trip.
// Warm only its module. Mounting and data reads still require approval.
function usePendingPageModule(preload?: () => Promise<unknown>) {
  const paused = useSessionReadsPaused();
  useEffect(() => {
    if (preload && !paused && canPreloadRoutes()) {
      void preload().catch(() => undefined);
    }
  }, [paused, preload]);
}

// The availability check may finish before the last route script. Render
// as soon as both are ready without waiting for a Suspense retry.
const adminStore = memoryStore({ locale: resolveInitialAppLocale() });
const SharedRequestConnector = preloadablePage(async () => ({
  default: (await import("@/features/savia-request/integration-connectors"))
    .SharedRequestConnector,
}));

function SaviaRequestRoute({
  services,
  docs = false,
}: {
  services: AppServices;
  docs?: boolean;
}) {
  const translate = useTranslate();
  const readsPaused = useSessionReadsPaused();
  const { canAccess } = useCanAccess({
    resource: "savia-request",
    action: "list",
  });
  useEffect(() => {
    if (!docs && canAccess && !readsPaused) {
      void SaviaRequestWorkspace.preload().catch(() => undefined);
    }
  }, [canAccess, docs, readsPaused]);
  return (
    <SaviaRequestPage.Route
      pageProps={{ docs, services }}
      fallback={
        <RouteLoading
          label={translate("savia.routes.loadingSaviaRequest", {
            _: "Cargando Savia Request…",
          })}
        />
      }
    />
  );
}

function StudioRoute({ services }: { services: AppServices }) {
  const readsPaused = useSessionReadsPaused();
  const { canAccess } = useCanAccess({ resource: "studio", action: "list" });
  const { search } = useLocation();
  useEffect(() => {
    if (canAccess && !readsPaused) {
      // Let the sidebar dispatch its authenticated catalog request before
      // module preloads occupy the browser's per-origin connections.
      const task = window.setTimeout(() => {
        prepareStudioModules(search, Boolean(services.localData));
      }, 0);
      return () => window.clearTimeout(task);
    }
  }, [canAccess, readsPaused, services.localData, search]);
  return (
    <StudioPage.Route
      pageProps={{ services }}
      fallback={<RouteLoading variant="screens" />}
    />
  );
}

function PluginStudioRoute({ services }: { services: AppServices }) {
  return (
    <PluginStudioPage.Route
      pageProps={{ services }}
      fallback={<RouteLoading variant="screens" />}
    />
  );
}

function PersonalIntegrationsRoute({ services }: { services: AppServices }) {
  const translate = useTranslate();
  return (
    <PersonalIntegrationsPage.Route
      pageProps={{ services }}
      fallback={
        <RouteLoading
          variant="cards"
          label={translate("savia.routes.loadingIntegrations", {
            _: "Cargando integraciones…",
          })}
        />
      }
    />
  );
}

function ServiceCredentialsRoute({ services }: { services: AppServices }) {
  const translate = useTranslate();
  return (
    <ServiceCredentialsPage.Route
      pageProps={{ services }}
      fallback={
        <RouteLoading
          variant="cards"
          label={translate("savia.routes.loadingCredentials", {
            _: "Cargando claves y servicios…",
          })}
        />
      }
    />
  );
}

function AccountRoute({
  apiUrl,
  services,
}: {
  apiUrl: string;
  services: AppServices;
}) {
  const translate = useTranslate();
  return (
    <AccountPage.Route
      pageProps={{ apiUrl, api: services.apiClient }}
      fallback={
        <RouteLoading
          label={translate("savia.routes.loadingAccount", {
            _: "Cargando cuenta…",
          })}
        />
      }
    />
  );
}

function WorkspaceRolesRoute({ services }: { services: AppServices }) {
  const workspace = useWorkspaceRoute();
  return (
    <RolePages.Route
      key={workspace?.requestedTenantId}
      pageProps={{ services, workspace }}
      fallback={<RouteLoading />}
    />
  );
}

function TenantBrandingRoute({ services }: { services: AppServices }) {
  const t = useMessages(shellUiMessages);
  const workspace = useWorkspaceRoute();
  const { search } = useLocation();
  const openMcp = new URLSearchParams(search).get("tab") === "mcp";
  return (
    <TenantBrandingPage.Route
      pageProps={{ services, openMcp, workspace }}
      fallback={<RouteLoading label={t("Cargando identidad del tenant…")} />}
    />
  );
}

function TenantTitleSync({ title }: { title: string }) {
  const { branding } = useTenantBranding();
  useEffect(() => {
    document.title = branding ? `${branding.displayName} | Savia` : title;
  }, [title, branding]);
  return null;
}

function AuthLoadingFallback() {
  return <PwaSplash recoveryHref={getAdminAuthorizeUrl()} />;
}

function PendingPagesModule() {
  const office = useOfficeAvailability();
  const availability = useWorkspaceOptionAvailability();
  const { pathname } = useLocation();
  usePendingPageModule(
    availability?.loading && matchPath("/pages/:pageId?", pathname)
      ? PagesPage.preload
      : office.loading && pathname === "/office-suite"
        ? OfficeSuitePage.preload
        : undefined,
  );
  return null;
}

function AuthenticatedLayout(props: CoreLayoutProps) {
  const {
    apiClient,
    meetingSlot,
    takeInitialOfficeAvailability,
    takeInitialPagesAvailability,
  } = useAppServices();
  const tenant = useCurrentTenant();
  const { isPending } = usePermissions();
  const { pathname, search } = useLocation();
  const platformConsole =
    !tenant.isDedicated &&
    (isPending || tenant.isPlatformAdmin) &&
    !localStudioWorkspaceEnabled();
  const platformBookings =
    platformConsole &&
    allowsBookingWorkspaceSelection(window.location.hostname) &&
    matchPath("/bookings", pathname) !== null;
  let content = props.children;
  const requestedTenants = new URLSearchParams(search).getAll("tenantId");
  if (
    tenant.isDedicated &&
    tenant.id !== null &&
    requestedTenants.length > 0 &&
    (requestedTenants.length !== 1 || requestedTenants[0] !== String(tenant.id))
  ) {
    content = <Navigate to="/my-day" replace />;
  } else if (
    platformConsole &&
    !platformBookings &&
    !isPlatformConsoleRoute(pathname, search)
  ) {
    content = isPending ? (
      <RouteLoading />
    ) : (
      <Navigate to={platformConsoleHome} replace />
    );
  }

  return (
    <PlatformConsoleContext.Provider value={platformConsole}>
      <OfficeAvailabilityProvider
        apiClient={apiClient}
        takeInitial={takeInitialOfficeAvailability}
        enabled={!platformConsole}
      >
        <WorkspaceOptionAvailabilityProvider
          apiClient={apiClient}
          takeInitial={() => {
            const result = takeInitialPagesAvailability?.();
            if (!result) return;
            const { initialIndex, ...initial } = result;
            if (initial?.pages && pathname === "/pages" && !search) {
              if (initialIndex) pagesReadCache(apiClient, initialIndex);
              // The index shares this request and owns errors and retries.
              void readPagesList(apiClient).catch(() => {});
            }
            return initial;
          }}
          enabled={!platformConsole || platformBookings}
        >
          {!platformConsole && <PendingPagesModule />}
          <Layout>{content}</Layout>
          {!platformConsole && (
            <MeetingHost slot={meetingSlot} tenantId={tenant.id} />
          )}
        </WorkspaceOptionAvailabilityProvider>
      </OfficeAvailabilityProvider>
    </PlatformConsoleContext.Provider>
  );
}

export function App({ services }: { services?: AppServices } = {}) {
  const appServices = useMemo(
    () => services ?? getDefaultAppServices(),
    [services],
  );
  const [queryClient] = useState(
    () => appServices.queryClient ?? createAdminQueryClient(),
  );
  const providedServices = useMemo(
    () => ({ ...appServices, queryClient }),
    [appServices, queryClient],
  );
  const generation = usePrincipalGeneration();
  return (
    <QueryClientProvider client={queryClient}>
      <AppServicesProvider services={providedServices}>
        <ActiveScreenContextProvider>
          <TenantBrandingProvider>
            <AppContent
              key={generation}
              services={providedServices}
              queryClient={queryClient}
            />
          </TenantBrandingProvider>
        </ActiveScreenContextProvider>
      </AppServicesProvider>
    </QueryClientProvider>
  );
}

function AppContent({
  services: appServices,
  queryClient,
}: {
  services: AppServices;
  queryClient: QueryClient;
}) {
  // The page title is mounted before sign-in and during the OAuth callback.
  // Only the authenticated layout may start the private workspace lookup.
  const currentTenant = useCurrentTenant({ observeOnly: true });
  const pageTitle = currentTenant.isDedicated
    ? `${currentTenant.name} | Savia`
    : "Savia";
  const [handlingCallback, setHandlingCallback] = useState(
    () => window.location.pathname === "/auth/callback",
  );
  const finishCallback = useCallback(
    ({
      returnOrigin,
      returnRoute,
      returnBookingQuery,
      returnStudioQuery,
    }: CallbackResult) => {
      const resume = readAdminResume(
        returnRoute,
        returnRoute === "studio" ? returnStudioQuery : returnBookingQuery,
      );
      const destination = resume ? adminResumeHref(resume) : undefined;
      const target = callbackWorkspaceOrigin(
        new URL(window.location.href),
        returnOrigin,
      );
      if (target && target !== window.location.origin) {
        // Only a resume marker crosses origins. The draft stays on its host.
        const route = destination ?? "?resume-share=1#/my-day";
        window.location.replace(`${target}/${route}`);
        return;
      }
      window.history.replaceState(
        {},
        "",
        `/${destination ?? sharedLinkRouteAfterAuth() ?? "#/my-day"}`,
      );
      setHandlingCallback(false);
    },
    [],
  );

  // Precarga tras la pantalla utilizable, sin bloquear la navegación.
  useEffect(() => {
    if (handlingCallback) return;
    preloadRouteModules(appServices, {
      loadStudioPage: StudioPage.preload,
      loadSaviaRequestPage: SaviaRequestPage.preload,
    });
  }, [appServices, handlingCallback]);

  useEffect(() => {
    if (
      handlingCallback ||
      !opensMyDayAgenda(window.location) ||
      getSessionReadsPaused() ||
      navigator.onLine === false
    )
      return;
    const generation = getSessionGeneration();
    let active = true;
    const isCurrentOpening = () =>
      active &&
      getSessionGeneration() === generation &&
      !getSessionReadsPaused() &&
      opensMyDayAgenda(window.location);
    void (async () => {
      const token = await appServices.authSession?.getAccessToken?.();
      if (!token || !isCurrentOpening()) return;
      if (canPreloadRoutes()) void loadMyDayPage().catch(() => undefined);
      const layout =
        await appServices.userPreferences?.prefetchMyDayWidgets?.();
      if (layout && isCurrentOpening()) {
        await prefetchWidgetCatalogs(appServices.apiClient, layout.widgets);
      }
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [appServices, handlingCallback]);

  if (window.location.pathname === "/auth/reset-password") {
    return (
      <AppLocaleProvider>
        <PasswordResetPage
          apiUrl={import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin}
        />
      </AppLocaleProvider>
    );
  }

  if (handlingCallback) {
    return (
      <AppLocaleProvider>
        <BetterAuthCallback
          services={appServices}
          onComplete={finishCallback}
        />
      </AppLocaleProvider>
    );
  }

  return (
    <>
      <TenantTitleSync title={pageTitle} />
      <OfflineBanner />
      <Admin
        authProvider={appServices.authProvider}
        dataProvider={appServices.dataProvider}
        disableTelemetry
        error={TenantHostMismatchError}
        layout={AuthenticatedLayout}
        // Same branded splash as the boot sequence: cold start shows a
        // single continuous visual through the auth check.
        loading={AuthLoadingFallback}
        requireAuth
        queryClient={queryClient}
        store={adminStore}
        title={pageTitle}
      >
        <Resource {...users} />
        <Resource {...tenants} />
        <CustomRoutes>
          {getPersonalPluginRoutes(appServices)}
          <Route
            path="/tenant-branding"
            element={<TenantBrandingRoute services={appServices} />}
          />
          <Route
            path="/roles"
            element={<WorkspaceRolesRoute services={appServices} />}
          />
          <Route path="/" element={<Navigate to="/my-day" replace />} />
          <Route
            path="/studio"
            element={<StudioRoute services={appServices} />}
          />
          <Route
            path="/studio/plugins/*"
            element={<StudioRoute services={appServices} />}
          />
          <Route
            path="/plugins"
            element={<PluginStudioRoute services={appServices} />}
          />
          <Route
            path="/plugin-studio"
            element={<PluginStudioRoute services={appServices} />}
          />
          {/* Fase 1: alias legacy — #/crm sigue funcionando, canónica es #/studio */}
          <Route path="/crm" element={<StudioRoute services={appServices} />} />
          <Route
            path="/savia-request"
            element={<SaviaRequestRoute services={appServices} />}
          />
          <Route
            path="/savia-flows"
            element={
              <Suspense fallback={<RouteLoading />}>
                <FlowsRoute services={appServices} />
              </Suspense>
            }
          />
          <Route
            path="/savia-request/shared"
            element={
              <SharedRequestConnector.Route
                pageProps={{ client: appServices.apiClient }}
                fallback={<RouteLoading />}
              />
            }
          />
          <Route
            path="/savia-request/docs"
            element={<SaviaRequestRoute docs services={appServices} />}
          />
          <Route
            path="/sample-request-quotes/*"
            element={<Navigate replace to="/savia-request" />}
          />
          <Route
            path="/crm-connections"
            element={<Navigate replace to="/my-integrations" />}
          />
          <Route
            path="/my-integrations"
            element={<PersonalIntegrationsRoute services={appServices} />}
          />
          <Route
            path="/notifications"
            element={
              <NotificationInboxPage.Route
                pageProps={{}}
                fallback={<RouteLoading />}
              />
            }
          />
          <Route
            path="/provider-credentials"
            element={<Navigate to="/savia-request" replace />}
          />
          <Route
            path="/account"
            element={
              <AccountRoute
                services={appServices}
                apiUrl={
                  import.meta.env.VITE_SAVIA_API_URL ?? window.location.origin
                }
              />
            }
          />
          <Route
            path="/service-credentials"
            element={<ServiceCredentialsRoute services={appServices} />}
          />
          <Route
            path="/assistant-configuration"
            element={<Navigate to="/service-credentials" replace />}
          />
        </CustomRoutes>
      </Admin>
    </>
  );
}

function BetterAuthCallback({
  services,
  onComplete,
}: {
  services: AppServices;
  onComplete(result: CallbackResult): void;
}) {
  const translate = useTranslate();
  const tLoading = useMessages(loadingMessages);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const previousTheme = root.getAttribute("data-color-theme");
    root.setAttribute("data-color-theme", "emerald");

    return () => {
      if (previousTheme === null) {
        root.removeAttribute("data-color-theme");
      } else {
        root.setAttribute("data-color-theme", previousTheme);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;

    void services.authSession.handleCallback().then(
      (result) => {
        if (active) {
          onComplete(result ?? {});
        }
      },
      (exception: unknown) => {
        if (!active) return;
        setError(
          exception instanceof Error
            ? exception
            : new Error(
                translate("savia.auth.signInFailedDetails", {
                  _: "No fue posible completar el inicio de sesión.",
                }),
              ),
        );
      },
    );

    return () => {
      active = false;
    };
  }, [onComplete, services, translate]);

  if (!error) return <PwaSplash recoveryHref={getAdminAuthorizeUrl()} />;

  return (
    <main className="flex min-h-svh items-center justify-center bg-secondary p-6 text-foreground">
      <section className="w-full max-w-md rounded-xl border bg-card p-7 shadow-sm">
        <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Building2 className="size-5" />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">
          {translate("savia.auth.signInFailed", {
            _: "No pudimos iniciar sesión",
          })}
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {error.message}
        </p>
        {error instanceof OAuthCallbackError ? (
          <Button asChild className="mt-6 w-full">
            <a href={error.retryHref}>{tLoading("signInAgain")}</a>
          </Button>
        ) : (
          <Button
            className="mt-6 w-full"
            onClick={() => window.location.replace(window.location.origin)}
          >
            {translate("savia.auth.returnHome", {
              _: "Volver al inicio",
            })}
          </Button>
        )}
      </section>
    </main>
  );
}
