import { localStudioWorkspaceEnabled } from "@/features/tenants/local-studio-workspace";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePermissions } from "ra-core";
import { useLocation, useSearchParams } from "react-router-dom";
import type { ApiClient } from "@/api/api-client";
import type { AuthPermissions } from "@/auth/auth-session";
import { getLogoutPending, useLogoutPending } from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { useAppServices } from "@/features/assistant/assistant-context";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import {
  isSaviaRequestPath,
  readSaviaRequestTenantId,
} from "./savia-request-route";

const SCOPE_PATTERN = /^tenant:[1-9]\d*$/;

export function isValidScope(value: string): boolean {
  const scope = value.trim();
  return (
    SCOPE_PATTERN.test(scope) && Number.isSafeInteger(Number(scope.slice(7)))
  );
}

export function scopeForTenantId(id: number): string {
  return `tenant:${id}`;
}

export type ScopeMembership = {
  tenantId?: number;
  agencyId?: number;
  role: string;
};

function isAdminRole(role: string): boolean {
  return role === "tenant_admin" || role === "agency_admin";
}

/** Tenant scopes the user may administer, sorted for stable display. */
export function adminMembershipScopes(
  memberships: readonly ScopeMembership[] | undefined,
): string[] {
  if (!memberships) return [];
  const scopes = new Set<string>();
  for (const membership of memberships) {
    if (!isAdminRole(membership.role)) continue;
    const id = membership.tenantId ?? membership.agencyId;
    if (typeof id === "number" && Number.isSafeInteger(id) && id > 0)
      scopes.add(scopeForTenantId(id));
  }
  return [...scopes].sort();
}

export function resolveScope(input: {
  dedicatedTenantId?: number | null;
  memberships?: readonly ScopeMembership[];
  isPlatformAdmin: boolean;
  localWorkspace?: boolean;
  override?: string | null;
}): string | undefined {
  if (
    typeof input.dedicatedTenantId === "number" &&
    Number.isSafeInteger(input.dedicatedTenantId) &&
    input.dedicatedTenantId > 0
  )
    return scopeForTenantId(input.dedicatedTenantId);
  const adminScopes = adminMembershipScopes(input.memberships);
  const override = input.override?.trim();
  if (override) {
    if (
      isValidScope(override) &&
      (input.isPlatformAdmin || adminScopes.includes(override))
    )
      return override;
    return undefined;
  }
  if (input.localWorkspace && input.isPlatformAdmin) return scopeForTenantId(0);
  if (!input.isPlatformAdmin && adminScopes.length === 1) return adminScopes[0];
  return undefined;
}

export function scopeLabel(scope: string | undefined): string {
  if (!scope) return "Elige un espacio de trabajo";
  if (scope === "tenant:0") return "Savia Local";
  return scope.replace(/^tenant:(\d+)$/, "Espacio $1");
}

export type TenantOption = { id: number; name: string; scope: string };

export type TenantOptionsState = {
  status: "idle" | "loading" | "ready" | "error";
  options: TenantOption[];
};

/**
 * Commercial tenants a platform administrator may inspect, for the scope
 * picker. Never throws: outside providers it stays idle.
 *
 * La lista se conserva en memoria mientras la sesión y los permisos sigan
 * siendo los mismos: entrar y salir de la ruta no repite la consulta.
 */
type TenantOptionsRead = {
  client: ApiClient;
  generation: number;
  state: TenantOptionsState;
};

let cachedTenantOptions: TenantOptionsRead | null = null;

export function clearCachedTenantOptions(): void {
  cachedTenantOptions = null;
}

function isTenantOptionsReadFor(
  read: TenantOptionsRead | null,
  client: ApiClient,
  generation: number,
): read is TenantOptionsRead {
  return read?.client === client && read.generation === generation;
}

export function useTenantOptions(enabled: boolean): TenantOptionsState {
  const [read, setRead] = useState<TenantOptionsRead | null>(null);
  const generation = useSessionGeneration();
  const logoutPending = useLogoutPending();
  let apiClient: ApiClient | undefined;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    apiClient = useAppServices()?.apiClient;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // Outside services provider (e.g. unit tests).
  }

  const client = enabled && !logoutPending ? apiClient : undefined;
  useEffect(() => {
    if (
      !client ||
      isTenantOptionsReadFor(cachedTenantOptions, client, generation)
    )
      return;
    const controller = new AbortController();
    const isCurrent = () =>
      !controller.signal.aborted &&
      generation === getSessionGeneration() &&
      !getLogoutPending();
    client
      .get<{ data?: unknown }>("/v1/tenants", { signal: controller.signal })
      .then((response) => {
        if (!isCurrent()) return;
        const rows = response?.data;
        const options = (Array.isArray(rows) ? rows : [])
          .filter(
            (row): row is { id: number; name: string; kind: string } =>
              !!row &&
              typeof row === "object" &&
              typeof (row as { id: unknown }).id === "number" &&
              Number.isSafeInteger((row as { id: number }).id) &&
              (row as { id: number }).id > 0 &&
              (row as { isActive?: boolean }).isActive !== false &&
              typeof (row as { name: unknown }).name === "string" &&
              (row as { kind: unknown }).kind === "commercial",
          )
          .map((row) => ({
            id: row.id,
            name: row.name,
            scope: scopeForTenantId(row.id),
          }))
          .sort((left, right) => left.name.localeCompare(right.name));
        cachedTenantOptions = {
          client,
          generation,
          state: { status: "ready", options },
        };
        setRead(cachedTenantOptions);
      })
      .catch(() => {
        if (isCurrent())
          setRead({
            client,
            generation,
            state: { status: "error", options: [] },
          });
      });
    return () => controller.abort();
  }, [client, generation]);

  if (!client) return { status: "idle", options: [] };
  if (isTenantOptionsReadFor(read, client, generation)) return read.state;
  if (isTenantOptionsReadFor(cachedTenantOptions, client, generation))
    return cachedTenantOptions.state;
  return { status: "loading", options: [] };
}

export type SaviaRequestScopeState = {
  scope: string | undefined;
  label: string;
  ready: boolean;
  isPlatformAdmin: boolean;
  canOverride: boolean;
  options: string[];
  applyOverride(scope: string | null): void;
};

export function useSaviaRequestScope(): SaviaRequestScopeState {
  const [, setParams] = useSearchParams();
  const { pathname, search } = useLocation();
  const onRoute = isSaviaRequestPath(pathname);
  const generation = useSessionGeneration();
  const lastRequest = useRef<{ generation: number; search: string }>(undefined);
  useLayoutEffect(() => {
    if (onRoute) lastRequest.current = { generation, search };
  }, [generation, onRoute, search]);
  const requestSearch = onRoute
    ? search
    : lastRequest.current?.generation === generation
      ? lastRequest.current.search
      : "";
  const tenantId = readSaviaRequestTenantId(requestSearch);

  let dedicatedTenantId: number | null = null;
  let dedicatedTenantName: string | undefined;
  let isDedicated = false;
  let tenantIsPlatformAdmin = false;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const current = useCurrentTenant();
    isDedicated = current.isDedicated;
    dedicatedTenantId =
      current.isDedicated && current.kind === "commercial" ? current.id : null;
    if (dedicatedTenantId != null) dedicatedTenantName = current.name;
    tenantIsPlatformAdmin = current.isPlatformAdmin;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // Outside tenant providers (e.g. unit tests).
  }

  let permissions: AuthPermissions | undefined;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const { permissions: resolved } = usePermissions<AuthPermissions>();
    permissions = resolved ?? undefined;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // Outside react-admin context (e.g. unit tests).
  }

  const isPlatformAdmin =
    tenantIsPlatformAdmin || Boolean(permissions?.canManageIdentity);
  const adminScopes = useMemo(
    () => adminMembershipScopes(permissions?.memberships),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(permissions?.memberships)],
  );
  const unresolved = isDedicated
    ? dedicatedTenantId === null
    : new URLSearchParams(requestSearch).has("tenantId") &&
      tenantId === undefined;
  const scope = unresolved
    ? undefined
    : resolveScope({
        dedicatedTenantId,
        localWorkspace: !isDedicated && localStudioWorkspaceEnabled(),
        memberships: permissions?.memberships,
        isPlatformAdmin,
        override: tenantId === undefined ? null : scopeForTenantId(tenantId),
      });
  const canOverride =
    scope !== "tenant:0" &&
    !isDedicated &&
    (isPlatformAdmin ||
      adminScopes.length > 1 ||
      (scope === undefined && adminScopes.length === 1));

  const applyOverride = useCallback(
    (next: string | null) => {
      if (!canOverride) return;
      const normalized = next?.trim() ?? "";
      if (
        normalized &&
        (!isValidScope(normalized) ||
          (!isPlatformAdmin && !adminScopes.includes(normalized)))
      )
        return;
      setParams(normalized ? { tenantId: normalized.slice(7) } : {});
    },
    [adminScopes, canOverride, isPlatformAdmin, setParams],
  );

  return {
    scope,
    label:
      dedicatedTenantId != null &&
      scope === scopeForTenantId(dedicatedTenantId) &&
      dedicatedTenantName
        ? dedicatedTenantName
        : scopeLabel(scope),
    ready: scope !== undefined,
    isPlatformAdmin,
    canOverride,
    options: isPlatformAdmin ? [] : adminScopes,
    applyOverride,
  };
}
