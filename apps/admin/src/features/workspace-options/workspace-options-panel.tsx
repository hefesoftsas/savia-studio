import { useState } from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslate } from "ra-core";
import { z } from "zod";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import type { paths } from "@/api/generated/openapi";
import {
  getSessionReadsPaused,
  useSessionReadsPaused,
} from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { isReadAccessDenied } from "@/queries/read-state";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { workspaceOptionMessages } from "./messages";
import {
  isTemporaryOptionsError,
  workspaceOptionAvailabilityKey,
} from "./workspace-option-availability";

type SettingsResponse =
  paths["/v1/tenants/{tenantId}/workspace-options"]["get"]["responses"][200]["content"]["application/json"];
type UpdateOption =
  paths["/v1/tenants/{tenantId}/workspace-options/{optionId}"]["put"];
type RuleUpdateRequest =
  UpdateOption["requestBody"]["content"]["application/json"];
type RuleResponse =
  UpdateOption["responses"][200]["content"]["application/json"];
type OptionId = keyof SettingsResponse["data"]["rules"];
type Rule = RuleResponse["data"];
type Role = SettingsResponse["data"]["roles"][number];

const ruleSchema = z.object({
  enabled: z.boolean(),
  roleIds: z.array(z.string()).nullable(),
});
const settingsSchema = z.object({
  roles: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      systemRole: z.string().nullable(),
    }),
  ),
  rules: z.object({
    bookings: ruleSchema,
    pages: ruleSchema,
    "companion-recordings": ruleSchema,
  }),
});
const optionIds = Object.keys(settingsSchema.shape.rules.shape) as OptionId[];

const unconfirmedSaveCode = "WORKSPACE_OPTION_SAVE_UNCONFIRMED";

function isWorkspaceOptionConflict(error: unknown) {
  return (
    error instanceof ApiClientError &&
    error.status === 409 &&
    error.code === "WORKSPACE_OPTION_CONFLICT"
  );
}

function isUnavailableWorkspaceRole(error: unknown) {
  return (
    error instanceof ApiClientError &&
    error.status === 422 &&
    error.code === "INVALID_WORKSPACE_OPTION_ROLE"
  );
}

function isUncertainSave(error: unknown) {
  if (error instanceof ApiClientError && error.status === 429) return false;
  return (
    isTemporaryOptionsError(error) ||
    (error instanceof ApiClientError &&
      (error.code === "UNEXPECTED_HTML_RESPONSE" ||
        error.code === "UNEXPECTED_SUCCESS_RESPONSE"))
  );
}

function matchesRule(saved: Rule | undefined, submitted: Rule) {
  if (saved?.enabled !== submitted.enabled) return false;
  if (saved.roleIds === null || submitted.roleIds === null)
    return saved.roleIds === submitted.roleIds;
  const savedIds = new Set(saved.roleIds);
  return (
    savedIds.size === new Set(submitted.roleIds).size &&
    submitted.roleIds.every((id) => savedIds.has(id))
  );
}

function unconfirmedSave() {
  return new ApiClientError(
    0,
    unconfirmedSaveCode,
    "The saved workspace option could not be confirmed.",
  );
}

const systemLabels = {
  platform_admin: "Platform administrator",
  tenant_admin: "Tenant administrator",
  agency_admin: "Agency administrator",
  operator: "Operator",
  viewer: "Viewer",
} as const;

function OptionForm({
  id,
  rule,
  roles,
  disabled,
  busy,
  mutationKey,
  save,
}: {
  id: OptionId;
  rule: Rule;
  roles: Role[];
  disabled: boolean;
  busy: boolean;
  mutationKey: readonly unknown[];
  save: (rule: Rule, expectedRule: Rule) => Promise<void>;
}) {
  const t = useMessages(workspaceOptionMessages);
  const accessText = useMessages(accessMessages);
  const queryClient = useQueryClient();
  const translate = useTranslate();
  const title = translate(`savia.sidebar.items.${id}`);
  const [draft, setDraft] = useState<{
    value: Rule;
    base: Rule;
    conflicted?: boolean;
  }>();
  const value = draft?.value ?? rule;
  const availableRoleIds =
    value.roleIds?.filter((id) => roles.some((role) => role.id === id)) ?? null;
  const hasUnavailableRoles =
    availableRoleIds?.length !== value.roleIds?.length;
  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ value, base }: NonNullable<typeof draft>) =>
      save(value, base),
    onSuccess: () => setDraft(undefined),
    onError: (error) => {
      if (isWorkspaceOptionConflict(error)) {
        setDraft((current) => current && { ...current, conflicted: true });
      }
    },
  });
  const conflict =
    draft && (draft.conflicted || !matchesRule(rule, draft.base));
  const canSave =
    !disabled &&
    !busy &&
    !mutation.isPending &&
    !conflict &&
    !hasUnavailableRoles;
  const showSaveError =
    mutation.isError &&
    !conflict &&
    !(hasUnavailableRoles && isUnavailableWorkspaceRole(mutation.error));
  const update = (value: Rule) => {
    mutation.reset();
    setDraft((current) => ({ ...(current ?? { base: rule }), value }));
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (
          draft &&
          canSave &&
          queryClient.isMutating({ mutationKey, exact: true }) === 0
        ) {
          mutation.mutate(draft);
        }
      }}
    >
      <fieldset
        disabled={disabled || mutation.isPending}
        className="grid gap-4 rounded-lg border p-4"
      >
        <legend className="px-1 font-semibold">{title}</legend>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(event) =>
              update({ ...value, enabled: event.target.checked })
            }
          />
          {t("Enabled for this workspace")}
        </label>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.roleIds === null}
            onChange={(event) =>
              update({ ...value, roleIds: event.target.checked ? null : [] })
            }
          />
          {t("All roles")}
        </label>
        {value.roleIds !== null && (
          <fieldset className="grid gap-1">
            <legend className="text-sm font-medium">
              {t("Allowed roles")}
            </legend>
            {roles.map((role) => {
              const label =
                systemLabels[role.systemRole as keyof typeof systemLabels];
              return (
                <label
                  key={role.id}
                  className="flex min-h-8 items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={value.roleIds?.includes(role.id) ?? false}
                    onChange={(event) => {
                      const roleIds = value.roleIds ?? [];
                      update({
                        ...value,
                        roleIds: event.target.checked
                          ? [...roleIds, role.id]
                          : roleIds.filter((id) => id !== role.id),
                      });
                    }}
                  />
                  {label ? t(label) : role.label}
                </label>
              );
            })}
            {hasUnavailableRoles && !conflict && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <p role="alert" className="text-sm">
                  {accessText("Some selected roles are no longer available.")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    update({ ...value, roleIds: availableRoleIds })
                  }
                >
                  {accessText("Remove unavailable roles")}
                </Button>
              </div>
            )}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={!draft || !canSave}>
            {t("Save")}
          </Button>
          {showSaveError && (
            <span role="alert" className="text-sm text-destructive">
              {mutation.error instanceof ApiClientError &&
              mutation.error.code === unconfirmedSaveCode
                ? accessText("Could not confirm the change was saved.")
                : t("Could not save this option.")}
            </span>
          )}
          {mutation.isSuccess && (
            <span role="status" className="text-sm">
              {t("Option saved.")}
            </span>
          )}
        </div>
        {conflict && !mutation.isPending && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm">
              {accessText("The saved option changed. Your draft is preserved.")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
                mutation.reset();
              }}
            >
              {accessText("Reload and discard draft")}
            </Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}

export function WorkspaceOptionsPanel({
  apiClient,
  scope,
}: {
  apiClient: ApiClient;
  scope: `tenant:${number}`;
}) {
  const t = useMessages(workspaceOptionMessages);
  const queryClient = useQueryClient();
  const generation = useSessionGeneration();
  const paused = useSessionReadsPaused();
  const tenantId = Number(scope.slice("tenant:".length));
  const path = `/v1/tenants/${tenantId}/workspace-options`;
  const queryKey = ["workspace-options", "settings", scope, generation];
  const mutationKey = [...queryKey, "save"];
  const saving = useIsMutating({ mutationKey, exact: true }) > 0;
  const isCurrentSession = () =>
    generation === getSessionGeneration() && !getSessionReadsPaused();
  const settings = useQuery({
    queryKey,
    enabled: !paused,
    subscribed: !paused,
    refetchOnMount: "always",
    meta: {
      discardOnError: (error: unknown) => !isTemporaryOptionsError(error),
    },
    queryFn: async ({ signal }) =>
      settingsSchema.parse(
        (await apiClient.get<SettingsResponse>(path, { signal }))?.data,
      ),
  });
  useRealtimeRefresh({
    topics: ["settings", "access-control"],
    tenantId,
    enabled: !paused,
    blocked: saving,
    refreshOnInitialConnect: true,
    accepts: (event) =>
      event.topic === "access-control" ||
      event.collection === "workspace-options",
    refresh: async () => {
      if (isCurrentSession()) {
        await queryClient.invalidateQueries(
          { queryKey, exact: true },
          { throwOnError: true },
        );
      }
    },
  });
  async function saveOption(id: OptionId, rule: Rule, expectedRule: Rule) {
    const body: RuleUpdateRequest = { ...rule, expectedRule };
    const availability = { queryKey: workspaceOptionAvailabilityKey };
    try {
      await apiClient.put(`${path}/${id}`, body, undefined, {
        expectedSuccessStatus: 200,
      });
    } catch (error) {
      if (!isCurrentSession()) return;
      if (isReadAccessDenied(error))
        void queryClient.resetQueries({ queryKey, exact: true });
      if (
        isWorkspaceOptionConflict(error) ||
        isUnavailableWorkspaceRole(error)
      ) {
        void queryClient.invalidateQueries({ queryKey, exact: true });
        void queryClient.invalidateQueries(availability);
      }
      if (!isUncertainSave(error)) throw error;
    }
    if (!isCurrentSession()) return;
    void queryClient.invalidateQueries(availability);

    try {
      await queryClient.invalidateQueries(
        { queryKey, exact: true },
        { throwOnError: true },
      );
    } catch {
      if (isCurrentSession()) throw unconfirmedSave();
    }
    if (!isCurrentSession()) return;
    const saved =
      queryClient.getQueryData<SettingsResponse["data"]>(queryKey)?.rules[id];
    if (!matchesRule(saved, rule)) throw unconfirmedSave();
  }

  if (paused) return null;
  if (settings.isPending) return <p role="status">{t("Loading options…")}</p>;
  if (
    !settings.data ||
    (settings.isError && !isTemporaryOptionsError(settings.error))
  )
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">
          {t("Could not load options.")}
        </p>
        <Button variant="outline" onClick={() => void settings.refetch()}>
          {t("Retry")}
        </Button>
      </div>
    );
  const { roles, rules } = settings.data;
  return (
    <section className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {t("Choose which roles can open each option in this workspace.")}
      </p>
      {settings.isError && (
        <ReadRefreshStatus
          error={t("Could not load options.")}
          refreshing={settings.isFetching}
          onRetry={() => void settings.refetch()}
        />
      )}
      <div className="grid items-start gap-4 md:grid-cols-3">
        {optionIds.map((id) => (
          <OptionForm
            key={`${scope}:${generation}:${id}`}
            id={id}
            rule={rules[id]}
            roles={roles}
            disabled={settings.isError}
            busy={settings.isFetching || saving}
            mutationKey={mutationKey}
            save={(rule, expectedRule) => saveOption(id, rule, expectedRule)}
          />
        ))}
      </div>
    </section>
  );
}
