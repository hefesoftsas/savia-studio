import { createContext, useContext, type PropsWithChildren } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApiClient } from "@/api/api-client";
import type { paths } from "@/api/generated/openapi";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";

type AvailabilityResponse =
  paths["/v1/workspace-options"]["get"]["responses"][200]["content"]["application/json"];

export const workspaceOptionAvailabilityKey = [
  "workspace-options",
  "availability",
] as const;

type WorkspaceOptionAvailability = {
  data?: AvailabilityResponse["data"];
  loading: boolean;
  retry?: () => void;
};
const AvailabilityContext = createContext<WorkspaceOptionAvailability | null>(
  null,
);

export function useWorkspaceOptionAvailability() {
  return useContext(AvailabilityContext);
}

export function WorkspaceOptionAvailabilityProvider({
  apiClient,
  children,
}: PropsWithChildren<{ apiClient: ApiClient }>) {
  const tenant = useCurrentTenant();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const tenantId = tenant.id;
  const query = useQuery({
    queryKey: [...workspaceOptionAvailabilityKey, generation, tenantId],
    enabled: !paused && (!tenant.isDedicated || tenantId !== null),
    subscribed: !paused,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<AvailabilityResponse>(
        tenantId === null
          ? "/v1/workspace-options"
          : `/v1/workspace-options?tenantId=${tenantId}`,
        { signal },
      );
      if (
        !Array.isArray(data?.bookingTenantIds) ||
        typeof data.pages !== "boolean" ||
        typeof data["companion-recordings"] !== "boolean"
      )
        throw new Error("Invalid workspace option availability");
      return data;
    },
  });
  const ready = !paused && (!tenant.isDedicated || tenantId !== null);
  return (
    <AvailabilityContext.Provider
      value={{
        data: ready && !query.isError ? query.data : undefined,
        loading: paused || tenant.isLoading || (ready && query.isPending),
        retry:
          ready && query.isError ? () => void query.refetch() : tenant.retry,
      }}
    >
      {children}
    </AvailabilityContext.Provider>
  );
}
