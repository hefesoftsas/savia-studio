import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { workspaceOptionMessages } from "./messages";
import {
  isTemporaryOptionsError,
  workspaceOptionAvailabilityKey,
} from "./workspace-option-availability";

type SettingsResponse =
  paths["/v1/tenants/{tenantId}/workspace-options"]["get"]["responses"][200]["content"]["application/json"];
type RuleResponse =
  paths["/v1/tenants/{tenantId}/workspace-options/{optionId}"]["put"]["responses"][200]["content"]["application/json"];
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
  save,
}: {
  id: OptionId;
  rule: Rule;
  roles: Role[];
  disabled: boolean;
  save: (rule: Rule) => Promise<void>;
}) {
  const t = useMessages(workspaceOptionMessages);
  const accessText = useMessages(accessMessages);
  const translate = useTranslate();
  const title = translate(`savia.sidebar.items.${id}`);
  const [draft, setDraft] = useState<Rule>();
  const value = draft ?? rule;
  const mutation = useMutation({
    mutationFn: () =>
      save({
        ...value,
        roleIds:
          value.roleIds?.filter((id) => roles.some((role) => role.id === id)) ??
          null,
      }),
    onSuccess: () => setDraft(undefined),
  });
  const update = (rule: Rule) => {
    mutation.reset();
    setDraft(rule);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (draft && !disabled && !mutation.isPending) mutation.mutate();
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
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size="sm"
            disabled={!draft || mutation.isPending}
          >
            {t("Save")}
          </Button>
          {mutation.isError && (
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
  const path = `/v1/tenants/${scope.slice("tenant:".length)}/workspace-options`;
  const queryKey = ["access-control", "workspace-options", scope, generation];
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
  async function saveOption(id: OptionId, rule: Rule) {
    const isCurrentSession = () =>
      generation === getSessionGeneration() && !getSessionReadsPaused();
    try {
      await apiClient.put(`${path}/${id}`, rule, undefined, {
        expectedSuccessStatus: 200,
      });
    } catch (error) {
      if (!isCurrentSession()) return;
      if (isReadAccessDenied(error))
        void queryClient.resetQueries({ queryKey, exact: true });
      if (!isUncertainSave(error)) throw error;
    }
    if (!isCurrentSession()) return;
    void queryClient.invalidateQueries({
      queryKey: workspaceOptionAvailabilityKey,
    });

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
            save={(rule) => saveOption(id, rule)}
          />
        ))}
      </div>
    </section>
  );
}
