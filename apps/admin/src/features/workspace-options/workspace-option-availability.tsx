import { createContext, useContext, type PropsWithChildren } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePermissions } from "ra-core";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import type { paths } from "@/api/generated/openapi";
import type { AuthPermissions } from "@/auth/auth-session";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { isOfflineError } from "@/offline/offline-error";
import { isReadAuthenticationRequired } from "@/queries/read-state";
import { useRealtimeTopics } from "@/realtime/use-realtime";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";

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

function WorkspaceOptionSettingsSync({
  tenantId,
  schedule,
}: {
  tenantId: number;
  schedule: () => void;
}) {
  useRealtimeTopics({
    topics: ["settings"],
    tenantId,
    onConnected: (reason) => {
      if (reason !== "subscription-change") schedule();
    },
    onEvent: (event) => {
      if (event.collection === "workspace-options") schedule();
    },
  });
  return null;
}

export function WorkspaceOptionAvailabilityProvider({
  apiClient,
  enabled = true,
  takeInitial,
  children,
}: PropsWithChildren<{
  apiClient: ApiClient;
  enabled?: boolean;
  takeInitial?: () => AvailabilityResponse["data"] | undefined;
}>) {
  const tenant = useCurrentTenant();
  const { permissions } = usePermissions<AuthPermissions>();
  const queryClient = useQueryClient();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const tenantId = tenant.id;
  const ready =
    enabled && !paused && (!tenant.isDedicated || tenantId !== null);
  const queryKey = [...workspaceOptionAvailabilityKey, generation, tenantId];
  const query = useQuery({
    queryKey,
    enabled: ready,
    subscribed: enabled && !paused,
    refetchOnWindowFocus: "always",
    meta: {
      discardOnError: (error: unknown) => !isTemporaryOptionsError(error),
    },
    queryFn: async ({ signal }) => {
      if (
        tenantId === null &&
        queryClient.getQueryState(queryKey)?.dataUpdatedAt === 0 &&
        ready &&
        !signal.aborted &&
        generation === getSessionGeneration() &&
        !getSessionReadsPaused()
      ) {
        const initial = takeInitial?.();
        if (initial) return initial;
      }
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
  const memberTenantIds = (permissions?.memberships ?? [])
    .map((membership) => membership.tenantId ?? membership.agencyId)
    .filter(
      (id): id is number =>
        typeof id === "number" && Number.isSafeInteger(id) && id > 0,
    );
  const sharedHostTenantIds = tenant.isPlatformAdmin
    ? [0]
    : [...new Set(memberTenantIds)];
  const settingsTenantIds =
    tenantId === null ? sharedHostTenantIds : [tenantId];
  const refreshAvailability = async () => {
    await queryClient.cancelQueries({ queryKey, exact: true });
    if (generation !== getSessionGeneration() || getSessionReadsPaused())
      return;
    await queryClient.invalidateQueries({ queryKey, exact: true });
  };
  // Every room refreshes the same aggregate query. Share one burst timer
  // and one follow-up read if a hint arrives while the refresh is in flight.
  const { schedule } = useRealtimeRefresh({
    topics: ["account"],
    enabled: ready,
    refreshScope: String(tenantId),
    refreshOnInitialConnect: true,
    accepts: (event) => event.collection === "security",
    refresh: refreshAvailability,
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
      {ready &&
        settingsTenantIds.map((id) => (
          <WorkspaceOptionSettingsSync
            key={id}
            tenantId={id}
            schedule={schedule}
          />
        ))}
      {children}
    </AvailabilityContext.Provider>
  );
}
