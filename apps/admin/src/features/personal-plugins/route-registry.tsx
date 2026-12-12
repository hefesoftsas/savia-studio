import {
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { ErrorBoundary } from "react-error-boundary";
import { Navigate, Route } from "react-router-dom";
import { useCanAccess } from "ra-core";
import type { AppServices } from "@/app-services";
import { RouteLoading } from "@/components/admin/route-loading";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { WorkspaceOptionLoadError } from "@/features/workspace-options/workspace-option-load-error";
import { loadWorkspaceModule } from "./module-loader";
import {
  screens,
  workspaceScreenVisible,
  type PersonalScreen,
} from "./screens";
import { catalog } from "virtual:savia-workspace-modules";

type SlotProps = { services: AppServices } | { onNavigate(): void };
const slots = new Map<string, ComponentType<SlotProps>>();
function WorkspaceSlot({
  screen,
  slot,
  props,
}: {
  screen: PersonalScreen;
  slot: string;
  props: SlotProps;
}) {
  const availability = useWorkspaceOptionAvailability();
  const installed = (availability?.data ?? availability?.lastConfirmedData)
    ?.moduleVersions?.[screen];
  const { id, version: defaultVersion } = catalog[screen];
  // A v1 installation retains its enablement and uses the bundled first release.
  const version = installed ?? defaultVersion;
  const key = JSON.stringify([id, version, slot]);
  const [, retry] = useState(0);
  let Component = slots.get(key);
  if (!Component) {
    Component = lazy(async () => {
      const exported = (await loadWorkspaceModule({ id, version }))[slot];
      if (typeof exported !== "function")
        throw new Error("Missing workspace module export");
      return { default: exported as ComponentType<SlotProps> };
    });
    slots.set(key, Component);
  }
  return (
    <ErrorBoundary
      key={key}
      onReset={() => {
        slots.delete(key);
        retry((n) => n + 1);
      }}
      fallbackRender={({ resetErrorBoundary }) => (
        <WorkspaceOptionLoadError retry={resetErrorBoundary} />
      )}
    >
      <Component {...props} />
    </ErrorBoundary>
  );
}
function Permission({
  resource,
  children,
}: {
  resource: string;
  children: ReactNode;
}) {
  const { canAccess, isPending } = useCanAccess({ resource, action: "list" });
  if (isPending) return <RouteLoading />;
  if (!canAccess) return <Navigate to="/my-day" replace />;
  return children;
}
function WorkspaceRoute({
  screen,
  slot,
  services,
}: {
  screen: PersonalScreen;
  slot: string;
  services: AppServices;
}) {
  const registration = catalog[screen];
  const availability = useWorkspaceOptionAvailability();
  if (availability?.loading) return <RouteLoading />;
  const options = availability?.data;
  // Selection modules handle their own picker, sign-in recovery and drafts.
  if (registration.access === "workspace" && !options)
    return <WorkspaceOptionLoadError retry={availability?.retry} />;
  if (
    registration.access !== "selection" &&
    !workspaceScreenVisible(screen, options, availability?.lastConfirmedData)
  )
    return (
      <Navigate
        to={registration.access === "landing" ? "/account" : "/my-day"}
        replace
      />
    );
  const content = (
    <Suspense fallback={<RouteLoading />}>
      <WorkspaceSlot screen={screen} slot={slot} props={{ services }} />
    </Suspense>
  );
  return registration.resource ? (
    <Permission resource={registration.resource}>{content}</Permission>
  ) : (
    content
  );
}
export function workspaceSidebarSlot(id: string, onNavigate: () => void) {
  if (!Object.hasOwn(catalog, id)) return null;
  const screen = id as PersonalScreen;
  const registration = catalog[screen];
  if (!registration.sidebar) return null;
  return (
    <WorkspaceSlot
      screen={screen}
      slot={registration.sidebar}
      props={{ onNavigate }}
    />
  );
}
export function getPersonalPluginRoutes(services: AppServices) {
  return screens.flatMap((screen) =>
    Object.entries(catalog[screen].routes).map(([path, slot]) => (
      <Route
        key={catalog[screen].id + ":" + path}
        path={path}
        element={
          <WorkspaceRoute screen={screen} slot={slot} services={services} />
        }
      />
    )),
  );
}
