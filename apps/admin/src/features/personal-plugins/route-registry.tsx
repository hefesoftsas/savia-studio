import { personalScreenPaths, type PersonalScreen } from "./screens";
import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, useLocation } from "react-router-dom";
import { useCanAccess, useTranslate } from "ra-core";
import { readBookingRouteQuery } from "@savia/tenant-host/bookings-route";
import type { AppServices } from "@/app-services";
import { Button } from "@/components/ui/button";
import { RouteLoading } from "@/components/admin/route-loading";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { workspaceOptionMessages } from "@/features/workspace-options/messages";
import { useMessages } from "@/i18n/core";
import { bookingMessages } from "@/features/bookings/booking-messages";
import { BookingWorkspacePicker } from "@/features/bookings/booking-workspace-picker";
import { isBookingPlatformHost } from "@/features/bookings/booking-organization-link";
import { BookingSignInRecovery } from "@/features/bookings/booking-sign-in-recovery";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
import { getLoadedMyDayPage, loadMyDayPage } from "@/route-modules";

const PagesPage = lazy(() =>
  import("@/features/pages/pages-page").then((module) => ({
    default: module.PagesPage,
  })),
);
const SaveLinkPage = lazy(() =>
  import("@/features/pages/save-link-page").then((module) => ({
    default: module.SaveLinkPage,
  })),
);
const BookingPage = lazy(() =>
  import("@/features/bookings/booking-page").then((module) => ({
    default: module.BookingPage,
  })),
);
const CompanionRecordingsPage = lazy(async () => ({
  default: (await import("@/features/companion/recordings-page"))
    .CompanionRecordingsPage,
}));

function WorkspaceOptionLoadError({
  retry,
  message,
}: {
  retry?: () => void;
  message?: string;
}) {
  const t = useMessages(workspaceOptionMessages);
  return (
    <main className="mx-auto flex max-w-2xl flex-wrap items-center gap-3 py-8">
      <p role="alert" className="text-muted-foreground">
        {message ?? t("Could not load options.")}
      </p>
      {retry && (
        <Button variant="outline" onClick={retry}>
          {t("Retry")}
        </Button>
      )}
    </main>
  );
}

function WorkspaceOptionAccess({
  option,
  children,
}: {
  option: "pages" | "companion-recordings";
  children: React.ReactNode;
}) {
  const availability = useWorkspaceOptionAvailability();
  if (availability?.loading) return <RouteLoading />;
  if (!availability?.data)
    return <WorkspaceOptionLoadError retry={availability?.retry} />;
  if (!availability.data[option]) return <Navigate to="/my-day" replace />;
  return children;
}

function CompanionRecordingsRoute({ services }: { services: AppServices }) {
  const { canAccess, isPending } = useCanAccess({
    resource: "companion-recordings",
    action: "list",
  });
  if (isPending) return <RouteLoading />;
  if (!canAccess) return <Navigate to="/my-day" replace />;
  return (
    <WorkspaceOptionAccess option="companion-recordings">
      <Suspense fallback={<RouteLoading />}>
        <CompanionRecordingsPage services={services} />
      </Suspense>
    </WorkspaceOptionAccess>
  );
}

function MyPagesRoute({ services }: { services: AppServices }) {
  return (
    <WorkspaceOptionAccess option="pages">
      <Suspense fallback={<RouteLoading />}>
        <PagesPage services={services} />
      </Suspense>
    </WorkspaceOptionAccess>
  );
}

function SaveLinkRoute({ services }: { services: AppServices }) {
  return (
    <WorkspaceOptionAccess option="pages">
      <Suspense fallback={<RouteLoading />}>
        <SaveLinkPage services={services} />
      </Suspense>
    </WorkspaceOptionAccess>
  );
}

function MyDayRoute({ services }: { services: AppServices }) {
  const availability = useWorkspaceOptionAvailability();
  const translate = useTranslate();
  const [page, setPage] = useState(getLoadedMyDayPage);
  const [failure, setFailure] = useState<{ error: unknown }>();
  const confirmedAvailability =
    availability?.data ?? availability?.lastConfirmedData;
  useEffect(() => {
    if (
      page ||
      availability?.loading ||
      confirmedAvailability?.["my-day"] === false
    )
      return;
    let current = true;
    void loadMyDayPage().then(
      (module) => {
        if (current) setPage(module);
      },
      (error: unknown) => {
        if (current) setFailure({ error });
      },
    );
    return () => {
      current = false;
    };
  }, [availability?.loading, confirmedAvailability, page]);

  if (availability?.loading) return <RouteLoading />;
  if (confirmedAvailability?.["my-day"] === false)
    return <Navigate to="/account" replace />;
  if (failure) throw failure.error;
  if (page) return <page.MyDayPage services={services} />;
  return (
    <RouteLoading
      label={translate("savia.routes.loadingMyDay", {
        _: "Cargando Mi día…",
      })}
    />
  );
}

function BookingRoute({ services }: { services: AppServices }) {
  const readsPaused = useSessionReadsPaused();
  const sessionGeneration = useSessionGeneration();
  const tenant = useCurrentTenant();
  const { search } = useLocation();
  const hostname = window.location.hostname;
  const availability = useWorkspaceOptionAvailability();
  if (readsPaused) return null;
  if (tenant.isLoading || availability?.loading) return <RouteLoading />;
  if (availability?.requiresSignIn)
    return <BookingSignInRecovery className="p-6" />;
  const options = availability?.data ?? availability?.lastConfirmedData;
  if (!options) return <WorkspaceOptionLoadError retry={availability?.retry} />;
  const { bookingTenantIds } = options;
  const allowSameOriginSelection =
    !tenant.isDedicated && !isBookingPlatformHost(hostname);
  const tenantId =
    tenant.id ??
    (allowSameOriginSelection
      ? readBookingRouteQuery(new URLSearchParams(search)).tenantId
      : null);
  if (tenantId === null)
    return availability?.data ? (
      <BookingWorkspacePicker
        apiClient={services.apiClient}
        hostname={hostname}
        allowedTenantIds={bookingTenantIds}
      />
    ) : (
      <WorkspaceOptionLoadError retry={availability?.retry} />
    );
  if (!bookingTenantIds.includes(tenantId))
    return availability?.data ? (
      <Navigate to="/my-day" replace />
    ) : (
      <WorkspaceOptionLoadError retry={availability?.retry} />
    );
  return (
    <BookingRouteContent
      key={`${sessionGeneration}:${tenantId}`}
      confirmed={Boolean(availability?.data)}
      retry={availability?.retry}
    >
      <Suspense fallback={<RouteLoading variant="cards" />}>
        <BookingPage
          services={services}
          tenantId={tenantId}
          allowSameOriginSelection={allowSameOriginSelection}
        />
      </Suspense>
    </BookingRouteContent>
  );
}

function BookingRouteContent({
  confirmed,
  retry,
  children,
}: {
  confirmed: boolean;
  retry?: () => void;
  children: React.ReactNode;
}) {
  const t = useMessages(bookingMessages);
  const [opened, setOpened] = useState(confirmed);
  useEffect(() => {
    if (confirmed) setOpened(true);
  }, [confirmed]);
  return (
    <>
      {!confirmed && (
        <WorkspaceOptionLoadError
          retry={retry}
          message={
            opened
              ? t("Booking changes are kept while you retry the access check.")
              : undefined
          }
        />
      )}
      {(confirmed || opened) && (
        <div
          className={confirmed ? "contents" : undefined}
          hidden={!confirmed}
          inert={!confirmed}
        >
          {children}
        </div>
      )}
    </>
  );
}

type PersonalRoute = {
  path: string;
  render: (services: AppServices) => React.ReactNode;
};

export const personalPluginRegistry: ReadonlyArray<{
  id: `custom.personal-${PersonalScreen}`;
  routes: ReadonlyArray<PersonalRoute>;
}> = [
  {
    id: "custom.personal-companion-recordings",
    routes: [
      {
        path: personalScreenPaths["companion-recordings"],
        render: (services) => <CompanionRecordingsRoute services={services} />,
      },
    ],
  },
  {
    id: "custom.personal-pages",
    routes: [
      {
        path: `${personalScreenPaths.pages}/:pageId?`,
        render: (services) => <MyPagesRoute services={services} />,
      },
      {
        path: "/save-link",
        render: (services) => <SaveLinkRoute services={services} />,
      },
    ],
  },
  {
    id: "custom.personal-my-day",
    routes: [
      {
        path: personalScreenPaths["my-day"],
        render: (services) => <MyDayRoute services={services} />,
      },
    ],
  },
  {
    id: "custom.personal-bookings",
    routes: [
      {
        path: personalScreenPaths["bookings"],
        render: (services) => <BookingRoute services={services} />,
      },
    ],
  },
];

export function getPersonalPluginRoutes(services: AppServices) {
  return personalPluginRegistry.flatMap((plugin) =>
    plugin.routes.map((route) => (
      <Route
        key={`${plugin.id}:${route.path}`}
        path={route.path}
        element={route.render(services)}
      />
    )),
  );
}
