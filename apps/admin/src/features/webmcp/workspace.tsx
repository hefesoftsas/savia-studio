import { useLayoutEffect, useRef, useState } from "react";
import { usePermissions, useTranslate } from "ra-core";
import { useLocation, useNavigate } from "react-router-dom";
import type { AuthPermissions } from "@/auth/auth-session";
import { useSessionGeneration } from "@/auth/session-scope";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import {
  cachedTenantWorkspaces,
  fetchTenantWorkspaces,
  notifyStudioTenantsChanged,
} from "@/api/tenant-workspaces-client";
import { operationalStudioTenants } from "@/features/studio/studio-tenants";
import { useAppServices } from "@/features/assistant/assistant-context";
import { useVisibleSidebarNavigation } from "@/components/admin/sidebar-navigation";
import { invalidateStudioTenantQueries } from "@/features/studio-engine/studio-query-cache";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages, type MessageCatalog } from "@/i18n/core";
import type { NavigationInfo } from "./bridge";
import { resolveWorkspace } from "./workspace-scope";
import type { ModelContext } from "./model-context";
import {
  currentRecord,
  registerWorkspaceTools,
  type AgentChange,
  type AgentScreen,
} from "./workspace-tools";

type WorkspaceProps = NavigationInfo & { context: ModelContext };
type Review = AgentChange & { finish(approved: boolean): void };

const messages = {
  "Review agent change": [
    "Revisar cambio del agente",
    "Review agent change",
    "Revisar alteração do agente",
  ],
  "Workspace %{id}": [
    "Espacio de trabajo %{id}",
    "Workspace %{id}",
    "Espaço de trabalho %{id}",
  ],
  "Check the action and values before approving this one change.": [
    "Verifica la acción y los datos antes de aprobar este cambio.",
    "Check the action and values before approving this one change.",
    "Confira a ação e os dados antes de aprovar esta alteração.",
  ],
  "Proposed values": ["Datos propuestos", "Proposed values", "Dados propostos"],
  Collection: ["Colección", "Collection", "Coleção"],
  Plugin: ["Plugin", "Plugin", "Plugin"],
  Cancel: ["Cancelar", "Cancel", "Cancelar"],
  "Approve once": ["Aprobar una vez", "Approve once", "Aprovar uma vez"],
} satisfies MessageCatalog;

// Keep bidi formatting codes visible in the review. User-supplied text must
// not visually reorder a different field, a workspace ID or an action name.
function reviewText(value: string) {
  return value.replace(
    /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

function ChangeReview({
  review,
  workspace,
}: {
  review: Review;
  workspace?: string;
}) {
  const t = useMessages(messages);
  const { operation, finish, tenantId, args } = review;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-xl">
        <DialogHeader className="pr-5">
          <DialogTitle>{t("Review agent change")}</DialogTitle>
          <DialogDescription>
            {t("Check the action and values before approving this one change.")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3 overflow-auto text-sm">
          <div className="break-words font-medium">
            {workspace && <bdi>{reviewText(workspace)} · </bdi>}
            {t("Workspace %{id}", { id: tenantId })}
          </div>
          <div className="min-w-0 space-y-1">
            <p className="break-words">
              <bdi>{reviewText(operation.description)}</bdi>
            </p>
            {operation.plugin && (
              <p className="break-all">
                {t("Plugin")} · <bdi>{reviewText(operation.plugin)}</bdi>
              </p>
            )}
            {operation.collection && (
              <p className="break-all">
                {t("Collection")} · <bdi>{operation.collection}</bdi>
              </p>
            )}
            <code className="block break-all text-xs text-muted-foreground">
              {operation.name}
            </code>
          </div>
          <div>
            <p className="mb-1 font-medium">{t("Proposed values")}</p>
            <pre
              dir="ltr"
              className="whitespace-pre-wrap break-all rounded-md border bg-muted p-3 text-xs"
            >
              {reviewText(JSON.stringify(args, null, 2))}
            </pre>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => finish(false)}>
            {t("Cancel")}
          </Button>
          <Button type="button" onClick={() => finish(true)}>
            {t("Approve once")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Flows replaces the shell sidebar. Use the same permission-filtered
 * destinations there without mounting a second sidebar. */
function ModuleWorkspace(props: WorkspaceProps) {
  const { isLoading, itemsById } = useVisibleSidebarNavigation();
  return isLoading ? null : (
    <Workspace {...props} items={itemsById} canUseStudio={!!itemsById.studio} />
  );
}

export default function WorkspaceTools(props: WorkspaceProps) {
  return props.items ? (
    <Workspace {...props} />
  ) : (
    <ModuleWorkspace {...props} />
  );
}

function Workspace({
  context,
  tenant,
  items,
  hidden,
  studioTenantId,
  canUseStudio,
}: WorkspaceProps) {
  const { apiClient, localData, queryClient } = useAppServices();
  const { permissions, isPending } = usePermissions<AuthPermissions>();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const translate = useTranslate();
  const [review, setReview] = useState<Review>();
  const screens = useRef<AgentScreen[]>([]);
  const { tenantId, mismatch } = resolveWorkspace(
    tenant,
    studioTenantId,
    permissions?.memberships ?? [],
    search,
  );
  const workspaceName = tenant.isDedicated
    ? tenant.name
    : cachedTenantWorkspaces(apiClient)?.find((w) => w.tenantId === tenantId)
        ?.label;
  const activeScreens = Object.values(items ?? {})
    .filter((item) => item?.active && !hidden?.includes(item.id))
    .map((item) => item?.id)
    .join(" ");
  const canOpenWorkspaces =
    !tenant.isDedicated &&
    (tenant.isPlatformAdmin || (canUseStudio && !hidden?.includes("studio")));

  useLayoutEffect(() => {
    screens.current = Object.values(items ?? {}).flatMap(
      (item): AgentScreen[] => {
        if (!item || hidden?.includes(item.id)) return [];
        const { id, label, route, active, section } = item;
        const page =
          /^page:(\d+):(?:plugin:([^:]+):[^:]+|([a-z][a-z0-9_]*))$/.exec(id);
        if (id.startsWith("page:") && (!page || Number(page[1]) !== tenantId))
          return [];
        return [
          {
            id,
            label,
            active,
            section,
            route,
            plugin: page?.[2],
            collection: page?.[3],
            record: active && page?.[3] ? currentRecord(search) : undefined,
          },
        ];
      },
    );
    screens.current.push({
      id: "account",
      label: translate("savia.account.myAccount"),
      section: "account",
      active: pathname === "/account",
      route: "/account",
    });
  }, [items, hidden, translate, pathname, search, tenantId]);

  useLayoutEffect(() => {
    if (paused || isPending || !permissions || mismatch) return;
    return registerWorkspaceTools(context, {
      api: apiClient,
      generation,
      tenantId,
      dedicated: tenant.isDedicated,
      workspaceName,
      screens: () => screens.current,
      workspaces: canOpenWorkspaces
        ? async () =>
            operationalStudioTenants(await fetchTenantWorkspaces(apiClient))
        : undefined,
      navigate: (route) => {
        void navigate(route);
      },
      approve: (change, signal) =>
        new Promise<boolean>((resolve) => {
          if (signal.aborted) return resolve(false);
          const cancel = () => finish(false);
          const finish = (approved: boolean) => {
            signal.removeEventListener("abort", cancel);
            setReview((current) =>
              current?.finish === finish ? undefined : current,
            );
            resolve(approved && !signal.aborted);
          };
          signal.addEventListener("abort", cancel, { once: true });
          setReview({ ...change, finish });
        }),
      refresh: async (operation, signal) => {
        const catalogChanged =
          operation.screen === "page-administrator" ||
          operation.screen === "domain-packages" ||
          operation.screen === "domain-sources";
        if (
          tenantId !== undefined &&
          (catalogChanged ||
            operation.collection ||
            operation.plugin ||
            operation.screen === "domain-operations" ||
            operation.screen === "savia-flows")
        ) {
          await localData
            ?.reconcileRemoteChange(`/v1/studio/${tenantId}`, catalogChanged)
            .catch(() => undefined);
        }
        if (signal.aborted) return;
        if (catalogChanged) notifyStudioTenantsChanged();
        if (tenantId !== undefined)
          void invalidateStudioTenantQueries(`tenant:${tenantId}`, "active");
        void queryClient?.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== "auth",
        });
      },
    });
  }, [
    apiClient,
    localData,
    activeScreens,
    canOpenWorkspaces,
    context,
    generation,
    tenantId,
    tenant.isDedicated,
    workspaceName,
    paused,
    isPending,
    permissions,
    mismatch,
    navigate,
    pathname,
    search,
    queryClient,
  ]);

  return review && !paused && !mismatch && review.tenantId === tenantId ? (
    <ChangeReview review={review} workspace={workspaceName} />
  ) : null;
}
