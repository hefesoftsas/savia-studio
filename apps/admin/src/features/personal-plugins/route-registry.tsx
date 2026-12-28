import { useMessages } from "@/i18n/core";
import { useOfficeAvailability } from "@/features/office-settings/office-availability";
import { officeAccessMessages } from "@/features/office-suite/office-access-messages";
import { Suspense, useState, type ComponentType, type ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { Button } from "@/components/ui/button";
import { Link, Navigate, Route, useLocation } from "react-router-dom";
import { useCanAccess } from "ra-core";
import type { AppServices } from "@/app-services";
import { RouteLoading } from "@/components/admin/route-loading";
import { preloadablePage } from "@/preloadable-page";
import { StudioPage } from "@/route-pages";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { WorkspaceOptionLoadError } from "@/features/workspace-options/workspace-option-load-error";
import { loadWorkspaceModule } from "./module-loader";
import {
  screens,
  workspaceScreenVisible,
  workspaceScreenVersion,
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
  const t = useMessages(officeAccessMessages);
  const { search } = useLocation();
  const version = workspaceScreenVersion(
    screen,
    availability?.data ?? availability?.lastConfirmedData,
    search,
    window.location.hostname,
  );
  const { id } = catalog[screen];
  const isRoute = "services" in props;
  const key = JSON.stringify([id, version, slot, isRoute]);
  const [, retry] = useState(0);
  let Component = slots.get(key);
  if (!Component) {
    const page = preloadablePage(async () => {
      const exported = (await loadWorkspaceModule({ id, version }))[slot];
      if (typeof exported !== "function")
        throw new Error("Missing workspace module export");
      return { default: exported as ComponentType<SlotProps> };
    });
    // Commit the screen when the verified module resolves. Sidebar slots
    // keep the menu item's own Suspense fallback and navigation affordance.
    Component = isRoute ? page.withLoading(RouteLoading) : page;
    slots.set(key, Component);
  }
  return (
    <ErrorBoundary
      key={key}
      onReset={() => {
        slots.delete(key);
        retry((n) => n + 1);
      }}
      fallbackRender={({ resetErrorBoundary }) =>
        screen === "office-suite" ? (
          <WorkspaceOptionLoadError
            message={t("Could not open Office. Retry to reload this page.")}
            retry={() => window.location.reload()}
          />
        ) : (
          <WorkspaceOptionLoadError retry={resetErrorBoundary} />
        )
      }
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
function OfficeSuiteAccess({ children }: { children: React.ReactNode }) {
  const policy = useOfficeAvailability();
  const t = useMessages(officeAccessMessages);
  if (policy.loading) return <RouteLoading />;
  if (!policy.enabled)
    return (
      <main className="mx-auto max-w-2xl py-8" role="status">
        <h1 className="text-xl font-semibold">{t("Office suite")}</h1>
        <p className="mt-2 text-muted-foreground">
          {t(
            policy.error
              ? "Could not check office availability. Reload to retry."
              : "Office suite is disabled for this tenant.",
          )}
        </p>
      </main>
    );
  return children;
}

const TaskWorkspace = StudioPage.withLoading(RouteLoading);

function DayNavigation({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  const { canAccess, isPending } = useCanAccess({
    resource: "studio",
    action: "list",
  });
  const { search } = useLocation();
  const t = useMessages(studioWorkspaceMessages);
  const params = new URLSearchParams(search);
  const tasks = params.get("view") === "day-tasks";
  if (tasks && isPending) return <RouteLoading />;
  const target = new URLSearchParams({ view: "day-tasks" });
  if (params.has("tenantId")) target.set("tenantId", params.get("tenantId")!);
  return (
    <>
      {/* Keep the agenda at the same position while permissions resolve.
          Inserting a sibling before it would remount the board and its forms. */}
      {canAccess && (
        <nav
          className="mx-1 mt-3 flex shrink-0 gap-1 max-md:rounded-xl max-md:bg-muted/60 max-md:p-1 max-md:[&>a]:flex-1 max-md:[&>a[aria-current]]:bg-background max-md:[&>a[aria-current]]:shadow-xs md:mx-0 md:px-4"
          aria-label={t("Mi día")}
        >
          <Button size="sm" variant={!tasks ? "secondary" : "ghost"} asChild>
            <Link aria-current={!tasks ? "page" : undefined} to="/my-day">
              {t("Agenda")}
            </Link>
          </Button>
          <Button size="sm" variant={tasks ? "secondary" : "ghost"} asChild>
            <Link
              aria-current={tasks ? "page" : undefined}
              to={"/my-day?" + target}
            >
              {t("Tareas")}
            </Link>
          </Button>
        </nav>
      )}
      {tasks && canAccess ? (
        <Suspense fallback={<RouteLoading />}>
          <TaskWorkspace services={services} />
        </Suspense>
      ) : (
        children
      )}
    </>
  );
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
  if (screen === "my-day")
    return <DayNavigation services={services}>{content}</DayNavigation>;
  if (screen === "office-suite")
    return <OfficeSuiteAccess>{content}</OfficeSuiteAccess>;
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
