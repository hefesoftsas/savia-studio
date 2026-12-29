import { lazy, Suspense, useEffect, useState } from "react";
import { BookingPage } from "./booking-page";
import { WorkspaceOptionLoadError } from "@/features/workspace-options/workspace-option-load-error";
import { Navigate, useLocation } from "react-router-dom";
import { readBookingRouteQuery } from "@savia/tenant-host/bookings-route";
import type { AppServices } from "@/app-services";
import { RouteLoading } from "@/components/admin/route-loading";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { useMessages } from "@/i18n/core";
import { bookingMessages } from "@/features/bookings/booking-messages";
import { allowsBookingWorkspaceSelection } from "@/features/bookings/booking-organization-link";
import { BookingSignInRecovery } from "@/features/bookings/booking-sign-in-recovery";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
const BookingWorkspacePicker = lazy(async () => ({
  default: (await import("./booking-workspace-picker")).BookingWorkspacePicker,
}));

export function BookingRoute({ services }: { services: AppServices }) {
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
    !tenant.isDedicated && allowsBookingWorkspaceSelection(hostname);
  const tenantId =
    tenant.id ??
    (allowSameOriginSelection
      ? readBookingRouteQuery(new URLSearchParams(search)).tenantId
      : null);
  if (tenantId === null) {
    if (!allowSameOriginSelection)
      return (
        <WorkspaceOptionLoadError retry={tenant.retry ?? availability?.retry} />
      );
    return availability?.data ? (
      <Suspense fallback={<RouteLoading />}>
        <BookingWorkspacePicker
          apiClient={services.apiClient}
          hostname={hostname}
          allowedTenantIds={bookingTenantIds}
        />
      </Suspense>
    ) : (
      <WorkspaceOptionLoadError retry={availability?.retry} />
    );
  }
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
