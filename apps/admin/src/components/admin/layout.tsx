import { useRouteIntent } from "@/use-route-intent";
import { useLogoutPending } from "@/auth/logout-progress";
import { LogoutTransition } from "./logout-transition";
import { TenantScopeBoundary } from "@/features/tenants/tenant-scope-boundary";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { usePlatformConsole } from "@/features/tenants/platform-console";
import { BrandingRealtimeSync } from "@/realtime/branding-realtime";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { notifyStudioTenantsChanged } from "@/api/tenant-workspaces-client";
import { PwaInstallBanner } from "@/pwa/pwa-install-banner";
import { CookieConsentBanner } from "@/consent/cookie-consent-banner";
import { hasCookieConsent } from "@/consent/cookie-consent-storage";
import type { ErrorInfo } from "react";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { bookingOrganizationPickerHref } from "@/features/bookings/booking-organization-link";
import { BookingSignInRecovery } from "@/features/bookings/booking-sign-in-recovery";
import { isSaviaFlowsDisabled } from "@/features/savia-flows/availability";
import { cn } from "@/lib/utils";
import { useWorkspaceViewport } from "@/hooks/use-workspace-viewport";
import { useMessages } from "@/i18n/core";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { useTenantBranding } from "@/features/tenant-branding/tenant-branding-provider";
import { useWorkspaceHome } from "@/features/personal-plugins/use-workspace-home";
import type { CoreLayoutProps } from "ra-core";
import { useTranslate } from "ra-core";
import { ErrorBoundary } from "react-error-boundary";
import {
  Link,
  matchPath,
  NavLink,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router-dom";
import { useRegisterScreenContext } from "@/features/assistant/active-screen-context";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";
import { ScreenGuide } from "@/components/tour/guided-tour";
import { AssistantBar } from "@/features/assistant/assistant-bar";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Notification } from "@/components/admin/notification";
import { AppSidebar } from "@/components/admin/app-sidebar";
import { WebMcpBridge } from "@/features/webmcp/bridge";
import { Error } from "@/components/admin/error";
import { ImpersonationBanner } from "@/components/admin/impersonation-banner";
import { Loading } from "@/components/admin/loading";
import { RequestBoundary } from "@/features/savia-request/request-boundary";
import { NotificationBell } from "@/features/notifications/notification-bell";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Sun,
  ExternalLink,
  Menu,
  User,
} from "lucide-react";
import { hostedPlatformHostname } from "@/features/tenants/tenant-workspace-url";
import { platformConsoleHome } from "@/features/tenants/platform-console";

function GlobalHistoryNav({ moduleNavigation }: { moduleNavigation: boolean }) {
  const home = useWorkspaceHome();
  const translate = useTranslate();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const backStack = useRef<string[]>([]);
  const forwardStack = useRef<string[]>([]);
  const skipHistorySync = useRef(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const route = location.pathname + location.search + location.hash;

  const syncControls = () => {
    setCanGoBack(backStack.current.length > 1);
    setCanGoForward(forwardStack.current.length > 0);
  };

  useEffect(() => {
    if (skipHistorySync.current) {
      skipHistorySync.current = false;
      return;
    }

    const back = backStack.current;
    if (!back.length) {
      backStack.current = [route];
    } else if (back.at(-1) !== route) {
      const previousIndex = back.lastIndexOf(route);
      if (navigationType === "POP") {
        backStack.current =
          previousIndex >= 0 ? back.slice(0, previousIndex + 1) : [route];
        forwardStack.current = [];
      } else {
        forwardStack.current = [];
        backStack.current = [...back, route];
      }
    }
    syncControls();
  }, [navigationType, route]);

  const goBack = () => {
    if (backStack.current.length <= 1) return;
    const current = backStack.current.pop();
    if (!current) return;
    forwardStack.current.push(current);
    const previous = backStack.current.at(-1);
    if (!previous) return;
    skipHistorySync.current = true;
    syncControls();
    navigate(previous);
  };

  const goForward = () => {
    const next = forwardStack.current.pop();
    if (!next) return;
    backStack.current.push(next);
    skipHistorySync.current = true;
    syncControls();
    navigate(next);
  };

  if (moduleNavigation) {
    return (
      <Button asChild variant="ghost" className="h-11 px-3 sm:h-8">
        <Link to={home}>
          <ArrowLeft aria-hidden="true" size={17} />
          {translate("savia.layout.backToSavia")}
        </Link>
      </Button>
    );
  }

  return (
    <div className="workspace-history flex items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 sm:size-8"
        aria-label={translate("savia.layout.back")}
        title={
          canGoBack
            ? translate("savia.layout.back")
            : translate("savia.layout.noPreviousScreen")
        }
        disabled={!canGoBack}
        onClick={goBack}
      >
        <ArrowLeft aria-hidden="true" size={17} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 sm:size-8"
        aria-label={translate("savia.layout.forward")}
        title={
          canGoForward
            ? translate("savia.layout.forward")
            : translate("savia.layout.noNextScreen")
        }
        disabled={!canGoForward}
        onClick={goForward}
      >
        <ArrowRight aria-hidden="true" size={17} />
      </Button>
    </div>
  );
}

/**
 * The main application layout with sidebar, header, and content area.
 *
 * Renders the app structure with a collapsible sidebar, header with breadcrumb navigation,
 * theme toggle, user menu, and main content area. Includes error boundary and loading states.
 *
 * @see {@link https://marmelab.com/shadcn-admin-kit/docs/layout/ Layout documentation}
 */
function LayoutSidebarTrigger() {
  const translate = useTranslate();
  const label = translate("savia.layout.toggleSidebar");
  return (
    <SidebarTrigger
      aria-label={label}
      className="size-11 sm:size-8"
      title={label}
    />
  );
}

function WorkspaceHome() {
  const t = useMessages(shellUiMessages);
  const home = useWorkspaceHome();
  const showDay = home === "/my-day";
  const Icon = showDay ? Sun : User;
  return (
    <NavLink to={home}>
      <Icon aria-hidden="true" />
      {t(showDay ? "My day" : "Account")}
    </NavLink>
  );
}

function WorkspaceHeader({
  moduleNavigation,
  platformConsole,
  workspaceName,
}: {
  moduleNavigation: boolean;
  platformConsole: boolean;
  workspaceName?: string;
}) {
  const { pathname, search } = useLocation();
  const t = useMessages(shellUiMessages);
  const { branding } = useTenantBranding();
  const viewport = useWorkspaceViewport();
  const workspaceNavigation = !platformConsole && !moduleNavigation;
  const bottomNavigation = viewport === "phone" && workspaceNavigation;
  const compactNavigation = viewport !== "desktop" && workspaceNavigation;
  const brandName = branding?.displayName ?? workspaceName ?? "Savia";
  return (
    <div className={bottomNavigation ? "contents" : "workspace-chrome"}>
      <header className="workspace-header">
        {!moduleNavigation && !compactNavigation && <LayoutSidebarTrigger />}
        <GlobalHistoryNav moduleNavigation={moduleNavigation} />
        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          <div id="breadcrumb" className="min-w-0 max-w-full empty:hidden" />
          {compactNavigation && (
            <div className="workspace-identity">
              <img
                src={branding?.logoUrl ?? "/favicon-32-v3.png"}
                alt=""
                className="size-6 shrink-0 rounded-md object-contain"
              />
              <span className="truncate">{brandName}</span>
            </div>
          )}
        </div>
        <div
          id="header-actions"
          className="flex min-w-0 shrink-0 items-center gap-1"
        >
          {pathname !== "/roles" && (
            <ScreenGuide
              key={pathname + search}
              pathname={pathname}
              search={search}
            />
          )}
        </div>
      </header>
      {!platformConsole && (
        <div
          className={
            bottomNavigation
              ? "workspace-navigation"
              : "flex items-center gap-1"
          }
          role={bottomNavigation ? "navigation" : undefined}
          aria-label={bottomNavigation ? t("Workspace navigation") : undefined}
        >
          {bottomNavigation && (
            <>
              <SidebarTrigger aria-label={t("Menu")}>
                <Menu aria-hidden="true" />
                {t("Menu")}
              </SidebarTrigger>
              <WorkspaceHome />
            </>
          )}
          <NotificationBell mobileNavigation={bottomNavigation} />
          <AssistantBar mobileNavigation={bottomNavigation} />
        </div>
      )}
    </div>
  );
}

function TenantAdministrationBar({
  tenant,
}: {
  tenant: ReturnType<typeof useCurrentTenant>;
}) {
  const translate = useTranslate();
  const platformHostname =
    tenant.isDedicated && tenant.isPlatformAdmin
      ? hostedPlatformHostname(window.location.hostname)
      : undefined;
  if (!platformHostname) return null;

  const tenantResolved =
    tenant.scopeStatus === "resolved" &&
    tenant.kind === "commercial" &&
    typeof tenant.id === "number" &&
    Number.isSafeInteger(tenant.id) &&
    tenant.id > 0;
  const tenantLabel = tenantResolved
    ? tenant.name
    : tenant.scopeStatus === "loading"
      ? translate("savia.layout.tenantResolving")
      : translate("savia.layout.tenantUnavailable");

  return (
    <section
      aria-label={translate("savia.layout.tenantAdministration")}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-muted/40 px-4 py-2.5"
      role="region"
    >
      <div aria-live="polite" className="flex min-w-0 items-center gap-2.5">
        <Building2
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="text-sm text-muted-foreground">
          {translate("savia.layout.tenantLabel")}
        </span>
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {tenantLabel}
        </span>
      </div>
      <Button asChild className="h-10 shrink-0 sm:h-8" variant="outline">
        <a href={`https://${platformHostname}/#${platformConsoleHome}`}>
          <ExternalLink aria-hidden="true" />
          {translate("savia.layout.backToPlatform")}
        </a>
      </Button>
    </section>
  );
}

function RouteScreenContextSync() {
  const { pathname } = useLocation();

  const screenContext = useMemo(() => {
    if (pathname.startsWith("/studio") || pathname.startsWith("/crm")) {
      return {
        route: pathname,
        entityType: "Studio",
        summary: "Studio Builder and Collections workspace",
      };
    }
    if (pathname.startsWith("/my-day")) {
      return {
        route: pathname,
        entityType: "My Day",
        summary: "Daily operational overview and assigned tasks",
      };
    }
    if (pathname.startsWith("/bookings")) {
      return {
        route: pathname,
        entityType: "Bookings",
        summary: "Appointment booking configuration and schedule",
      };
    }
    if (pathname.startsWith("/my-integrations")) {
      return {
        route: pathname,
        entityType: "Integrations",
        summary: "Personal integrations and virtual employees",
      };
    }
    if (pathname.startsWith("/service-credentials")) {
      return {
        route: pathname,
        entityType: "Settings",
        summary: "Service credentials and assistant configuration",
      };
    }
    if (pathname.startsWith("/companion-recordings")) {
      return {
        route: pathname,
        entityType: "Companion",
        summary: "Companion audio recordings and transcription review",
      };
    }
    if (pathname.startsWith("/users")) {
      return {
        route: pathname,
        entityType: "Access",
        summary: "User directory and role management",
      };
    }
    if (pathname.startsWith("/tenants")) {
      return {
        route: pathname,
        entityType: "Tenants",
        summary: "Tenant management and workspace administration",
      };
    }
    if (pathname && pathname !== "/") {
      return {
        route: pathname,
        summary: `Screen ${pathname}`,
      };
    }
    return null;
  }, [pathname]);

  useRegisterScreenContext(screenContext);
  return null;
}

export const Layout = (props: CoreLayoutProps) => {
  const { pathname, search } = useLocation();
  const platformConsole = usePlatformConsole();
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [pathname]);
  const hasModuleNavigation =
    !platformConsole &&
    !isSaviaFlowsDisabled() &&
    (pathname === "/savia-flows" || pathname.startsWith("/savia-flows/"));
  const closingSession = useLogoutPending();
  const queryClient = useOptionalAppServices()?.queryClient;
  useRealtimeRefresh({
    topics: ["account"],
    enabled: !closingSession,
    accepts: (event) => event.collection === "security",
    refresh: () => {
      notifyStudioTenantsChanged();
      return queryClient?.invalidateQueries({
        queryKey: ["auth", "canAccess"],
      });
    },
  });
  const tenant = useCurrentTenant();
  const t = useMessages(shellUiMessages);
  const routeIntent = useRouteIntent(closingSession);
  const viewingBookings = matchPath("/bookings", pathname) !== null;
  const organizationPickerHref =
    tenant.scopeStatus === "error" && viewingBookings
      ? bookingOrganizationPickerHref(
          window.location.hostname,
          search,
          !tenant.isDedicated,
        )
      : undefined;
  const [errorInfo, setErrorInfo] = useState<ErrorInfo | undefined>(undefined);
  const [cookieConsentDecided, setCookieConsentDecided] =
    useState(hasCookieConsent);
  const handleError = (_: unknown, info: ErrorInfo) => {
    setErrorInfo(info);
  };
  return (
    <>
      <RouteScreenContextSync />
      {!closingSession && <div hidden inert data-flows-dashboard-cache="" />}
      <SidebarProvider
        {...routeIntent}
        controlsEnabled={!hasModuleNavigation}
        inert={closingSession}
        aria-busy={closingSession}
      >
        <BrandingRealtimeSync />
        <RequestBoundary>
          <button
            type="button"
            data-skip-to-content=""
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground focus:shadow-md"
            onClick={() => content.current?.focus({ preventScroll: true })}
          >
            {t("Skip to content")}
          </button>
          {hasModuleNavigation ? (
            <WebMcpBridge tenant={tenant} />
          ) : (
            <AppSidebar />
          )}
          <main
            data-workspace=""
            className={cn(
              // The sidebar gap already animates. Fill the remaining space
              // immediately when switching between the rail and the sidebar.
              "group/workspace min-w-0 max-w-full flex-1 overflow-x-hidden",
              "flex h-svh flex-col",
              "group-data-[scroll-locked=1]/body:h-full",
              "has-[main.fixed-main]:group-data-[scroll-locked=1]/body:h-svh",
            )}
          >
            <div id="deployment-notice" className="shrink-0" />
            <ImpersonationBanner />
            <WorkspaceHeader
              moduleNavigation={hasModuleNavigation}
              platformConsole={platformConsole}
              workspaceName={
                tenant.isDedicated && tenant.scopeStatus === "resolved"
                  ? tenant.name
                  : undefined
              }
            />
            <TenantAdministrationBar tenant={tenant} />
            <ErrorBoundary
              onError={handleError}
              fallbackRender={({ error, resetErrorBoundary }) => (
                <Error
                  error={error}
                  errorInfo={errorInfo}
                  resetErrorBoundary={resetErrorBoundary}
                />
              )}
            >
              <Suspense fallback={<Loading />}>
                <div
                  ref={content}
                  tabIndex={-1}
                  data-tour-content=""
                  className={cn(
                    "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    !hasModuleNavigation && "px-3 pb-6 sm:px-4",
                  )}
                >
                  {viewingBookings && tenant.requiresSignIn ? (
                    <BookingSignInRecovery className="p-6" />
                  ) : (
                    <TenantScopeBoundary
                      status={tenant.scopeStatus}
                      retry={tenant.retry}
                      organizationPickerHref={organizationPickerHref}
                    >
                      {props.children}
                    </TenantScopeBoundary>
                  )}
                </div>
              </Suspense>
            </ErrorBoundary>
            <CookieConsentBanner
              onDecision={() => setCookieConsentDecided(true)}
            />
            <PwaInstallBanner deferred={!cookieConsentDecided} />
          </main>
        </RequestBoundary>
        <Notification />
      </SidebarProvider>
      {closingSession && <LogoutTransition />}
    </>
  );
};
