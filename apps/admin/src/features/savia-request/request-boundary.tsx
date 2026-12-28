import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import { useLocation } from "react-router-dom";
import { RouteLoading } from "@/components/admin/route-loading";
import { isSaviaRequestPath } from "./savia-request-route";

const WorkspaceProvider = lazy(async () => ({
  default: (await import("./savia-request-provider")).SaviaRequestProvider,
}));

// After the first visit keep the provider mounted across navigation. It owns
// unsaved changes, permission revocation and per-session workspace snapshots.
export function RequestBoundary({ children }: PropsWithChildren) {
  const { pathname } = useLocation();
  const requested = isSaviaRequestPath(pathname);
  const [visited, setVisited] = useState(requested);
  useEffect(() => {
    if (requested) setVisited(true);
  }, [requested]);
  if (!visited && !requested) return children;
  return (
    <Suspense fallback={<RouteLoading />}>
      <WorkspaceProvider>{children}</WorkspaceProvider>
    </Suspense>
  );
}
