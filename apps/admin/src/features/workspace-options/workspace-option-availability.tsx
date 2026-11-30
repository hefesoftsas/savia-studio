import { createContext, useContext, type PropsWithChildren } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import type { paths } from "@/api/generated/openapi";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useSessionGeneration } from "@/auth/session-scope";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { isOfflineError } from "@/offline/offline-error";
import { isReadAuthenticationRequired } from "@/queries/read-state";

type AvailabilityResponse =
  paths["/v1/workspace-options"]["get"]["responses"][200]["content"]["application/json"];

export const workspaceOptionAvailabilityKey = [
  "workspace-options",
  "availability",
] as const;

type WorkspaceOptionAvailability = {
  data?: AvailabilityResponse["data"];
  lastConfirmedData?: AvailabilityResponse["data"];
  loading: boolean;
  requiresSignIn: boolean;
  retry?: () => void;
};
const AvailabilityContext = createContext<WorkspaceOptionAvailability | null>(
  null,
);

export function useWorkspaceOptionAvailability() {
  return useContext(AvailabilityContext);
}

export function isTemporaryOptionsError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return isOfflineError(error);
  return (
    error.status >= 500 ||
    error.status === 408 ||
    error.status === 429 ||
    (error.status === 0 && error.code === "REQUEST_TIMEOUT")
  );
}

export function WorkspaceOptionAvailabilityProvider({
  apiClient,
  enabled = true,
  children,
}: PropsWithChildren<{ apiClient: ApiClient; enabled?: boolean }>) {
  const tenant = useCurrentTenant();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const tenantId = tenant.id;
  const ready =
    enabled && !paused && (!tenant.isDedicated || tenantId !== null);
  const query = useQuery({
    queryKey: [...workspaceOptionAvailabilityKey, generation, tenantId],
    enabled: ready,
    subscribed: enabled && !paused,
    refetchOnWindowFocus: "always",
    meta: {
      discardOnError: (error: unknown) => !isTemporaryOptionsError(error),
    },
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
  return (
    <AvailabilityContext.Provider
      value={{
        data: ready && !query.isError ? query.data : undefined,
        lastConfirmedData:
          ready && isTemporaryOptionsError(query.error)
            ? query.data
            : undefined,
        loading: paused || tenant.isLoading || (ready && query.isPending),
        requiresSignIn: ready && isReadAuthenticationRequired(query.error),
        retry:
          ready && query.isError ? () => void query.refetch() : tenant.retry,
      }}
    >
      {children}
    </AvailabilityContext.Provider>
  );
}
