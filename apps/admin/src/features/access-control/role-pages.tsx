import { useAccessRealtime } from "@/realtime/use-access-realtime";
import { roleDisplayLabel } from "./system-role";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Plus, RotateCcw, ShieldCheck } from "lucide-react";
import { createAccessControlClient } from "@/api/access-control-client";
import {
  fetchTenantWorkspaces,
  invalidateTenantWorkspaces,
  STUDIO_TENANTS_CHANGED,
} from "@/api/tenant-workspaces-client";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { isReadAccessDenied } from "@/queries/read-state";
import type { AppServices } from "@/app-services";
import { RoleEditor } from "./role-editor";
import { AssignmentEditor } from "./assignment-editor";
import { WorkspaceOptionsPanel } from "@/features/workspace-options/workspace-options-panel";
import { workspaceOptionMessages } from "@/features/workspace-options/messages";
const AuditBrowser = lazy(() => import("./audit-browser"));
export function RolePages({ services }: { services: AppServices }) {
  const t = useMessages(accessMessages);
  const optionText = useMessages(workspaceOptionMessages);
  const paused = useSessionReadsPaused();
  const generation = useSessionGeneration();
  const client = useMemo(
    () => createAccessControlClient(services.apiClient),
    [services.apiClient],
  );
  const [selectedScope, setSelectedScope] = useState("");
  const [headerSaveTarget, setHeaderSaveTarget] =
    useState<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<{
    roleId?: string;
    message?: keyof typeof accessMessages;
  }>();
  const selected = editor?.roleId;
  const hasResolvedInitialScopes = useRef(false);
  const scopesKey = useMemo(
    () => ["access-control", "scopes", generation],
    [generation],
  );
  const scopes = useQuery({
    queryKey: scopesKey,
    enabled: !paused,
    subscribed: !paused,
    queryFn: () => fetchTenantWorkspaces(services.apiClient),
  });
  const scopesDenied = isReadAccessDenied(scopes.error);
  const requestedScope =
    !paused &&
    !scopesDenied &&
    scopes.data?.some((tenant) => `tenant:${tenant.tenantId}` === selectedScope)
      ? selectedScope
      : "";
  useEffect(() => {
    if (!scopes.data || paused || scopesDenied) return;
    if (!hasResolvedInitialScopes.current) {
      hasResolvedInitialScopes.current = true;
      if (!requestedScope && scopes.data.length) {
        setSelectedScope(`tenant:${scopes.data[0].tenantId}`);
      }
      return;
    }
    if (
      selectedScope &&
      !scopes.data.some(
        (tenant) => `tenant:${tenant.tenantId}` === selectedScope,
      )
    ) {
      setSelectedScope("");
      setEditor(undefined);
    }
  }, [scopes.data, requestedScope, selectedScope, paused, scopesDenied]);
  useEffect(() => {
    if (paused) return;
    const refreshScopes = async () => {
      const filter = { queryKey: scopesKey, exact: true };
      await services.queryClient.cancelQueries(filter);
      if (generation !== getSessionGeneration() || getSessionReadsPaused())
        return;
      await services.queryClient.invalidateQueries(filter);
    };
    window.addEventListener(STUDIO_TENANTS_CHANGED, refreshScopes);
    return () =>
      window.removeEventListener(STUDIO_TENANTS_CHANGED, refreshScopes);
  }, [generation, paused, scopesKey, services.queryClient]);
  const rolesKey = ["access-control", "roles", requestedScope, generation];
  const roles = useQuery({
    queryKey: rolesKey,
    enabled: Boolean(requestedScope),
    queryFn: () => client.listRoles(requestedScope),
  });
  const catalog = useQuery({
    queryKey: ["access-control", "catalog", requestedScope, generation],
    enabled: Boolean(requestedScope),
    queryFn: () => client.getCatalog(requestedScope),
  });
  const hasReadAccessDenied =
    scopesDenied ||
    isReadAccessDenied(roles.error) ||
    isReadAccessDenied(catalog.error);
  const scope = hasReadAccessDenied ? "" : requestedScope;
  useAccessRealtime(scope);
  useEffect(() => {
    if (!scope && selectedScope && hasReadAccessDenied) {
      setSelectedScope("");
      setEditor(undefined);
    }
  }, [hasReadAccessDenied, scope, selectedScope]);
  const optionsScope = /^tenant:[1-9]\d*$/.test(scope)
    ? (scope as `tenant:${number}`)
    : undefined;
  const error = scopes.error ?? roles.error ?? catalog.error;
  const isCurrentSession = () =>
    generation === getSessionGeneration() && !getSessionReadsPaused();
  const reload = async () => {
    if (!isCurrentSession()) return;
    invalidateTenantWorkspaces();
    const result = await scopes.refetch();
    if (
      result.isSuccess &&
      isCurrentSession() &&
      scope &&
      result.data?.some((tenant) => `tenant:${tenant.tenantId}` === scope)
    ) {
      await Promise.all([roles.refetch(), catalog.refetch()]);
    }
  };
  const refresh = async () => {
    if (!scope || !isCurrentSession()) return;
    await services.queryClient.invalidateQueries({
      queryKey: rolesKey,
      exact: true,
    });
    if (!isCurrentSession()) return;
    await services.queryClient.invalidateQueries({
      queryKey: ["access-control", "effective", scope],
    });
  };
  const completeRoleChange = async (message: keyof typeof accessMessages) => {
    await refresh();
    if (isCurrentSession()) {
      setEditor((current) => (current === editor ? { message } : current));
    }
  };
  if (paused) return null;
  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">
            {t("Roles and permissions")}
          </h1>
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">
            {t(
              "Manage access within a workspace. Changes apply to the next authorized server operation.",
            )}
          </p>
        </div>
        <label className="grid gap-2 text-sm">
          {t("Workspace")}
          <select
            className="h-10 min-w-48 rounded-md border bg-background px-3"
            value={scope}
            disabled={!scopes.data?.length || scopes.isFetching}
            onChange={(e) => {
              setSelectedScope(e.target.value);
              setEditor(undefined);
            }}
          >
            {!scope && scopes.data?.length ? (
              <option value="">{t("Select a workspace")}</option>
            ) : null}
            {scopes.data?.map((d) => (
              <option key={d.id} value={`tenant:${d.tenantId}`}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      </header>
      {error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error.message}</p>
          <Button
            variant="outline"
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            disabled={scopes.isFetching}
            onClick={() => void reload()}
          >
            <RotateCcw aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">
              {t("Reload permissions")}
            </span>
          </Button>
        </div>
      )}
      {editor?.message && (
        <p role="status" className="text-sm">
          {t(editor.message)}
        </p>
      )}
      {!error &&
        (scopes.isPending ||
          (Boolean(scope) && (!roles.data || !catalog.data))) && (
          <p role="status">{t("Loading permissions…")}</p>
        )}
      {!error && scopes.isSuccess && scopes.data.length === 0 && (
        <div role="status" className="space-y-3 text-sm">
          <p>{t("You don't have access to any workspaces yet.")}</p>
          <Button
            variant="outline"
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            disabled={scopes.isFetching}
            onClick={() => void reload()}
          >
            <RotateCcw aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">
              {t("Reload permissions")}
            </span>
          </Button>
        </div>
      )}
      {!error &&
        scopes.data &&
        scopes.data.length > 0 &&
        !requestedScope &&
        !scope && (
          <p role="status">
            {t("Workspace access changed. Select a workspace to continue.")}
          </p>
        )}
      {scope && roles.data && catalog.data && !isReadAccessDenied(error) && (
        <Tabs defaultValue="roles" key={scope}>
          <TabsList className="max-w-full flex-wrap group-data-[orientation=horizontal]/tabs:h-auto [&>[role=tab]]:max-sm:min-h-11">
            <TabsTrigger value="roles">{t("Roles")}</TabsTrigger>
            <TabsTrigger value="members">{t("Members")}</TabsTrigger>
            {optionsScope && (
              <TabsTrigger value="options">
                {optionText("Workspace options")}
              </TabsTrigger>
            )}
            <TabsTrigger value="audit">{t("Audit")}</TabsTrigger>
          </TabsList>
          {optionsScope && (
            <TabsContent value="options" className="mt-5">
              <WorkspaceOptionsPanel
                apiClient={services.apiClient}
                scope={optionsScope}
              />
            </TabsContent>
          )}
          <TabsContent value="roles" className="mt-5">
            <section className="grid overflow-hidden rounded-xl border bg-card shadow-xs lg:grid-cols-[15rem_minmax(0,1fr)]">
              <nav
                aria-label={t("Roles")}
                className="border-b bg-muted/20 lg:border-b-0 lg:border-r"
              >
                <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <h2 className="text-sm font-semibold">{t("Roles")}</h2>
                    <span className="inline-flex min-w-6 items-center justify-center rounded-full border bg-background px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                      {roles.data.roles.length}
                    </span>
                  </div>
                  {selected === "new" ? (
                    <div ref={setHeaderSaveTarget} />
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                      onClick={() => setEditor({ roleId: "new" })}
                    >
                      <Plus aria-hidden="true" />
                      <span className="sr-only sm:not-sr-only">
                        {t("Create role")}
                      </span>
                    </Button>
                  )}
                </div>
                {roles.data.roles.length > 0 ? (
                  <ul className="space-y-1 p-2">
                    {roles.data.roles.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          aria-current={selected === r.id ? "true" : undefined}
                          className="block min-h-11 w-full rounded-md px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-background aria-[current=true]:font-medium aria-[current=true]:shadow-xs"
                          onClick={() => {
                            if (selected !== r.id) setEditor({ roleId: r.id });
                          }}
                        >
                          <span className="block truncate font-medium">
                            {roleDisplayLabel(r, t)}
                          </span>
                          {(r.protected || !r.enabled) && (
                            <span className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                              {r.protected && <span>{t("System role")}</span>}
                              {!r.enabled && <span>{t("Disabled")}</span>}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-5 text-sm leading-6 text-muted-foreground">
                    {t("No roles have been created in this workspace yet.")}
                  </p>
                )}
              </nav>
              <div className="min-w-0 bg-background p-5 sm:p-6">
                {selected ? (
                  <RoleEditor
                    key={scope + ":" + selected}
                    scope={scope}
                    revision={roles.data.revision}
                    unavailable={
                      selected !== "new" &&
                      !roles.data.roles.some((role) => role.id === selected)
                    }
                    role={roles.data.roles.find((r) => r.id === selected)}
                    catalog={catalog.data}
                    headerSaveTarget={
                      selected === "new" ? headerSaveTarget : null
                    }
                    onReload={async () => {
                      if (!isCurrentSession()) return;
                      const result = await roles.refetch({
                        throwOnError: true,
                      });
                      if (!isCurrentSession() || !result.data) return;
                      return {
                        revision: result.data.revision,
                        role: result.data.roles.find((r) => r.id === selected),
                      };
                    }}
                    onDelete={async (id, revision) => {
                      await client.deleteRole(scope, id, revision);
                      await completeRoleChange("Role deleted.");
                    }}
                    onSave={async (input, id) => {
                      const saved = await client.saveRole(input, id);
                      await completeRoleChange(
                        "Role saved. Select it to review its current permissions.",
                      );
                      return saved;
                    }}
                  />
                ) : (
                  <div className="flex min-h-48 flex-col items-center justify-center px-6 py-8 text-center sm:min-h-64 sm:py-10">
                    <div className="mb-4 flex size-12 items-center justify-center rounded-xl border bg-muted/30 text-muted-foreground">
                      <ShieldCheck aria-hidden="true" className="size-5" />
                    </div>
                    <p className="max-w-md text-sm leading-6 text-muted-foreground">
                      {t(
                        "Select a role to inspect its permissions, or create a role with no initial access.",
                      )}
                    </p>
                  </div>
                )}
              </div>
            </section>
          </TabsContent>
          <TabsContent value="members" className="mt-6">
            <AssignmentEditor
              client={client}
              scope={scope}
              roles={roles.data.roles}
              onSaved={() => {
                void refresh();
              }}
            />
          </TabsContent>
          <TabsContent value="audit" className="mt-6">
            <Suspense fallback={<p role="status">{t("Loading history…")}</p>}>
              <AuditBrowser client={client} scope={scope} />
            </Suspense>
          </TabsContent>
        </Tabs>
      )}
    </main>
  );
}
