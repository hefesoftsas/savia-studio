import { useEffect } from "react";
import { useCanAccess } from "ra-core";
import type { AppServices } from "@/app-services";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { RouteLoading } from "@/components/admin/route-loading";
import { listStudioTenants } from "@/features/studio/studio-tenants";
import { SaviaFlowsPage } from "@/route-pages";
import { isSaviaFlowsDisabled } from "./availability";

const Host = SaviaFlowsPage.withLoading(RouteLoading);

export function FlowsRoute({ services }: { services: AppServices }) {
  const paused = useSessionReadsPaused();
  const { canAccess, isPending } = useCanAccess({
    resource: "savia-flows",
    action: "list",
  });
  // The host joins the session-scoped catalog read when its code arrives.
  // It still owns access checks, error handling, tenant selection and the frame.
  useEffect(() => {
    if (paused || isPending || !canAccess || isSaviaFlowsDisabled()) return;
    void listStudioTenants(services).catch(() => undefined);
  }, [paused, isPending, canAccess, services]);
  return <Host services={services} />;
}
