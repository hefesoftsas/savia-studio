import { lazy, Suspense } from "react";
import { browserModelContext } from "./model-context";
import type { SidebarNavigationItem } from "@/components/admin/sidebar-navigation";
import type { CurrentTenantInfo } from "@/features/tenants/use-current-tenant";

export type NavigationInfo = {
  tenant: CurrentTenantInfo;
  studioTenantId?: number;
  canUseStudio?: boolean;
  items?: Readonly<Partial<Record<string, SidebarNavigationItem>>>;
  hidden?: readonly string[];
};

// Keep the shell independent of the experimental API, including when an
// optional chunk cannot load during a release or offline navigation.
const WorkspaceTools = lazy(() =>
  import("./workspace").catch(() => ({ default: () => <></> })),
);

export function WebMcpBridge(props: NavigationInfo) {
  const context = browserModelContext();
  if (!context || (props.tenant.isDedicated && props.tenant.id === null))
    return null;
  return (
    <Suspense fallback={null}>
      <WorkspaceTools {...props} context={context} />
    </Suspense>
  );
}
